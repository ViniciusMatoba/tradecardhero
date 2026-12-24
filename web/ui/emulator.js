/**
 * Sessão de jogo: laço de passo fixo (~59,73 quadros/s), vídeo, áudio, tradução,
 * save automático do cartucho e estados salvos.
 */
import { fnv1a } from './rom.js';

export const FRAME_MS = (1000 * 70224) / 4194304;   // ≈ 16,743 ms
export const SLOTS = 4;
const AUTOSAVE_MS = 2000;
const RTC_SAVE_MS = 60000;
const AUTOSTATE_MS = 15000;   // "continuar de onde parei", caso o navegador encerre a aba sem avisar
const SRAM_SIZE = 0x8000;

/**
 * Quantos quadros emular agora. A tolerância de 2 ms evita o padrão 0/2 quando o monitor é ~60 Hz.
 * @param {number} acc ms acumulados
 * @param {number} max limite para não entrar em espiral quando o aparelho não acompanha
 * @returns {{frames:number, acc:number}}
 */
export function stepsFor(acc, max) {
  let frames = 0;
  while (acc >= FRAME_MS - 2 && frames < max) {
    acc -= FRAME_MS;
    frames++;
  }
  if (frames === max) acc = 0;
  return { frames, acc };
}

// Rotina de música do Card Hero (chamada pela interrupção do timer): 70:4003, um `jp $422F`
const MUSIC_BANK = 0x70;
const MUSIC_TICK = 0x4003;

/**
 * Com o jogo acelerado, deixa a música andar no ritmo normal: a rotina dela só roda em 1 de cada
 * `speed()` chamadas. Junto com `setAudioPace`, o tom e o andamento não mudam.
 */
export function steadyMusic(gb, rom, speed) {
  const at = MUSIC_BANK * 0x4000 + (MUSIC_TICK - 0x4000);
  if (!gb.addExecHook || rom[at] !== 0xc3 || rom[at + 1] !== 0x2f || rom[at + 2] !== 0x42) return false;
  let due = 0;
  gb.addExecHook(MUSIC_BANK, MUSIC_TICK, () => {
    const now = speed();
    if (now <= 1) { due = 0; return undefined; }
    due += 1 / now;
    if (due < 1 - 1e-9) return 'ret';
    due -= 1;
    return undefined;
  });
  return true;
}

/** Junta os pedaços de áudio e, em velocidade > 1, decima para caber no tempo real. */
export function mixDown(chunks, speed) {
  const frames = chunks.reduce((s, c) => s + (c.length >> 1), 0);
  const out = new Float32Array(Math.floor(frames / speed) * 2);
  let chunk = 0;
  let start = 0;
  for (let i = 0; i < out.length / 2; i++) {
    const src = Math.floor(i * speed);
    while (src >= start + (chunks[chunk].length >> 1)) start += chunks[chunk++].length >> 1;
    out[i * 2] = chunks[chunk][(src - start) * 2];
    out[i * 2 + 1] = chunks[chunk][(src - start) * 2 + 1];
  }
  return out;
}

export class Emulator {
  /**
   * @param {{modules:any, rom:Uint8Array, screen:HTMLElement, store:import('./storage.js').Store,
   *          settings:import('./settings.js').Settings, audio:import('./audio.js').AudioOutput,
   *          input:import('./input.js').Input, notify:(msg:string, bad?:boolean)=>void,
   *          onStateChange?:()=>void}} deps
   */
  constructor(deps) {
    Object.assign(this, deps);
    this.gb = null;
    this.renderer = null;
    this.translator = null;
    this.dialog = null;
    this.size = { w: 320, h: 288 };
    this.pauses = new Set();
    this.raf = 0;
    this.acc = 0;
    this.last = 0;
    this.lastAutosave = 0;
    this.lastFullSave = 0;
    this.lastAutoState = 0;
    this.sramHash = '';
    this.canSave = true;
    this.fps = 0;
    this.counted = 0;
    this.countSince = 0;
    this.renderErrors = 0;
    this.stopped = false;
    this.writing = Promise.resolve();
    // Saves do núcleo de teste ficam separados para nunca estragar um save de verdade.
    this.prefix = this.modules.coreKind === 'mock' ? 'mock:' : '';
    this.tick = this.tick.bind(this);
  }

  key(name) { return this.prefix + name; }
  get paused() { return this.pauses.size > 0; }

  // ---------- ciclo de vida ----------
  /** @param {{resume?:boolean}} [opts] */
  async start({ resume = false } = {}) {
    await this.createMachine();
    if (resume) {
      const rec = await this.store.get(this.key('state:auto'));
      if (rec) this.applyState(rec);
    }
    this.createRenderer();
    this.render();
    this.last = performance.now();
    this.countSince = this.last;
    this.lastAutoState = this.last;
    this.raf = requestAnimationFrame(this.tick);
  }

  async createMachine() {
    const rom = this.rom.slice();
    this.gb = new this.modules.GameBoy(rom, { sampleRate: this.audio.sampleRate });
    this.canSave = true;
    const rec = await this.store.get(this.key('sram'));
    if (rec?.data) {
      // guarda uma cópia do save com que a sessão começou
      await this.store.set(this.key('sram-backup'), rec);
      try {
        this.gb.loadRam(rec.data.slice());
      } catch (err) {
        console.error(err);
        this.canSave = false; // não sobrescrever o que não conseguimos ler
        this.notify('Não foi possível ler o save guardado. O salvamento automático foi desligado nesta sessão.', true);
      }
    }
    this.sramHash = this.hashRam(this.gb.saveRam());
    this.ramVersion = this.gb.ramVersion;
    this.createTranslator();
    this.pace = 1;
    steadyMusic(this.gb, rom, () => this.pace);
  }

  createTranslator() {
    this.disposeTranslator();
    this.dialog = null;
    const { Translator, translations } = this.modules;
    if (!Translator) return;
    try {
      this.translator = new Translator(this.gb, translations);
    } catch (err) {
      console.error(err);
      this.notify('A tradução falhou ao iniciar.', true);
    }
  }

  disposeTranslator() {
    try { this.translator?.dispose?.(); } catch (err) { console.warn(err); }
    this.translator = null;
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    await this.saveAll();
    this.disposeTranslator();
    this.audio.suspend();
    this.disposeRenderer();
    this.screen.replaceChildren();
  }

  async reset() {
    await this.saveSram(true);
    await this.createMachine();
    this.audio.clear();
    this.createRenderer(); // o renderizador pode guardar referências à máquina anterior
    this.render();
  }

  // ---------- vídeo ----------
  disposeRenderer() {
    try { this.renderer?.dispose?.(); } catch (err) { console.warn(err); }
    this.renderer = null;
  }

  createRenderer(forceClassic = false) {
    this.disposeRenderer(); // libera o contexto WebGL anterior
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Tela do jogo');
    this.screen.replaceChildren(canvas);
    const options = { filter: this.settings.get('filter'), colorCorrection: this.settings.get('colorCorrection') };
    const enhanced = !forceClassic && this.modules.Renderer && this.settings.get('renderer') === 'hd';
    if (enhanced) {
      try {
        this.renderer = new this.modules.Renderer(canvas, options);
        this.rendererKind = 'aprimorado';
        this.applyArt();
      } catch (err) {
        console.error(err);
        this.notify('O renderizador aprimorado não iniciou; usando o clássico.', true);
        return this.createRenderer(true);
      }
    } else {
      this.renderer = new this.modules.ClassicRenderer(canvas, options);
      this.renderer.source = () => this.gb.frameBuffer;
      this.rendererKind = 'clássico';
    }
    this.renderErrors = 0;
    this.resize(this.size.w, this.size.h);
  }

  /** Liga ou desliga os ícones redesenhados no renderizador aprimorado. */
  applyArt() {
    const renderer = this.renderer;
    if (!renderer?.setAssetPack) return;
    const pack = this.settings.get('icons') ? this.modules.artPack : null;
    renderer.setAssetPack(pack)
      .then(() => { if (renderer === this.renderer) this.render(); })
      .catch((err) => console.warn('ícones redesenhados:', err));
  }

  applyVideoSettings() {
    this.renderer?.setOptions({ filter: this.settings.get('filter'), colorCorrection: this.settings.get('colorCorrection') });
    this.resize(this.size.w, this.size.h);
  }

  resize(w, h) {
    this.size = { w, h };
    if (!this.renderer) return;
    try {
      // imagem esticada na altura: desenha em 10:9 na resolução da altura e estreita pelo CSS
      const stretch = Math.max(1, h / w / 0.9);
      this.renderer.resize(w * stretch, h);
      // o renderizador pode ajustar o canvas (pixels inteiros): a moldura acompanha
      const canvas = this.screen.querySelector('canvas');
      if (canvas && stretch > 1.001) canvas.style.width = `${parseFloat(canvas.style.width) / stretch}px`;
      this.screen.style.width = canvas?.style.width || `${w}px`;
      this.screen.style.height = canvas?.style.height || `${h}px`;
    } catch (err) {
      console.error(err);
    }
    this.render();
  }

  currentDialog() {
    if (!this.settings.get('translation')) return null;
    return this.dialog ?? this.gb.demoDialog?.() ?? null;
  }

  render() {
    if (!this.renderer || !this.gb) return;
    try {
      const classic = this.renderer instanceof this.modules.ClassicRenderer;
      // com o framebuffer junto, o renderizador cobre efeitos por linha de varredura
      const video = classic ? null : { ...this.gb.getVideoState(), frameBuffer: this.gb.frameBuffer };
      const dialog = this.currentDialog();
      this.renderer.render(video, dialog);
      this.renderErrors = 0;
      this.sidebar?.dialog(dialog);
      this.sidebar?.ambient(this.screen.querySelector('canvas'), this.settings.get('ambient'));
    } catch (err) {
      console.error(err);
      if (++this.renderErrors === 3 && !(this.renderer instanceof this.modules.ClassicRenderer)) {
        this.notify('O renderizador aprimorado falhou; usando o clássico.', true);
        this.createRenderer(true);
      }
    }
  }

  // ---------- laço ----------
  tick(now) {
    if (this.stopped) return;
    this.raf = requestAnimationFrame(this.tick);
    this.input.pollGamepad();
    let elapsed = now - this.last;
    this.last = now;
    if (this.paused) { this.acc = 0; return; }
    if (elapsed > 250 || elapsed < 0) elapsed = FRAME_MS; // voltou de uma pausa longa
    const speed = this.input.turbo ? Math.max(4, this.settings.get('speed')) : this.settings.get('speed');
    this.pace = speed;
    // com o núcleo cuidando do ritmo, o áudio já sai na duração real e não precisa ser decimado
    this.gb.setAudioPace?.(speed);
    this.acc += elapsed * speed;
    const { frames, acc } = stepsFor(this.acc, Math.ceil(speed * 4));
    this.acc = acc;

    if (frames) {
      const chunks = [];
      const started = performance.now();
      for (let i = 0; i < frames; i++) {
        if (!this.step(chunks)) return;
        // aparelho lento em velocidade alta: não trava a interface
        if (performance.now() - started > 60) { this.acc = 0; break; }
      }
      if (chunks.length) this.audio.push(mixDown(chunks, this.gb.setAudioPace ? 1 : speed));
      this.render();
    }

    if (now - this.countSince >= 1000) {
      this.fps = (this.counted * 1000) / (now - this.countSince);
      this.counted = 0;
      this.countSince = now;
      this.onStateChange?.();
    }
    if (now - this.lastAutoState >= AUTOSTATE_MS) {
      this.lastAutoState = now;
      this.saveAll();
    } else if (now - this.lastAutosave >= AUTOSAVE_MS) {
      this.lastAutosave = now;
      this.saveSram(now - this.lastFullSave >= RTC_SAVE_MS);
    }
  }

  step(chunks) {
    try {
      this.gb.setButtons(this.input.mask());
      this.gb.runFrame();
      this.counted++;
      const samples = this.gb.readAudio();
      if (samples.length) chunks.push(samples.slice()); // o núcleo pode reaproveitar o buffer
    } catch (err) {
      console.error(err);
      this.pause('error');
      this.notify(`O emulador parou: ${err.message ?? err}`, true);
      return false;
    }
    if (this.translator) {
      try {
        this.dialog = this.translator.update();
      } catch (err) {
        console.error(err);
        this.notify('A tradução falhou e foi desligada nesta sessão.', true);
        this.disposeTranslator();
        this.dialog = null;
      }
    }
    return true;
  }

  pause(reason) {
    this.pauses.add(reason);
    this.audio.suspend();
    this.onStateChange?.();
  }

  unpause(reason) {
    this.pauses.delete(reason);
    if (!this.paused) {
      this.last = performance.now();
      this.countSince = this.last;
      this.counted = 0;
      this.acc = 0;
      this.audio.resume();
    }
    this.onStateChange?.();
  }

  // ---------- save do cartucho ----------
  hashRam(data) { return fnv1a(data.subarray(0, SRAM_SIZE)); }

  /** Grava o save se a SRAM mudou (ou sempre, com `force`, para atualizar o relógio). */
  saveSram(force = false) {
    if (!this.gb || !this.canSave) return this.writing;
    const version = this.gb.ramVersion; // opcional: evita copiar 32 KB à toa
    if (!force && version !== undefined && version === this.ramVersion) return this.writing;
    this.ramVersion = version;
    const data = this.gb.saveRam().slice();
    const hash = this.hashRam(data);
    if (!force && hash === this.sramHash) return this.writing;
    this.sramHash = hash;
    if (force) this.lastFullSave = performance.now();
    // o put é pedido já, sem esperar gravações anteriores: a aba pode estar sendo fechada
    this.writing = this.store.set(this.key('sram'), { data, savedAt: Date.now() }).catch((err) => {
      console.error(err);
      this.sramHash = '';
      this.ramVersion = undefined;
      this.notify('Falha ao gravar o save neste aparelho.', true);
    });
    return this.writing;
  }

  /** Save do cartucho + estado "continuar de onde parei" (ao esconder a aba, sair etc.). */
  saveAll() {
    const sram = this.saveSram(true);
    // depois de um erro do emulador, não substitui o último estado bom
    const state = this.pauses.has('error') ? null : this.saveState('auto').catch((err) => console.warn(err));
    return Promise.all([sram, state]);
  }

  // ---------- estados ----------
  thumbnail() {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 144;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(this.gb.frameBuffer), 160, 144), 0, 0);
    return canvas.toDataURL('image/png');
  }

  /** @param {number|'auto'} slot */
  async saveState(slot) {
    if (!this.gb || !this.canSave) return;
    const record = {
      state: structuredClone(this.gb.saveState()),
      savedAt: Date.now(),
      thumb: this.thumbnail(),
      romHash: this.romHash,
    };
    await this.store.set(this.key(`state:${slot}`), record);
  }

  applyState(record) {
    try {
      this.gb.loadState(structuredClone(record.state));
      this.dialog = null;
      return true;
    } catch (err) {
      console.error(err);
      this.notify('Esse estado salvo não pôde ser carregado.', true);
      return false;
    }
  }

  /** @param {number} slot */
  async loadState(slot) {
    const record = await this.store.get(this.key(`state:${slot}`));
    if (!record) return false;
    // o estado também troca a SRAM: guarda o save atual antes
    await this.saveSram(true);
    const current = await this.store.get(this.key('sram'));
    if (current) await this.store.set(this.key('sram-backup'), current);
    this.audio.clear();
    const ok = this.applyState(record);
    if (ok) { this.render(); this.saveSram(); }
    return ok;
  }
}

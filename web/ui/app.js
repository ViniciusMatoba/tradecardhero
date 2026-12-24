/** Ponto de entrada: tela inicial, ROM, partida, atalhos e ciclo de vida da página. */
import { Store, requestPersistence } from './storage.js';
import { Settings, DEFAULT_KEYS } from './settings.js';
import { validateRom, fnv1a } from './rom.js';
import { CloudSave, firebaseBackend } from './cloud.js';
import { loadModules } from './modules.js';
import { Emulator } from './emulator.js';
import { AudioOutput } from './audio.js';
import { Input } from './input.js';
import { TouchPad } from './touch.js';
import { Layout } from './layout.js';
import { Sidebar } from './sidebar.js';
import { Menu, toast, confirmBox, keyLabel, BUTTON_LABELS } from './menu.js';
import { initPWA, isIOS, isStandalone, watchUpdates } from './pwa.js';

const $ = (id) => document.getElementById(id);
const SPEEDS = [1, 1.5, 2, 3, 4];
const FILTER_NAMES = { nitido: 'Nítido', suave: 'Suave', hd: 'HD' };
const LOCAL = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);

class App {
  constructor() {
    this.params = new URLSearchParams(location.search);
    this.settings = new Settings();
    this.store = new Store();
    this.audio = new AudioOutput();
    this.input = new Input(this.settings);
    this.layout = new Layout(this.settings, (w, h) => this.emu?.resize(w, h));
    this.touch = new TouchPad(this.input, this.settings);
    this.sidebar = new Sidebar();
    /** @type {Emulator|null} */
    this.emu = null;
    this.modules = null;
    this.rom = null;       // { name, bytes, hash }
    this.hasBackup = false;
    this.starting = false;
    this.releaseLock = null;
    /** @type {CloudSave|null} */
    this.cloud = null;
    this.menu = new Menu(this);
  }

  get prefix() { return this.modules?.coreKind === 'mock' ? 'mock:' : ''; }

  async init() {
    this.bind();
    this.applyAudioSettings();
    const showInstall = (yes) => { $('btn-install').hidden = !yes; $('install-field').hidden = !yes; };
    const pwa = initPWA({
      onInstalled: () => { showInstall(false); toast('App instalado. Procure o ícone Card Hero no celular.'); },
    });
    this.pwa = pwa;
    watchUpdates(() => this.applyUpdate());
    showInstall(!isStandalone());
    $('ios-hint').hidden = !(isIOS() && !isStandalone());

    this.modulesReady = loadModules(this.params).then((m) => { this.modules = m; return m; });
    await this.modulesReady;
    pwa.cacheLoaded();

    const rec = await this.store.get('rom');
    if (rec?.bytes && validateRom(rec.bytes).ok) {
      this.rom = { name: rec.name, bytes: rec.bytes, hash: fnv1a(rec.bytes) };
    }
    if (!this.store.persistent) {
      this.homeError('Este navegador não permite guardar dados (modo privado?). A ROM e o save serão perdidos ao fechar.');
    }
    if (LOCAL) this.probeDevRom();
    await this.showHome();
    await this.afterUpdate();
    this.initCloud();
  }

  // ---------- save na nuvem ----------
  async initCloud() {
    if (this.cloud) return;
    try {
      const config = (await import('../cloud-config.js')).default;
      if (config) this.useCloud(await firebaseBackend(config));
    } catch (err) {
      // sem internet: tenta de novo quando a conexão voltar
      console.warn('save na nuvem indisponível:', err);
      window.addEventListener('online', () => this.initCloud(), { once: true });
    }
  }

  useCloud(backend) {
    this.cloud = new CloudSave({
      backend,
      readLocal: async () => {
        await this.emu?.saveSram(true);
        return this.store.get(`${this.prefix}sram`);
      },
      writeLocal: async (record) => {
        await this.replaceSave(record, await this.store.get(`${this.prefix}sram`));
      },
      meta: {
        get: () => this.store.get(`${this.prefix}cloud`),
        set: (value) => this.store.set(`${this.prefix}cloud`, value),
      },
      onUser: (user) => {
        this.refreshCloud();
        if (user && this.saveAfterLogin) {
          this.saveAfterLogin = false;
          this.saveToCloud();
        } else {
          this.syncCloud();
        }
      },
    });
    this.cloud.start();
    $('cloud-home').hidden = false;
    $('cloud-menu').hidden = false;
    this.refreshCloud();
    setInterval(() => { if (this.emu && !document.hidden) this.syncCloud(); }, 60000);
    window.addEventListener('online', () => this.syncCloud());
  }

  refreshCloud(problem = '') {
    const { user, syncedAt } = this.cloud;
    for (const el of document.querySelectorAll('[data-cloud="in"]')) el.hidden = !user;
    for (const el of document.querySelectorAll('[data-cloud="out"]')) el.hidden = !!user;
    let text = 'Salve dentro do jogo e depois guarde na sua conta Google.';
    if (user) {
      const when = syncedAt ? ` · sincronizado às ${new Date(syncedAt).toLocaleTimeString('pt-BR', { timeStyle: 'short' })}` : '';
      text = problem || `Nuvem: ${user.email}${when}`;
    }
    for (const el of document.querySelectorAll('[data-cloud="status"]')) el.textContent = text;
  }

  /** O botão “Salvar no meu login Google”: entra na conta, se preciso, e envia o save. */
  async saveToCloud() {
    if (!this.cloud.user) {
      this.saveAfterLogin = true; // o fim do login chega por onUser, que então salva
      if (!(await this.cloudLogin())) this.saveAfterLogin = false;
      return;
    }
    const button = document.querySelector('[data-act="cloud-save"]');
    const label = button.querySelector('span');
    const text = label.textContent;
    button.disabled = true;
    label.textContent = 'Salvando…';
    try {
      let result = await this.cloud.sync('save');
      if (result === 'conflict') {
        const question = 'A sua conta Google já tem um save diferente. Substituir pelo save deste aparelho?';
        if (!(await confirmBox(question, 'Substituir'))) return;
        result = await this.cloud.sync('push');
      }
      if (result === 'none') { // aparelho sem save: se a conta tiver um, ele vem para cá
        await this.syncCloud();
        if (!(await this.store.get(`${this.prefix}sram`))) toast('Ainda não há save. Salve primeiro dentro do jogo.', true);
      } else {
        toast('Salvo na sua conta Google!', false, 'Nuvem');
        this.refreshCloud();
      }
    } catch (err) {
      console.warn('salvar na nuvem:', err);
      toast('Não deu para salvar na nuvem agora. O save continua neste aparelho.', true);
    } finally {
      button.disabled = false;
      label.textContent = text;
    }
  }

  /** @param {'auto'|'push'|'pull'} [mode] */
  async syncCloud(mode = 'auto') {
    if (!this.cloud?.user || this.syncing) return;
    this.syncing = true; // trocar o save recarrega a tela inicial, que pediria outra sincronização
    let problem = '';
    try {
      const result = await this.cloud.sync(mode, { playing: !!this.emu });
      if (result === 'downloaded') toast('Save recebido da nuvem.', false, 'Nuvem');
      else if (result === 'uploaded' && mode === 'push') toast('Save enviado para a nuvem.', false, 'Nuvem');
      else if (result === 'none' && mode !== 'auto') toast(mode === 'push' ? 'Ainda não há save neste aparelho.' : 'Ainda não há save na nuvem.', true);
      else if (result === 'conflict') {
        problem = 'O save deste aparelho e o da nuvem estão diferentes. No menu, escolha “Salvar no meu login Google” ou “Baixar da nuvem”.';
        if (!this.conflictWarned) toast(problem, false, 'Nuvem');
        this.conflictWarned = true;
      }
    } catch (err) {
      console.warn('sincronização:', err);
      problem = 'Sem acesso à nuvem agora; o save continua guardado neste aparelho.';
      if (mode !== 'auto') toast(problem, true);
    } finally {
      this.syncing = false;
    }
    this.refreshCloud(problem);
  }

  /** @returns {Promise<boolean>} se o login deu certo */
  async cloudLogin() {
    try {
      await this.cloud.signIn(); // precisa sair direto do toque, senão o navegador bloqueia a janela
      return true;
    } catch (err) {
      console.warn(err);
      const code = err.code ?? '';
      if (/popup-closed|cancelled-popup/.test(code)) return false;
      const why = {
        'auth/configuration-not-found': 'o login ainda não foi ativado no Firebase (Authentication → Começar)',
        'auth/operation-not-allowed': 'ative o provedor Google no Firebase',
        'auth/unauthorized-domain': 'este site ainda não está nos domínios autorizados do Firebase',
        'auth/popup-blocked': 'o navegador bloqueou a janela do Google; permita pop-ups e tente de novo',
      }[code];
      toast(`Não foi possível entrar: ${why ?? (code || err.message)}`, true);
      return false;
    }
  }

  async cloudPull() {
    const question = 'Trocar o save deste aparelho pelo da nuvem? O atual fica guardado como “anterior”.';
    if (await confirmBox(question, 'Baixar')) await this.syncCloud('pull');
  }

  // ---------- atualização ----------
  /** Recarrega com a versão nova sem perder a partida; false = agora não dá. */
  async applyUpdate() {
    // recarregar agora perderia o arquivo que está sendo escolhido ou uma pergunta aberta
    if (this.starting || this.picking || document.querySelector('dialog[open]')) return false;
    let resume = false;
    if (this.emu) {
      if (!document.hidden) {
        if (!this.updateNotice) toast('Baixada! Ela entra quando você sair do jogo por um instante.', false, 'Atualização');
        this.updateNotice = true;
        return false;
      }
      await this.emu.saveAll();
      resume = true;
    }
    sessionStorage.setItem('cardhero.updated', resume ? 'resume' : 'home');
    location.reload();
    return true;
  }

  /** Depois de recarregar por uma atualização: avisa e volta para a partida. */
  async afterUpdate() {
    const updated = sessionStorage.getItem('cardhero.updated');
    if (!updated) return;
    sessionStorage.removeItem('cardhero.updated');
    toast('Jogo atualizado.', false, 'Atualização');
    if (updated === 'resume') await this.play(true);
  }

  async probeDevRom() {
    try {
      const res = await fetch('dev-rom', { method: 'HEAD' });
      if (!res.ok) return;
    } catch {
      return;
    }
    $('btn-dev-rom').hidden = false;
    if (this.params.get('dev') === '1' && !this.rom) this.loadDevRom();
  }

  async loadDevRom() {
    const res = await fetch('dev-rom', { cache: 'no-store' });
    await this.acceptRom(new Uint8Array(await res.arrayBuffer()), 'cardhero.gbc (desenvolvimento)');
  }

  // ---------- telas ----------
  homeError(message) {
    const el = $('home-error');
    el.textContent = message ?? '';
    el.hidden = !message;
  }

  async showHome() {
    document.body.classList.remove('playing');
    $('play').hidden = true;
    $('home').hidden = false;
    $('home-norom').hidden = !!this.rom;
    $('home-rom').hidden = !this.rom;
    this.syncCloud();
    if (!this.rom) return;
    const [sram, auto] = await Promise.all([
      this.store.get(`${this.prefix}sram`),
      this.store.get(`${this.prefix}state:auto`),
    ]);
    // o estado automático só vale se não houver um save mais novo que ele
    const canResume = !!auto && auto.romHash === this.rom.hash && (!sram || auto.savedAt >= sram.savedAt - 2000);
    $('btn-resume').hidden = !canResume;
    $('btn-boot').classList.toggle('primary', !canResume);
    $('btn-boot').textContent = canResume ? 'Ligar o jogo do começo' : 'Jogar';
    const when = sram ? `Último save: ${new Date(sram.savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'Ainda sem save';
    const test = this.modules?.coreKind === 'mock' ? ' · NÚCLEO DE TESTE' : '';
    $('rom-info').textContent = `${this.rom.name} · ${when}${test}`;
    await this.refreshBackup();
  }

  async refreshBackup() {
    this.hasBackup = !!(await this.store.get(`${this.prefix}sram-backup`));
  }

  // ---------- ROM ----------
  async pickRom(file) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      this.homeError('Arquivo grande demais para ser a ROM.');
      return;
    }
    await this.acceptRom(new Uint8Array(await file.arrayBuffer()), file.name);
  }

  async acceptRom(bytes, name) {
    const check = validateRom(bytes);
    if (!check.ok) {
      this.homeError(check.error);
      return;
    }
    this.homeError(null);
    this.rom = { name, bytes, hash: fnv1a(bytes) };
    try {
      await this.store.set('rom', { name, bytes, addedAt: Date.now() });
      requestPersistence();
    } catch (err) {
      console.error(err);
      toast('Não foi possível guardar a ROM; você precisará escolhê-la de novo depois.', true);
    }
    if (check.warning) toast(check.warning, true);
    else toast('ROM carregada e guardada neste aparelho.');
    await this.showHome();
  }

  // ---------- partida ----------
  async play(resume) {
    this.audio.unlock(); // precisa acontecer ainda dentro do toque/clique
    if (this.starting || this.emu || !this.rom) return;
    this.starting = true;
    this.homeError(null);
    try {
      await this.modulesReady;
      this.releaseLock = await acquireTabLock();
      if (!this.releaseLock) {
        this.homeError('O jogo já está aberto em outra aba. Feche-a para não misturar os saves.');
        return;
      }
      $('home').hidden = true;
      $('play').hidden = false;
      document.body.classList.add('playing');
      this.emu = new Emulator({
        modules: this.modules,
        rom: this.rom.bytes,
        screen: $('screen-box'),
        sidebar: this.sidebar,
        store: this.store,
        settings: this.settings,
        audio: this.audio,
        input: this.input,
        notify: toast,
        onStateChange: () => this.refreshPlayUI(),
      });
      this.emu.romHash = this.rom.hash;
      this.input.enabled = true;
      this.layout.apply();
      await this.emu.start({ resume });
      this.layout.apply();
      this.refreshPlayUI();
      this.keepAwake();
      if (document.hidden) this.emu.pause('hidden');
      await this.refreshBackup();
      this.pwa.cacheLoaded();
    } catch (err) {
      console.error(err);
      await this.quit();
      this.homeError(`Não foi possível iniciar o jogo: ${err.message ?? err}`);
    } finally {
      this.starting = false;
    }
  }

  async quit() {
    this.menu.close();
    const emu = this.emu;
    this.emu = null;
    this.input.enabled = false;
    this.input.releaseAll();
    try { await emu?.stop(); } catch (err) { console.error(err); }
    this.sidebar.clear();
    this.releaseLock?.();
    this.releaseLock = null;
    this.wakeLock?.release?.().catch(() => {});
    this.wakeLock = null;
    await this.showHome();
  }

  async keepAwake() {
    try {
      if (this.emu && !document.hidden) this.wakeLock = await navigator.wakeLock?.request('screen');
    } catch { /* economia de bateria etc. */ }
  }

  // ---------- estados e save ----------
  async saveSlot(slot) {
    if (!this.emu) return;
    await this.emu.saveState(slot);
    if (!this.emu.canSave) return toast('Salvamento desligado nesta sessão.', true);
    toast(`Estado salvo no espaço ${slot}.`);
  }

  async loadSlot(slot) {
    if (!this.emu) return false;
    const rec = await this.store.get(`${this.prefix}state:${slot}`);
    if (!rec) { toast(`O espaço ${slot} está vazio.`); return false; }
    if (rec.romHash && rec.romHash !== this.rom.hash) {
      toast('Esse estado foi criado com outra versão da ROM.', true);
      return false;
    }
    const ok = await this.emu.loadState(slot);
    if (ok) {
      toast(`Estado do espaço ${slot} carregado.`);
      await this.refreshBackup();
    }
    return ok;
  }

  /** Instala pelo pedido do navegador ou, se ele não houver, explica o caminho manual. */
  async installApp() {
    if (await this.pwa.install()) return;
    const steps = isIOS()
      ? 'No iPhone ou iPad, abra no Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.'
      : 'No menu do navegador (⋮), toque em “Instalar app” ou “Adicionar à tela inicial”.\n\n'
        + 'Se a opção não aparecer, o app já pode estar instalado: procure o ícone Card Hero.';
    await confirmBox(steps, 'Entendi');
  }

  async exportSave() {
    await this.emu?.saveSram(true);
    const data = this.emu?.canSave ? this.emu.gb.saveRam() : (await this.store.get(`${this.prefix}sram`))?.data;
    if (!data) return toast('Ainda não há save para exportar.');
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `cardhero-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.sav`;
    const file = new File([data], name, { type: 'application/octet-stream' });
    // o Android só compartilha alguns tipos de arquivo: vai como .sav.txt (o conteúdo é o mesmo)
    const shared = new File([data], `${name}.txt`, { type: 'text/plain' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [shared] })) {
      try {
        await navigator.share({ files: [shared], title: name });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    toast(`Save exportado: ${name}`);
  }

  async importSave(file) {
    if (!file || !this.rom) return;
    if (file.size < 0x8000 || file.size > 0x8000 + 512) {
      return toast('Esse arquivo não parece um save do Card Hero (esperado: 32 KB).', true);
    }
    const data = new Uint8Array(await file.arrayBuffer());
    await this.modulesReady;
    try {
      new this.modules.GameBoy(this.rom.bytes.slice(), { sampleRate: this.audio.sampleRate }).loadRam(data.slice());
    } catch (err) {
      console.error(err);
      return toast('O emulador recusou esse arquivo de save.', true);
    }
    const current = await this.store.get(`${this.prefix}sram`);
    if (!(await confirmBox('Importar este save? O save atual será guardado como “anterior”.', 'Importar'))) return;
    await this.replaceSave({ data, savedAt: Date.now() }, current);
    toast('Save importado.');
  }

  async restoreBackup() {
    const backup = await this.store.get(`${this.prefix}sram-backup`);
    if (!backup) return toast('Não há save anterior guardado.');
    const when = new Date(backup.savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    if (!(await confirmBox(`Voltar ao save de ${when}? O jogo será reiniciado.`, 'Voltar'))) return;
    await this.emu?.saveSram(true);
    const current = await this.store.get(`${this.prefix}sram`);
    await this.replaceSave({ data: backup.data, savedAt: Date.now() }, current);
    toast('Save anterior restaurado.');
  }

  /** Troca o save do cartucho, guardando o atual como backup, e reinicia o jogo se preciso. */
  async replaceSave(record, current) {
    const emu = this.emu;
    if (emu) emu.canSave = false; // nada pode sobrescrever durante a troca
    await emu?.writing;
    if (current) await this.store.set(`${this.prefix}sram-backup`, current);
    await this.store.set(`${this.prefix}sram`, record);
    await this.store.del(`${this.prefix}state:auto`);
    if (emu) {
      const backup = current ?? (await this.store.get(`${this.prefix}sram-backup`));
      await emu.createMachine();
      // createMachine grava o save recém-carregado como backup; devolve o anterior
      if (backup) await this.store.set(`${this.prefix}sram-backup`, backup);
      emu.audio.clear();
      emu.createRenderer();
      this.menu.close();
      await this.refreshBackup();
    } else {
      await this.showHome();
    }
    this.menu.refresh();
  }

  async resetGame() {
    if (!this.emu) return;
    if (!(await confirmBox('Reiniciar o jogo? O que não foi salvo dentro do jogo será perdido.', 'Reiniciar'))) return;
    await this.emu.reset();
    this.menu.close();
  }

  // ---------- interface ----------
  togglePause() {
    const emu = this.emu;
    if (!emu) return;
    if (emu.paused) this.resumeGame();
    else emu.pause('user');
  }

  resumeGame() {
    this.audio.unlock();
    this.emu?.unpause('user');
    this.emu?.unpause('hidden');
  }

  cycleSpeed() {
    const i = SPEEDS.indexOf(this.settings.get('speed'));
    this.settings.set('speed', SPEEDS[(i + 1) % SPEEDS.length]);
  }

  toggleFullscreen() {
    const root = document.documentElement;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document);
    } else {
      const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
      if (!request) return toast('Este navegador não oferece tela cheia. Instale o app na tela de início.');
      Promise.resolve(request.call(root)).catch(() => toast('Não foi possível entrar em tela cheia.'));
    }
  }

  action(name) {
    if (name === 'menu') {
      if (this.menu.isOpen) this.menu.close();
      else if (this.emu) this.menu.open();
      return;
    }
    if (!this.emu) return;
    if (name === 'pause') this.togglePause();
    else if (name === 'quickSave') this.saveSlot(1);
    else if (name === 'quickLoad') this.loadSlot(1);
    else if (name === 'fullscreen') this.toggleFullscreen();
    else if (name === 'mute') this.settings.set('sound', !this.settings.get('sound'));
  }

  applyAudioSettings() {
    this.audio.setVolume(this.settings.get('sound') ? this.settings.get('volume') / 100 : 0);
  }

  settingChanged(name) {
    if (name === 'volume' || name === 'sound') this.applyAudioSettings();
    else if (name === 'filter' || name === 'colorCorrection') this.emu?.applyVideoSettings();
    else if (name === 'renderer') this.emu?.createRenderer();
    else if (name === 'icons') this.emu?.applyArt();
    else if (name === 'translation' || name === 'ambient') this.emu?.render();
    else if (['touch', 'padScale', 'padOpacity', 'integerScale', 'fill'].includes(name)) {
      this.touch.reset();
      this.layout.apply();
    }
    this.refreshPlayUI();
  }

  refreshPlayUI() {
    const { settings, emu } = this;
    const speed = `${String(settings.get('speed')).replace('.', ',')}×`;
    $('btn-speed').textContent = speed;
    $('btn-speed').classList.toggle('on', settings.get('speed') !== 1);
    const bind = (name, text) => document.querySelectorAll(`#panel-right [data-bind="${name}"]`).forEach((el) => { el.textContent = text; });
    bind('translation', !this.modules?.Translator ? 'indisponível' : settings.get('translation') ? 'ligada' : 'desligada');
    bind('filter', FILTER_NAMES[settings.get('filter')]);
    bind('mute', settings.get('sound') ? 'ligado' : 'mudo');
    const userPaused = !!emu && (emu.pauses.has('user') || emu.pauses.has('error') || emu.pauses.has('hidden'));
    $('pause-veil').hidden = !userPaused;
    $('btn-pause').classList.toggle('on', userPaused);
    if (emu) {
      const parts = [`${emu.fps.toFixed(1).replace('.', ',')} quadros/s`, this.modules.coreKind === 'real' ? 'emulador' : 'núcleo de teste', `vídeo ${emu.rendererKind}`];
      if (this.input.gamepadName) parts.push('gamepad conectado');
      bind('status', parts.join(' · '));
    }
  }

  renderKeyHelp() {
    const keys = this.settings.get('keys');
    const rows = [
      [['up', 'down', 'left', 'right'].map((b) => keyLabel(keys[b][0] ?? '?')), 'Direcional'],
      ...['a', 'b', 'start', 'select'].map((b) => [keys[b].map(keyLabel), BUTTON_LABELS[b]]),
      [['Espaço'], 'Acelerar (segure)'], [['Esc'], 'Menu'], [['P'], 'Pausa'], [['M'], 'Som'],
    ];
    $('key-help').replaceChildren(...rows.flatMap(([names, what]) => {
      const dt = document.createElement('dt');
      dt.append(...(names.length ? names : ['—']).map((name) => {
        const kbd = document.createElement('kbd');
        kbd.textContent = name;
        return kbd;
      }));
      const dd = document.createElement('dd');
      dd.textContent = what;
      return [dt, dd];
    }));
  }

  bind() {
    const romInput = $('rom-input');
    const saveInput = $('save-input');
    const drop = $('drop');
    drop.tabIndex = 0;
    drop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); romInput.click(); }
    });
    // enquanto um arquivo está sendo escolhido ou lido, a atualização espera
    for (const [input, use] of [[romInput, (f) => this.pickRom(f)], [saveInput, (f) => this.importSave(f)]]) {
      input.addEventListener('click', () => { this.picking = true; });
      input.addEventListener('cancel', () => { this.picking = false; });
      input.addEventListener('change', async () => {
        const file = input.files[0];
        input.value = '';
        try { await use(file); } finally { this.picking = false; }
      });
    }
    window.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    window.addEventListener('dragleave', () => drop.classList.remove('over'));
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      if (!this.emu) this.pickRom(e.dataTransfer?.files?.[0]);
    });

    $('btn-change-rom').onclick = () => romInput.click();
    $('btn-boot').onclick = () => this.play(false);
    $('btn-resume').onclick = () => this.play(true);
    $('btn-home-import').onclick = () => saveInput.click();
    $('btn-home-settings').onclick = () => this.menu.open('video');
    $('btn-dev-rom').onclick = () => this.loadDevRom();
    $('btn-install').onclick = () => this.installApp();

    $('btn-menu').onclick = () => this.menu.open();
    $('btn-pause').onclick = () => this.togglePause();
    $('btn-speed').onclick = () => this.cycleSpeed();
    $('pause-veil').onclick = () => {
      if (this.emu?.pauses.has('error')) this.menu.open();
      else this.resumeGame();
    };
    for (const b of document.querySelectorAll('#play button')) b.addEventListener('click', () => b.blur());

    const acts = {
      'quick-save': () => this.action('quickSave'),
      'quick-load': () => this.action('quickLoad'),
      translation: () => this.settings.set('translation', !this.settings.get('translation')),
      filter: () => {
        const all = Object.keys(FILTER_NAMES);
        this.settings.set('filter', all[(all.indexOf(this.settings.get('filter')) + 1) % all.length]);
      },
      mute: () => this.settings.set('sound', !this.settings.get('sound')),
      fullscreen: () => this.toggleFullscreen(),
      install: () => this.installApp(),
      'cloud-login': () => this.cloudLogin(),
      'cloud-logout': () => this.cloud.signOut(),
      'cloud-save': () => this.saveToCloud(),
      'cloud-pull': () => this.cloudPull(),
      'export-save': () => this.exportSave(),
      'import-save': () => saveInput.click(),
      'restore-backup': () => this.restoreBackup(),
      reset: () => this.resetGame(),
      quit: () => this.quit(),
      'reset-keys': () => this.settings.set('keys', structuredClone(DEFAULT_KEYS)),
    };
    document.addEventListener('click', (e) => {
      const el = e.target.closest?.('[data-act]');
      if (el) acts[el.dataset.act]?.();
    });

    this.input.onAction = (name) => this.action(name);
    this.settings.onChange((name) => {
      this.settingChanged(name);
      if (name === 'keys') this.renderKeyHelp();
    });
    this.renderKeyHelp();

    // áudio: desbloqueia/retoma em qualquer interação (iOS interrompe o contexto às vezes)
    const unlock = () => { if (this.emu && !this.emu.paused) this.audio.unlock(); };
    for (const type of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(type, unlock, { capture: true });

    document.addEventListener('visibilitychange', () => {
      const emu = this.emu;
      if (!emu) return;
      if (document.hidden) {
        this.input.releaseAll();
        emu.pause('hidden');
        emu.saveAll().then(() => this.syncCloud());
      } else {
        this.keepAwake();
        // no celular, espera um toque (o som precisa dele); no computador, segue sozinho
        if (matchMedia('(pointer: coarse)').matches) this.refreshPlayUI();
        else emu.unpause('hidden');
      }
    });
    window.addEventListener('pagehide', () => this.emu?.saveAll());
  }
}

/** Impede duas abas jogando (e gravando save) ao mesmo tempo. */
function acquireTabLock() {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    navigator.locks.request('cardhero-play', { ifAvailable: true }, (lock) => {
      if (!lock) { resolve(null); return undefined; }
      return new Promise((release) => resolve(release));
    }).catch(() => resolve(() => {}));
  });
}

const app = new App();
if (app.params.has('dev') && LOCAL) window.cardhero = app;
app.init().catch((err) => {
  console.error(err);
  app.homeError(`Falha ao abrir: ${err.message ?? err}`);
});

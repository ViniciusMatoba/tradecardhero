/**
 * Núcleo FALSO com a mesma API de web/core/gbc.js (contrato, seção 1), para desenvolver e testar a
 * interface sem o emulador. Mostra um cartão de teste (teclas acesas, cursor movido pelo direcional,
 * bipes em A/B) e, em modo de desenvolvimento, as cenas reais de out/scenes (Select alterna).
 * Também serve de dublê para o renderizador: getVideoState() devolve VRAM/OAM/paletas coerentes.
 */
const CYCLES_PER_FRAME = 70224;
const CLOCK = 4194304;

// Fonte 3x5 (15 bits por glifo, linha a linha)
const GLYPHS = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', ':': '000010000010000',
};
const GLYPH_BASE = 16;
const GLYPH_IDS = Object.keys(GLYPHS);
const tileOf = (ch) => (ch === ' ' ? 0 : GLYPH_BASE + GLYPH_IDS.indexOf(ch));

const rgb555 = (r, g, b) => (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10);
const PALETTES = [
  [[30, 27, 68], [70, 62, 140], [150, 140, 220], [240, 238, 255]], // fundo
  [[60, 52, 120], [70, 62, 140], [150, 140, 220], [255, 255, 255]], // tecla solta
  [[255, 190, 60], [70, 62, 140], [150, 90, 20], [40, 20, 0]],      // tecla apertada
  [[30, 27, 68], [70, 62, 140], [255, 160, 50], [255, 210, 100]],   // título
  [[0, 0, 0], [255, 255, 255], [255, 77, 121], [60, 0, 20]],        // cursor (sprite)
];

function paletteBytes() {
  const out = new Uint8Array(64);
  PALETTES.forEach((pal, p) => pal.forEach(([r, g, b], c) => {
    const v = rgb555(r, g, b);
    out[p * 8 + c * 2] = v & 0xff;
    out[p * 8 + c * 2 + 1] = v >> 8;
  }));
  return out;
}

function setTile(vram, id, pixel) {
  for (let y = 0; y < 8; y++) {
    let lo = 0;
    let hi = 0;
    for (let x = 0; x < 8; x++) {
      const c = pixel(x, y);
      lo |= (c & 1) << (7 - x);
      hi |= (c >> 1) << (7 - x);
    }
    vram[id * 16 + y * 2] = lo;
    vram[id * 16 + y * 2 + 1] = hi;
  }
}

// ---------- leitura das cenas .npz (zip + npy), só em desenvolvimento ----------
async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** @param {ArrayBuffer} buffer @returns {Promise<Record<string, Uint8Array>>} dados crus de cada array */
export async function readNpz(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('npz inválido');
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const out = {};
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const skip = view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
    const local = view.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen)).replace(/\.npy$/, '');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    let data = bytes.subarray(start, start + size);
    if (method === 8) data = await inflate(data);
    const header = data[6] === 1 ? 10 + (data[8] | (data[9] << 8)) : 12 + (data[8] | (data[9] << 8));
    out[name] = data.slice(header);
    pos += 46 + nameLen + skip;
  }
  return out;
}

async function loadImage(url) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 144;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, 160, 144);
  return ctx.getImageData(0, 0, 160, 144).data;
}

async function loadScene(base, stem) {
  const [npz, pixels] = await Promise.all([
    fetch(`${base}${stem}.npz`).then((r) => r.arrayBuffer()).then(readNpz),
    loadImage(`${base}${stem}_real.png`),
  ]);
  const join = (a, b) => {
    const v = new Uint8Array(0x2000);
    v.set(a.subarray(0, 0x1800));
    v.set(b.subarray(0, 0x800), 0x1800);
    return v;
  };
  return {
    pixels,
    video: {
      lcdc: npz.lcdc[0], scx: npz.scx[0], scy: npz.scy[0], wx: npz.wx[0], wy: npz.wy[0],
      vram0: join(npz.vram0, npz.map0), vram1: join(npz.vram1, npz.attr0),
      oam: npz.oam, bgPal: npz.bgp, objPal: npz.obp,
    },
  };
}

export class GameBoy {
  /** Cenas reais carregadas em desenvolvimento (compartilhadas entre instâncias). */
  static scenes = [];

  /** Carrega até `limit` cenas expostas por `serve.mjs --dev-rom`; silencioso se não houver. */
  static async loadScenes(base = 'dev-scenes/', limit = 16) {
    if (GameBoy.scenes.length) return GameBoy.scenes.length;
    try {
      const res = await fetch(`${base}index.json`);
      if (!res.ok) return 0;
      const all = await res.json();
      const step = Math.max(1, Math.floor(all.length / limit));
      // começa no meio do primeiro intervalo: os primeiros quadros do jogo são telas brancas
      const picks = all.filter((_, i) => i % step === step >> 1).slice(0, limit);
      const loaded = await Promise.allSettled(picks.map((stem) => loadScene(base, stem)));
      GameBoy.scenes = loaded.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    } catch { /* sem cenas: usa só o cartão de teste */ }
    return GameBoy.scenes.length;
  }

  constructor(rom, opts = {}) {
    this.rom = rom;
    this.sampleRate = opts.sampleRate ?? 48000;
    this.frameBuffer = new Uint8ClampedArray(160 * 144 * 4);
    this.sram = new Uint8Array(0x8000 + 16);
    this.buttons = 0;
    this.previous = 0;
    this.frame = 0;
    this.cursor = { x: 76, y: 96 };
    this.scene = 0;
    this.showDialog = false;
    this.phase = 0;
    this.carry = 0;
    this.audio = [];
    this.vram0 = new Uint8Array(0x2000);
    this.vram1 = new Uint8Array(0x2000);
    this.oam = new Uint8Array(160);
    this.bgPal = paletteBytes();
    this.objPal = paletteBytes();
    this.buildTiles();
    this.draw();
  }

  buildTiles() {
    setTile(this.vram0, 1, (x, y) => ((x + y) % 8 === 0 ? 1 : 0));                 // trama do fundo
    setTile(this.vram0, 2, (x, y) => (y === 0 || y === 7 ? 2 : 0));                // barra
    setTile(this.vram0, 3, (x, y) => (Math.abs(x - 3.5) + Math.abs(y - 3.5) <= 4 ? 1 : 0)); // cursor
    GLYPH_IDS.forEach((ch) => {
      setTile(this.vram0, tileOf(ch), (x, y) => {
        const gx = Math.floor((x - 1) / 2);
        const gy = y - 1;
        if (x < 1 || x > 6 || gy < 0 || gy > 4) return 0;
        return GLYPHS[ch][gy * 3 + gx] === '1' ? 3 : 0;
      });
    });
  }

  put(col, row, text, palette) {
    const base = 0x1800 + row * 32 + col;
    [...text].forEach((ch, i) => {
      this.vram0[base + i] = tileOf(ch);
      this.vram1[base + i] = palette;
    });
  }

  setButtons(mask) { this.buttons = mask & 0xff; }

  get presses() { return new DataView(this.sram.buffer).getUint32(0, true); }

  runFrame() {
    const pressed = this.buttons & ~this.previous;
    this.previous = this.buttons;
    this.frame++;
    if (this.buttons & 16) this.cursor.x = Math.min(152, this.cursor.x + 2);
    if (this.buttons & 32) this.cursor.x = Math.max(0, this.cursor.x - 2);
    if (this.buttons & 64) this.cursor.y = Math.max(0, this.cursor.y - 2);
    if (this.buttons & 128) this.cursor.y = Math.min(136, this.cursor.y + 2);
    if (pressed & 1) new DataView(this.sram.buffer).setUint32(0, this.presses + 1, true);
    if (pressed & 4) this.scene = (this.scene + 1) % (GameBoy.scenes.length + 1);
    if (pressed & 8) this.showDialog = !this.showDialog;
    this.draw();
    this.synth();
  }

  draw() {
    const scene = GameBoy.scenes[this.scene - 1];
    if (scene) {
      this.frameBuffer.set(scene.pixels);
      return;
    }
    const map = 0x1800;
    for (let row = 0; row < 18; row++) {
      for (let col = 0; col < 20; col++) {
        this.vram0[map + row * 32 + col] = row === 3 || row === 15 ? 2 : 1;
        this.vram1[map + row * 32 + col] = row === 3 || row === 15 ? 3 : 0;
      }
    }
    this.put(5, 1, 'CARD HERO', 3);
    this.put(3, 4, 'NUCLEO DE TESTE', 0);
    this.put(3, 6, `TOQUES A:${String(this.presses % 10000).padStart(4, '0')}`, 0);
    const keys = [
      ['CIMA', 64, 2, 9], ['ESQ', 32, 0, 11], ['DIR', 16, 5, 11], ['BAIXO', 128, 2, 13],
      ['B', 2, 12, 11], ['A', 1, 15, 9], ['SELECT', 4, 2, 16], ['START', 8, 12, 16],
    ];
    for (const [label, bit, col, row] of keys) {
      this.put(col, row, label.length < 3 ? ` ${label} ` : label, this.buttons & bit ? 2 : 1);
    }
    this.oam.fill(0);
    this.oam.set([this.cursor.y + 16, this.cursor.x + 8, 3, 4]);
    this.rasterize();
  }

  /** Desenha o cartão de teste (mapa 0, sem rolagem, um sprite). */
  rasterize() {
    const fb = this.frameBuffer;
    const plot = (x, y, palettes, pal, color) => {
      if (x < 0 || y < 0 || x >= 160 || y >= 144) return;
      const i = pal * 8 + color * 2;
      const v = palettes[i] | (palettes[i + 1] << 8);
      const o = (y * 160 + x) * 4;
      fb[o] = ((v & 31) * 527 + 23) >> 6;
      fb[o + 1] = (((v >> 5) & 31) * 527 + 23) >> 6;
      fb[o + 2] = (((v >> 10) & 31) * 527 + 23) >> 6;
      fb[o + 3] = 255;
    };
    const color = (tile, x, y) => {
      const lo = this.vram0[tile * 16 + y * 2] >> (7 - x);
      const hi = this.vram0[tile * 16 + y * 2 + 1] >> (7 - x);
      return (lo & 1) | ((hi & 1) << 1);
    };
    for (let y = 0; y < 144; y++) {
      for (let x = 0; x < 160; x++) {
        const at = 0x1800 + (y >> 3) * 32 + (x >> 3);
        plot(x, y, this.bgPal, this.vram1[at] & 7, color(this.vram0[at], x & 7, y & 7));
      }
    }
    const [sy, sx, tile, attr] = this.oam;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const c = color(tile, x, y);
        if (c) plot(sx - 8 + x, sy - 16 + y, this.objPal, attr & 7, c);
      }
    }
  }

  synth() {
    this.carry += (this.sampleRate * CYCLES_PER_FRAME) / CLOCK;
    const n = Math.floor(this.carry);
    this.carry -= n;
    const freq = this.buttons & 1 ? 880 : this.buttons & 2 ? 440 : 0;
    const out = new Float32Array(n * 2);
    if (freq) {
      for (let i = 0; i < n; i++) {
        this.phase = (this.phase + freq / this.sampleRate) % 1;
        out[i * 2] = out[i * 2 + 1] = this.phase < 0.5 ? 0.06 : -0.06;
      }
    }
    this.audio.push(out);
    if (this.audio.length > 8) this.audio.shift();
  }

  readAudio() {
    const total = this.audio.reduce((s, a) => s + a.length, 0);
    const out = new Float32Array(total);
    let at = 0;
    for (const a of this.audio) { out.set(a, at); at += a.length; }
    this.audio.length = 0;
    return out;
  }

  getVideoState() {
    const scene = GameBoy.scenes[this.scene - 1];
    if (scene) return scene.video;
    return {
      lcdc: 0x93, scx: 0, scy: 0, wx: 7, wy: 144,
      vram0: this.vram0, vram1: this.vram1, oam: this.oam, bgPal: this.bgPal, objPal: this.objPal,
    };
  }

  /** Só do mock: diálogo de demonstração (Start liga/desliga). */
  demoDialog() {
    if (!this.showDialog) return null;
    return { x: 0, y: 96, w: 160, h: 48, speaker: 'Vovô', text: 'Olá! Esta é uma caixa de diálogo\nde teste, com acentos: ção, é, à.\nAperte Start para esconder.' };
  }

  read(addr) { return this.rom[addr] ?? 0xff; }
  addExecHook() {}

  saveRam() { return this.sram.slice(); }

  loadRam(data) {
    if (data.length < 0x8000) throw new Error('Save pequeno demais');
    this.sram.fill(0);
    this.sram.set(data.subarray(0, this.sram.length));
    this.draw();
  }

  saveState() {
    return { mock: 1, sram: this.sram.slice(), cursor: { ...this.cursor }, scene: this.scene, frame: this.frame, dialog: this.showDialog };
  }

  loadState(s) {
    if (s?.mock !== 1) throw new Error('Estado salvo de outro núcleo');
    this.sram.set(s.sram);
    this.cursor = { ...s.cursor };
    this.scene = s.scene;
    this.frame = s.frame;
    this.showDialog = s.dialog;
    this.draw();
  }
}

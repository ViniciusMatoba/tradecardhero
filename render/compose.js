// Composição da tela do Game Boy Color (160x144) a partir do videoState (docs/CONTRATOS.md, seção 1).
// Módulo puro (sem DOM): roda no navegador e no Node (web/tests/render_compose_test.mjs).

export const GB_W = 160;
export const GB_H = 144;
const N = GB_W * GB_H;

/** Bits do canal A do mapa de informação. */
export const INFO_WINDOW = 1;
export const INFO_FALLBACK = 2;
export const INFO_NO_SPRITES = 4;

/**
 * Converte uma cor BGR555 para um inteiro RGBA (ordem de bytes R,G,B,A na memória, little-endian).
 * Com `correction`, aproxima a tela LCD do GBC (cores menos saturadas, com mistura entre canais).
 * @param {number} v cor de 15 bits
 * @param {boolean} correction
 */
export function rgba555(v, correction) {
  let r = v & 31, g = (v >> 5) & 31, b = (v >> 10) & 31;
  if (correction) {
    const R = (r * 26 + g * 4 + b * 2) >> 2;
    const G = (g * 24 + b * 8) >> 2;
    const B = (r * 6 + g * 4 + b * 22) >> 2;
    r = R; g = G; b = B;
  } else {
    r = (r << 3) | (r >> 2);
    g = (g << 3) | (g >> 2);
    b = (b << 3) | (b >> 2);
  }
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

/**
 * Tabela de 64 cores: 0..31 = fundo (8 paletas x 4), 32..63 = sprites.
 * @param {Uint8Array} bgPal 64 bytes @param {Uint8Array} objPal 64 bytes
 */
export function buildPalette(bgPal, objPal, correction, out = new Uint32Array(64)) {
  for (let i = 0; i < 32; i++) {
    out[i] = rgba555(bgPal[i * 2] | (bgPal[i * 2 + 1] << 8), correction);
    out[32 + i] = rgba555(objPal[i * 2] | (objPal[i * 2 + 1] << 8), correction);
  }
  return out;
}

export class Compositor {
  constructor() {
    /** Quadro 160x144 em RGBA (um inteiro por pixel). */
    this.pixels = new Uint32Array(N);
    /** Os mesmos bytes, para envio a texturas/ImageData. */
    this.bytes = new Uint8Array(this.pixels.buffer);
    /**
     * Por pixel: R = prioridade (40 - índice OAM) do sprite visível (0 = nenhum),
     * G = fundo opaco (cor != 0), B = fundo com prioridade sobre qualquer sprite,
     * A = INFO_WINDOW | INFO_FALLBACK | INFO_NO_SPRITES.
     */
    this.info = new Uint8Array(N * 4);
    this.palette = new Uint32Array(64);
    this.fallbackLines = 0;
    this._full = new Uint8Array(N);      // índice de cor (0..63) da composição completa
    this._bgCol = new Uint8Array(GB_W);  // índice 0..3
    this._bgPal = new Uint8Array(GB_W);
    this._bgPrio = new Uint8Array(GB_W);
    this._win = new Uint8Array(GB_W);
    this._spr = new Int16Array(GB_W);    // sprite completo: (rank<<8)|(behind<<7)|índice de cor
    this._sprBase = new Int16Array(GB_W);
    this._line = new Uint8Array(10);
  }

  /**
   * @param {object} vs videoState. Extensões opcionais: `vs.lineRegs` (Uint8Array 144x5 com
   *   lcdc,scx,scy,wx,wy de cada linha; o núcleo fornece) reproduz scroll/janela por scanline;
   *   `vs.frameBuffer` (RGBA 160x144) substitui, linha a linha, o que ainda assim divergir.
   * @param {object} [opt]
   * @param {boolean} [opt.correction]
   * @param {(bank:number, tile:number, pal:number)=>boolean} [opt.skipSprite] tiles de sprite que serão
   *   desenhados por cima em alta resolução (pacote de arte) e não devem entrar no quadro base.
   */
  compose(vs, opt = {}) {
    const correction = !!opt.correction;
    const skip = opt.skipSprite || null;
    const pal = buildPalette(vs.bgPal, vs.objPal, correction, this.palette);
    const { vram0, vram1, oam } = vs;
    const px = this.pixels, info = this.info, full = this._full;
    const bgCol = this._bgCol, bgPalN = this._bgPal, bgPrio = this._bgPrio, win = this._win;
    const spr = this._spr, sprBase = this._sprBase, sel = this._line;
    this.fallbackLines = 0;

    const white = rgba555(0x7fff, correction);
    if (!(vs.lcdc & 0x80)) { // LCD desligado: tela branca
      px.fill(white);
      full.fill(0);
      info.fill(0);
      return this;
    }

    const regs = vs.lineRegs || null;
    let { lcdc, scx, scy, wx, wy } = vs;
    let winLine = 0;

    for (let y = 0; y < GB_H; y++) {
      if (regs) {
        const r = y * 5;
        lcdc = regs[r]; scx = regs[r + 1]; scy = regs[r + 2]; wx = regs[r + 3]; wy = regs[r + 4];
        if (!(lcdc & 0x80)) {
          px.fill(white, y * GB_W, (y + 1) * GB_W);
          info.fill(0, y * GB_W * 4, (y + 1) * GB_W * 4);
          full.fill(0, y * GB_W, (y + 1) * GB_W);
          continue;
        }
      }
      const master = lcdc & 1; // no CGB: quando 0, o fundo perde a prioridade (mas continua visível)
      const bgMap = lcdc & 0x08 ? 0x1c00 : 0x1800;
      const winMap = lcdc & 0x40 ? 0x1c00 : 0x1800;
      const unsigned = lcdc & 0x10;
      const winX = wx - 7;
      const height = lcdc & 4 ? 16 : 8;
      const lineFlags = lcdc & 2 ? 0 : INFO_NO_SPRITES;

      // --- fundo e janela ---
      const winHere = (lcdc & 0x20) && wx <= 166 && y >= wy;
      const winStart = winHere ? Math.max(0, winX) : GB_W;
      for (let layer = 0; layer < 2; layer++) {
        let x = layer ? winStart : 0;
        const end = layer ? GB_W : winStart;
        if (x >= end) continue;
        const map = layer ? winMap : bgMap;
        const srcY = layer ? winLine : (y + scy) & 255;
        const offX = layer ? -winX : scx;
        const rowBase = map + (srcY >> 3) * 32;
        while (x < end) {
          const srcX = (x + offX) & 255;
          const at = rowBase + (srcX >> 3);
          const id = vram0[at];
          const attr = vram1[at];
          const addr = (unsigned || id > 127 ? id * 16 : 0x1000 + id * 16)
            + (attr & 0x40 ? 7 - (srcY & 7) : srcY & 7) * 2;
          const bank = attr & 8 ? vram1 : vram0;
          const lo = bank[addr], hi = bank[addr + 1];
          for (let col = srcX & 7; col < 8 && x < end; col++, x++) {
            const bit = attr & 0x20 ? col : 7 - col;
            bgCol[x] = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
            bgPalN[x] = attr & 7;
            bgPrio[x] = attr >> 7;
            win[x] = layer;
          }
        }
      }
      if (winHere && winStart < GB_W) winLine++;

      // --- sprites (máx. 10 por linha, prioridade pela ordem na OAM, como no CGB) ---
      spr.fill(0);
      sprBase.fill(0);
      if (lcdc & 2) {
        let count = 0;
        for (let n = 0; n < 40 && count < 10; n++) {
          const top = oam[n * 4] - 16;
          if (y >= top && y < top + height) sel[count++] = n;
        }
        for (let i = 0; i < count; i++) {
          const n = sel[i];
          const x0 = oam[n * 4 + 1] - 8;
          if (x0 <= -8 || x0 >= GB_W) continue;
          const attr = oam[n * 4 + 3];
          let row = y - (oam[n * 4] - 16);
          if (attr & 0x40) row = height - 1 - row;
          let tile = oam[n * 4 + 2];
          if (height === 16) tile = (tile & 0xfe) | (row >> 3);
          const bankN = (attr >> 3) & 1;
          const bank = bankN ? vram1 : vram0;
          const addr = tile * 16 + (row & 7) * 2;
          const lo = bank[addr], hi = bank[addr + 1];
          const skipped = skip ? skip(bankN, tile, attr & 7) : false;
          const code = ((40 - n) << 8) | (attr & 0x80) | (32 + (attr & 7) * 4);
          for (let col = 0; col < 8; col++) {
            const x = x0 + col;
            if (x < 0 || x >= GB_W) continue;
            const bit = attr & 0x20 ? col : 7 - col;
            const c = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
            if (!c) continue;
            if (!spr[x]) spr[x] = code + c;
            if (!skipped && !sprBase[x]) sprBase[x] = code + c;
          }
        }
      }

      // --- mistura ---
      let o = y * GB_W;
      for (let x = 0; x < GB_W; x++, o++) {
        const bc = bgCol[x];
        const bg = bgPalN[x] * 4 + bc;
        const blockAll = master && bc && bgPrio[x];
        const s = spr[x], b = sprBase[x];
        const show = s && !blockAll && !(master && bc && (s & 0x80));
        const showBase = b && !blockAll && !(master && bc && (b & 0x80));
        full[o] = show ? s & 0x7f : bg;
        px[o] = pal[showBase ? b & 0x7f : bg];
        const k = o * 4;
        info[k] = showBase ? b >> 8 : 0;
        info[k + 1] = master && bc ? 255 : 0;
        info[k + 2] = blockAll ? 255 : 0;
        info[k + 3] = lineFlags | (win[x] ? INFO_WINDOW : 0);
      }
    }

    if (vs.frameBuffer) this._fallback(vs, correction);
    return this;
  }

  /**
   * Troca pelo quadro do núcleo as linhas em que a composição diverge (comparação em 5 bits por canal)
   * por dois quadros seguidos. Divergência de um quadro só é o jogo escrevendo na VRAM durante o desenho
   * (texto aparecendo, p.ex.): ali o videoState está apenas um quadro adiantado, e trocar faria a arte HD piscar.
   */
  _fallback(vs, correction) {
    const before = this._differed || (this._differed = new Uint8Array(GB_H));
    const fb = vs.frameBuffer;
    const raw = this._raw || (this._raw = new Uint32Array(64));
    buildPalette(vs.bgPal, vs.objPal, false, raw);
    const full = this._full;
    for (let y = 0; y < GB_H; y++) {
      let differs = false;
      for (let x = 0; x < GB_W; x++) {
        const o = y * GB_W + x, c = raw[full[o]], i = o * 4;
        if (((c ^ (fb[i] | (fb[i + 1] << 8) | (fb[i + 2] << 16))) & 0xf8f8f8) !== 0) { differs = true; break; }
      }
      const again = before[y];
      before[y] = differs ? 1 : 0;
      if (!differs || !again) continue;
      this.fallbackLines++;
      for (let x = 0; x < GB_W; x++) {
        const o = y * GB_W + x, i = o * 4;
        this.pixels[o] = rgba555((fb[i] >> 3) | ((fb[i + 1] >> 3) << 5) | ((fb[i + 2] >> 3) << 10), correction);
        this.info[i] = this.info[i + 1] = this.info[i + 2] = 0;
        this.info[i + 3] = INFO_FALLBACK;
      }
    }
  }
}

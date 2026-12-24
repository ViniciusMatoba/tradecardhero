// PPU CGB por scanline: BG, janela, sprites, atributos, 2 bancos de VRAM, paletas BCPD/OCPD.
// Os instantes sao em "dots" (4,194304 MHz), independentes do double speed.

export const WIDTH = 160;
export const HEIGHT = 144;

const P_OAM = 0;       // modo 2 em andamento -> iniciar modo 3
const P_DRAW = 1;      // modo 3 em andamento -> iniciar modo 0
const P_HBLANK = 2;    // modo 0 -> proxima linha
const P_VBLANK = 3;    // linhas 144..152
const P_LINE153 = 4;   // LY passa a ler 0 poucos dots apos o inicio da linha 153
const P_END = 5;       // fim da linha 153
const P_OFF = 6;       // LCD desligado: so marca quadros de 70224 dots
const P_FIRST = 7;     // primeira linha apos ligar o LCD (sem modo 2)

const LINE = 456;
const FRAME = 70224;

// SPREAD[b] espalha os 8 bits em posicoes pares (pixel 0 = bits 14-15); SPREADR = espelhado
const SPREAD = new Uint16Array(256);
const SPREADR = new Uint16Array(256);
for (let b = 0; b < 256; b++) {
  let v = 0;
  let r = 0;
  for (let i = 0; i < 8; i++) {
    if (b & (1 << i)) { v |= 1 << (2 * i); r |= 1 << (2 * (7 - i)); }
  }
  SPREAD[b] = v;
  SPREADR[b] = r;
}

/** RGB555 -> pixel ABGR (little endian) para o Uint32Array do frameBuffer */
function rgb555(v) {
  const r = v & 31;
  const g = (v >> 5) & 31;
  const b = (v >> 10) & 31;
  return (0xFF000000 | (((b << 3) | (b >> 2)) << 16) | (((g << 3) | (g >> 2)) << 8) | ((r << 3) | (r >> 2))) >>> 0;
}

export class PPU {
  /** @param {import('./bus.js').Bus} bus */
  constructor(bus) {
    this.bus = bus;
    this.vram = new Uint8Array(0x4000); // banco 0 e banco 1
    this.oam = new Uint8Array(160);
    this.bgPal = new Uint8Array(64);
    this.objPal = new Uint8Array(64);
    this.bgColors = new Uint32Array(32);
    this.objColors = new Uint32Array(32);
    this.back = new Uint32Array(WIDTH * HEIGHT);
    this.frameBuffer = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    this.front = new Uint32Array(this.frameBuffer.buffer);
    /** registradores por linha do ultimo quadro: [lcdc, scx, scy, wx, wy] x 144 */
    this.lineRegs = new Uint8Array(HEIGHT * 5);
    this.info = new Uint8Array(WIDTH);    // cor do BG (0..3) | 4 se prioridade do atributo
    this.claimed = new Uint8Array(WIDTH); // pixel ja ocupado por um sprite
    this.spr = new Uint8Array(10);        // sprites (indice OAM) da linha atual
    this.nspr = 0;
    this.reset();
  }

  reset() {
    this.vram.fill(0);
    this.oam.fill(0);
    for (let i = 0; i < 64; i += 2) {
      this.bgPal[i] = 0xFF; this.bgPal[i + 1] = 0x7F;
      this.objPal[i] = 0; this.objPal[i + 1] = 0;
    }
    this.rebuildColors();
    this.lcdc = 0x91; this.stat = 0; this.scy = 0; this.scx = 0; this.ly = 0; this.lyc = 0;
    this.wy = 0; this.wx = 0; this.bgp = 0xFC; this.obp0 = 0xFF; this.obp1 = 0xFF; this.opri = 0;
    this.bcps = 0; this.ocps = 0;
    this.mode = 2; this.line = 0; this.statLine = 0; this.lycFlag = 0;
    this.winLine = 0; this.wyHit = false;
    this.phase = P_OAM; this.lineStart = 0; this.next = 0;
    this.back.fill(0xFFFFFFFF);
    this.front.fill(0xFFFFFFFF);
    this.lineRegs.fill(0);
    this.startLine();
  }

  rebuildColors() {
    for (let i = 0; i < 32; i++) {
      this.bgColors[i] = rgb555(this.bgPal[i * 2] | (this.bgPal[i * 2 + 1] << 8));
      this.objColors[i] = rgb555(this.objPal[i * 2] | (this.objPal[i * 2 + 1] << 8));
    }
  }

  writeBgPal(v) {
    const i = this.bcps & 0x3F;
    this.bgPal[i] = v;
    const j = i & 0x3E;
    this.bgColors[i >> 1] = rgb555(this.bgPal[j] | (this.bgPal[j + 1] << 8));
    if (this.bcps & 0x80) this.bcps = 0x80 | ((i + 1) & 0x3F);
  }

  writeObjPal(v) {
    const i = this.ocps & 0x3F;
    this.objPal[i] = v;
    const j = i & 0x3E;
    this.objColors[i >> 1] = rgb555(this.objPal[j] | (this.objPal[j + 1] << 8));
    if (this.ocps & 0x80) this.ocps = 0x80 | ((i + 1) & 0x3F);
  }

  readStat() {
    return 0x80 | (this.stat & 0x78) | (this.lycFlag << 2) | (this.lcdc & 0x80 ? this.mode : 0);
  }

  writeStat(v) {
    this.stat = v & 0x78;
    if (this.lcdc & 0x80) this.updateStat();
  }

  writeLyc(v) {
    this.lyc = v;
    if (this.lcdc & 0x80) this.compare();
  }

  writeLcdc(v) {
    const was = this.lcdc & 0x80;
    this.lcdc = v;
    if (was && !(v & 0x80)) {
      this.ly = 0; this.line = 0; this.mode = 0; this.statLine = 0;
      this.bus.mapVram();
      this.phase = P_OFF;
      this.next = this.bus.cycles + FRAME;
      this.front.fill(0xFFFFFFFF);
      this.back.fill(0xFFFFFFFF);
      this.bus.reschedule();
    } else if (!was && (v & 0x80)) {
      this.ly = 0; this.line = 0; this.mode = 0; this.winLine = 0; this.wyHit = this.wy === 0;
      this.lineStart = this.bus.cycles;
      this.phase = P_FIRST;
      this.next = this.lineStart + 80;
      this.compare();
      this.bus.reschedule();
    }
  }

  updateStat() {
    const s = this.stat;
    const m = this.mode;
    const line = ((s & 0x40) && this.lycFlag) || ((s & 0x20) && m === 2) ||
      ((s & 0x10) && m === 1) || ((s & 0x08) && m === 0) ? 1 : 0;
    if (line && !this.statLine) this.bus.iflag |= 2;
    this.statLine = line;
  }

  compare() {
    this.lycFlag = this.ly === this.lyc ? 1 : 0;
    this.updateStat();
  }

  startLine() {
    this.ly = this.line;
    this.mode = 2;
    if (this.ly === this.wy) this.wyHit = true;
    this.phase = P_OAM;
    this.next = this.lineStart + 80;
    this.compare();
  }

  /** chamado pelo barramento quando cycles >= next */
  event() {
    switch (this.phase) {
      case P_FIRST:
      case P_OAM: {
        this.mode = 3;
        this.bus.mapVram();
        this.phase = P_DRAW;
        this.next = this.lineStart + 80 + this.scanSprites();
        this.updateStat();
        break;
      }
      case P_DRAW: {
        this.renderLine();
        this.mode = 0;
        this.bus.mapVram();
        this.phase = P_HBLANK;
        this.next = this.lineStart + LINE;
        this.updateStat();
        this.bus.hblank();
        break;
      }
      case P_HBLANK: {
        this.line++;
        this.lineStart += LINE;
        if (this.line === HEIGHT) {
          this.ly = HEIGHT;
          this.mode = 1;
          this.phase = P_VBLANK;
          this.next = this.lineStart + LINE;
          this.front.set(this.back);
          this.bus.iflag |= 1;
          this.bus.frameDone = true;
          this.lycFlag = this.ly === this.lyc ? 1 : 0;
          // a condicao de modo 2 tambem dispara no inicio do VBlank
          if ((this.stat & 0x20) && !this.statLine) this.bus.iflag |= 2;
          this.updateStat();
        } else {
          this.startLine();
        }
        break;
      }
      case P_VBLANK: {
        this.line++;
        this.lineStart += LINE;
        this.ly = this.line;
        if (this.line === 153) {
          this.phase = P_LINE153;
          this.next = this.lineStart + 4;
        } else {
          this.next = this.lineStart + LINE;
        }
        this.compare();
        break;
      }
      case P_LINE153: {
        this.ly = 0;
        this.phase = P_END;
        this.next = this.lineStart + LINE;
        this.compare();
        break;
      }
      case P_END: {
        this.line = 0;
        this.lineStart += LINE;
        this.winLine = 0;
        this.wyHit = false;
        this.startLine();
        break;
      }
      default: { // LCD desligado
        this.next += FRAME;
        this.bus.frameDone = true;
        break;
      }
    }
  }

  /** seleciona os sprites da linha e devolve a duracao do modo 3 em dots */
  scanSprites() {
    const oam = this.oam;
    const h = this.lcdc & 4 ? 16 : 8;
    const ly = this.line + 16;
    const scx = this.scx;
    let n = 0;
    let len = 172 + (scx & 7);
    if ((this.lcdc & 0x20) && this.wyHit && this.wx <= 166) len += 6;
    for (let i = 0; i < 160 && n < 10; i += 4) {
      const y = oam[i];
      if (ly >= y && ly < y + h) {
        this.spr[n++] = i;
        if (this.lcdc & 2) len += 11 - Math.min(5, (oam[i + 1] + scx) & 7);
      }
    }
    this.nspr = n;
    return len > 289 ? 289 : len;
  }

  renderLine() {
    const ly = this.line;
    if (ly >= HEIGHT) return;
    const lcdc = this.lcdc;
    const lr = ly * 5;
    const regs = this.lineRegs;
    regs[lr] = lcdc; regs[lr + 1] = this.scx; regs[lr + 2] = this.scy; regs[lr + 3] = this.wx; regs[lr + 4] = this.wy;

    const row = ly * WIDTH;
    let winStart = WIDTH;
    if ((lcdc & 0x20) && this.wyHit && this.wx <= 166) winStart = this.wx - 7;

    if (winStart > 0) {
      const y = (ly + this.scy) & 0xFF;
      const map = (lcdc & 8 ? 0x1C00 : 0x1800) + ((y >> 3) << 5);
      this.drawTiles(row, -(this.scx & 7), winStart < WIDTH ? winStart : WIDTH, map, this.scx >> 3, y & 7);
    }
    if (winStart < WIDTH) {
      const y = this.winLine++;
      const map = (lcdc & 0x40 ? 0x1C00 : 0x1800) + (((y >> 3) & 31) << 5);
      this.drawTiles(row, winStart, WIDTH, map, 0, y & 7);
    }
    if ((lcdc & 2) && this.nspr) this.drawSprites(row);
  }

  /** desenha tiles de fundo de x0 (pode ser negativo) ate end (exclusivo) */
  drawTiles(row, x0, end, map, col, fineY) {
    const vram = this.vram;
    const out = this.back;
    const info = this.info;
    const colors = this.bgColors;
    const unsigned = this.lcdc & 0x10;
    for (let x = x0; x < end; x += 8, col++) {
      const mi = map + (col & 31);
      const tile = vram[mi];
      const attr = vram[mi + 0x2000];
      let addr = unsigned ? tile << 4 : 0x1000 + (((tile << 24) >> 24) << 4);
      addr += (attr & 0x40 ? 7 - fineY : fineY) << 1;
      if (attr & 8) addr += 0x2000;
      const t = attr & 0x20 ? SPREADR : SPREAD;
      const bits = t[vram[addr]] | (t[vram[addr + 1]] << 1);
      const pal = (attr & 7) << 2;
      const pri = (attr & 0x80) >> 5;
      let i = x < 0 ? -x : 0;
      const stop = end - x < 8 ? end - x : 8;
      for (; i < stop; i++) {
        const c = (bits >> (14 - (i << 1))) & 3;
        out[row + x + i] = colors[pal + c];
        info[x + i] = c | pri;
      }
    }
  }

  drawSprites(row) {
    const oam = this.oam;
    const vram = this.vram;
    const out = this.back;
    const info = this.info;
    const claimed = this.claimed;
    const colors = this.objColors;
    const h = this.lcdc & 4 ? 16 : 8;
    const master = this.lcdc & 1;
    const ly = this.line + 16;
    claimed.fill(0);
    // OPRI=1 (modo DMG): prioridade por X; no CGB, pela ordem na OAM
    if (this.opri & 1) this.sortByX();
    for (let k = 0; k < this.nspr; k++) {
      const i = this.spr[k];
      const sx = oam[i + 1] - 8;
      if (sx <= -8 || sx >= WIDTH) continue;
      const attr = oam[i + 3];
      let ty = ly - oam[i];
      if (attr & 0x40) ty = h - 1 - ty;
      let tile = oam[i + 2];
      if (h === 16) tile &= 0xFE;
      let addr = (tile << 4) + (ty << 1);
      if (attr & 8) addr += 0x2000;
      const t = attr & 0x20 ? SPREADR : SPREAD;
      const bits = t[vram[addr]] | (t[vram[addr + 1]] << 1);
      if (bits === 0) continue;
      const pal = (attr & 7) << 2;
      for (let px = 0; px < 8; px++) {
        const x = sx + px;
        if (x < 0 || x >= WIDTH || claimed[x]) continue;
        const c = (bits >> (14 - (px << 1))) & 3;
        if (c === 0) continue;
        claimed[x] = 1;
        const bg = info[x];
        if (master && (bg & 3) && ((bg & 4) || (attr & 0x80))) continue;
        out[row + x] = colors[pal + c];
      }
    }
  }

  sortByX() {
    const s = this.spr;
    for (let a = 1; a < this.nspr; a++) {
      const v = s[a];
      const x = this.oam[v + 1];
      let b = a - 1;
      while (b >= 0 && this.oam[s[b] + 1] > x) { s[b + 1] = s[b]; b--; }
      s[b + 1] = v;
    }
  }

  save() {
    return {
      vram: this.vram.slice(), oam: this.oam.slice(), bgPal: this.bgPal.slice(), objPal: this.objPal.slice(),
      back: this.back.slice(), front: this.front.slice(), lineRegs: this.lineRegs.slice(), spr: this.spr.slice(),
      r: [this.lcdc, this.stat, this.scy, this.scx, this.ly, this.lyc, this.wy, this.wx, this.bgp, this.obp0,
        this.obp1, this.opri, this.bcps, this.ocps, this.mode, this.line, this.statLine, this.lycFlag,
        this.winLine, this.wyHit ? 1 : 0, this.phase, this.lineStart, this.next, this.nspr],
    };
  }

  load(s) {
    this.vram.set(s.vram); this.oam.set(s.oam); this.bgPal.set(s.bgPal); this.objPal.set(s.objPal);
    this.back.set(s.back); this.front.set(s.front); this.lineRegs.set(s.lineRegs); this.spr.set(s.spr);
    [this.lcdc, this.stat, this.scy, this.scx, this.ly, this.lyc, this.wy, this.wx, this.bgp, this.obp0,
      this.obp1, this.opri, this.bcps, this.ocps, this.mode, this.line, this.statLine, this.lycFlag,
      this.winLine, , this.phase, this.lineStart, this.next, this.nspr] = s.r;
    this.wyHit = !!s.r[19];
    this.rebuildColors();
  }
}

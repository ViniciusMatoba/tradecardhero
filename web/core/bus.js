// Barramento: mapa de memoria, registradores de E/S, timer, serial, joypad, DMA e agenda de eventos.
// O tempo `cycles` e contado em dots (4,194304 MHz); um M-ciclo vale 4 dots (2 em double speed).

const NEVER = Infinity;
const TIMA_PERIOD = [1024, 16, 64, 256]; // em T-ciclos da CPU

export class Bus {
  /**
   * @param {import('./cart.js').Cart} cart
   * @param {import('./ppu.js').PPU|null} ppu (atribuido depois pelo GameBoy)
   * @param {import('./apu.js').APU} apu
   */
  constructor(cart, apu) {
    this.cart = cart;
    this.apu = apu;
    this.ppu = null;
    this.wram = new Uint8Array(0x8000);
    this.hram = new Uint8Array(0x80);
    this.io = new Uint8Array(0x80); // registradores sem tratamento especial

    // paginas de 4 KB para leitura direta (null = caminho lento)
    this.rom4k = [];
    for (let i = 0; i < cart.rom.length; i += 0x1000) this.rom4k.push(cart.rom.subarray(i, i + 0x1000));
    this.wram4k = [];
    for (let i = 0; i < 8; i++) this.wram4k.push(this.wram.subarray(i * 0x1000, (i + 1) * 0x1000));
    this.sram4k = [];
    for (let i = 0; i < 8; i++) this.sram4k.push(cart.sram.subarray(i * 0x1000, (i + 1) * 0x1000));
    this.vram4k = null;
    /** @type {(Uint8Array|null)[]} */
    this.rmap = new Array(16).fill(null);
  }

  /** chamado apos a PPU existir */
  attach(ppu) {
    this.ppu = ppu;
    this.vram4k = [0, 1, 2, 3].map((i) => ppu.vram.subarray(i * 0x1000, (i + 1) * 0x1000));
  }

  reset() {
    this.wram.fill(0);
    this.hram.fill(0);
    this.io.fill(0);
    this.cycles = 0;
    this.mcyc = 4;
    this.double = false;
    this.key1 = 0;
    this.iflag = 0xE1;
    this.ie = 0;
    this.svbk = 1;
    this.vbk = 0;
    this.frameDone = false;
    this.buttons = 0;
    this.p1 = 0x00;
    // timer: contador interno = (cycles - divBase) * (double ? 2 : 1)
    this.divBase = -0x2678;
    this.timLast = 0x2678;
    this.tima = 0; this.tma = 0; this.tac = 0xF8;
    this.timerNext = NEVER;
    this.sb = 0; this.sc = 0x7C; this.serialNext = NEVER;
    this.hdmaSrc = 0; this.hdmaDst = 0; this.hdmaLen = 0x7F; this.hdmaActive = false;
    this.nextEvent = 0;
    this.remap();
  }

  remap() {
    const c = this.cart;
    const m = this.rmap;
    for (let i = 0; i < 4; i++) {
      m[i] = this.rom4k[i];
      m[4 + i] = this.rom4k[c.romBank * 4 + i];
    }
    this.mapVram();
    if (c.ramEnabled && c.ramBank < 4) {
      m[10] = this.sram4k[c.ramBank * 2];
      m[11] = this.sram4k[c.ramBank * 2 + 1];
    } else {
      m[10] = null;
      m[11] = null;
    }
    m[12] = this.wram4k[0];
    m[13] = this.wram4k[this.svbk];
    m[14] = this.wram4k[0];
    m[15] = null;
  }

  /**
   * No modo 3 a PPU ocupa a VRAM e a CPU le $FF. O jogo depende disso: um desenho de sprite com ponteiro
   * para a VRAM termina na primeira entrada porque $FF tem o bit de "ultima" ligado. As escritas NAO sao
   * descartadas: a duracao do modo 3 aqui e aproximada e perderia escritas que o aparelho aceita.
   */
  mapVram() {
    const blocked = this.ppu.mode === 3;
    this.rmap[8] = blocked ? null : this.vram4k[this.vbk * 2];
    this.rmap[9] = blocked ? null : this.vram4k[this.vbk * 2 + 1];
  }

  // ---------- acesso com temporizacao (usado pela CPU) ----------
  tick() {
    if ((this.cycles += this.mcyc) >= this.nextEvent) this.runEvents();
  }

  rd(a) {
    if ((this.cycles += this.mcyc) >= this.nextEvent) this.runEvents();
    const page = this.rmap[a >> 12];
    if (page !== null) return page[a & 0x0FFF];
    return this.readSlow(a);
  }

  wr(a, v) {
    if ((this.cycles += this.mcyc) >= this.nextEvent) this.runEvents();
    this.write(a, v);
  }

  // ---------- eventos ----------
  runEvents() {
    const ppu = this.ppu;
    while (this.cycles >= ppu.next) ppu.event();
    if (this.cycles >= this.timerNext) { this.syncTimer(); this.scheduleTimer(); }
    if (this.cycles >= this.serialNext) this.serialDone();
    this.reschedule();
  }

  reschedule() {
    let n = this.ppu.next;
    if (this.timerNext < n) n = this.timerNext;
    if (this.serialNext < n) n = this.serialNext;
    this.nextEvent = n;
  }

  /** CPU em HALT: salta direto para o proximo evento */
  haltSkip() {
    const d = this.nextEvent - this.cycles;
    const m = this.mcyc;
    this.cycles += d > m ? Math.ceil(d / m) * m : m;
    if (this.cycles >= this.nextEvent) this.runEvents();
  }

  /** subtrai `d` de todos os instantes (mantem os numeros pequenos) */
  rebase(d) {
    this.cycles -= d;
    this.nextEvent -= d;
    this.divBase -= d;
    this.timerNext -= d;
    this.serialNext -= d;
    this.ppu.next -= d;
    this.ppu.lineStart -= d;
    this.apu.time -= d;
  }

  // ---------- timer ----------
  counter() {
    return (this.cycles - this.divBase) * (this.double ? 2 : 1);
  }

  syncTimer() {
    const u = this.counter();
    if (this.tac & 4) {
      const p = TIMA_PERIOD[this.tac & 3];
      let n = Math.floor(u / p) - Math.floor(this.timLast / p);
      while (n-- > 0) this.incTima();
    }
    this.timLast = u;
  }

  incTima() {
    if (this.tima === 0xFF) {
      this.tima = this.tma;
      this.iflag |= 4;
    } else this.tima++;
  }

  scheduleTimer() {
    if (this.tac & 4) {
      const p = TIMA_PERIOD[this.tac & 3];
      const target = (Math.floor(this.timLast / p) + (256 - this.tima)) * p;
      this.timerNext = this.divBase + Math.ceil(target / (this.double ? 2 : 1));
    } else this.timerNext = NEVER;
    this.reschedule();
  }

  /** bit do contador cuja borda de descida incrementa TIMA */
  timerSignal(u, tac) {
    if (!(tac & 4)) return 0;
    const half = TIMA_PERIOD[tac & 3] >> 1;
    return Math.floor(u / half) & 1;
  }

  writeDiv() {
    this.syncTimer();
    if (this.timerSignal(this.timLast, this.tac)) this.incTima();
    this.divBase = this.cycles;
    this.timLast = 0;
    this.scheduleTimer();
  }

  writeTac(v) {
    this.syncTimer();
    const before = this.timerSignal(this.timLast, this.tac);
    this.tac = 0xF8 | (v & 7);
    if (before && !this.timerSignal(this.timLast, this.tac)) this.incTima();
    this.scheduleTimer();
  }

  speedSwitch() {
    if (!(this.key1 & 1)) return false;
    this.syncTimer();
    this.key1 = 0;
    this.double = !this.double;
    this.mcyc = this.double ? 2 : 4;
    this.divBase = this.cycles;
    this.timLast = 0;
    this.cycles += 8200; // pausa da troca de velocidade (~2050 M-ciclos)
    this.scheduleTimer();
    this.runEvents();
    return true;
  }

  // ---------- serial (sem cabo: recebe $FF) ----------
  writeSc(v) {
    this.sc = v | 0x7C;
    if ((v & 0x81) === 0x81) {
      let dots = v & 2 ? 128 : 4096;
      if (this.double) dots >>= 1;
      this.serialNext = this.cycles + dots;
    } else this.serialNext = NEVER;
    this.reschedule();
  }

  serialDone() {
    this.serialNext = NEVER;
    this.sb = 0xFF;
    this.sc &= 0x7F;
    this.iflag |= 8;
  }

  // ---------- joypad ----------
  joypad() {
    let v = 0x0F;
    if (!(this.p1 & 0x10)) v &= ~(this.buttons >> 4);
    if (!(this.p1 & 0x20)) v &= ~this.buttons;
    return 0xC0 | (this.p1 & 0x30) | (v & 0x0F);
  }

  setButtons(mask) {
    const before = this.joypad();
    this.buttons = mask & 0xFF;
    if (before & ~this.joypad() & 0x0F) this.iflag |= 0x10;
  }

  // ---------- DMA ----------
  oamDma(v) {
    const src = (v >= 0xE0 ? v - 0x20 : v) << 8;
    const oam = this.ppu.oam;
    const page = this.rmap[src >> 12];
    for (let i = 0; i < 160; i++) {
      oam[i] = page !== null ? page[(src & 0x0FFF) + i] : this.readSlow(src + i);
    }
  }

  /** copia um bloco de 16 bytes para a VRAM; a CPU fica parada 32 dots */
  hdmaBlock() {
    const vram = this.ppu.vram;
    const bank = this.vbk * 0x2000;
    let s = this.hdmaSrc;
    let d = this.hdmaDst;
    for (let i = 0; i < 16; i++) {
      vram[bank + (d & 0x1FFF)] = this.peek(s);
      s = (s + 1) & 0xFFFF;
      d = (d + 1) & 0x1FFF;
    }
    this.hdmaSrc = s;
    this.hdmaDst = d;
    this.cycles += 32;
  }

  hblank() {
    if (!this.hdmaActive) return;
    this.hdmaBlock();
    if (this.hdmaLen === 0) { this.hdmaActive = false; this.hdmaLen = 0x7F; } else this.hdmaLen--;
  }

  writeHdma5(v) {
    if (this.hdmaActive && !(v & 0x80)) { this.hdmaActive = false; return; }
    this.hdmaLen = v & 0x7F;
    if (v & 0x80) {
      this.hdmaActive = true;
      const ppu = this.ppu;
      if (!(ppu.lcdc & 0x80) || ppu.mode === 0) this.hblank();
    } else {
      this.hdmaActive = false;
      for (let n = this.hdmaLen + 1; n > 0; n--) this.hdmaBlock();
      this.hdmaLen = 0x7F;
    }
    if (this.cycles >= this.nextEvent) this.runEvents();
  }

  // ---------- memoria ----------
  /** leitura sem temporizacao */
  peek(a) {
    const page = this.rmap[a >> 12];
    return page !== null ? page[a & 0x0FFF] : this.readSlow(a);
  }

  readSlow(a) {
    if (a >= 0xFF80) return a === 0xFFFF ? this.ie : this.hram[a - 0xFF80];
    if (a >= 0xFF00) return this.readIO(a);
    if (a >= 0xFEA0) return 0x00;
    if (a >= 0xFE00) return this.ppu.oam[a - 0xFE00];
    if (a >= 0xF000) return this.wram4k[this.svbk][a & 0x0FFF];
    if (a < 0xA000) return 0xFF; // VRAM bloqueada (modo 3)
    return this.cart.readRam(a); // $A000-$BFFF sem pagina direta
  }

  write(a, v) {
    switch (a >> 12) {
      case 0: case 1: case 2: case 3: case 4: case 5: case 6: case 7:
        if (this.cart.writeControl(a, v)) this.remap();
        break;
      case 8: case 9:
        this.ppu.vram[this.vbk * 0x2000 + (a & 0x1FFF)] = v;
        break;
      case 10: case 11:
        this.cart.writeRam(a, v);
        break;
      case 12: case 14:
        this.wram[a & 0x0FFF] = v;
        break;
      case 13:
        this.wram4k[this.svbk][a & 0x0FFF] = v;
        break;
      default:
        if (a >= 0xFF80) {
          if (a === 0xFFFF) this.ie = v;
          else this.hram[a - 0xFF80] = v;
        } else if (a >= 0xFF00) this.writeIO(a, v);
        else if (a >= 0xFEA0) { /* area nao usavel */ }
        else if (a >= 0xFE00) this.ppu.oam[a - 0xFE00] = v;
        else this.wram4k[this.svbk][a & 0x0FFF] = v;
    }
  }

  readIO(a) {
    const r = a & 0x7F;
    if (r >= 0x10 && r < 0x40) {
      this.apu.run(this.cycles);
      return this.apu.read(a);
    }
    const p = this.ppu;
    switch (r) {
      case 0x00: return this.joypad();
      case 0x01: return this.sb;
      case 0x02: return this.sc;
      case 0x04: return Math.floor(this.counter() / 256) & 0xFF;
      case 0x05: this.syncTimer(); return this.tima;
      case 0x06: return this.tma;
      case 0x07: return this.tac;
      case 0x0F: return this.iflag | 0xE0;
      case 0x40: return p.lcdc;
      case 0x41: return p.readStat();
      case 0x42: return p.scy;
      case 0x43: return p.scx;
      case 0x44: return p.ly;
      case 0x45: return p.lyc;
      case 0x46: return this.io[0x46];
      case 0x47: return p.bgp;
      case 0x48: return p.obp0;
      case 0x49: return p.obp1;
      case 0x4A: return p.wy;
      case 0x4B: return p.wx;
      case 0x4D: return 0x7E | (this.double ? 0x80 : 0) | this.key1;
      case 0x4F: return 0xFE | this.vbk;
      case 0x55: return (this.hdmaActive ? 0 : 0x80) | this.hdmaLen;
      case 0x56: return (this.io[0x56] & 0xC1) | 0x3E; // infravermelho: sem sinal
      case 0x68: return p.bcps | 0x40;
      case 0x69: return p.bgPal[p.bcps & 0x3F];
      case 0x6A: return p.ocps | 0x40;
      case 0x6B: return p.objPal[p.ocps & 0x3F];
      case 0x6C: return 0xFE | p.opri;
      case 0x70: return 0xF8 | (this.io[0x70] & 7);
      case 0x72: case 0x73: case 0x74: return this.io[r];
      case 0x75: return 0x8F | this.io[0x75];
      case 0x76: case 0x77: return 0;
      default: return 0xFF;
    }
  }

  writeIO(a, v) {
    const r = a & 0x7F;
    if (r >= 0x10 && r < 0x40) {
      this.apu.run(this.cycles);
      this.apu.write(a, v);
      return;
    }
    const p = this.ppu;
    switch (r) {
      case 0x00: this.p1 = v & 0x30; break;
      case 0x01: this.sb = v; break;
      case 0x02: this.writeSc(v); break;
      case 0x04: this.writeDiv(); break;
      case 0x05: this.syncTimer(); this.tima = v; this.scheduleTimer(); break;
      case 0x06: this.syncTimer(); this.tma = v; this.scheduleTimer(); break;
      case 0x07: this.writeTac(v); break;
      case 0x0F: this.iflag = v | 0xE0; break;
      case 0x40: p.writeLcdc(v); break;
      case 0x41: p.writeStat(v); break;
      case 0x42: p.scy = v; break;
      case 0x43: p.scx = v; break;
      case 0x45: p.writeLyc(v); break;
      case 0x46: this.io[0x46] = v; this.oamDma(v); break;
      case 0x47: p.bgp = v; break;
      case 0x48: p.obp0 = v; break;
      case 0x49: p.obp1 = v; break;
      case 0x4A: p.wy = v; break;
      case 0x4B: p.wx = v; break;
      case 0x4D: this.key1 = v & 1; break;
      case 0x4F: this.vbk = v & 1; this.remap(); break;
      case 0x51: this.hdmaSrc = (this.hdmaSrc & 0x00FF) | (v << 8); break;
      case 0x52: this.hdmaSrc = (this.hdmaSrc & 0xFF00) | (v & 0xF0); break;
      case 0x53: this.hdmaDst = (this.hdmaDst & 0x00FF) | ((v & 0x1F) << 8); break;
      case 0x54: this.hdmaDst = (this.hdmaDst & 0x1F00) | (v & 0xF0); break;
      case 0x55: this.writeHdma5(v); break;
      case 0x56: this.io[0x56] = v; break;
      case 0x68: p.bcps = v & 0xBF; break;
      case 0x69: p.writeBgPal(v); break;
      case 0x6A: p.ocps = v & 0xBF; break;
      case 0x6B: p.writeObjPal(v); break;
      case 0x6C: p.opri = v & 1; break;
      case 0x70: this.io[0x70] = v & 7; this.svbk = (v & 7) || 1; this.remap(); break;
      case 0x72: case 0x73: case 0x74: this.io[r] = v; break;
      case 0x75: this.io[0x75] = v & 0x70; break;
      default: break;
    }
  }

  /** banco atualmente mapeado no endereco (para os hooks) */
  bankOf(a) {
    if (a < 0x4000) return 0;
    if (a < 0x8000) return this.cart.romBank;
    if (a < 0xA000) return this.vbk;
    if (a < 0xC000) return this.cart.ramBank;
    if (a >= 0xD000 && a < 0xE000) return this.svbk;
    return 0;
  }

  save() {
    this.syncTimer();
    return {
      wram: this.wram.slice(), hram: this.hram.slice(), io: this.io.slice(),
      v: [this.cycles, this.double ? 1 : 0, this.key1, this.iflag, this.ie, this.svbk, this.vbk, this.p1,
        this.divBase, this.timLast, this.tima, this.tma, this.tac, this.timerNext, this.sb, this.sc,
        this.serialNext, this.hdmaSrc, this.hdmaDst, this.hdmaLen, this.hdmaActive ? 1 : 0, this.buttons],
    };
  }

  load(s) {
    this.wram.set(s.wram); this.hram.set(s.hram); this.io.set(s.io);
    const v = s.v;
    let d, h;
    [this.cycles, d, this.key1, this.iflag, this.ie, this.svbk, this.vbk, this.p1,
      this.divBase, this.timLast, this.tima, this.tma, this.tac, this.timerNext, this.sb, this.sc,
      this.serialNext, this.hdmaSrc, this.hdmaDst, this.hdmaLen, h] = v;
    // botoes apertados no instante do save (sem isso o proximo setButtons pode criar uma interrupcao a mais)
    if (v.length > 21) this.buttons = v[21];
    this.double = !!d;
    this.mcyc = d ? 2 : 4;
    this.hdmaActive = !!h;
    this.frameDone = false;
  }
}

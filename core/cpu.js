// ARQUIVO GERADO por tools/core_gencpu.py — nao editar a mao.
// CPU SM83. Cada acesso ao barramento avanca 1 M-ciclo (bus.rd / bus.wr / bus.tick).

export class CPU {
  /** @param {import('./bus.js').Bus} bus */
  constructor(bus) {
    this.bus = bus;
    /** 1 nos enderecos com hook de execucao */
    this.hookMap = new Uint8Array(0x10000);
    this.hooks = new Map(); // addr -> [{bank, fn}]
    this.hookRegs = { a: 0, f: 0, b: 0, c: 0, d: 0, e: 0, h: 0, l: 0, sp: 0, pc: 0 };
    this.reset();
  }

  reset() {
    // estado apos o boot ROM do CGB
    this.a = 0x11; this.f = 0x80; this.b = 0; this.c = 0; this.d = 0xFF; this.e = 0x56;
    this.h = 0; this.l = 0x0D; this.sp = 0xFFFE; this.pc = 0x0100;
    this.ime = 0; this.eiDelay = 0; this.halted = false; this.haltBug = false; this.locked = false;
  }

  /** executa uma instrucao (ou atende uma interrupcao, ou avanca o HALT) */
  step() {
    const m = this.bus;
    if (this.halted) {
      if (this.locked || !(m.iflag & m.ie & 0x1F)) { m.haltSkip(); return; }
      this.halted = false;
    }
    if (this.ime) {
      const pending = m.iflag & m.ie & 0x1F;
      if (pending) { this.interrupt(pending); return; }
    }
    if (this.eiDelay) { this.eiDelay = 0; this.ime = 1; }
    if (this.hookMap[this.pc] !== 0) this.runHooks();
    const opcode = m.rd(this.pc);
    if (this.haltBug) this.haltBug = false;
    else this.pc = (this.pc + 1) & 0xFFFF;
    this.exec(opcode);
  }

  interrupt(pending) {
    const m = this.bus;
    this.ime = 0;
    m.tick(); m.tick();
    this.push16(this.pc);
    const bit = pending & -pending;
    m.iflag &= ~bit;
    this.pc = bit === 1 ? 0x40 : bit === 2 ? 0x48 : bit === 4 ? 0x50 : bit === 8 ? 0x58 : 0x60;
    m.tick();
  }

  runHooks() {
    const list = this.hooks.get(this.pc);
    if (!list) return;
    const bank = this.bus.bankOf(this.pc);
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      if (h.bank !== bank) continue;
      const r = this.hookRegs;
      r.a = this.a; r.f = this.f; r.b = this.b; r.c = this.c; r.d = this.d; r.e = this.e;
      r.h = this.h; r.l = this.l; r.sp = this.sp; r.pc = this.pc;
      // 'ret': pula a rotina, como se ela retornasse na hora
      if (h.fn(r) === 'ret') { this.pc = this.pop16(); return; }
    }
  }

  fetch() {
    const v = this.bus.rd(this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    return v;
  }
  fetch16() {
    const lo = this.fetch();
    return lo | (this.fetch() << 8);
  }
  push16(v) {
    const m = this.bus;
    this.sp = (this.sp - 1) & 0xFFFF; m.wr(this.sp, v >> 8);
    this.sp = (this.sp - 1) & 0xFFFF; m.wr(this.sp, v & 0xFF);
  }
  pop16() {
    const m = this.bus;
    const lo = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
    const hi = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
    return lo | (hi << 8);
  }

  jr(cond) {
    const e = this.fetch();
    if (cond) { this.pc = (this.pc + ((e << 24) >> 24)) & 0xFFFF; this.bus.tick(); }
  }

  halt() {
    const m = this.bus;
    if (!this.ime && (m.iflag & m.ie & 0x1F)) this.haltBug = true;
    else this.halted = true;
  }

  stop() {
    this.pc = (this.pc + 1) & 0xFFFF; // STOP tem 2 bytes
    if (!this.bus.speedSwitch()) this.halted = true;
  }

  add(v, c) {
    const a = this.a;
    const r = a + v + c;
    this.f = ((r & 0xFF) ? 0 : 0x80) | (((a & 0xF) + (v & 0xF) + c) > 0xF ? 0x20 : 0) | (r > 0xFF ? 0x10 : 0);
    this.a = r & 0xFF;
  }
  sub(v, c) {
    const a = this.a;
    const r = a - v - c;
    this.f = 0x40 | ((r & 0xFF) ? 0 : 0x80) | (((a & 0xF) - (v & 0xF) - c) < 0 ? 0x20 : 0) | (r < 0 ? 0x10 : 0);
    return r & 0xFF;
  }
  inc8(v) {
    const r = (v + 1) & 0xFF;
    this.f = (this.f & 0x10) | (r ? 0 : 0x80) | ((r & 0xF) === 0 ? 0x20 : 0);
    return r;
  }
  dec8(v) {
    const r = (v - 1) & 0xFF;
    this.f = (this.f & 0x10) | 0x40 | (r ? 0 : 0x80) | ((r & 0xF) === 0xF ? 0x20 : 0);
    return r;
  }
  addHL(v) {
    const hl = (this.h << 8) | this.l;
    const r = hl + v;
    this.f = (this.f & 0x80) | (((hl & 0xFFF) + (v & 0xFFF)) > 0xFFF ? 0x20 : 0) | (r > 0xFFFF ? 0x10 : 0);
    this.h = (r >> 8) & 0xFF; this.l = r & 0xFF;
  }
  spOffset() {
    const e = this.fetch();
    const sp = this.sp;
    this.f = (((sp & 0xF) + (e & 0xF)) > 0xF ? 0x20 : 0) | (((sp & 0xFF) + e) > 0xFF ? 0x10 : 0);
    return (sp + ((e << 24) >> 24)) & 0xFFFF;
  }
  daa() {
    let a = this.a;
    let f = this.f;
    let carry = f & 0x10;
    if (f & 0x40) {
      if (carry) a -= 0x60;
      if (f & 0x20) a -= 0x06;
    } else {
      if (carry || a > 0x99) { a += 0x60; carry = 0x10; }
      if ((f & 0x20) || (a & 0xF) > 9) a += 0x06;
    }
    a &= 0xFF;
    this.a = a;
    this.f = (f & 0x40) | carry | (a ? 0 : 0x80);
  }

  szc(r, c) { this.f = (r ? 0 : 0x80) | (c ? 0x10 : 0); return r; }
  rlc(v) { return this.szc(((v << 1) | (v >> 7)) & 0xFF, v & 0x80); }
  rrc(v) { return this.szc(((v >> 1) | (v << 7)) & 0xFF, v & 1); }
  rl(v) { return this.szc(((v << 1) | ((this.f >> 4) & 1)) & 0xFF, v & 0x80); }
  rr(v) { return this.szc((v >> 1) | ((this.f & 0x10) << 3), v & 1); }
  sla(v) { return this.szc((v << 1) & 0xFF, v & 0x80); }
  sra(v) { return this.szc((v >> 1) | (v & 0x80), v & 1); }
  swap(v) { return this.szc(((v << 4) | (v >> 4)) & 0xFF, 0); }
  srl(v) { return this.szc(v >> 1, v & 1); }

  exec(opcode) {
    const m = this.bus;
    switch (opcode) {
      case 0x00: break; // NOP
      case 0x01: { this.c = this.fetch(); this.b = this.fetch(); break; } // LD BC,nn
      case 0x02: { m.wr(((this.b << 8) | this.c), this.a); break; } // LD (BC),A
      case 0x03: { { const v = (((this.b << 8) | this.c) + 1) & 0xFFFF; this.b = v >> 8; this.c = v & 0xFF; } m.tick(); break; } // INC BC
      case 0x04: { this.b = this.inc8(this.b); break; } // INC b
      case 0x05: { this.b = this.dec8(this.b); break; } // DEC b
      case 0x06: { this.b = this.fetch(); break; } // LD b,n
      case 0x07: { this.a = this.rlc(this.a); this.f &= 0x10; break; } // RLCA
      case 0x08: { const a = this.fetch16(); m.wr(a, this.sp & 0xFF); m.wr((a + 1) & 0xFFFF, this.sp >> 8); break; } // LD (nn),SP
      case 0x09: { this.addHL(((this.b << 8) | this.c)); m.tick(); break; } // ADD HL,BC
      case 0x0A: { this.a = m.rd(((this.b << 8) | this.c)); break; } // LD A,(BC)
      case 0x0B: { { const v = (((this.b << 8) | this.c) - 1) & 0xFFFF; this.b = v >> 8; this.c = v & 0xFF; } m.tick(); break; } // DEC BC
      case 0x0C: { this.c = this.inc8(this.c); break; } // INC c
      case 0x0D: { this.c = this.dec8(this.c); break; } // DEC c
      case 0x0E: { this.c = this.fetch(); break; } // LD c,n
      case 0x0F: { this.a = this.rrc(this.a); this.f &= 0x10; break; } // RRCA
      case 0x10: { this.stop(); break; } // STOP
      case 0x11: { this.e = this.fetch(); this.d = this.fetch(); break; } // LD DE,nn
      case 0x12: { m.wr(((this.d << 8) | this.e), this.a); break; } // LD (DE),A
      case 0x13: { { const v = (((this.d << 8) | this.e) + 1) & 0xFFFF; this.d = v >> 8; this.e = v & 0xFF; } m.tick(); break; } // INC DE
      case 0x14: { this.d = this.inc8(this.d); break; } // INC d
      case 0x15: { this.d = this.dec8(this.d); break; } // DEC d
      case 0x16: { this.d = this.fetch(); break; } // LD d,n
      case 0x17: { this.a = this.rl(this.a); this.f &= 0x10; break; } // RLA
      case 0x18: { this.jr(true); break; } // JR
      case 0x19: { this.addHL(((this.d << 8) | this.e)); m.tick(); break; } // ADD HL,DE
      case 0x1A: { this.a = m.rd(((this.d << 8) | this.e)); break; } // LD A,(DE)
      case 0x1B: { { const v = (((this.d << 8) | this.e) - 1) & 0xFFFF; this.d = v >> 8; this.e = v & 0xFF; } m.tick(); break; } // DEC DE
      case 0x1C: { this.e = this.inc8(this.e); break; } // INC e
      case 0x1D: { this.e = this.dec8(this.e); break; } // DEC e
      case 0x1E: { this.e = this.fetch(); break; } // LD e,n
      case 0x1F: { this.a = this.rr(this.a); this.f &= 0x10; break; } // RRA
      case 0x20: { this.jr(!(this.f & 0x80)); break; } // JR cc
      case 0x21: { this.l = this.fetch(); this.h = this.fetch(); break; } // LD HL,nn
      case 0x22: { const hl = ((this.h << 8) | this.l); m.wr(hl, this.a); const v = (hl + 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; break; } // LD (HL+/-)
      case 0x23: { { const v = (((this.h << 8) | this.l) + 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; } m.tick(); break; } // INC HL
      case 0x24: { this.h = this.inc8(this.h); break; } // INC h
      case 0x25: { this.h = this.dec8(this.h); break; } // DEC h
      case 0x26: { this.h = this.fetch(); break; } // LD h,n
      case 0x27: { this.daa(); break; } // DAA
      case 0x28: { this.jr((this.f & 0x80)); break; } // JR cc
      case 0x29: { this.addHL(((this.h << 8) | this.l)); m.tick(); break; } // ADD HL,HL
      case 0x2A: { const hl = ((this.h << 8) | this.l); this.a = m.rd(hl); const v = (hl + 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; break; } // LD (HL+/-)
      case 0x2B: { { const v = (((this.h << 8) | this.l) - 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; } m.tick(); break; } // DEC HL
      case 0x2C: { this.l = this.inc8(this.l); break; } // INC l
      case 0x2D: { this.l = this.dec8(this.l); break; } // DEC l
      case 0x2E: { this.l = this.fetch(); break; } // LD l,n
      case 0x2F: { this.a ^= 0xFF; this.f |= 0x60; break; } // CPL
      case 0x30: { this.jr(!(this.f & 0x10)); break; } // JR cc
      case 0x31: { this.sp = this.fetch16(); break; } // LD SP,nn
      case 0x32: { const hl = ((this.h << 8) | this.l); m.wr(hl, this.a); const v = (hl - 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; break; } // LD (HL+/-)
      case 0x33: { this.sp = (this.sp + 1) & 0xFFFF; m.tick(); break; } // INC SP
      case 0x34: { m.wr(((this.h << 8) | this.l), this.inc8(m.rd(((this.h << 8) | this.l)))); break; } // INC (hl)
      case 0x35: { m.wr(((this.h << 8) | this.l), this.dec8(m.rd(((this.h << 8) | this.l)))); break; } // DEC (hl)
      case 0x36: { m.wr(((this.h << 8) | this.l), this.fetch()); break; } // LD (hl),n
      case 0x37: { this.f = (this.f & 0x80) | 0x10; break; } // SCF
      case 0x38: { this.jr((this.f & 0x10)); break; } // JR cc
      case 0x39: { this.addHL(this.sp); m.tick(); break; } // ADD HL,SP
      case 0x3A: { const hl = ((this.h << 8) | this.l); this.a = m.rd(hl); const v = (hl - 1) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF; break; } // LD (HL+/-)
      case 0x3B: { this.sp = (this.sp - 1) & 0xFFFF; m.tick(); break; } // DEC SP
      case 0x3C: { this.a = this.inc8(this.a); break; } // INC a
      case 0x3D: { this.a = this.dec8(this.a); break; } // DEC a
      case 0x3E: { this.a = this.fetch(); break; } // LD a,n
      case 0x3F: { this.f = (this.f & 0x90) ^ 0x10; break; } // CCF
      case 0x40: break; // LD b,b
      case 0x41: { this.b = this.c; break; } // LD b,c
      case 0x42: { this.b = this.d; break; } // LD b,d
      case 0x43: { this.b = this.e; break; } // LD b,e
      case 0x44: { this.b = this.h; break; } // LD b,h
      case 0x45: { this.b = this.l; break; } // LD b,l
      case 0x46: { this.b = m.rd(((this.h << 8) | this.l)); break; } // LD b,(hl)
      case 0x47: { this.b = this.a; break; } // LD b,a
      case 0x48: { this.c = this.b; break; } // LD c,b
      case 0x49: break; // LD c,c
      case 0x4A: { this.c = this.d; break; } // LD c,d
      case 0x4B: { this.c = this.e; break; } // LD c,e
      case 0x4C: { this.c = this.h; break; } // LD c,h
      case 0x4D: { this.c = this.l; break; } // LD c,l
      case 0x4E: { this.c = m.rd(((this.h << 8) | this.l)); break; } // LD c,(hl)
      case 0x4F: { this.c = this.a; break; } // LD c,a
      case 0x50: { this.d = this.b; break; } // LD d,b
      case 0x51: { this.d = this.c; break; } // LD d,c
      case 0x52: break; // LD d,d
      case 0x53: { this.d = this.e; break; } // LD d,e
      case 0x54: { this.d = this.h; break; } // LD d,h
      case 0x55: { this.d = this.l; break; } // LD d,l
      case 0x56: { this.d = m.rd(((this.h << 8) | this.l)); break; } // LD d,(hl)
      case 0x57: { this.d = this.a; break; } // LD d,a
      case 0x58: { this.e = this.b; break; } // LD e,b
      case 0x59: { this.e = this.c; break; } // LD e,c
      case 0x5A: { this.e = this.d; break; } // LD e,d
      case 0x5B: break; // LD e,e
      case 0x5C: { this.e = this.h; break; } // LD e,h
      case 0x5D: { this.e = this.l; break; } // LD e,l
      case 0x5E: { this.e = m.rd(((this.h << 8) | this.l)); break; } // LD e,(hl)
      case 0x5F: { this.e = this.a; break; } // LD e,a
      case 0x60: { this.h = this.b; break; } // LD h,b
      case 0x61: { this.h = this.c; break; } // LD h,c
      case 0x62: { this.h = this.d; break; } // LD h,d
      case 0x63: { this.h = this.e; break; } // LD h,e
      case 0x64: break; // LD h,h
      case 0x65: { this.h = this.l; break; } // LD h,l
      case 0x66: { this.h = m.rd(((this.h << 8) | this.l)); break; } // LD h,(hl)
      case 0x67: { this.h = this.a; break; } // LD h,a
      case 0x68: { this.l = this.b; break; } // LD l,b
      case 0x69: { this.l = this.c; break; } // LD l,c
      case 0x6A: { this.l = this.d; break; } // LD l,d
      case 0x6B: { this.l = this.e; break; } // LD l,e
      case 0x6C: { this.l = this.h; break; } // LD l,h
      case 0x6D: break; // LD l,l
      case 0x6E: { this.l = m.rd(((this.h << 8) | this.l)); break; } // LD l,(hl)
      case 0x6F: { this.l = this.a; break; } // LD l,a
      case 0x70: { m.wr(((this.h << 8) | this.l), this.b); break; } // LD (hl),b
      case 0x71: { m.wr(((this.h << 8) | this.l), this.c); break; } // LD (hl),c
      case 0x72: { m.wr(((this.h << 8) | this.l), this.d); break; } // LD (hl),d
      case 0x73: { m.wr(((this.h << 8) | this.l), this.e); break; } // LD (hl),e
      case 0x74: { m.wr(((this.h << 8) | this.l), this.h); break; } // LD (hl),h
      case 0x75: { m.wr(((this.h << 8) | this.l), this.l); break; } // LD (hl),l
      case 0x76: { this.halt(); break; } // HALT
      case 0x77: { m.wr(((this.h << 8) | this.l), this.a); break; } // LD (hl),a
      case 0x78: { this.a = this.b; break; } // LD a,b
      case 0x79: { this.a = this.c; break; } // LD a,c
      case 0x7A: { this.a = this.d; break; } // LD a,d
      case 0x7B: { this.a = this.e; break; } // LD a,e
      case 0x7C: { this.a = this.h; break; } // LD a,h
      case 0x7D: { this.a = this.l; break; } // LD a,l
      case 0x7E: { this.a = m.rd(((this.h << 8) | this.l)); break; } // LD a,(hl)
      case 0x7F: break; // LD a,a
      case 0x80: { this.add(this.b, 0); break; } // ADD b
      case 0x81: { this.add(this.c, 0); break; } // ADD c
      case 0x82: { this.add(this.d, 0); break; } // ADD d
      case 0x83: { this.add(this.e, 0); break; } // ADD e
      case 0x84: { this.add(this.h, 0); break; } // ADD h
      case 0x85: { this.add(this.l, 0); break; } // ADD l
      case 0x86: { this.add(m.rd(((this.h << 8) | this.l)), 0); break; } // ADD (hl)
      case 0x87: { this.add(this.a, 0); break; } // ADD a
      case 0x88: { this.add(this.b, (this.f >> 4) & 1); break; } // ADC b
      case 0x89: { this.add(this.c, (this.f >> 4) & 1); break; } // ADC c
      case 0x8A: { this.add(this.d, (this.f >> 4) & 1); break; } // ADC d
      case 0x8B: { this.add(this.e, (this.f >> 4) & 1); break; } // ADC e
      case 0x8C: { this.add(this.h, (this.f >> 4) & 1); break; } // ADC h
      case 0x8D: { this.add(this.l, (this.f >> 4) & 1); break; } // ADC l
      case 0x8E: { this.add(m.rd(((this.h << 8) | this.l)), (this.f >> 4) & 1); break; } // ADC (hl)
      case 0x8F: { this.add(this.a, (this.f >> 4) & 1); break; } // ADC a
      case 0x90: { this.a = this.sub(this.b, 0); break; } // SUB b
      case 0x91: { this.a = this.sub(this.c, 0); break; } // SUB c
      case 0x92: { this.a = this.sub(this.d, 0); break; } // SUB d
      case 0x93: { this.a = this.sub(this.e, 0); break; } // SUB e
      case 0x94: { this.a = this.sub(this.h, 0); break; } // SUB h
      case 0x95: { this.a = this.sub(this.l, 0); break; } // SUB l
      case 0x96: { this.a = this.sub(m.rd(((this.h << 8) | this.l)), 0); break; } // SUB (hl)
      case 0x97: { this.a = this.sub(this.a, 0); break; } // SUB a
      case 0x98: { this.a = this.sub(this.b, (this.f >> 4) & 1); break; } // SBC b
      case 0x99: { this.a = this.sub(this.c, (this.f >> 4) & 1); break; } // SBC c
      case 0x9A: { this.a = this.sub(this.d, (this.f >> 4) & 1); break; } // SBC d
      case 0x9B: { this.a = this.sub(this.e, (this.f >> 4) & 1); break; } // SBC e
      case 0x9C: { this.a = this.sub(this.h, (this.f >> 4) & 1); break; } // SBC h
      case 0x9D: { this.a = this.sub(this.l, (this.f >> 4) & 1); break; } // SBC l
      case 0x9E: { this.a = this.sub(m.rd(((this.h << 8) | this.l)), (this.f >> 4) & 1); break; } // SBC (hl)
      case 0x9F: { this.a = this.sub(this.a, (this.f >> 4) & 1); break; } // SBC a
      case 0xA0: { this.a &= this.b; this.f = this.a ? 0x20 : 0xA0; break; } // AND b
      case 0xA1: { this.a &= this.c; this.f = this.a ? 0x20 : 0xA0; break; } // AND c
      case 0xA2: { this.a &= this.d; this.f = this.a ? 0x20 : 0xA0; break; } // AND d
      case 0xA3: { this.a &= this.e; this.f = this.a ? 0x20 : 0xA0; break; } // AND e
      case 0xA4: { this.a &= this.h; this.f = this.a ? 0x20 : 0xA0; break; } // AND h
      case 0xA5: { this.a &= this.l; this.f = this.a ? 0x20 : 0xA0; break; } // AND l
      case 0xA6: { this.a &= m.rd(((this.h << 8) | this.l)); this.f = this.a ? 0x20 : 0xA0; break; } // AND (hl)
      case 0xA7: { this.a &= this.a; this.f = this.a ? 0x20 : 0xA0; break; } // AND a
      case 0xA8: { this.a ^= this.b; this.f = this.a ? 0 : 0x80; break; } // XOR b
      case 0xA9: { this.a ^= this.c; this.f = this.a ? 0 : 0x80; break; } // XOR c
      case 0xAA: { this.a ^= this.d; this.f = this.a ? 0 : 0x80; break; } // XOR d
      case 0xAB: { this.a ^= this.e; this.f = this.a ? 0 : 0x80; break; } // XOR e
      case 0xAC: { this.a ^= this.h; this.f = this.a ? 0 : 0x80; break; } // XOR h
      case 0xAD: { this.a ^= this.l; this.f = this.a ? 0 : 0x80; break; } // XOR l
      case 0xAE: { this.a ^= m.rd(((this.h << 8) | this.l)); this.f = this.a ? 0 : 0x80; break; } // XOR (hl)
      case 0xAF: { this.a ^= this.a; this.f = this.a ? 0 : 0x80; break; } // XOR a
      case 0xB0: { this.a |= this.b; this.f = this.a ? 0 : 0x80; break; } // OR b
      case 0xB1: { this.a |= this.c; this.f = this.a ? 0 : 0x80; break; } // OR c
      case 0xB2: { this.a |= this.d; this.f = this.a ? 0 : 0x80; break; } // OR d
      case 0xB3: { this.a |= this.e; this.f = this.a ? 0 : 0x80; break; } // OR e
      case 0xB4: { this.a |= this.h; this.f = this.a ? 0 : 0x80; break; } // OR h
      case 0xB5: { this.a |= this.l; this.f = this.a ? 0 : 0x80; break; } // OR l
      case 0xB6: { this.a |= m.rd(((this.h << 8) | this.l)); this.f = this.a ? 0 : 0x80; break; } // OR (hl)
      case 0xB7: { this.a |= this.a; this.f = this.a ? 0 : 0x80; break; } // OR a
      case 0xB8: { this.sub(this.b, 0); break; } // CP b
      case 0xB9: { this.sub(this.c, 0); break; } // CP c
      case 0xBA: { this.sub(this.d, 0); break; } // CP d
      case 0xBB: { this.sub(this.e, 0); break; } // CP e
      case 0xBC: { this.sub(this.h, 0); break; } // CP h
      case 0xBD: { this.sub(this.l, 0); break; } // CP l
      case 0xBE: { this.sub(m.rd(((this.h << 8) | this.l)), 0); break; } // CP (hl)
      case 0xBF: { this.sub(this.a, 0); break; } // CP a
      case 0xC0: { m.tick(); if (!(this.f & 0x80)) { this.pc = this.pop16(); m.tick(); } break; } // RET cc
      case 0xC1: { this.c = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; this.b = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; break; } // POP bc
      case 0xC2: { const a = this.fetch16(); if (!(this.f & 0x80)) { this.pc = a; m.tick(); } break; } // JP cc
      case 0xC3: { const a = this.fetch16(); this.pc = a; m.tick(); break; } // JP nn
      case 0xC4: { const a = this.fetch16(); if (!(this.f & 0x80)) { m.tick(); this.push16(this.pc); this.pc = a; } break; } // CALL cc
      case 0xC5: { m.tick(); this.push16(((this.b << 8) | this.c)); break; } // PUSH bc
      case 0xC6: { this.add(this.fetch(), 0); break; } // ADD n
      case 0xC7: { m.tick(); this.push16(this.pc); this.pc = 0; break; } // RST 00
      case 0xC8: { m.tick(); if ((this.f & 0x80)) { this.pc = this.pop16(); m.tick(); } break; } // RET cc
      case 0xC9: { this.pc = this.pop16(); m.tick(); break; } // RET
      case 0xCA: { const a = this.fetch16(); if ((this.f & 0x80)) { this.pc = a; m.tick(); } break; } // JP cc
      case 0xCB: { this.execCB(this.fetch()); break; } // prefixo CB
      case 0xCC: { const a = this.fetch16(); if ((this.f & 0x80)) { m.tick(); this.push16(this.pc); this.pc = a; } break; } // CALL cc
      case 0xCD: { const a = this.fetch16(); m.tick(); this.push16(this.pc); this.pc = a; break; } // CALL nn
      case 0xCE: { this.add(this.fetch(), (this.f >> 4) & 1); break; } // ADC n
      case 0xCF: { m.tick(); this.push16(this.pc); this.pc = 8; break; } // RST 08
      case 0xD0: { m.tick(); if (!(this.f & 0x10)) { this.pc = this.pop16(); m.tick(); } break; } // RET cc
      case 0xD1: { this.e = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; this.d = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; break; } // POP de
      case 0xD2: { const a = this.fetch16(); if (!(this.f & 0x10)) { this.pc = a; m.tick(); } break; } // JP cc
      case 0xD3: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xD4: { const a = this.fetch16(); if (!(this.f & 0x10)) { m.tick(); this.push16(this.pc); this.pc = a; } break; } // CALL cc
      case 0xD5: { m.tick(); this.push16(((this.d << 8) | this.e)); break; } // PUSH de
      case 0xD6: { this.a = this.sub(this.fetch(), 0); break; } // SUB n
      case 0xD7: { m.tick(); this.push16(this.pc); this.pc = 16; break; } // RST 10
      case 0xD8: { m.tick(); if ((this.f & 0x10)) { this.pc = this.pop16(); m.tick(); } break; } // RET cc
      case 0xD9: { this.pc = this.pop16(); m.tick(); this.ime = 1; break; } // RETI
      case 0xDA: { const a = this.fetch16(); if ((this.f & 0x10)) { this.pc = a; m.tick(); } break; } // JP cc
      case 0xDB: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xDC: { const a = this.fetch16(); if ((this.f & 0x10)) { m.tick(); this.push16(this.pc); this.pc = a; } break; } // CALL cc
      case 0xDD: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xDE: { this.a = this.sub(this.fetch(), (this.f >> 4) & 1); break; } // SBC n
      case 0xDF: { m.tick(); this.push16(this.pc); this.pc = 24; break; } // RST 18
      case 0xE0: { m.wr(0xFF00 | this.fetch(), this.a); break; } // LDH (n),A
      case 0xE1: { this.l = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; this.h = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; break; } // POP hl
      case 0xE2: { m.wr(0xFF00 | this.c, this.a); break; } // LD (C),A
      case 0xE3: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xE4: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xE5: { m.tick(); this.push16(((this.h << 8) | this.l)); break; } // PUSH hl
      case 0xE6: { this.a &= this.fetch(); this.f = this.a ? 0x20 : 0xA0; break; } // AND n
      case 0xE7: { m.tick(); this.push16(this.pc); this.pc = 32; break; } // RST 20
      case 0xE8: { this.sp = this.spOffset(); m.tick(); m.tick(); break; } // ADD SP,e
      case 0xE9: { this.pc = ((this.h << 8) | this.l); break; } // JP HL
      case 0xEA: { m.wr(this.fetch16(), this.a); break; } // LD (nn),A
      case 0xEB: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xEC: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xED: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xEE: { this.a ^= this.fetch(); this.f = this.a ? 0 : 0x80; break; } // XOR n
      case 0xEF: { m.tick(); this.push16(this.pc); this.pc = 40; break; } // RST 28
      case 0xF0: { this.a = m.rd(0xFF00 | this.fetch()); break; } // LDH A,(n)
      case 0xF1: { const v = this.pop16(); this.a = v >> 8; this.f = v & 0xF0; break; } // POP AF
      case 0xF2: { this.a = m.rd(0xFF00 | this.c); break; } // LD A,(C)
      case 0xF3: { this.ime = 0; this.eiDelay = 0; break; } // DI
      case 0xF4: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xF5: { m.tick(); this.push16((this.a << 8) | this.f); break; } // PUSH AF
      case 0xF6: { this.a |= this.fetch(); this.f = this.a ? 0 : 0x80; break; } // OR n
      case 0xF7: { m.tick(); this.push16(this.pc); this.pc = 48; break; } // RST 30
      case 0xF8: { const v = this.spOffset(); this.h = v >> 8; this.l = v & 0xFF; m.tick(); break; } // LD HL,SP+e
      case 0xF9: { this.sp = ((this.h << 8) | this.l); m.tick(); break; } // LD SP,HL
      case 0xFA: { this.a = m.rd(this.fetch16()); break; } // LD A,(nn)
      case 0xFB: { if (!this.ime) this.eiDelay = 1; break; } // EI
      case 0xFC: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xFD: { this.locked = true; this.halted = true; break; } // ilegal (trava a CPU)
      case 0xFE: { this.sub(this.fetch(), 0); break; } // CP n
      case 0xFF: { m.tick(); this.push16(this.pc); this.pc = 56; break; } // RST 38
    }
  }

  execCB(opcode) {
    const m = this.bus;
    switch (opcode) {
      case 0x00: { this.b = this.rlc(this.b); break; }
      case 0x01: { this.c = this.rlc(this.c); break; }
      case 0x02: { this.d = this.rlc(this.d); break; }
      case 0x03: { this.e = this.rlc(this.e); break; }
      case 0x04: { this.h = this.rlc(this.h); break; }
      case 0x05: { this.l = this.rlc(this.l); break; }
      case 0x06: { m.wr(((this.h << 8) | this.l), this.rlc(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x07: { this.a = this.rlc(this.a); break; }
      case 0x08: { this.b = this.rrc(this.b); break; }
      case 0x09: { this.c = this.rrc(this.c); break; }
      case 0x0A: { this.d = this.rrc(this.d); break; }
      case 0x0B: { this.e = this.rrc(this.e); break; }
      case 0x0C: { this.h = this.rrc(this.h); break; }
      case 0x0D: { this.l = this.rrc(this.l); break; }
      case 0x0E: { m.wr(((this.h << 8) | this.l), this.rrc(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x0F: { this.a = this.rrc(this.a); break; }
      case 0x10: { this.b = this.rl(this.b); break; }
      case 0x11: { this.c = this.rl(this.c); break; }
      case 0x12: { this.d = this.rl(this.d); break; }
      case 0x13: { this.e = this.rl(this.e); break; }
      case 0x14: { this.h = this.rl(this.h); break; }
      case 0x15: { this.l = this.rl(this.l); break; }
      case 0x16: { m.wr(((this.h << 8) | this.l), this.rl(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x17: { this.a = this.rl(this.a); break; }
      case 0x18: { this.b = this.rr(this.b); break; }
      case 0x19: { this.c = this.rr(this.c); break; }
      case 0x1A: { this.d = this.rr(this.d); break; }
      case 0x1B: { this.e = this.rr(this.e); break; }
      case 0x1C: { this.h = this.rr(this.h); break; }
      case 0x1D: { this.l = this.rr(this.l); break; }
      case 0x1E: { m.wr(((this.h << 8) | this.l), this.rr(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x1F: { this.a = this.rr(this.a); break; }
      case 0x20: { this.b = this.sla(this.b); break; }
      case 0x21: { this.c = this.sla(this.c); break; }
      case 0x22: { this.d = this.sla(this.d); break; }
      case 0x23: { this.e = this.sla(this.e); break; }
      case 0x24: { this.h = this.sla(this.h); break; }
      case 0x25: { this.l = this.sla(this.l); break; }
      case 0x26: { m.wr(((this.h << 8) | this.l), this.sla(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x27: { this.a = this.sla(this.a); break; }
      case 0x28: { this.b = this.sra(this.b); break; }
      case 0x29: { this.c = this.sra(this.c); break; }
      case 0x2A: { this.d = this.sra(this.d); break; }
      case 0x2B: { this.e = this.sra(this.e); break; }
      case 0x2C: { this.h = this.sra(this.h); break; }
      case 0x2D: { this.l = this.sra(this.l); break; }
      case 0x2E: { m.wr(((this.h << 8) | this.l), this.sra(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x2F: { this.a = this.sra(this.a); break; }
      case 0x30: { this.b = this.swap(this.b); break; }
      case 0x31: { this.c = this.swap(this.c); break; }
      case 0x32: { this.d = this.swap(this.d); break; }
      case 0x33: { this.e = this.swap(this.e); break; }
      case 0x34: { this.h = this.swap(this.h); break; }
      case 0x35: { this.l = this.swap(this.l); break; }
      case 0x36: { m.wr(((this.h << 8) | this.l), this.swap(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x37: { this.a = this.swap(this.a); break; }
      case 0x38: { this.b = this.srl(this.b); break; }
      case 0x39: { this.c = this.srl(this.c); break; }
      case 0x3A: { this.d = this.srl(this.d); break; }
      case 0x3B: { this.e = this.srl(this.e); break; }
      case 0x3C: { this.h = this.srl(this.h); break; }
      case 0x3D: { this.l = this.srl(this.l); break; }
      case 0x3E: { m.wr(((this.h << 8) | this.l), this.srl(m.rd(((this.h << 8) | this.l)))); break; }
      case 0x3F: { this.a = this.srl(this.a); break; }
      case 0x40: { this.f = (this.f & 0x10) | ((this.b & 1) ? 0x20 : 0xA0); break; }
      case 0x41: { this.f = (this.f & 0x10) | ((this.c & 1) ? 0x20 : 0xA0); break; }
      case 0x42: { this.f = (this.f & 0x10) | ((this.d & 1) ? 0x20 : 0xA0); break; }
      case 0x43: { this.f = (this.f & 0x10) | ((this.e & 1) ? 0x20 : 0xA0); break; }
      case 0x44: { this.f = (this.f & 0x10) | ((this.h & 1) ? 0x20 : 0xA0); break; }
      case 0x45: { this.f = (this.f & 0x10) | ((this.l & 1) ? 0x20 : 0xA0); break; }
      case 0x46: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 1) ? 0x20 : 0xA0); break; }
      case 0x47: { this.f = (this.f & 0x10) | ((this.a & 1) ? 0x20 : 0xA0); break; }
      case 0x48: { this.f = (this.f & 0x10) | ((this.b & 2) ? 0x20 : 0xA0); break; }
      case 0x49: { this.f = (this.f & 0x10) | ((this.c & 2) ? 0x20 : 0xA0); break; }
      case 0x4A: { this.f = (this.f & 0x10) | ((this.d & 2) ? 0x20 : 0xA0); break; }
      case 0x4B: { this.f = (this.f & 0x10) | ((this.e & 2) ? 0x20 : 0xA0); break; }
      case 0x4C: { this.f = (this.f & 0x10) | ((this.h & 2) ? 0x20 : 0xA0); break; }
      case 0x4D: { this.f = (this.f & 0x10) | ((this.l & 2) ? 0x20 : 0xA0); break; }
      case 0x4E: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 2) ? 0x20 : 0xA0); break; }
      case 0x4F: { this.f = (this.f & 0x10) | ((this.a & 2) ? 0x20 : 0xA0); break; }
      case 0x50: { this.f = (this.f & 0x10) | ((this.b & 4) ? 0x20 : 0xA0); break; }
      case 0x51: { this.f = (this.f & 0x10) | ((this.c & 4) ? 0x20 : 0xA0); break; }
      case 0x52: { this.f = (this.f & 0x10) | ((this.d & 4) ? 0x20 : 0xA0); break; }
      case 0x53: { this.f = (this.f & 0x10) | ((this.e & 4) ? 0x20 : 0xA0); break; }
      case 0x54: { this.f = (this.f & 0x10) | ((this.h & 4) ? 0x20 : 0xA0); break; }
      case 0x55: { this.f = (this.f & 0x10) | ((this.l & 4) ? 0x20 : 0xA0); break; }
      case 0x56: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 4) ? 0x20 : 0xA0); break; }
      case 0x57: { this.f = (this.f & 0x10) | ((this.a & 4) ? 0x20 : 0xA0); break; }
      case 0x58: { this.f = (this.f & 0x10) | ((this.b & 8) ? 0x20 : 0xA0); break; }
      case 0x59: { this.f = (this.f & 0x10) | ((this.c & 8) ? 0x20 : 0xA0); break; }
      case 0x5A: { this.f = (this.f & 0x10) | ((this.d & 8) ? 0x20 : 0xA0); break; }
      case 0x5B: { this.f = (this.f & 0x10) | ((this.e & 8) ? 0x20 : 0xA0); break; }
      case 0x5C: { this.f = (this.f & 0x10) | ((this.h & 8) ? 0x20 : 0xA0); break; }
      case 0x5D: { this.f = (this.f & 0x10) | ((this.l & 8) ? 0x20 : 0xA0); break; }
      case 0x5E: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 8) ? 0x20 : 0xA0); break; }
      case 0x5F: { this.f = (this.f & 0x10) | ((this.a & 8) ? 0x20 : 0xA0); break; }
      case 0x60: { this.f = (this.f & 0x10) | ((this.b & 16) ? 0x20 : 0xA0); break; }
      case 0x61: { this.f = (this.f & 0x10) | ((this.c & 16) ? 0x20 : 0xA0); break; }
      case 0x62: { this.f = (this.f & 0x10) | ((this.d & 16) ? 0x20 : 0xA0); break; }
      case 0x63: { this.f = (this.f & 0x10) | ((this.e & 16) ? 0x20 : 0xA0); break; }
      case 0x64: { this.f = (this.f & 0x10) | ((this.h & 16) ? 0x20 : 0xA0); break; }
      case 0x65: { this.f = (this.f & 0x10) | ((this.l & 16) ? 0x20 : 0xA0); break; }
      case 0x66: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 16) ? 0x20 : 0xA0); break; }
      case 0x67: { this.f = (this.f & 0x10) | ((this.a & 16) ? 0x20 : 0xA0); break; }
      case 0x68: { this.f = (this.f & 0x10) | ((this.b & 32) ? 0x20 : 0xA0); break; }
      case 0x69: { this.f = (this.f & 0x10) | ((this.c & 32) ? 0x20 : 0xA0); break; }
      case 0x6A: { this.f = (this.f & 0x10) | ((this.d & 32) ? 0x20 : 0xA0); break; }
      case 0x6B: { this.f = (this.f & 0x10) | ((this.e & 32) ? 0x20 : 0xA0); break; }
      case 0x6C: { this.f = (this.f & 0x10) | ((this.h & 32) ? 0x20 : 0xA0); break; }
      case 0x6D: { this.f = (this.f & 0x10) | ((this.l & 32) ? 0x20 : 0xA0); break; }
      case 0x6E: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 32) ? 0x20 : 0xA0); break; }
      case 0x6F: { this.f = (this.f & 0x10) | ((this.a & 32) ? 0x20 : 0xA0); break; }
      case 0x70: { this.f = (this.f & 0x10) | ((this.b & 64) ? 0x20 : 0xA0); break; }
      case 0x71: { this.f = (this.f & 0x10) | ((this.c & 64) ? 0x20 : 0xA0); break; }
      case 0x72: { this.f = (this.f & 0x10) | ((this.d & 64) ? 0x20 : 0xA0); break; }
      case 0x73: { this.f = (this.f & 0x10) | ((this.e & 64) ? 0x20 : 0xA0); break; }
      case 0x74: { this.f = (this.f & 0x10) | ((this.h & 64) ? 0x20 : 0xA0); break; }
      case 0x75: { this.f = (this.f & 0x10) | ((this.l & 64) ? 0x20 : 0xA0); break; }
      case 0x76: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 64) ? 0x20 : 0xA0); break; }
      case 0x77: { this.f = (this.f & 0x10) | ((this.a & 64) ? 0x20 : 0xA0); break; }
      case 0x78: { this.f = (this.f & 0x10) | ((this.b & 128) ? 0x20 : 0xA0); break; }
      case 0x79: { this.f = (this.f & 0x10) | ((this.c & 128) ? 0x20 : 0xA0); break; }
      case 0x7A: { this.f = (this.f & 0x10) | ((this.d & 128) ? 0x20 : 0xA0); break; }
      case 0x7B: { this.f = (this.f & 0x10) | ((this.e & 128) ? 0x20 : 0xA0); break; }
      case 0x7C: { this.f = (this.f & 0x10) | ((this.h & 128) ? 0x20 : 0xA0); break; }
      case 0x7D: { this.f = (this.f & 0x10) | ((this.l & 128) ? 0x20 : 0xA0); break; }
      case 0x7E: { this.f = (this.f & 0x10) | ((m.rd(((this.h << 8) | this.l)) & 128) ? 0x20 : 0xA0); break; }
      case 0x7F: { this.f = (this.f & 0x10) | ((this.a & 128) ? 0x20 : 0xA0); break; }
      case 0x80: { this.b = this.b & 254; break; }
      case 0x81: { this.c = this.c & 254; break; }
      case 0x82: { this.d = this.d & 254; break; }
      case 0x83: { this.e = this.e & 254; break; }
      case 0x84: { this.h = this.h & 254; break; }
      case 0x85: { this.l = this.l & 254; break; }
      case 0x86: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 254); break; }
      case 0x87: { this.a = this.a & 254; break; }
      case 0x88: { this.b = this.b & 253; break; }
      case 0x89: { this.c = this.c & 253; break; }
      case 0x8A: { this.d = this.d & 253; break; }
      case 0x8B: { this.e = this.e & 253; break; }
      case 0x8C: { this.h = this.h & 253; break; }
      case 0x8D: { this.l = this.l & 253; break; }
      case 0x8E: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 253); break; }
      case 0x8F: { this.a = this.a & 253; break; }
      case 0x90: { this.b = this.b & 251; break; }
      case 0x91: { this.c = this.c & 251; break; }
      case 0x92: { this.d = this.d & 251; break; }
      case 0x93: { this.e = this.e & 251; break; }
      case 0x94: { this.h = this.h & 251; break; }
      case 0x95: { this.l = this.l & 251; break; }
      case 0x96: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 251); break; }
      case 0x97: { this.a = this.a & 251; break; }
      case 0x98: { this.b = this.b & 247; break; }
      case 0x99: { this.c = this.c & 247; break; }
      case 0x9A: { this.d = this.d & 247; break; }
      case 0x9B: { this.e = this.e & 247; break; }
      case 0x9C: { this.h = this.h & 247; break; }
      case 0x9D: { this.l = this.l & 247; break; }
      case 0x9E: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 247); break; }
      case 0x9F: { this.a = this.a & 247; break; }
      case 0xA0: { this.b = this.b & 239; break; }
      case 0xA1: { this.c = this.c & 239; break; }
      case 0xA2: { this.d = this.d & 239; break; }
      case 0xA3: { this.e = this.e & 239; break; }
      case 0xA4: { this.h = this.h & 239; break; }
      case 0xA5: { this.l = this.l & 239; break; }
      case 0xA6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 239); break; }
      case 0xA7: { this.a = this.a & 239; break; }
      case 0xA8: { this.b = this.b & 223; break; }
      case 0xA9: { this.c = this.c & 223; break; }
      case 0xAA: { this.d = this.d & 223; break; }
      case 0xAB: { this.e = this.e & 223; break; }
      case 0xAC: { this.h = this.h & 223; break; }
      case 0xAD: { this.l = this.l & 223; break; }
      case 0xAE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 223); break; }
      case 0xAF: { this.a = this.a & 223; break; }
      case 0xB0: { this.b = this.b & 191; break; }
      case 0xB1: { this.c = this.c & 191; break; }
      case 0xB2: { this.d = this.d & 191; break; }
      case 0xB3: { this.e = this.e & 191; break; }
      case 0xB4: { this.h = this.h & 191; break; }
      case 0xB5: { this.l = this.l & 191; break; }
      case 0xB6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 191); break; }
      case 0xB7: { this.a = this.a & 191; break; }
      case 0xB8: { this.b = this.b & 127; break; }
      case 0xB9: { this.c = this.c & 127; break; }
      case 0xBA: { this.d = this.d & 127; break; }
      case 0xBB: { this.e = this.e & 127; break; }
      case 0xBC: { this.h = this.h & 127; break; }
      case 0xBD: { this.l = this.l & 127; break; }
      case 0xBE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) & 127); break; }
      case 0xBF: { this.a = this.a & 127; break; }
      case 0xC0: { this.b = this.b | 1; break; }
      case 0xC1: { this.c = this.c | 1; break; }
      case 0xC2: { this.d = this.d | 1; break; }
      case 0xC3: { this.e = this.e | 1; break; }
      case 0xC4: { this.h = this.h | 1; break; }
      case 0xC5: { this.l = this.l | 1; break; }
      case 0xC6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 1); break; }
      case 0xC7: { this.a = this.a | 1; break; }
      case 0xC8: { this.b = this.b | 2; break; }
      case 0xC9: { this.c = this.c | 2; break; }
      case 0xCA: { this.d = this.d | 2; break; }
      case 0xCB: { this.e = this.e | 2; break; }
      case 0xCC: { this.h = this.h | 2; break; }
      case 0xCD: { this.l = this.l | 2; break; }
      case 0xCE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 2); break; }
      case 0xCF: { this.a = this.a | 2; break; }
      case 0xD0: { this.b = this.b | 4; break; }
      case 0xD1: { this.c = this.c | 4; break; }
      case 0xD2: { this.d = this.d | 4; break; }
      case 0xD3: { this.e = this.e | 4; break; }
      case 0xD4: { this.h = this.h | 4; break; }
      case 0xD5: { this.l = this.l | 4; break; }
      case 0xD6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 4); break; }
      case 0xD7: { this.a = this.a | 4; break; }
      case 0xD8: { this.b = this.b | 8; break; }
      case 0xD9: { this.c = this.c | 8; break; }
      case 0xDA: { this.d = this.d | 8; break; }
      case 0xDB: { this.e = this.e | 8; break; }
      case 0xDC: { this.h = this.h | 8; break; }
      case 0xDD: { this.l = this.l | 8; break; }
      case 0xDE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 8); break; }
      case 0xDF: { this.a = this.a | 8; break; }
      case 0xE0: { this.b = this.b | 16; break; }
      case 0xE1: { this.c = this.c | 16; break; }
      case 0xE2: { this.d = this.d | 16; break; }
      case 0xE3: { this.e = this.e | 16; break; }
      case 0xE4: { this.h = this.h | 16; break; }
      case 0xE5: { this.l = this.l | 16; break; }
      case 0xE6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 16); break; }
      case 0xE7: { this.a = this.a | 16; break; }
      case 0xE8: { this.b = this.b | 32; break; }
      case 0xE9: { this.c = this.c | 32; break; }
      case 0xEA: { this.d = this.d | 32; break; }
      case 0xEB: { this.e = this.e | 32; break; }
      case 0xEC: { this.h = this.h | 32; break; }
      case 0xED: { this.l = this.l | 32; break; }
      case 0xEE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 32); break; }
      case 0xEF: { this.a = this.a | 32; break; }
      case 0xF0: { this.b = this.b | 64; break; }
      case 0xF1: { this.c = this.c | 64; break; }
      case 0xF2: { this.d = this.d | 64; break; }
      case 0xF3: { this.e = this.e | 64; break; }
      case 0xF4: { this.h = this.h | 64; break; }
      case 0xF5: { this.l = this.l | 64; break; }
      case 0xF6: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 64); break; }
      case 0xF7: { this.a = this.a | 64; break; }
      case 0xF8: { this.b = this.b | 128; break; }
      case 0xF9: { this.c = this.c | 128; break; }
      case 0xFA: { this.d = this.d | 128; break; }
      case 0xFB: { this.e = this.e | 128; break; }
      case 0xFC: { this.h = this.h | 128; break; }
      case 0xFD: { this.l = this.l | 128; break; }
      case 0xFE: { m.wr(((this.h << 8) | this.l), m.rd(((this.h << 8) | this.l)) | 128); break; }
      case 0xFF: { this.a = this.a | 128; break; }
    }
  }
}

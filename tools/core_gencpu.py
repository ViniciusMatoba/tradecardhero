"""Gera web/core/cpu.js (SM83) com um switch totalmente expandido.

Uso:  python tools/core_gencpu.py
Edite ESTE arquivo, nao o cpu.js gerado.

Temporizacao: cada acesso a memoria (bus.rd / bus.wr) avanca 1 M-ciclo; ciclos internos usam bus.tick().
"""
import os

R = ['b', 'c', 'd', 'e', 'h', 'l', '(hl)', 'a']
HL = '((this.h << 8) | this.l)'
NZ = ['!(this.f & 0x80)', '(this.f & 0x80)', '!(this.f & 0x10)', '(this.f & 0x10)']


def get(r):
    return f'm.rd({HL})' if r == '(hl)' else f'this.{r}'


def put(r, v):
    return f'm.wr({HL}, {v});' if r == '(hl)' else f'this.{r} = {v};'


def pair(p):
    hi, lo = p
    return f'((this.{hi} << 8) | this.{lo})'


def set_pair(p, expr):
    hi, lo = p
    return f'{{ const v = {expr}; this.{hi} = v >> 8; this.{lo} = v & 0xFF; }}'


PAIRS = [('b', 'c'), ('d', 'e'), ('h', 'l'), 'sp']
ops = {}


def op(n, code, cmt=''):
    assert n not in ops, hex(n)
    ops[n] = (code, cmt)


op(0x00, '', 'NOP')

# 16 bits
for i, p in enumerate(PAIRS):
    base = i << 4
    if p == 'sp':
        op(base | 0x01, 'this.sp = this.fetch16();', 'LD SP,nn')
        op(base | 0x03, 'this.sp = (this.sp + 1) & 0xFFFF; m.tick();', 'INC SP')
        op(base | 0x0B, 'this.sp = (this.sp - 1) & 0xFFFF; m.tick();', 'DEC SP')
        op(base | 0x09, 'this.addHL(this.sp); m.tick();', 'ADD HL,SP')
    else:
        hi, lo = p
        nm = (hi + lo).upper()
        op(base | 0x01, f'this.{lo} = this.fetch(); this.{hi} = this.fetch();', f'LD {nm},nn')
        op(base | 0x03, set_pair(p, f'({pair(p)} + 1) & 0xFFFF') + ' m.tick();', f'INC {nm}')
        op(base | 0x0B, set_pair(p, f'({pair(p)} - 1) & 0xFFFF') + ' m.tick();', f'DEC {nm}')
        op(base | 0x09, f'this.addHL({pair(p)}); m.tick();', f'ADD HL,{nm}')

# LD (rr),A / LD A,(rr)
op(0x02, f'm.wr({pair(PAIRS[0])}, this.a);', 'LD (BC),A')
op(0x12, f'm.wr({pair(PAIRS[1])}, this.a);', 'LD (DE),A')
op(0x0A, f'this.a = m.rd({pair(PAIRS[0])});', 'LD A,(BC)')
op(0x1A, f'this.a = m.rd({pair(PAIRS[1])});', 'LD A,(DE)')
for n, d, store in ((0x22, '+ 1', True), (0x32, '- 1', True), (0x2A, '+ 1', False), (0x3A, '- 1', False)):
    body = f'const hl = {HL}; ' + ('m.wr(hl, this.a); ' if store else 'this.a = m.rd(hl); ')
    body += f'const v = (hl {d}) & 0xFFFF; this.h = v >> 8; this.l = v & 0xFF;'
    op(n, body, 'LD (HL+/-)')

# INC / DEC / LD r,n
for i, r in enumerate(R):
    op(0x04 | (i << 3), put(r, f'this.inc8({get(r)})'), f'INC {r}')
    op(0x05 | (i << 3), put(r, f'this.dec8({get(r)})'), f'DEC {r}')
    op(0x06 | (i << 3), put(r, 'this.fetch()'), f'LD {r},n')

op(0x07, 'this.a = this.rlc(this.a); this.f &= 0x10;', 'RLCA')
op(0x0F, 'this.a = this.rrc(this.a); this.f &= 0x10;', 'RRCA')
op(0x17, 'this.a = this.rl(this.a); this.f &= 0x10;', 'RLA')
op(0x1F, 'this.a = this.rr(this.a); this.f &= 0x10;', 'RRA')
op(0x08, 'const a = this.fetch16(); m.wr(a, this.sp & 0xFF); m.wr((a + 1) & 0xFFFF, this.sp >> 8);', 'LD (nn),SP')
op(0x10, 'this.stop();', 'STOP')
op(0x18, 'this.jr(true);', 'JR')
for i in range(4):
    op(0x20 | (i << 3), f'this.jr({NZ[i]});', 'JR cc')
op(0x27, 'this.daa();', 'DAA')
op(0x2F, 'this.a ^= 0xFF; this.f |= 0x60;', 'CPL')
op(0x37, 'this.f = (this.f & 0x80) | 0x10;', 'SCF')
op(0x3F, 'this.f = (this.f & 0x90) ^ 0x10;', 'CCF')

# LD r,r'
for d in range(8):
    for s in range(8):
        n = 0x40 | (d << 3) | s
        if n == 0x76:
            op(n, 'this.halt();', 'HALT')
            continue
        op(n, '' if d == s else put(R[d], get(R[s])), f'LD {R[d]},{R[s]}')

# ALU
ALU = [('add', '0'), ('adc', 'c'), ('sub', '0'), ('sbc', 'c'), ('and', None), ('xor', None), ('or', None), ('cp', None)]


def alu(i, v):
    name = ALU[i][0]
    if name == 'add':
        return f'this.add({v}, 0);'
    if name == 'adc':
        return f'this.add({v}, (this.f >> 4) & 1);'
    if name == 'sub':
        return f'this.a = this.sub({v}, 0);'
    if name == 'sbc':
        return f'this.a = this.sub({v}, (this.f >> 4) & 1);'
    if name == 'and':
        return f'this.a &= {v}; this.f = this.a ? 0x20 : 0xA0;'
    if name == 'xor':
        return f'this.a ^= {v}; this.f = this.a ? 0 : 0x80;'
    if name == 'or':
        return f'this.a |= {v}; this.f = this.a ? 0 : 0x80;'
    return f'this.sub({v}, 0);'


for i in range(8):
    for s in range(8):
        op(0x80 | (i << 3) | s, alu(i, get(R[s])), f'{ALU[i][0].upper()} {R[s]}')
    op(0xC6 | (i << 3), alu(i, 'this.fetch()'), f'{ALU[i][0].upper()} n')

# fluxo
for i in range(4):
    op(0xC0 | (i << 3), f'm.tick(); if ({NZ[i]}) {{ this.pc = this.pop16(); m.tick(); }}', 'RET cc')
    op(0xC2 | (i << 3), f'const a = this.fetch16(); if ({NZ[i]}) {{ this.pc = a; m.tick(); }}', 'JP cc')
    op(0xC4 | (i << 3), f'const a = this.fetch16(); if ({NZ[i]}) {{ m.tick(); this.push16(this.pc); this.pc = a; }}', 'CALL cc')
for i, p in enumerate([('b', 'c'), ('d', 'e'), ('h', 'l')]):
    hi, lo = p
    op(0xC1 | (i << 4), f'this.{lo} = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF; this.{hi} = m.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;', f'POP {hi}{lo}')
    op(0xC5 | (i << 4), f'm.tick(); this.push16({pair(p)});', f'PUSH {hi}{lo}')
op(0xF1, 'const v = this.pop16(); this.a = v >> 8; this.f = v & 0xF0;', 'POP AF')
op(0xF5, 'm.tick(); this.push16((this.a << 8) | this.f);', 'PUSH AF')
for i in range(8):
    op(0xC7 | (i << 3), f'm.tick(); this.push16(this.pc); this.pc = {i * 8};', f'RST {i * 8:02X}')
op(0xC3, 'const a = this.fetch16(); this.pc = a; m.tick();', 'JP nn')
op(0xC9, 'this.pc = this.pop16(); m.tick();', 'RET')
op(0xD9, 'this.pc = this.pop16(); m.tick(); this.ime = 1;', 'RETI')
op(0xCD, 'const a = this.fetch16(); m.tick(); this.push16(this.pc); this.pc = a;', 'CALL nn')
op(0xCB, 'this.execCB(this.fetch());', 'prefixo CB')
op(0xE0, 'm.wr(0xFF00 | this.fetch(), this.a);', 'LDH (n),A')
op(0xF0, 'this.a = m.rd(0xFF00 | this.fetch());', 'LDH A,(n)')
op(0xE2, 'm.wr(0xFF00 | this.c, this.a);', 'LD (C),A')
op(0xF2, 'this.a = m.rd(0xFF00 | this.c);', 'LD A,(C)')
op(0xEA, 'm.wr(this.fetch16(), this.a);', 'LD (nn),A')
op(0xFA, 'this.a = m.rd(this.fetch16());', 'LD A,(nn)')
op(0xE8, 'this.sp = this.spOffset(); m.tick(); m.tick();', 'ADD SP,e')
op(0xF8, 'const v = this.spOffset(); this.h = v >> 8; this.l = v & 0xFF; m.tick();', 'LD HL,SP+e')
op(0xE9, f'this.pc = {HL};', 'JP HL')
op(0xF9, f'this.sp = {HL}; m.tick();', 'LD SP,HL')
op(0xF3, 'this.ime = 0; this.eiDelay = 0;', 'DI')
op(0xFB, 'if (!this.ime) this.eiDelay = 1;', 'EI')

ILLEGAL = [0xD3, 0xDB, 0xDD, 0xE3, 0xE4, 0xEB, 0xEC, 0xED, 0xF4, 0xFC, 0xFD]
for n in ILLEGAL:
    op(n, 'this.locked = true; this.halted = true;', 'ilegal (trava a CPU)')
assert len(ops) == 256, len(ops)

# CB
cb = []
ROT = ['rlc', 'rrc', 'rl', 'rr', 'sla', 'sra', 'swap', 'srl']
for n in range(256):
    r = R[n & 7]
    g = n >> 6
    b = (n >> 3) & 7
    if g == 0:
        code = put(r, f'this.{ROT[b]}({get(r)})')
    elif g == 1:
        code = f'this.f = (this.f & 0x10) | (({get(r)} & {1 << b}) ? 0x20 : 0xA0);'
    elif g == 2:
        code = put(r, f'{get(r)} & {0xFF ^ (1 << b)}')
    else:
        code = put(r, f'{get(r)} | {1 << b}')
    cb.append(code)


def cases(table):
    out = []
    for n in sorted(table):
        code, cmt = table[n]
        c = f' // {cmt}' if cmt else ''
        if code:
            out.append(f'      case 0x{n:02X}: {{ {code} break; }}{c}')
        else:
            out.append(f'      case 0x{n:02X}: break;{c}')
    return '\n'.join(out)


HEADER = '''// ARQUIVO GERADO por tools/core_gencpu.py — nao editar a mao.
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
      h.fn(r);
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
'''

src = HEADER
src += '''
  exec(opcode) {
    const m = this.bus;
    switch (opcode) {
''' + cases(ops) + '''
    }
  }

  execCB(opcode) {
    const m = this.bus;
    switch (opcode) {
''' + cases({n: (c, '') for n, c in enumerate(cb)}) + '''
    }
  }
}
'''

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'core', 'cpu.js')
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, 'w', encoding='utf-8', newline='\n') as fh:
    fh.write(src)
print('ok', os.path.normpath(out), len(src), 'bytes')

"""Desassemblador textual SM83 (descida recursiva). Uso: python -I decomp_dis.py <rom> <banco> [saida.txt]
Banco 0 = janela $0000-$3FFF; banco N>0 = janela $4000-$7FFF. Seeds: todos os alvos de CALL/JP vistos + vetores.
"""
import sys

R8 = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A']
RP = ['BC', 'DE', 'HL', 'SP']
RP2 = ['BC', 'DE', 'HL', 'AF']
CC = ['NZ', 'Z', 'NC', 'C']
ALU = ['ADD A,', 'ADC A,', 'SUB ', 'SBC A,', 'AND ', 'XOR ', 'OR ', 'CP ']
ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SWAP', 'SRL']


def decode(rom, off, pc):
    """-> (texto, tamanho, tipo, alvo). tipo: None, 'jp','call','jr','ret','jphl','rst','rst20'"""
    op = rom[off]
    n1 = rom[off + 1] if off + 1 < len(rom) else 0
    n2 = rom[off + 2] if off + 2 < len(rom) else 0
    nn = n1 | n2 << 8
    if 0x40 <= op <= 0x7F:
        if op == 0x76:
            return 'HALT', 1, None, None
        return f'LD {R8[(op >> 3) & 7]},{R8[op & 7]}', 1, None, None
    if 0x80 <= op <= 0xBF:
        return f'{ALU[(op >> 3) & 7]}{R8[op & 7]}', 1, None, None
    if op < 0x40:
        r = op >> 4
        lo = op & 15
        if op == 0x00: return 'NOP', 1, None, None
        if op == 0x08: return f'LD (${nn:04X}),SP', 3, None, None
        if op == 0x10: return 'STOP', 2, None, None
        if op in (0x18, 0x20, 0x28, 0x30, 0x38):
            rel = n1 - 256 if n1 > 127 else n1
            t = (pc + 2 + rel) & 0xFFFF
            c = '' if op == 0x18 else CC[(op - 0x20) >> 3] + ','
            return f'JR {c}${t:04X}', 2, 'jr', t
        if lo == 1: return f'LD {RP[r]},${nn:04X}', 3, None, None
        if lo == 2: return ['LD (BC),A', 'LD (DE),A', 'LD (HL+),A', 'LD (HL-),A'][r], 1, None, None
        if lo == 3: return f'INC {RP[r]}', 1, None, None
        if lo == 4: return f'INC {R8[2 * r]}', 1, None, None
        if lo == 5: return f'DEC {R8[2 * r]}', 1, None, None
        if lo == 6: return f'LD {R8[2 * r]},${n1:02X}', 2, None, None
        if lo == 7: return ['RLCA', 'RLA', 'DAA', 'SCF'][r], 1, None, None
        if lo == 9: return f'ADD HL,{RP[r]}', 1, None, None
        if lo == 0xA: return ['LD A,(BC)', 'LD A,(DE)', 'LD A,(HL+)', 'LD A,(HL-)'][r], 1, None, None
        if lo == 0xB: return f'DEC {RP[r]}', 1, None, None
        if lo == 0xC: return f'INC {R8[2 * r + 1]}', 1, None, None
        if lo == 0xD: return f'DEC {R8[2 * r + 1]}', 1, None, None
        if lo == 0xE: return f'LD {R8[2 * r + 1]},${n1:02X}', 2, None, None
        if lo == 0xF: return ['RRCA', 'RRA', 'CPL', 'CCF'][r], 1, None, None
        return f'DB ${op:02X}', 1, None, None
    # C0-FF
    if op in (0xC0, 0xC8, 0xD0, 0xD8): return f'RET {CC[(op - 0xC0) >> 3]}', 1, 'retcc', None
    if op == 0xC9: return 'RET', 1, 'ret', None
    if op == 0xD9: return 'RETI', 1, 'ret', None
    if op in (0xC1, 0xD1, 0xE1, 0xF1): return f'POP {RP2[(op >> 4) - 12]}', 1, None, None
    if op in (0xC5, 0xD5, 0xE5, 0xF5): return f'PUSH {RP2[(op >> 4) - 12]}', 1, None, None
    if op in (0xC2, 0xCA, 0xD2, 0xDA): return f'JP {CC[(op - 0xC0) >> 3]},${nn:04X}', 3, 'jpcc', nn
    if op == 0xC3: return f'JP ${nn:04X}', 3, 'jp', nn
    if op in (0xC4, 0xCC, 0xD4, 0xDC): return f'CALL {CC[(op - 0xC0) >> 3]},${nn:04X}', 3, 'callcc', nn
    if op == 0xCD: return f'CALL ${nn:04X}', 3, 'call', nn
    if op in (0xC6, 0xCE, 0xD6, 0xDE, 0xE6, 0xEE, 0xF6, 0xFE):
        return f'{ALU[(op >> 3) & 7]}${n1:02X}', 2, None, None
    if op & 7 == 7:
        t = op & 0x38
        return f'RST ${t:02X}', 1, ('rst20' if t == 0x20 else 'rst'), t
    if op == 0xCB:
        x = n1
        r = R8[x & 7]
        if x < 0x40: return f'{ROT[x >> 3]} {r}', 2, None, None
        return f"{['BIT', 'RES', 'SET'][(x >> 6) - 1]} {(x >> 3) & 7},{r}", 2, None, None
    if op == 0xE0: return f'LDH ($FF{n1:02X}),A', 2, None, None
    if op == 0xF0: return f'LDH A,($FF{n1:02X})', 2, None, None
    if op == 0xE2: return 'LD (C),A', 1, None, None
    if op == 0xF2: return 'LD A,(C)', 1, None, None
    if op == 0xE8: return f'ADD SP,{n1 - 256 if n1 > 127 else n1}', 2, None, None
    if op == 0xE9: return 'JP HL', 1, 'jphl', None
    if op == 0xEA: return f'LD (${nn:04X}),A', 3, None, None
    if op == 0xF8: return f'LD HL,SP+{n1 - 256 if n1 > 127 else n1}', 2, None, None
    if op == 0xF9: return 'LD SP,HL', 1, None, None
    if op == 0xFA: return f'LD A,(${nn:04X})', 3, None, None
    if op == 0xF3: return 'DI', 1, None, None
    if op == 0xFB: return 'EI', 1, None, None
    return f'DB ${op:02X}', 1, 'bad', None


def disasm(rom, bank, seeds):
    base = 0 if bank == 0 else 0x4000
    boff = bank * 0x4000
    ins = {}
    stack = list(seeds)
    while stack:
        a = stack.pop()
        while base <= a < base + 0x4000:
            if a in ins:
                break
            txt, n, kind, tgt = decode(rom, boff + a - base, a)
            ins[a] = (txt, n, kind, tgt, rom[boff + a - base:boff + a - base + n])
            if kind == 'bad':
                break
            nxt = a + n
            if kind in ('jp', 'jpcc', 'call', 'callcc', 'jr') and tgt is not None and base <= tgt < base + 0x4000:
                stack.append(tgt)
            if kind == 'rst' and tgt >= 0 and base == 0 and tgt not in (0x20,):
                stack.append(tgt)
            if kind in ('jp', 'jr') and txt.split()[0] in ('JP', 'JR') and ',' not in txt:
                break
            if kind in ('ret', 'jphl', 'rst20'):
                break
            a = nxt
    return ins


if __name__ == '__main__':
    rom = open(sys.argv[1], 'rb').read()
    bank = int(sys.argv[2], 16)
    seeds = [0x0000, 0x0040, 0x0048, 0x0050, 0x0058, 0x0060, 0x0100, 0x0150] if bank == 0 else [0x4000]
    ins = disasm(rom, bank, seeds)
    # callers por alvo
    callers = {}
    for a, (txt, n, kind, tgt, raw) in ins.items():
        if kind in ('call', 'callcc'):
            callers.setdefault(tgt, []).append(a)
    out = open(sys.argv[3], 'w') if len(sys.argv) > 3 else sys.stdout
    prev_end = None
    for a in sorted(ins):
        txt, n, kind, tgt, raw = ins[a]
        if prev_end is not None and a != prev_end:
            out.write('\n')
        if a in callers:
            out.write(f'\n; ---- rotina ${a:04X} (chamada {len(callers[a])}x)\n')
        out.write(f'{a:04X}  {raw.hex(" "):9s} {txt}\n')
        prev_end = a + n
    if out is not sys.stdout:
        out.close()
    top = sorted(callers.items(), key=lambda kv: -len(kv[1]))[:25]
    print('mais chamadas:', ' '.join(f'{t:04X}x{len(c)}' for t, c in top))
    print('instrucoes:', len(ins))

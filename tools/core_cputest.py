"""Teste diferencial da CPU: gera uma ROM que executa todas as instrucoes com valores variados e
grava registradores/memoria na SRAM; roda no PyBoy e salva a ROM e o resultado.

Uso: python tools/core_cputest.py <pasta_saida>   (chamado por web/tests/core_cpudiff.mjs)
"""
import io, os, random, sys

from pyboy import PyBoy

out_dir = sys.argv[1]
os.makedirs(out_dir, exist_ok=True)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rnd = random.Random(1234)

MEM = 0xC800   # byte usado por operandos de memoria
STK = 0xC880   # pilha dos testes
PER_BANK = 300     # testes por banco de codigo
BANKS = 5          # banco de codigo b+1 grava na SRAM b%4, a partir de (b//4)*$1000
REC = 12

SKIP = {0x10, 0x76, 0xD3, 0xDB, 0xDD, 0xE3, 0xE4, 0xEB, 0xEC, 0xED, 0xF4, 0xFC, 0xFD, 0xCB,
        0xC9, 0xD9, 0xC3, 0xCD, 0xC7, 0xCF, 0xD7, 0xDF, 0xE7, 0xEF, 0xF7, 0xFF}


def w(v):
    return [v & 255, v >> 8]


def val8():
    return rnd.choice([0, 1, 0x0F, 0x10, 0x7F, 0x80, 0xF0, 0xFF, rnd.randrange(256), rnd.randrange(256), rnd.randrange(256)])


def val16():
    return val8() | (val8() << 8)


def block(op, cb, res, addr):
    """codigo de um teste; `addr` = endereco onde o bloco comeca (para saltos absolutos)"""
    c = []
    mem = val8()
    c += [0x3E, mem, 0xEA] + w(MEM)                       # ld a,mem; ld (MEM),a
    c += [0x31] + w(STK)                                  # ld sp,STK
    c += [0x21] + w(val16()) + [0xE5]                     # valor no topo da pilha (para POP)
    af = (val8() << 8) | (rnd.randrange(16) << 4)
    bc, de, hl = val16(), val16(), val16()
    instr = [0xCB, op] if cb else [op]
    uses_hl = (cb and (op & 7) == 6) or (not cb and (
        op in (0x22, 0x32, 0x2A, 0x3A, 0x34, 0x35, 0x36) or (0x40 <= op < 0xC0 and ((op & 7) == 6 or 0x70 <= op < 0x78))))
    if uses_hl:
        hl = MEM
    if not cb:
        if op in (0x02, 0x0A):
            bc = MEM
        if op in (0x12, 0x1A):
            de = MEM
        if op in (0xE2, 0xF2):
            bc = (bc & 0xFF00) | rnd.randrange(0x90, 0xF0)
    post = []
    c += [0x21] + w(af) + [0xE5, 0xF1]                    # ld hl,af; push hl; pop af
    c += [0x01] + w(bc) + [0x11] + w(de) + [0x21] + w(hl)
    if not cb:
        n = [val8()]
        if op in (0x01, 0x11, 0x21, 0x31):
            instr += w(val16())
        elif op in (0x08, 0xEA, 0xFA):
            instr += w(MEM)
        elif op in (0xE0, 0xF0):
            instr += [rnd.randrange(0x90, 0xF0)]
        elif op & 0xC7 == 0x06 or op & 0xC7 == 0xC6 or op in (0xE8, 0xF8):
            instr += n
        elif op == 0x18 or op & 0xE7 == 0x20:             # JR [cc],+1 (pula INC E)
            instr += [0x01]
            post = [0x1C]
        elif op & 0xE7 == 0xC2:                           # JP cc (pula INC E)
            target = addr + len(c) + 3 + 1
            instr += w(target)
            post = [0x1C]
        elif op & 0xE7 == 0xC4:                           # CALL cc,sub
            instr += w(0x3FF0)                            # sub: inc d; ret
        elif op & 0xE7 == 0xC0:                           # RET cc dentro de uma subrotina
            instr = []
            post = [0xCD] + w(0x3FE0 + ((op >> 3) & 3) * 4)
        elif op == 0xE9:                                  # JP HL
            target = addr + len(c) + 3 + 1 + 1
            c += [0x21] + w(target)
            post = [0x1C]
    c += instr + post
    c += [0x08] + w(res + 8)                              # ld (res+8),sp
    c += [0x31] + w(res + 8) + [0xF5, 0xC5, 0xD5, 0xE5]   # push af,bc,de,hl
    c += [0xFA] + w(MEM) + [0xEA] + w(res + 10)
    c += [0xFA] + w(MEM + 1) + [0xEA] + w(res + 11)
    return c


ops = [(o, False) for o in range(256) if o not in SKIP] + [(o, True) for o in range(256)]
tests = ops * 3
rnd.shuffle(tests)
assert len(tests) <= PER_BANK * BANKS

rom = bytearray([0]) * 0x20000
logo = open(os.path.join(ROOT, 'rom', 'cardhero.gbc'), 'rb').read()[0x104:0x134]
rom[0x100:0x104] = bytes([0x00, 0xC3, 0x50, 0x01])
rom[0x104:0x134] = logo
rom[0x143] = 0x80
rom[0x147] = 0x13
rom[0x148] = 0x02
rom[0x149] = 0x03
chk = 0
for i in range(0x134, 0x14D):
    chk = (chk - rom[i] - 1) & 255
rom[0x14D] = chk

# rotinas fixas no banco 0
rom[0x3FF0:0x3FF2] = bytes([0x14, 0xC9])                  # inc d; ret
for i, retcc in enumerate((0xC0, 0xC8, 0xD0, 0xD8)):
    rom[0x3FE0 + i * 4:0x3FE0 + i * 4 + 3] = bytes([retcc, 0x1C, 0xC9])  # ret cc; inc e; ret

main = [0xF3, 0x31, 0xF0, 0xDF, 0x3E, 0x0A, 0xEA, 0x00, 0x00, 0xAF, 0xE0, 0xFF]
for b in range(BANKS):
    main += [0x3E, b % 4, 0xEA, 0x00, 0x40, 0x3E, b + 1, 0xEA, 0x00, 0x20, 0x31, 0xF0, 0xDF, 0xCD, 0x00, 0x40]
main += [0x3E, 0x5A, 0xEA, 0x00, 0xC0, 0x18, 0xFE]
rom[0x150:0x150 + len(main)] = bytes(main)

names = []
offsets = []
for b in range(BANKS):
    code = [0x08] + w(0xC100)                             # guarda SP de retorno em C100
    for i, (op, cb) in enumerate(tests[b * PER_BANK:(b + 1) * PER_BANK]):
        code += block(op, cb, 0xA000 + (b // 4) * 0x1000 + i * REC, 0x4000 + len(code))
        offsets.append((b % 4) * 0x2000 + (b // 4) * 0x1000 + i * REC)
        names.append(('CB %02X' if cb else '%02X') % op)
    code += [0xFA, 0x00, 0xC1, 0x6F, 0xFA, 0x01, 0xC1, 0x67, 0xF9, 0xC9]  # sp = (C100); ret
    assert len(code) <= 0x4000, len(code)
    rom[(b + 1) * 0x4000:(b + 1) * 0x4000 + len(code)] = bytes(code)

open(os.path.join(out_dir, 'cputest.gbc'), 'wb').write(rom)
open(os.path.join(out_dir, 'names.txt'), 'w').write('\n'.join(f'{o}:{n}' for n, o in zip(names, offsets)))

pb = PyBoy(io.BytesIO(bytes(rom)), ram_file=io.BytesIO(bytes(32768)), window='null', sound_emulated=False)
pb.set_emulation_speed(0)
for f in range(2000):
    pb.tick(1, False)
    if pb.memory[0xC000] == 0x5A:
        break
assert pb.memory[0xC000] == 0x5A, 'a ROM de teste nao terminou no PyBoy'
res = b''.join(bytes(pb.memory[b, 0xA000:0xBFFF]) + bytes([pb.memory[b, 0xBFFF]]) for b in range(4))
open(os.path.join(out_dir, 'pyboy.bin'), 'wb').write(res)
pb.stop(save=False)
print(f'{len(tests)} testes em {f} quadros')

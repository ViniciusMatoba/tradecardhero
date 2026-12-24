"""Conta execucoes por endereco (inicios de instrucao) no banco 0 para achar loops quentes.
Uso: python hotspots.py <rom> [frames]
"""
import sys, os, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sm83 import disasm_bank
from pyboy import PyBoy

rom_path = sys.argv[1]
frames = int(sys.argv[2]) if len(sys.argv) > 2 else 900
rom = open(rom_path, 'rb').read()
seeds = [0x0000, 0x0020, 0x0040, 0x0048, 0x0050, 0x0058, 0x0060, 0x0100, 0x0150]
ins = disasm_bank(rom, 0, 0x4000, seeds)
print('instrucoes alcancadas no banco 0:', len(ins))

pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
cnt = collections.Counter()


def hit(ctx):
    cnt[ctx] += 1


fail = 0
for a in sorted(ins):
    try:
        pb.hook_register(0, a, hit, a)
    except Exception:
        fail += 1
print('hooks falhos:', fail)
for f in range(frames):
    if f % 90 == 30:
        pb.button('start', 6)
    if f % 90 == 60:
        pb.button('a', 6)
    pb.tick(1, False)
tot = sum(cnt.values())
print('execucoes em banco0:', tot)
for a, c in cnt.most_common(45):
    print(f'{a:04X} {c}')
pb.stop()

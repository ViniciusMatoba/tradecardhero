"""Carrega o savestate de batalha (estado $0A) e observa variaveis de WRAM enquanto aperta A.
Uso: python battleprobe.py <rom> <savestate> <pasta_saida> [frames]
"""
import sys, os, collections
from pyboy import PyBoy

rom, st, out = sys.argv[1], sys.argv[2], sys.argv[3]
frames = int(sys.argv[4]) if len(sys.argv) > 4 else 3000
os.makedirs(out, exist_ok=True)
pb = PyBoy(rom, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
with open(st, 'rb') as fh:
    pb.load_state(fh)
m = pb.memory
prev = bytes(m[0xC000:0xE000])
changes = collections.Counter()
last = None
for f in range(frames):
    if f % 24 == 6:
        pb.button('a', 4)
    pb.tick(1, True)
    cur = bytes(m[0xC000:0xE000])
    for i in range(0x2000):
        if cur[i] != prev[i]:
            changes[0xC000 + i] += 1
    prev = cur
    key = (m[0xC0B1], m[0xC936], m[0xC933])
    if key != last:
        print(f'f={f:5d} estado={key[0]:02X} sub(C936)={key[1]:02X} passo(C933)={key[2]:02X} bank={m[0xFFCA]:02X}', flush=True)
        last = key
    if f % 150 == 0:
        pb.screen.image.convert('RGB').save(os.path.join(out, f'b{f:05d}.png'))
print('--- enderecos WRAM que mais mudaram')
for a, c in changes.most_common(60):
    print(f'{a:04X} {c}')
pb.stop()

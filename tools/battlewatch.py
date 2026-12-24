"""Compara snapshots de WRAM em momentos distintos da batalha tutorial para achar variaveis.
Uso: python battlewatch.py <rom> <savestate> <frame_a> <frame_b> [pares valorA:valorB ...]
Ex.: battlewatch.py rom st 1050 2250 3:2   -> enderecos que valiam 3 em A e 2 em B (pedras)
"""
import sys
from pyboy import PyBoy
rom, st, fa, fb = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
pairs = [tuple(int(x) for x in p.split(':')) for p in sys.argv[5:]]
pb = PyBoy(rom, window='null', sound_emulated=False); pb.set_emulation_speed(0)
with open(st, 'rb') as fh: pb.load_state(fh)
m = pb.memory
snaps = {}
for f in range(fb + 1):
    if f % 24 == 6: pb.button('a', 4)
    pb.tick(1, False)
    if f in (fa, fb): snaps[f] = bytes(m[0xC000:0xE000])
a, b = snaps[fa], snaps[fb]
for va, vb in pairs:
    hits = [0xC000 + i for i in range(0x2000) if a[i] == va and b[i] == vb]
    print(f'{va}->{vb}:', ' '.join(f'{h:04X}' for h in hits[:60]), f'({len(hits)})')
print('estado/sub:', hex(m[0xC0B1]), hex(m[0xC936]), hex(m[0xC933]))
pb.stop()

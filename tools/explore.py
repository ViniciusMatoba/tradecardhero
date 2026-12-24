"""Explora o jogo com entradas pseudo-aleatorias e registra estados novos de $C0B1.
Uso: python explore.py <rom> <frames> [seed]
Salva screenshots do primeiro frame de cada estado novo em out/explore/.
"""
import sys, os, random
from pyboy import PyBoy

rom, frames = sys.argv[1], int(sys.argv[2])
seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
rnd = random.Random(seed)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'out', 'explore')
os.makedirs(out, exist_ok=True)
pb = PyBoy(rom, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
m = pb.memory
seen = {}
btns = ['a', 'a', 'a', 'b', 'up', 'down', 'left', 'right', 'start']
nxt = 0
SAVE_STATES = {0x0A}      # salva savestate ao entrar nesses estados (ex.: batalha)
for f in range(frames):
    if f >= nxt:
        b = rnd.choice(btns)
        hold = rnd.choice([4, 4, 8, 16, 32, 48]) if b in ('up', 'down', 'left', 'right') else 4
        pb.button(b, hold)
        nxt = f + hold + rnd.choice([2, 6, 12])
    pb.tick(1, True)
    s = m[0xC0B1]
    if s not in seen:
        seen[s] = f
        print(f'frame {f:6d}: estado {s:02X} bank={m[0xFFCA]:02X} wram(C0B1..)={m[0xC0B1]:02X}', flush=True)
        pb.screen.image.convert('RGB').save(os.path.join(out, f's{s:02X}_seed{seed}_f{f}.png'))
        if s in SAVE_STATES:
            with open(os.path.join(out, f'estado{s:02X}_seed{seed}.state'), 'wb') as fh:
                pb.save_state(fh)
print('estados vistos:', sorted(f'{k:02X}' for k in seen))
pb.stop()

"""Joga automaticamente (A + direcionais pseudo-aleatorios), salva screenshots e estados.
Uso: python cards_play.py <rom> <pasta_out> <frames> [seed]
"""
import sys, os, random
from pyboy import PyBoy
from PIL import Image

rom_path, out, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
os.makedirs(out, exist_ok=True)
random.seed(seed)
pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
shots = []
for f in range(frames):
    if f < 2400:
        if f % 90 == 30:
            pb.button('start', 6)
        if f % 90 == 60:
            pb.button('a', 6)
    elif f % 20 == 0:
        r = random.random()
        if r < 0.80:
            pb.button('a', 4)
        elif r < 0.84:
            pb.button('start', 4)
        elif r < 0.88:
            pb.button('b', 4)
        else:
            pb.button(random.choice(['up', 'down', 'left', 'right']), 8)
    pb.tick(1, f % 400 == 0)
    if f % 400 == 0:
        im = pb.screen.image.convert('RGB')
        im.save(os.path.join(out, f'p{f:06d}.png'))
        shots.append(im)
w, h = 160, 144
cols = 8
rows = (len(shots) + cols - 1) // cols
sheet = Image.new('RGB', (w * cols, h * rows))
for i, im in enumerate(shots):
    sheet.paste(im, ((i % cols) * w, (i // cols) * h))
sheet.save(os.path.join(out, 'sheet.png'))
with open(os.path.join(out, 'final.state'), 'wb') as fh:
    pb.save_state(fh)
print('ok', len(shots))
pb.stop()

"""Roda a ROM sem janela, aperta Start/A e salva screenshots.
Uso: python boot.py <rom.gbc> <pasta_saida> [frames]
"""
import sys, os
from pyboy import PyBoy

rom, out = sys.argv[1], sys.argv[2]
frames = int(sys.argv[3]) if len(sys.argv) > 3 else 1800
os.makedirs(out, exist_ok=True)
pb = PyBoy(rom, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
for f in range(frames):
    if f % 90 == 30:
        pb.button('start', 6)
    if f % 90 == 60:
        pb.button('a', 6)
    pb.tick(1, True)
    if f % 100 == 0:
        pb.screen.image.convert('RGB').resize((480, 432)).save(os.path.join(out, f'f{f:05d}.png'))
print('ok')
pb.stop()

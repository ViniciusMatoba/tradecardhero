"""Grava o audio do PyBoy (boot + introducao, sem entradas) para web/tests/core_audio.mjs.

Uso: python tools/core_audio.py <saida.f32> [quadros]
"""
import io, os, sys, time

time.time = lambda: 1700000000.0
import numpy as np
from pyboy import PyBoy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rom = open(os.path.join(ROOT, 'rom', 'cardhero.gbc'), 'rb').read()
frames = int(sys.argv[2]) if len(sys.argv) > 2 else 3000
pb = PyBoy(io.BytesIO(rom), ram_file=io.BytesIO(bytes(32768)), window='null', sound_emulated=True,
           sound_sample_rate=48000)
pb.set_emulation_speed(0)
chunks = []
for f in range(frames + 64):  # 64 quadros do boot ROM do PyBoy
    pb.tick(1, False, True)
    if f >= 64:
        chunks.append(pb.sound.ndarray.astype(np.float32).copy())
pb.stop(save=False)
np.concatenate(chunks).tofile(sys.argv[1])
print(sum(len(c) for c in chunks), 'amostras')

"""Registra transicoes do estado do jogo ($C0B1) enquanto aperta botoes. Sem hooks por instrucao.
Uso: python statetrace.py <rom> <frames> [padrao: a|start|mix]
"""
import sys
from pyboy import PyBoy

rom, frames = sys.argv[1], int(sys.argv[2])
mode = sys.argv[3] if len(sys.argv) > 3 else 'mix'
pb = PyBoy(rom, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
m = pb.memory
last = None
for f in range(frames):
    if mode == 'mix':
        if f % 40 == 10:
            pb.button('a', 4)
        if f % 400 == 200:
            pb.button('start', 4)
    pb.tick(1, False)
    s = m[0xC0B1]
    if s != last:
        print(f'frame {f:6d}: estado {s:02X}  bank={m[0xFFCA]:02X}  FFF8={m[0xFFF8]:02X} FFD8={m[0xFFD8]:02X}')
        last = s
pb.stop()

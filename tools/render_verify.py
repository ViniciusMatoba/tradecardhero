"""Verificação extra da composição: captura ao vivo no PyBoy, com as paletas do hardware (BCPD/OCPD)
e com o estado tanto antes quanto depois do quadro exibido (os dumps de out/scenes têm só o "depois" e a
paleta de staging, o que explica as divergências em animações e fades).

Uso:  python tools/render_verify.py [rom] [frames=4000]
Depois:  node web/tests/render_verify_test.mjs
Saída: out/render/verify/*.bin (mesmo formato das fixtures; dois por quadro: _a = antes, _d = depois)
"""
import json
import os
import sys

import numpy as np
from pyboy import PyBoy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'out', 'render', 'verify')


def live_palette(m, index_reg):
    """Lê os 64 bytes de paleta que o hardware está usando (BCPS/BCPD ou OCPS/OCPD)."""
    saved = m[index_reg]
    out = []
    for i in range(64):
        m[index_reg] = i
        out.append(m[index_reg + 1])
    m[index_reg] = saved
    return bytes(out)


def state(pb):
    m = pb.memory

    def bank(b):
        return bytes(m[b, 0x8000:0x9C00]) + bytes(m[b, 0x9C00:0x9FFF]) + bytes([m[b, 0x9FFF]])

    head = bytes([m[0xFF40], m[0xFF43], m[0xFF42], m[0xFF4B], m[0xFF4A], 0, 0])
    return head + bank(0) + bank(1) + bytes(m[0xFE00:0xFEA0]) + live_palette(m, 0xFF68) + live_palette(m, 0xFF6A)


def main():
    rom = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'rom', 'cardhero.gbc')
    frames = int(sys.argv[2]) if len(sys.argv) > 2 else 4000
    os.makedirs(OUT, exist_ok=True)
    # sem save em disco e sem tocar no .ram do usuário
    pb = PyBoy(rom, window='null', sound_emulated=False)
    pb.set_emulation_speed(0)
    names = []
    before = None
    for f in range(frames):
        if f % 90 == 30:
            pb.button('start', 6)
        if f % 90 == 60:
            pb.button('a', 6)
        cap = f % 23 == 22
        pb.tick(1, cap)
        if f % 23 == 21:
            before = state(pb)
        if cap:
            real = np.asarray(pb.screen.image.convert('RGB'), np.uint8).tobytes()
            name = f'f{f:05d}'
            for tag, data in (('a', before), ('d', state(pb))):
                with open(os.path.join(OUT, f'{name}_{tag}.bin'), 'wb') as out:
                    out.write(data + real)
            names.append(name)
    json.dump(names, open(os.path.join(OUT, 'index.json'), 'w'))
    print(len(names), 'quadros em', OUT)
    pb.stop(save=False)


if __name__ == '__main__':
    main()

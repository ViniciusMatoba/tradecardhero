"""Desenha os icones da interface de batalha (algarismos, "HP", gemas) em alta resolucao.

Arte propria, feita por codigo; do jogo so entram os hashes dos tiles substituidos.
Cada canal da imagem e a cobertura de uma cor da paleta (R = cor 1, G = cor 2, B = cor 3; o resto e a
cor 0), entao a arte acompanha qualquer paleta e os fades ("recolor": "mix").

  python -X utf8 tools/icones.py      grava web/pack/icones.png e web/pack/icones.json
"""
import glob
import json
import os

import numpy as np
from PIL import Image, ImageDraw

from render_fixtures import ROOT, load_scene
from render_pack import fnv1a

SIZE = 64     # pixels por tile na arte final (8x)
SS = 4        # superamostragem
U = SIZE * SS // 8   # unidades desenhadas por pixel do jogo


class Tile:
    """Mapa de indices 0..3, desenhado em coordenadas de pixel do jogo (0..8)."""

    def __init__(self):
        self.img = Image.new('L', (8 * U, 8 * U), 0)
        self.d = ImageDraw.Draw(self.img)

    def rect(self, x0, y0, x1, y1, color, radius=0):
        self.d.rounded_rectangle([x0 * U, y0 * U, x1 * U - 1, y1 * U - 1], radius * U, fill=color)

    def ellipse(self, cx, cy, rx, ry, color):
        self.d.ellipse([(cx - rx) * U, (cy - ry) * U, (cx + rx) * U, (cy + ry) * U], fill=color)

    def stroke(self, paths, width, color):
        r = width * U / 2
        for path in paths:
            pts = [(x * U, y * U) for x, y in path]
            self.d.line(pts, fill=color, width=int(width * U), joint='curve')
            for x, y in pts:      # pontas e quinas redondas
                self.d.ellipse([x - r, y - r, x + r, y + r], fill=color)


def digit_paths(n):
    a, b, t, m, e = 2.7, 5.9, 2.95, 4.55, 6.35   # esquerda, direita, topo, meio, base
    c = .65
    o = [(a, t + c), (a + c, t), (b - c, t), (b, t + c), (b, e - c), (b - c, e), (a + c, e), (a, e - c), (a, t + c)]
    six = [(b, t), (a + c, t), (a, t + c), (a, e - c), (a + c, e), (b - c, e), (b, e - c), (b, m + c),
           (b - c, m), (a, m)]
    return {
        0: [o],
        1: [[(3.2, t + .7), (4.5, t), (4.5, e)]],
        2: [[(a, t), (b - c, t), (b, t + c), (b, m - c), (b - c, m), (a + c, m), (a, m + c), (a, e), (b, e)]],
        3: [[(a, t), (b - c, t), (b, t + c), (b, m - c), (b - c, m), (b, m + c), (b, e - c), (b - c, e), (a, e)],
            [(b - c, m), (3.6, m)]],
        4: [[(a, t), (a, m), (b, m)], [(b, t), (b, e)]],
        5: [[(b, t), (a, t), (a, m), (b - c, m), (b, m + c), (b, e - c), (b - c, e), (a, e)]],
        6: [six],
        7: [[(a, 3.9), (a, t), (b, t), (b, 3.9), (4.4, 5.3), (4.4, e)]],
        8: [o, [(a, m), (b, m)]],
        9: [[(8.6 - x, t + e - y) for x, y in six]],
    }[n]


def digit(n):
    t = Tile()
    t.stroke(digit_paths(n), 2.9, 3)   # contorno
    if n in (0, 6, 8, 9):              # o vao das voltas fica na cor do contorno, como no original
        t.rect(2.7, 2.95 if n != 6 else 4.55, 5.9, 6.35 if n != 9 else 4.55, 3)
    t.stroke(digit_paths(n), 1.35, 1)  # miolo
    return t


def counter():
    t = Tile()
    t.stroke([[(1.6, 3.5), (4.4, 3.5), (4.4, 6.5), (1.6, 6.5)]], 1.0, 1)
    return t


def gem(t, x, full):
    """Gema de 5 x 6 pixels com o canto esquerdo em x (colunas vizinhas compartilham o contorno)."""
    cx, cy = x + 2.5, 5.0
    if not full:
        t.ellipse(cx, cy, 2.45, 3.0, 2)
        t.ellipse(cx, cy, 1.6, 2.15, 3)
        return
    t.ellipse(cx, cy, 2.45, 3.0, 1)
    t.ellipse(cx, cy, 1.75, 2.3, 2)
    t.ellipse(cx - .45, cy - .7, .95, 1.3, 0)
    t.ellipse(cx - .75, cy - 1.1, .42, .6, 3)


def gems(*items):
    t = Tile()
    for x, full in items:
        gem(t, x, full)
    return t


def hp():
    t = Tile()
    t.rect(0, 2.9, 8.6, 8.6, 1, radius=.9)
    t.stroke([[(1.45, 3.9), (1.45, 7.05)], [(3.5, 3.9), (3.5, 7.05)], [(1.45, 5.45), (3.5, 5.45)]], .85, 3)
    t.stroke([[(5.3, 7.05), (5.3, 3.9), (6.7, 3.9), (7.3, 4.4), (7.3, 5.05), (6.7, 5.55), (5.3, 5.55)]], .85, 3)
    return t


def art():
    out = {0xD8: hp()}
    out.update({0xE0 + n: digit(n) for n in range(10)})
    out[0xEA] = counter()
    out[0x158] = gems((1, True))
    out[0xD9] = gems((0, True), (4, True))
    out[0xDA] = gems((0, True), (4, False))
    out[0xDB] = gems((0, False), (4, False))
    out[0xDC] = gems((-4, False))
    out[0xDD] = gems((0, False), (4, True))
    out[0xDE] = gems((0, True))
    out[0xDF] = gems((4, True))
    return out


def weights(tile):
    idx = np.asarray(tile.img).reshape(SIZE, SS, SIZE, SS)
    rgba = np.full((SIZE, SIZE, 4), 255, np.uint8)
    for c in (1, 2, 3):
        rgba[..., c - 1] = np.round((idx == c).mean(axis=(1, 3)) * 255)
    return Image.fromarray(rgba, 'RGBA')


def main():
    scene = load_scene(sorted(glob.glob(os.path.join(ROOT, 'out', 'scenes', 'battle', 'scene_011_*.npz')))[0])
    vram = bytes(scene['vram0'])
    tiles = art()
    cols = 8
    sheet = Image.new('RGBA', (cols * SIZE, -(-len(tiles) // cols) * SIZE), (0, 0, 0, 255))
    pack = {}
    for i, (index, tile) in enumerate(sorted(tiles.items())):
        data = vram[index * 16:index * 16 + 16]
        x, y = (i % cols) * SIZE, (i // cols) * SIZE
        sheet.paste(weights(tile), (x, y))
        pack[f'{fnv1a(data):08x}'] = {'src': 'icones.png', 'x': x, 'y': y, 'w': SIZE, 'h': SIZE, 'recolor': 'mix'}
    out = os.path.join(ROOT, 'web', 'pack')
    sheet.save(os.path.join(out, 'icones.png'))
    with open(os.path.join(out, 'icones.json'), 'w', newline='\n') as f:
        json.dump({'version': 1, 'tiles': pack}, f, indent=1)
    print(len(pack), 'tiles em', out)


if __name__ == '__main__':
    main()

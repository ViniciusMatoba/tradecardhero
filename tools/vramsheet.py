"""Folha dos tiles de uma cena (out/scenes) com os indices, para escolher o que redesenhar.
Saida em out/ (sao graficos do jogo: nao publicar).

  python -X utf8 tools/vramsheet.py <cena.npz> <saida.png> [banco]
"""
import sys

from PIL import Image, ImageDraw

from render_fixtures import load_scene

s = load_scene(sys.argv[1])
bank = int(sys.argv[3]) if len(sys.argv) > 3 else 0
data = bytes(s['vram1' if bank else 'vram0'])
cell = 26
sheet = Image.new('RGB', (16 * cell + 30, 24 * cell), (70, 30, 90))
d = ImageDraw.Draw(sheet)
for i in range(384):
    t = data[i * 16:i * 16 + 16]
    img = Image.new('L', (8, 8))
    for y in range(8):
        for x in range(8):
            v = ((t[y * 2] >> (7 - x)) & 1) | (((t[y * 2 + 1] >> (7 - x)) & 1) << 1)
            img.putpixel((x, y), (255, 170, 85, 0)[v])
    cx, cy = 30 + (i % 16) * cell, (i // 16) * cell
    sheet.paste(img.resize((24, 24), Image.NEAREST), (cx, cy + 1))
    if i % 16 == 0:
        d.text((2, cy + 8), f'{i:03X}', fill=(255, 255, 0))
sheet.save(sys.argv[2])

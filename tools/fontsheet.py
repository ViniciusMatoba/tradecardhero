"""Folha da fonte (64:63A0) com o caractere que a tabela atribui a cada codigo, para conferencia visual.
Uso: python fontsheet.py <rom> <charmap.json> <saida_prefixo>   (charmap: {"HH": "c"})"""
import sys, json
from PIL import Image, ImageDraw, ImageFont
rom = open(sys.argv[1], 'rb').read()
cm = json.load(open(sys.argv[2], encoding='utf-8'))
cm = cm.get('texto', cm).get('charmap', cm) if 'texto' in cm else cm.get('charmap', cm)
base = 0x64 * 0x4000 + (0x63A0 - 0x4000)
font = ImageFont.truetype('C:/Windows/Fonts/msgothic.ttc', 24)
small = ImageFont.truetype('C:/Windows/Fonts/msgothic.ttc', 13)


def glyph(code):
    im = Image.new('L', (8, 8), 255)
    off = base + code * 16
    for y in range(8):
        lo, hi = rom[off + 2 * y], rom[off + 2 * y + 1]
        for x in range(8):
            v = ((hi >> (7 - x)) & 1) << 1 | ((lo >> (7 - x)) & 1)
            im.putpixel((x, y), [255, 170, 85, 0][v])
    return im.resize((48, 48), Image.NEAREST)


for half in (0, 1):
    W, H = 92, 70
    sheet = Image.new('L', (W * 16, H * 8), 255)
    d = ImageDraw.Draw(sheet)
    for i in range(128):
        code = half * 128 + i
        x, y = (i % 16) * W, (i // 16) * H
        sheet.paste(glyph(code), (x + 2, y + 16))
        d.text((x + 3, y + 1), f'{code:02X}', font=small, fill=0)
        d.text((x + 55, y + 26), cm.get(f'{code:02X}', '?'), font=font, fill=0)
        d.rectangle([x, y, x + W - 1, y + H - 1], outline=180)
    sheet.save(f'{sys.argv[3]}_{half}.png')

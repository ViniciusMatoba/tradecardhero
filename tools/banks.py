"""Mapeia bancos da ROM: estatisticas + imagens de tiles 2bpp.
Uso: python -I banks.py <rom.gbc> <pasta_saida>
"""
import sys, os, math, collections
from PIL import Image

rom_path, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
rom = open(rom_path, 'rb').read()
BANK = 0x4000
nb = len(rom) // BANK
PAL = [255, 170, 85, 0]


def tiles_img(data, cols=16):
    n = len(data) // 16
    rows = math.ceil(n / cols)
    im = Image.new('L', (cols * 8, rows * 8), 255)
    px = im.load()
    for t in range(n):
        tx, ty = (t % cols) * 8, (t // cols) * 8
        for y in range(8):
            lo, hi = data[t * 16 + y * 2], data[t * 16 + y * 2 + 1]
            for x in range(8):
                b = 7 - x
                px[tx + x, ty + y] = PAL[((hi >> b) & 1) << 1 | ((lo >> b) & 1)]
    return im


def entropy(d):
    c = collections.Counter(d)
    n = len(d)
    return -sum(v / n * math.log2(v / n) for v in c.values())


rows = []
for b in range(nb):
    d = rom[b * BANK:(b + 1) * BANK]
    ff = d.count(0xFF) / BANK
    z = d.count(0) / BANK
    rows.append((b, entropy(d), z, ff))
    tiles_img(d).save(os.path.join(out, f'bank_{b:02X}.png'))

with open(os.path.join(out, 'banks.txt'), 'w') as f:
    f.write('bank entropy zero% ff%\n')
    for b, e, z, ff in rows:
        f.write(f'{b:02X}  {e:5.2f}  {z*100:5.1f}  {ff*100:5.1f}\n')

# montagem geral (16 bancos por linha)
W, H = 128, 512
per = 16
sheet = Image.new('L', (W * per + per, (H + 1) * math.ceil(nb / per)), 128)
for b in range(nb):
    im = Image.open(os.path.join(out, f'bank_{b:02X}.png'))
    sheet.paste(im, ((b % per) * (W + 1), (b // per) * (H + 1)))
sheet.save(os.path.join(out, 'all_banks.png'))
print('ok', nb, 'bancos')

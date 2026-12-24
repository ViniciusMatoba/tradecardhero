"""Acha chamadas a $308F (descompressor) na ROM e tenta descomprimir cada bloco.
Uso: python -I decomp_scan.py <rom> <pasta_out>
Gera <out>/blocks.csv e PNGs (out/gfx/BB_AAAA.png) para blocos validos.
"""
import sys, os, re, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from decomp import decompress
from PIL import Image

rom = open(sys.argv[1], 'rb').read()
out = sys.argv[2]
gfx = os.path.join(out, 'gfx')
os.makedirs(gfx, exist_ok=True)
PAL = [255, 170, 85, 0]


def tiles_img(data, cols=16):
    n = len(data) // 16
    rows = max(1, math.ceil(n / cols))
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


sites = []
for m in re.finditer(rb'\xcd\x8f\x30', rom):
    o = m.start()
    win = rom[max(0, o - 14):o]
    bank = hl = de = None
    # varre a janela de tras pra frente procurando LD A,n / LD HL,nn / LD DE,nn
    for i in range(len(win) - 1, -1, -1):
        b = win[i]
        if hl is None and b == 0x21 and i + 2 < len(win) + 0 and i + 2 <= len(win) - 1:
            hl = win[i + 1] | win[i + 2] << 8
        if de is None and b == 0x11 and i + 2 <= len(win) - 1:
            de = win[i + 1] | win[i + 2] << 8
        if bank is None and b == 0x3E and i + 1 <= len(win) - 1:
            bank = win[i + 1]
    sites.append((o, bank, hl, de))

print('chamadas a CD 8F 30:', len(sites))
ok = 0
rows = []
seen = set()
for o, bank, hl, de in sites:
    cb = o // 0x4000
    status = ''
    if bank is None or hl is None:
        status = 'args-dinamicos'
    elif not (0x4000 <= hl < 0x8000) or bank >= 128:
        status = 'args-invalidos'
    else:
        try:
            data, used = decompress(rom, bank, hl)
            status = f'ok {len(data)}B/{used}B'
            ok += 1
            key = (bank, hl)
            if key not in seen and len(data) >= 16:
                seen.add(key)
                tiles_img(data).save(os.path.join(gfx, f'{bank:02X}_{hl:04X}.png'))
        except Exception as e:
            status = f'erro {e}'
    rows.append(f'{cb:02X}:{o % 0x4000 + (0x4000 if cb else 0):04X},{bank if bank is None else f"{bank:02X}"},{"" if hl is None else f"{hl:04X}"},{"" if de is None else f"{de:04X}"},{status}')

with open(os.path.join(out, 'blocks.csv'), 'w') as f:
    f.write('chamada,banco,origem,destino,status\n')
    f.write('\n'.join(rows) + '\n')
print('descomprimidos ok:', ok, ' blocos unicos:', len(seen))

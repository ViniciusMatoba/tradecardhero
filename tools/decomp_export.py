"""Exporta os fluxos descomprimidos: PNG (tiles 2bpp em cinza) + indice.
Uso: python -I decomp_export.py <rom> <out_dir>   (usa out/blocks.csv e out/streams/streams.csv)
Saida: out/gfx/tiles/BB_AAAA.png, out/gfx/maybe/BB_AAAA.png (destino desconhecido), out/gfx/index.csv
"""
import sys, os, csv, math, shutil
from PIL import Image

out = sys.argv[2]
tiles_dir = os.path.join(out, 'gfx', 'tiles')
maybe_dir = os.path.join(out, 'gfx', 'maybe')
for d in (os.path.join(out, 'gfx'),):
    if os.path.isdir(d):
        shutil.rmtree(d)
os.makedirs(tiles_dir)
os.makedirs(maybe_dir)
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


dest = {}
for r in csv.DictReader(open(os.path.join(out, 'blocks.csv'))):
    if r['status'].startswith('ok'):
        dest.setdefault((int(r['banco'], 16), int(r['origem'], 16)), set()).add(r['destino'])

rows = []
for r in csv.DictReader(open(os.path.join(out, 'streams', 'streams.csv'))):
    b, a = int(r['banco'], 16), int(r['addr'], 16)
    data = open(os.path.join(out, 'streams', 'bin', f'{b:02X}_{a:04X}.bin'), 'rb').read()
    ds = sorted(dest.get((b, a), []))
    kind = 'desconhecido'
    if ds:
        d0 = int(ds[0], 16)
        if 0x8000 <= d0 < 0x9800:
            kind = 'tiles'
        elif 0x9800 <= d0 < 0xA000:
            kind = 'tilemap'
        elif 0xA000 <= d0 < 0xC000:
            kind = 'sram?'
        else:
            kind = 'dados-wram'
    name = f'{b:02X}_{a:04X}'
    if kind == 'tiles' and len(data) % 16 == 0:
        tiles_img(data).save(os.path.join(tiles_dir, name + '.png'))
    elif kind == 'desconhecido' and len(data) % 16 == 0 and len(data) not in (576, 564, 640):
        tiles_img(data).save(os.path.join(maybe_dir, name + '.png'))
    rows.append((b, a, len(data), r['len_comp'], r['origem'], kind, '/'.join(ds)))

with open(os.path.join(out, 'gfx', 'index.csv'), 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['banco', 'addr', 'len_saida', 'len_comp', 'origem', 'tipo', 'destino'])
    for b, a, l, lc, o, k, d in rows:
        w.writerow([f'{b:02X}', f'{a:04X}', l, lc, o, k, d])

cnt = {}
for r in rows:
    cnt[r[5]] = cnt.get(r[5], 0) + 1
print(cnt, 'png tiles:', len(os.listdir(tiles_dir)), 'maybe:', len(os.listdir(maybe_dir)))

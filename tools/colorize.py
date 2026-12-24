"""Gera (1) tabelas de paleta da ROM agrupadas por regiao e (2) folhas de tiles coloridas.
Usa out/links/*.json e out/scenes/*/*.npz (gerados por scenes.py + link_scenes.py).
Uso: python colorize.py <rom> <raiz_projeto>
"""
import sys, os, json, glob, collections
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scenes import decode_tiles, rgb555

rom = open(sys.argv[1], 'rb').read()
root = sys.argv[2]
L = os.path.join(root, 'out', 'links')
found = json.load(open(os.path.join(L, 'palettes_found.json')))

# ---- 1. tabelas de paleta na ROM: agrupa acertos 'ROM:BB:AAAA' proximos ----
locs = []
for h, v in found.items():
    for a in v['achados']:
        if a.startswith('ROM:'):
            _, b, addr = a.split(':')
            locs.append(int(b, 16) * 0x4000 + (int(addr, 16) - (0x4000 if int(b, 16) else 0)))
locs.sort()
regions, cur = [], None
for o in locs:
    if cur and o - cur[1] <= 0x40:
        cur[1] = o + 8
    else:
        cur = [o, o + 8]
        regions.append(cur)
tabs = []
for lo, hi in regions:
    lo2, hi2 = lo - lo % 8, hi + (-hi) % 8
    pals = []
    for o in range(lo2, hi2, 8):
        raw = rom[o:o + 8]
        pals.append({'rom_off': o, 'bank': o // 0x4000, 'addr': 0x4000 + o % 0x4000 if o >= 0x4000 else o,
                     'hex': raw.hex(), 'cores': ['%02X%02X%02X' % rgb555(raw[i] | raw[i + 1] << 8) for i in range(0, 8, 2)]})
    tabs.append({'banco': lo // 0x4000, 'inicio': f'{lo2 % 0x4000 + (0x4000 if lo2 >= 0x4000 else 0):04X}',
                 'n_paletas': len(pals), 'paletas': pals})
json.dump(tabs, open(os.path.join(L, 'palette_tables.json'), 'w'), indent=1)
print(len(tabs), 'regioes de paleta:', [(t['banco'], t['inicio'], t['n_paletas']) for t in tabs][:12])

# ---- 2. folhas de tiles coloridas ----
sv = json.load(open(os.path.join(L, 'stream_vram.json')))
sdir = os.path.join(root, 'out', 'streams', 'bin')
outc = os.path.join(root, 'out', 'gfx', 'color')
os.makedirs(outc, exist_ok=True)
index = {}
for name, hits in sv.items():
    data = open(os.path.join(sdir, name + '.bin'), 'rb').read()
    nt = len(data) // 16
    votes = [collections.Counter() for _ in range(nt)]
    for h in hits:
        z = np.load(os.path.join(root, h['cena']))
        base, bank = h['tile'], h['bank']
        lcdc = int(z['lcdc'])
        unsigned = bool(lcdc & 0x10)
        m0, a0 = z['map0'], z['attr0']
        for i in range(2048):  # dois mapas de 1024
            tid, at = int(m0[i]), int(a0[i])
            idx = tid if unsigned else (tid if tid > 127 else 256 + tid)
            if ((at >> 3) & 1) == bank and base <= idx < base + nt:
                votes[idx - base][at & 7] += 1
        oam = z['oam']
        h16 = bool(lcdc & 4)
        for n in range(40):
            y, x, tid, at = (int(c) for c in oam[n * 4:n * 4 + 4])
            if y == 0 or y >= 160:
                continue
            for part in range(2 if h16 else 1):
                t = (tid & 0xFE) + part if h16 else tid
                if ((at >> 3) & 1) == bank and base <= t < base + nt:
                    votes[t - base][('o', at & 7)] += 1
    if nt > 384:
        continue
    tiles = decode_tiles(data[:nt * 16] + bytes(6144 - nt * 16))
    z = np.load(os.path.join(root, hits[0]['cena']))
    bgp = bytes(z['bgp'])
    obp = bytes(z['obp'])

    def pal(raw, p):
        return np.array([rgb555(raw[p * 8 + c * 2] | raw[p * 8 + c * 2 + 1] << 8) for c in range(4)], np.uint8)
    cols = 16
    rows = (nt + cols - 1) // cols
    sheet = np.full((rows * 8, cols * 8, 3), 255, np.uint8)
    pal_idx = []
    for t in range(nt):
        c = votes[t]
        if not c:
            pal_idx.append(None)
            rgb = np.array([[255, 255, 255], [170, 170, 170], [85, 85, 85], [0, 0, 0]], np.uint8)
        else:
            key, _ = c.most_common(1)[0]
            pal_idx.append(str(key))
            rgb = pal(obp, key[1]) if isinstance(key, tuple) else pal(bgp, key)
        sheet[(t // cols) * 8:(t // cols) * 8 + 8, (t % cols) * 8:(t % cols) * 8 + 8] = rgb[tiles[t]]
    Image.fromarray(sheet).resize((cols * 32, rows * 32), Image.NEAREST).save(os.path.join(outc, name + '.png'))
    index[name] = {'tiles': nt, 'paleta_por_tile': pal_idx, 'cenas': len(hits)}
json.dump(index, open(os.path.join(outc, 'index.json'), 'w'))
print(len(index), 'folhas coloridas em', outc)

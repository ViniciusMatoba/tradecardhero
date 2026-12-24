"""Liga as cenas capturadas (scenes.py) aos dados da ROM:
 - onde estao as paletas (busca de 8 bytes na ROM crua e nos fluxos descomprimidos);
 - quais fluxos descomprimidos foram carregados em VRAM (bank 0/1) e em que tile;
 - quais fluxos sao o tilemap (576 B ou menos) usado pela cena.
Uso: python link_scenes.py <rom> <raiz_projeto>
Saidas: out/links/palettes_found.json, out/links/stream_vram.json, out/links/screens.json
"""
import sys, os, json, glob, collections
import numpy as np

rom = open(sys.argv[1], 'rb').read()
root = sys.argv[2]
streams = {}
for f in glob.glob(os.path.join(root, 'out', 'streams', 'bin', '*.bin')):
    streams[os.path.basename(f)[:-4]] = open(f, 'rb').read()
outd = os.path.join(root, 'out', 'links')
os.makedirs(outd, exist_ok=True)
scenes = sorted(glob.glob(os.path.join(root, 'out', 'scenes', '*', '*.npz')))
print(len(scenes), 'cenas verificadas;', len(streams), 'fluxos')

# ---------- paletas ----------
pal_seen = collections.Counter()
for sp in scenes:
    z = np.load(sp)
    for key in ('bgp', 'obp'):
        raw = bytes(z[key])
        for p in range(8):
            pal = raw[p * 8:p * 8 + 8]
            if len(set(pal)) > 1:
                pal_seen[pal] += 1
print(len(pal_seen), 'paletas distintas nao triviais')
found = {}
for pal, n in pal_seen.items():
    hits = []
    i = rom.find(pal)
    while i != -1 and len(hits) < 4:
        hits.append(f'ROM:{i // 0x4000:02X}:{0x4000 + i % 0x4000 if i >= 0x4000 else i:04X}')
        i = rom.find(pal, i + 1)
    for name, data in streams.items():
        j = data.find(pal)
        if j != -1 and len(hits) < 6:
            hits.append(f'stream:{name}+{j:X}')
    found[pal.hex()] = {'cenas': n, 'achados': hits}
n_found = sum(1 for v in found.values() if v['achados'])
print(f'paletas encontradas na ROM/fluxos: {n_found}/{len(found)}')
json.dump(found, open(os.path.join(outd, 'palettes_found.json'), 'w'), indent=1)

# ---------- fluxos -> VRAM / tilemap ----------
vram_hits = collections.defaultdict(list)
screens = []
for sp in scenes:
    z = np.load(sp)
    v0, v1 = bytes(z['vram0']), bytes(z['vram1'])
    m0, a0 = bytes(z['map0']), bytes(z['attr0'])
    tag = os.path.relpath(sp, root).replace('\\', '/')
    used = []
    for name, data in streams.items():
        if len(data) < 64:
            continue
        probe = data[:min(len(data), 96)]
        for bank, vr in ((0, v0), (1, v1)):
            i = vr.find(probe)
            while i != -1:
                if vr[i:i + len(data)] == data[:len(vr) - i][:len(data)] and i + len(data) <= len(vr):
                    vram_hits[name].append({'cena': tag, 'bank': bank, 'tile': i // 16})
                    used.append((name, 'vram%d' % bank, i // 16, len(data) // 16))
                    break
                i = vr.find(probe, i + 1)
    maps = []
    for name, data in streams.items():
        if 32 <= len(data) <= 1024:
            for mname, mm in (('map0', m0), ('attr1', a0)):
                # linhas do tilemap de tela cheia (32 por linha); compara a parte inicial
                for base in (0, 0x400):
                    if mm[base:base + len(data)] == data and any(data):
                        maps.append((name, mname, base))
    screens.append({'cena': tag, 'lcdc': int(z['lcdc']), 'tilesets': used, 'tilemaps': maps})
json.dump(vram_hits, open(os.path.join(outd, 'stream_vram.json'), 'w'), indent=1)
json.dump(screens, open(os.path.join(outd, 'screens.json'), 'w'), indent=1)
print(len(vram_hits), 'fluxos vistos em VRAM;', sum(1 for s in screens if s['tilemaps']), 'cenas com tilemap identificado')

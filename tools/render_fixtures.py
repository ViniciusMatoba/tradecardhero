"""Converte os dumps out/scenes/*/*.npz em fixtures lidas pelo Node e pelo navegador.

Uso:  python tools/render_fixtures.py
Saída: out/render/fixtures/<nome>.bin  e  out/render/fixtures/index.json

Cada .bin: 7 bytes (lcdc,scx,scy,wx,wy,0,0) + vram0(0x2000) + vram1(0x2000) + oam(160) + bgPal(64)
+ objPal(64) + referência do emulador RGB 160x144. Os mapas ($9800) vão para o offset 0x1800 de cada banco.
"""
import glob
import json
import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'out', 'render', 'fixtures')


def load_scene(path):
    """npz -> dict no formato do videoState (+ 'real': RGB 144x160x3, se houver o PNG)."""
    d = np.load(path)
    s = {k: int(d[k]) for k in ('lcdc', 'scx', 'scy', 'wx', 'wy')}
    s['vram0'] = np.concatenate([d['vram0'], d['map0']]).astype(np.uint8)
    s['vram1'] = np.concatenate([d['vram1'], d['attr0']]).astype(np.uint8)
    s['oam'] = d['oam'].astype(np.uint8)
    s['bgPal'] = d['bgp'].astype(np.uint8)
    s['objPal'] = d['obp'].astype(np.uint8)
    real = path[:-4] + '_real.png'
    if os.path.exists(real):
        im = Image.open(real).convert('RGB').resize((160, 144), Image.NEAREST)
        s['real'] = np.asarray(im, np.uint8)
    return s


def scene_paths():
    return sorted(glob.glob(os.path.join(ROOT, 'out', 'scenes', '*', '*.npz')))


def scene_name(path):
    return f'{os.path.basename(os.path.dirname(path))}_{os.path.basename(path)[:-4]}'


def main():
    os.makedirs(OUT, exist_ok=True)
    names = []
    for path in scene_paths():
        s = load_scene(path)
        if 'real' not in s:
            continue
        name = scene_name(path)
        head = bytes([s['lcdc'], s['scx'], s['scy'], s['wx'], s['wy'], 0, 0])
        with open(os.path.join(OUT, name + '.bin'), 'wb') as f:
            f.write(head)
            for k in ('vram0', 'vram1', 'oam', 'bgPal', 'objPal', 'real'):
                f.write(s[k].tobytes())
        names.append(name)
    with open(os.path.join(OUT, 'index.json'), 'w') as f:
        json.dump(names, f)
    print(len(names), 'fixtures em', OUT)


if __name__ == '__main__':
    main()

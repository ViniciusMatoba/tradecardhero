"""Ferramentas do pacote de arte HD (docs/VISUAL.md). Usa os dumps de out/scenes.

  python tools/render_pack.py exportar [--escala 4] [--cinza] [--saida out/render/modelo_pacote]
      Um PNG por (tile, paleta) visto nas cenas + pack.json pronto para redesenhar, folha.png,
      indice.json e, em cenas/, o fundo de cada cena ampliado para pintar por cima.

  python tools/render_pack.py fatiar <cena.npz> <pintura.png> [--saida pasta]
      Recorta uma pintura do FUNDO da cena (160k x 144k) em tiles; só entram os que mudaram.

  python tools/render_pack.py exemplo [--saida out/render/pack_exemplo]
      Gera um pacote de demonstração com arte original feita por código.

Os PNGs exportados são gráficos do jogo: não publicar nem copiar para web/.
"""
import argparse
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw

from render_fixtures import ROOT, load_scene, scene_name, scene_paths

GRAYS = (255, 170, 85, 0)  # índices 0..3 no modo recolor


def fnv1a(data):
    h = 0x811C9DC5
    for b in data:
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h


def tile_key(s, bank, index, pal_bytes):
    tile = bytes(s['vram1' if bank else 'vram0'][index * 16:index * 16 + 16])
    return f'{fnv1a(tile):08x}:{fnv1a(pal_bytes):08x}'


def palette(s, name, n):
    raw = s[name][n * 8:n * 8 + 8]
    out = []
    for c in range(4):
        v = int(raw[c * 2]) | int(raw[c * 2 + 1]) << 8
        out.append(tuple((x << 3) | (x >> 2) for x in (v & 31, (v >> 5) & 31, (v >> 10) & 31)))
    return out, bytes(raw)


def tile_indices(s, bank, index):
    d = s['vram1' if bank else 'vram0'][index * 16:index * 16 + 16].reshape(8, 2)
    bits = np.arange(7, -1, -1)
    return (((d[:, 1, None] >> bits) & 1) << 1) | ((d[:, 0, None] >> bits) & 1)


def bg_tiles(s):
    """Tiles de fundo/janela visíveis: (x, y, banco, índice, atributo, camada)."""
    lcdc = s['lcdc']
    if not lcdc & 0x80:
        return
    win_on = lcdc & 0x20 and s['wx'] <= 166 and s['wy'] < 144
    win_x = s['wx'] - 7

    def one(mapbase, col, row, x, y, layer):
        at = mapbase + row * 32 + col
        tid, attr = int(s['vram0'][at]), int(s['vram1'][at])
        index = tid if lcdc & 0x10 or tid > 127 else 256 + tid
        return x, y, (attr >> 3) & 1, index, attr, layer

    for y in range(-(s['scy'] & 7), 144, 8):
        for x in range(-(s['scx'] & 7), 160, 8):
            if win_on and x >= win_x and y >= s['wy']:
                continue
            yield one(0x1C00 if lcdc & 8 else 0x1800, ((s['scx'] + x) >> 3) & 31,
                      ((s['scy'] + y) >> 3) & 31, x, y, 'fundo')
    if win_on:
        for row, y in enumerate(range(s['wy'], 144, 8)):
            for col, x in enumerate(range(win_x, 160, 8)):
                yield one(0x1C00 if lcdc & 0x40 else 0x1800, col, row, x, y, 'janela')


def sprite_tiles(s):
    lcdc = s['lcdc']
    if not (lcdc & 0x80 and lcdc & 2):
        return
    h16 = bool(lcdc & 4)
    for n in range(40):
        y, x, tid, attr = (int(v) for v in s['oam'][n * 4:n * 4 + 4])
        y -= 16
        x -= 8
        if x <= -8 or x >= 160 or y <= -16 or y >= 144:
            continue
        for part in range(2 if h16 else 1):
            tile = (tid & 0xFE) | part if h16 else tid
            yield x, y + part * 8, (attr >> 3) & 1, tile, attr, 'sprite'


def bg_image(s):
    """Só o fundo (sem sprites), RGB 144x160x3, como o renderizador desenha."""
    img = np.zeros((144, 160, 3), np.uint8)
    img[:] = 248
    pals = [np.array(palette(s, 'bgPal', p)[0], np.uint8) for p in range(8)]
    win_x = s['wx'] - 7
    for x, y, bank, index, attr, layer in bg_tiles(s):
        t = tile_indices(s, bank, index)
        if attr & 0x20:
            t = t[:, ::-1]
        if attr & 0x40:
            t = t[::-1]
        rgb = pals[attr & 7][t]
        for ry in range(8):
            for rx in range(8):
                py, px = y + ry, x + rx
                if not (0 <= py < 144 and 0 <= px < 160):
                    continue
                if layer == 'janela' and (px < win_x or py < s['wy']):
                    continue
                img[py, px] = rgb[ry, rx]
    return img


def upscale(a, k):
    return np.repeat(np.repeat(a, k, 0), k, 1)


def tile_png(s, bank, index, pal, sprite, scale, gray):
    t = tile_indices(s, bank, index)
    colors = [(g, g, g) for g in GRAYS] if gray else pal
    rgba = np.zeros((8, 8, 4), np.uint8)
    rgba[..., :3] = np.array(colors, np.uint8)[t]
    rgba[..., 3] = np.where((t == 0) & sprite, 0, 255)
    return Image.fromarray(upscale(rgba, scale), 'RGBA')


def save_pack(folder, tiles):
    with open(os.path.join(folder, 'pack.json'), 'w') as f:
        json.dump({'version': 1, 'tiles': tiles}, f, indent=1)


def exportar(args):
    out = args.saida or os.path.join(ROOT, 'out', 'render', 'modelo_pacote')
    os.makedirs(os.path.join(out, 'tiles'), exist_ok=True)
    os.makedirs(os.path.join(out, 'cenas'), exist_ok=True)
    tiles, index, images = {}, {}, []
    for path in scene_paths():
        s = load_scene(path)
        name = scene_name(path)
        if s['lcdc'] & 0x80:
            Image.fromarray(upscale(bg_image(s), args.escala)).save(os.path.join(out, 'cenas', name + '_fundo.png'))
        for x, y, bank, idx, attr, layer in list(bg_tiles(s)) + list(sprite_tiles(s)):
            sprite = layer == 'sprite'
            pal, raw = palette(s, 'objPal' if sprite else 'bgPal', attr & 7)
            key = tile_key(s, bank, idx, raw)
            t = tile_indices(s, bank, idx)
            if (t == t[0, 0]).all():  # tile liso (ou sprite vazio): nada a redesenhar
                continue
            entry = index.setdefault(key, {'tipo': layer, 'cenas': {}})
            entry['cenas'].setdefault(name, []).append([x, y])
            if key not in tiles:
                fname = 'tiles/' + key.replace(':', '_') + '.png'
                img = tile_png(s, bank, idx, pal, sprite, args.escala, args.cinza)
                img.save(os.path.join(out, fname))
                tiles[key] = {'src': fname, **({'recolor': True} if args.cinza else {})}
                images.append(img)
    save_pack(out, tiles)
    with open(os.path.join(out, 'indice.json'), 'w') as f:
        json.dump(index, f)
    cols = 32
    sheet = Image.new('RGBA', (cols * 34, max(1, math.ceil(len(images) / cols)) * 34), (255, 0, 255, 255))
    for i, img in enumerate(images):
        sheet.alpha_composite(img.resize((32, 32), Image.NEAREST), ((i % cols) * 34 + 1, (i // cols) * 34 + 1))
    sheet.save(os.path.join(out, 'folha.png'))
    print(len(tiles), 'tiles exportados em', out)


def fatiar_em(s, painting, out, tiles):
    """painting: imagem RGB(A) do fundo, múltipla inteira de 160x144. Acrescenta em `tiles`."""
    k = painting.width // 160
    if (painting.width, painting.height) != (160 * k, 144 * k):
        raise SystemExit('a pintura precisa medir 160k x 144k')
    pix = np.asarray(painting.convert('RGBA'), np.int16)
    ref = upscale(bg_image(s), k).astype(np.int16)
    os.makedirs(os.path.join(out, 'tiles'), exist_ok=True)
    done, changed_pos, total_pos, conflicts = {}, {}, {}, 0
    for x, y, bank, idx, attr, layer in bg_tiles(s):
        if x < 0 or y < 0 or x > 152 or y > 136:
            continue
        key = tile_key(s, bank, idx, palette(s, 'bgPal', attr & 7)[1])
        total_pos[key] = total_pos.get(key, 0) + 1
        box = (slice(y * k, (y + 8) * k), slice(x * k, (x + 8) * k))
        if np.abs(pix[box][..., :3] - ref[box]).max() <= 8:
            continue
        changed_pos[key] = changed_pos.get(key, 0) + 1
        art = pix[box].astype(np.uint8)
        if attr & 0x20:
            art = art[:, ::-1]
        if attr & 0x40:
            art = art[::-1]
        if key in done:
            conflicts += int(np.abs(done[key].astype(int) - art.astype(int)).mean() > 6)
            continue
        done[key] = art
        fname = 'tiles/' + key.replace(':', '_') + '.png'
        Image.fromarray(np.ascontiguousarray(art), 'RGBA').save(os.path.join(out, fname))
        tiles[key] = {'src': fname}
    partial = sum(1 for key in done if changed_pos[key] < total_pos[key])
    print(f'{len(done)} tiles novos; {conflicts} posições com pintura diferente para o mesmo tile (vale a 1a); '
          f'{partial} tiles pintados só em parte das posições (a arte vale para todas)')


def fatiar(args):
    out = args.saida or os.path.join(ROOT, 'out', 'render', 'meu_pacote')
    os.makedirs(out, exist_ok=True)
    tiles = {}
    existing = os.path.join(out, 'pack.json')
    if os.path.exists(existing):
        tiles = json.load(open(existing))['tiles']
    fatiar_em(load_scene(args.cena), Image.open(args.pintura), out, tiles)
    save_pack(out, tiles)


# ---------------------------------------------------------------- pacote de exemplo

EXAMPLE_SCENE = os.path.join(ROOT, 'out', 'scenes', 'battle', 'scene_011_estado0A_seed11_f00359.npz')
K, SS = 4, 4  # arte em 4x, desenhada com superamostragem 4x


def smooth(size, draw_fn):
    big = Image.new('RGBA', (size[0] * K * SS, size[1] * K * SS), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(big), K * SS)
    return big.resize((size[0] * K, size[1] * K), Image.LANCZOS)


def grass_tile(base):
    """Grama 8x8 que se repete sem emendas."""
    random.seed(7)

    def draw(d, u):
        d.rectangle([0, 0, 8 * u, 8 * u], fill=base + (255,))
        for i in range(14):
            x, y = random.random() * 8, random.random() * 8
            lean, size = random.uniform(-.5, .5), random.uniform(.8, 1.7)
            f = 0.82 if i % 3 else 1.14
            color = tuple(min(255, int(c * f)) for c in base) + (255,)
            for dx in (-8, 0, 8):
                for dy in (-8, 0, 8):
                    d.line([((x + dx) * u, (y + dy) * u), ((x + dx + lean) * u, (y + dy - size) * u)],
                           fill=color, width=int(u * .28))
    return smooth((8, 8), draw)


def arrow(d, u, cx, top, down):
    """Marcador triangular chanfrado (original: 11x5 px)."""
    w, h = 5.6, 5.0
    tip, base = (top + h, top) if down else (top, top + h)
    pts = [(cx - w, base), (cx + w, base), (cx, tip)]
    d.polygon([(x * u, (y + .8) * u) for x, y in pts], fill=(30, 110, 40, 110))
    d.polygon([(x * u, y * u) for x, y in pts], fill=(30, 72, 220, 255))
    inner = [(cx - w * .68, base + (.55 if down else -1.15)), (cx + w * .68, base + (.55 if down else -1.15)),
             (cx, tip + (-1.5 if down else 1.4))]
    d.polygon([(x * u, y * u) for x, y in inner], fill=(250, 252, 255, 255))


def gem(d, u, cx, cy):
    """Gema de HP com brilho."""
    for r, color in ((1.0, (10, 30, 20, 255)), (.84, (0, 110, 40, 255)), (.66, (20, 170, 60, 255)),
                     (.44, (90, 225, 100, 255))):
        shift = (1 - r) * .7
        d.ellipse([(cx - 2.4 * r - shift) * u, (cy - 3.1 * r - shift) * u,
                   (cx + 2.4 * r - shift) * u, (cy + 3.1 * r - shift) * u], fill=color)
    d.ellipse([(cx - 1.55) * u, (cy - 2.2) * u, (cx - .45) * u, (cy - .8) * u], fill=(240, 255, 240, 255))


def exemplo(args):
    out = args.saida or os.path.join(ROOT, 'out', 'render', 'pack_exemplo')
    os.makedirs(os.path.join(out, 'tiles'), exist_ok=True)
    s = load_scene(EXAMPLE_SCENE)
    ref = bg_image(s)
    grass_rgb = tuple(int(v) for v in ref[20, 20])
    grass = grass_tile(grass_rgb)
    painting = Image.fromarray(upscale(ref, K)).convert('RGBA')
    # grama em toda posição que é tile liso de grama
    for x, y, bank, idx, attr, layer in bg_tiles(s):
        t = tile_indices(s, bank, idx)
        if (t == t[0, 0]).all() and tuple(palette(s, 'bgPal', attr & 7)[0][t[0, 0]]) == grass_rgb:
            painting.paste(grass, (x * K, y * K))

    # apaga as formas antigas com grama e desenha as novas por cima
    def clear(x0, y0, x1, y1):
        for ty in range(y0 // 8 * 8, y1, 8):
            for tx in range(x0 // 8 * 8, x1, 8):
                painting.paste(grass, (tx * K, ty * K))

    layer = Image.new('RGBA', (160, 144), 0)
    layer = smooth(layer.size, lambda d, u: [
        arrow(d, u, 56.5, 33.8, True), arrow(d, u, 112.5, 33.8, True),
        arrow(d, u, 47.5, 50.6, False), arrow(d, u, 103.5, 50.6, False),
        gem(d, u, 10.5, 4.8), gem(d, u, 14.0, 4.8), gem(d, u, 131.5, 4.8),
        gem(d, u, 3.3, 76.8), gem(d, u, 147.3, 76.8), gem(d, u, 150.3, 76.8),
    ])
    for box in ((48, 32, 64, 40), (104, 32, 120, 40), (40, 48, 56, 56), (96, 48, 112, 56),
                (8, 0, 24, 8), (128, 0, 136, 8), (0, 72, 8, 80), (144, 72, 152, 80)):
        clear(*box)
    painting.alpha_composite(layer)

    tiles = {}
    fatiar_em(s, painting, out, tiles)

    # um sprite: o indicador "continua" (▼), agora dourado e antisserrilhado, com transparência
    for x, y, bank, idx, attr, _ in sprite_tiles(s):
        key = tile_key(s, bank, idx, palette(s, 'objPal', attr & 7)[1])

        def chevron(d, u):
            d.polygon([(.3 * u, 1.2 * u), (7.7 * u, 1.2 * u), (4 * u, 7.6 * u)], fill=(90, 50, 0, 255))
            d.polygon([(1.3 * u, 1.9 * u), (6.7 * u, 1.9 * u), (4 * u, 6.5 * u)], fill=(255, 196, 40, 255))
            d.polygon([(1.9 * u, 2.3 * u), (6.1 * u, 2.3 * u), (5.4 * u, 3.4 * u), (2.6 * u, 3.4 * u)],
                      fill=(255, 240, 170, 255))

        art = smooth((8, 8), chevron)
        if attr & 0x20:
            art = art.transpose(Image.FLIP_LEFT_RIGHT)
        if attr & 0x40:
            art = art.transpose(Image.FLIP_TOP_BOTTOM)
        fname = 'tiles/' + key.replace(':', '_') + '.png'
        art.save(os.path.join(out, fname))
        tiles[key] = {'src': fname}
    save_pack(out, tiles)
    painting.save(os.path.join(out, 'pintura_exemplo.png'))
    print(len(tiles), 'entradas em', os.path.join(out, 'pack.json'))


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    e = sub.add_parser('exportar')
    e.add_argument('--escala', type=int, default=4)
    e.add_argument('--cinza', action='store_true')
    e.add_argument('--saida')
    f = sub.add_parser('fatiar')
    f.add_argument('cena')
    f.add_argument('pintura')
    f.add_argument('--saida')
    x = sub.add_parser('exemplo')
    x.add_argument('--saida')
    args = ap.parse_args()
    {'exportar': exportar, 'fatiar': fatiar, 'exemplo': exemplo}[args.cmd](args)


if __name__ == '__main__':
    main()

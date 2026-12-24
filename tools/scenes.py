"""Captura 'cenas' do jogo no PyBoy e as remonta a partir de VRAM/tilemaps/atributos/paletas CGB.
Paletas: buffer em WRAM banco 2 $D080 (64 B BG + 64 B OBJ), copiado para BCPD/OCPD pela rotina 00:0C57.

Uso:  python scenes.py <rom> <pasta_out> [frames=3000] [estado.state ...]
Saida: <out>/scene_NNN_fFFFFF.png (remontada), .._real.png (emulador), .._bg.png (mapa 256x256 inteiro),
       .._tiles.png (folha de tiles colorida), scenes.json (paletas + hashes + similaridade).
"""
import sys, os, json, hashlib
import numpy as np
from PIL import Image
from pyboy import PyBoy


def rgb555(v):
    r, g, b = v & 31, (v >> 5) & 31, (v >> 10) & 31
    return ((r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2))


def read_pals(pb, start):
    raw = pb.memory[2, start:start + 64]
    pals = []
    for p in range(8):
        pals.append([rgb555(raw[p * 8 + c * 2] | raw[p * 8 + c * 2 + 1] << 8) for c in range(4)])
    return pals


def decode_tiles(vram):
    """vram: 6144 bytes -> array (384,8,8) de indices 0..3"""
    d = np.frombuffer(bytes(vram), dtype=np.uint8).reshape(384, 8, 2)
    lo, hi = d[:, :, 0], d[:, :, 1]
    bits = np.arange(7, -1, -1)
    return (((hi[:, :, None] >> bits) & 1) << 1) | ((lo[:, :, None] >> bits) & 1)


def vr(m, bank, a):
    """2 KB de VRAM (dois mapas) em partes, pois o fim exclusivo em $A000 estoura."""
    return m[bank, a:a + 0x400] + m[bank, a + 0x400:a + 0x7FF] + [m[bank, a + 0x7FF]]


def snapshot(pb):
    m = pb.memory
    s = {
        'lcdc': m[0xFF40], 'scy': m[0xFF42], 'scx': m[0xFF43], 'wy': m[0xFF4A], 'wx': m[0xFF4B],
        'vram0': m[0, 0x8000:0x9800], 'vram1': m[1, 0x8000:0x9800],
        'map0': vr(m, 0, 0x9800), 'attr0': vr(m, 1, 0x9800),
        'bgp': read_pals(pb, 0xD080), 'obp': read_pals(pb, 0xD0C0),
        'bgp_raw': pb.memory[2, 0xD080:0xD0C0], 'obp_raw': pb.memory[2, 0xD0C0:0xD100],
        'oam': m[0xFE00:0xFEA0],
    }
    return s


def render_bg(s, mapbase, full=False):
    """Renderiza mapa 32x32 (256x256) com atributos CGB. Retorna array (256,256,3)."""
    t0 = decode_tiles(s['vram0'])
    t1 = decode_tiles(s['vram1'])
    out = np.zeros((256, 256, 3), np.uint8)
    unsigned = bool(s['lcdc'] & 0x10)
    off = mapbase - 0x9800
    for ty in range(32):
        for tx in range(32):
            i = off + ty * 32 + tx
            tid = s['map0'][i]
            at = s['attr0'][i]
            # modo signed: base $9000 = tile 256 do bloco; ids 128..255 caem em $8800..$8FFF
            idx = tid if unsigned else (tid if tid > 127 else 256 + tid)
            tile = (t1 if at & 8 else t0)[idx % 384]
            if at & 0x20:
                tile = tile[:, ::-1]
            if at & 0x40:
                tile = tile[::-1, :]
            pal = np.array(s['bgp'][at & 7], np.uint8)
            out[ty * 8:ty * 8 + 8, tx * 8:tx * 8 + 8] = pal[tile]
    return out


def compose(s):
    lcdc = s['lcdc']
    bgmap = 0x9C00 if lcdc & 8 else 0x9800
    bg = render_bg(s, bgmap)
    ys = (np.arange(144) + s['scy']) % 256
    xs = (np.arange(160) + s['scx']) % 256
    img = bg[ys][:, xs].copy()
    if lcdc & 0x20 and s['wx'] <= 166 and s['wy'] < 144:
        win = render_bg(s, 0x9C00 if lcdc & 0x40 else 0x9800)
        wx = s['wx'] - 7
        for y in range(s['wy'], 144):
            for x in range(max(wx, 0), 160):
                img[y, x] = win[y - s['wy'], x - wx]
    if lcdc & 2:
        t0, t1 = decode_tiles(s['vram0']), decode_tiles(s['vram1'])
        h16 = bool(lcdc & 4)
        for n in range(39, -1, -1):
            y, x, tid, at = s['oam'][n * 4:n * 4 + 4]
            y -= 16
            x -= 8
            for part in range(2 if h16 else 1):
                t = (tid & 0xFE) + part if h16 else tid
                tile = (t1 if at & 8 else t0)[t]
                if at & 0x20:
                    tile = tile[:, ::-1]
                if at & 0x40:
                    tile = tile[::-1, :]
                if h16 and at & 0x40:
                    yy = y + (8 if part == 0 else 0)
                else:
                    yy = y + part * 8
                pal = s['obp'][at & 7]
                for ry in range(8):
                    for rx in range(8):
                        c = tile[ry, rx]
                        py, px = yy + ry, x + rx
                        if c and 0 <= py < 144 and 0 <= px < 160:
                            img[py, px] = pal[c]
    return img


def tilesheet(s, bank, pal):
    t = decode_tiles(s['vram1' if bank else 'vram0'])
    sheet = np.zeros((24 * 8, 16 * 8, 3), np.uint8)
    p = np.array(s['bgp'][pal], np.uint8)
    for i in range(384):
        sheet[(i // 16) * 8:(i // 16) * 8 + 8, (i % 16) * 8:(i % 16) * 8 + 8] = p[t[i]]
    return sheet


def main():
    rom, out = sys.argv[1], sys.argv[2]
    frames = int(sys.argv[3]) if len(sys.argv) > 3 else 3000
    states = sys.argv[4:]
    os.makedirs(out, exist_ok=True)
    pb = PyBoy(rom, window='null', sound_emulated=False)
    pb.set_emulation_speed(0)
    seen, log = {}, []

    def grab(tag):
        s = snapshot(pb)
        h = hashlib.sha1(bytes(s['vram0']) + bytes(s['vram1']) + bytes(s['map0']) + bytes(s['attr0'])
                         + str(s['bgp']).encode() + str(s['oam']).encode()).hexdigest()[:10]
        if h in seen:
            return
        n = len(seen)
        seen[h] = n
        mine = compose(s)
        real = np.asarray(pb.screen.image.convert('RGB'))
        sim = float((np.abs(mine.astype(int) - real.astype(int)).sum(2) < 24).mean())
        base = os.path.join(out, f'scene_{n:03d}_{tag}')
        Image.fromarray(mine).resize((480, 432), Image.NEAREST).save(base + '.png')
        Image.fromarray(real).resize((480, 432), Image.NEAREST).save(base + '_real.png')
        Image.fromarray(render_bg(s, 0x9C00 if s['lcdc'] & 8 else 0x9800)).save(base + '_bg.png')
        Image.fromarray(tilesheet(s, 0, 0)).resize((512, 768), Image.NEAREST).save(base + '_tiles.png')
        if sim >= 0.99:
            np.savez_compressed(base + '.npz', lcdc=s['lcdc'], scx=s['scx'], scy=s['scy'], wx=s['wx'], wy=s['wy'],
                                vram0=np.array(s['vram0'], np.uint8), vram1=np.array(s['vram1'], np.uint8),
                                map0=np.array(s['map0'], np.uint8), attr0=np.array(s['attr0'], np.uint8),
                                bgp=np.array(s['bgp_raw'], np.uint8), obp=np.array(s['obp_raw'], np.uint8),
                                oam=np.array(s['oam'], np.uint8))
        log.append({'n': n, 'tag': tag, 'hash': h, 'similaridade': round(sim, 3), 'lcdc': s['lcdc'],
                    'bgp': [['%02X%02X%02X' % c for c in p] for p in s['bgp']],
                    'obp': [['%02X%02X%02X' % c for c in p] for p in s['obp']]})

    for st in states:
        with open(st, 'rb') as f:
            pb.load_state(f)
        for f in range(1500):
            if f % 45 == 10:
                pb.button('a', 6)
            pb.tick(1, f % 30 == 29)
            if f % 30 == 29:
                grab(f'{os.path.splitext(os.path.basename(st))[0]}_f{f:05d}')
    if not states:
        for f in range(frames):
            if f % 90 == 30:
                pb.button('start', 6)
            if f % 90 == 60:
                pb.button('a', 6)
            pb.tick(1, f % 30 == 29)
            if f % 30 == 29:
                grab(f'f{f:05d}')
    json.dump(log, open(os.path.join(out, 'scenes.json'), 'w'), indent=1)
    print(len(log), 'cenas; similaridade media', np.mean([l['similaridade'] for l in log]).round(3))
    pb.stop()


if __name__ == '__main__':
    main()

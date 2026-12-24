"""Roda ate um frame com dialogo na tela, extrai tiles da VRAM e procura os padroes na ROM.
Uso: python cards_font.py <rom> <frame_alvo> <pasta_out>
"""
import sys, os, collections
from pyboy import PyBoy
from PIL import Image

rom_path, target, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
os.makedirs(out, exist_ok=True)
rom = open(rom_path, 'rb').read()
pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
for f in range(target):
    if f % 90 == 30:
        pb.button('start', 6)
    if f % 90 == 60:
        pb.button('a', 6)
    pb.tick(1, f == target - 1)
pb.screen.image.convert('RGB').resize((480, 432)).save(os.path.join(out, 'tela.png'))

# VRAM: tiles bank 0 e bank 1 (CGB)
def vram(bank):
    try:
        return bytes(pb.memory[bank, 0x8000:0x9800])
    except Exception as e:
        print('bank', bank, 'erro', e)
        return b''

v0, v1 = vram(0), vram(1)
print('vram0', len(v0), 'vram1', len(v1), 'iguais?', v0 == v1)
for nm, v in (('v0', v0), ('v1', v1)):
    open(os.path.join(out, f'{nm}.bin'), 'wb').write(v)
    n = len(v) // 16
    im = Image.new('L', (16 * 8, (n // 16) * 8), 255)
    px = im.load()
    for t in range(n):
        for y in range(8):
            lo, hi = v[t * 16 + y * 2], v[t * 16 + y * 2 + 1]
            for x in range(8):
                b = 7 - x
                px[(t % 16) * 8 + x, (t // 16) * 8 + y] = [255, 170, 85, 0][((hi >> b) & 1) << 1 | ((lo >> b) & 1)]
    im.resize((im.width * 3, im.height * 3), Image.NEAREST).save(os.path.join(out, f'{nm}_tiles.png'))

# procurar tiles nao-vazios (16 bytes) cru na ROM
idx = collections.defaultdict(list)
found = 0
tot = 0
for nm, v in (('v0', v0), ('v1', v1)):
    for t in range(len(v) // 16):
        tile = v[t * 16:(t + 1) * 16]
        if tile.count(0) >= 12 or tile.count(0xFF) >= 12 or len(set(tile)) < 4:
            continue
        tot += 1
        p = rom.find(tile)
        if p >= 0:
            found += 1
            print(f'{nm} tile {t:03X} -> ROM {p:06X} (banco {p // 0x4000:02X}:{p % 0x4000 + 0x4000:04X})')
print('tiles testados', tot, 'achados crus na ROM', found)
pb.stop()

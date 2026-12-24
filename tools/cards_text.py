"""Anda pelo jogo ate aparecer caixa de dialogo; captura WRAM/VRAM/tela e procura sequencias da WRAM na ROM.
Uso: python cards_text.py <rom> <pasta_out> <frames> [seed]
"""
import sys, os, random
from pyboy import PyBoy
from PIL import Image

rom_path, out, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
os.makedirs(out, exist_ok=True)
random.seed(seed)
rom = open(rom_path, 'rb').read()
pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)


def is_dialog(im):
    # logo "CARD HERO" fica no canto inferior direito da barra; no dialogo a regiao fica clara/uniforme
    reg = im.crop((100, 118, 156, 140)).convert('L')
    px = list(reg.getdata())
    dark = sum(1 for p in px if p < 110)
    return dark < 25


caps = 0
hold_left = 0
cool = 0
for f in range(frames):
    if f < 2400:
        if f % 90 == 30:
            pb.button('start', 6)
        if f % 90 == 60:
            pb.button('a', 6)
    elif hold_left <= 0:
        r = random.random()
        if r < 0.35:
            pb.button('a', 4)
            hold_left = 10
        else:
            d = random.choice(['up', 'down', 'left', 'right'])
            hold_left = random.choice([10, 20, 40])
            pb.button(d, hold_left)
    hold_left -= 1
    rend = (f % 15 == 0) and f > 2400
    pb.tick(1, rend)
    if rend and cool <= 0:
        im = pb.screen.image.convert('RGB')
        if is_dialog(im):
            # espera o texto terminar de aparecer
            for _ in range(90):
                pb.tick(1, False)
            pb.tick(1, True)
            im = pb.screen.image.convert('RGB')
            im.resize((480, 432)).save(os.path.join(out, f'dlg{caps}_f{f}.png'))
            open(os.path.join(out, f'dlg{caps}_wram.bin'), 'wb').write(bytes(pb.memory[0xC000:0xE000]))
            open(os.path.join(out, f'dlg{caps}_vram0.bin'), 'wb').write(bytes(pb.memory[0, 0x8000:0x9800]))
            caps += 1
            cool = 400
            if caps >= 6:
                break
    cool -= 1
print('capturas:', caps, 'frame', f)
pb.stop()

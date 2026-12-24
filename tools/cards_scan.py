"""Explora o jogo (andar/A aleatorio) e procura n-gramas da tabela do banco 0x20 na WRAM.
Uso: python cards_scan.py <rom> <frames> <pasta_out> [seed]
Salva estado + tela quando algum n-grama (len>=8, >=5 valores distintos) aparece na WRAM.
"""
import sys, os, random
from pyboy import PyBoy

rom_path, frames, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
os.makedirs(out, exist_ok=True)
random.seed(seed)
rom = open(rom_path, 'rb').read()
blk = rom[0x20 * 0x4000: 0x20 * 0x4000 + 0x1115]
L = 8
grams = {}
for off in range(0, 0x1115 - L):
    g = blk[off:off + L]
    if len(set(g)) >= 5:
        grams.setdefault(g, off)
print('n-gramas', len(grams))
pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
hold_left = 0
logf = open(os.path.join(out, 'scan.log'), 'w')
nsave = 0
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
    pb.tick(1, False)
    if f % 60 == 0:
        ram = bytes(pb.memory[0xC000:0xE000])
        hits = []
        for i in range(len(ram) - L):
            g = ram[i:i + L]
            if g in grams:
                hits.append((0xC000 + i, grams[g]))
        if hits:
            logf.write(f'{f}: {len(hits)} hits ex.: ' + ', '.join(f'WRAM{a:04X}<-blk{o:04X}' for a, o in hits[:6]) + '\n')
            logf.flush()
            if nsave < 8:
                with open(os.path.join(out, f'hit{nsave}_f{f}.state'), 'wb') as fh:
                    pb.save_state(fh)
                open(os.path.join(out, f'hit{nsave}_wram.bin'), 'wb').write(ram)
                pb.tick(1, True)
                pb.screen.image.convert('RGB').resize((480, 432)).save(os.path.join(out, f'hit{nsave}_f{f}.png'))
                nsave += 1
print('fim', f)
pb.stop()

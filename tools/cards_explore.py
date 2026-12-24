"""Exploracao automatica: anda aleatoriamente, aperta A, salva screenshots de telas novas.
Uso: python cards_explore.py <rom> <pasta_out> <frames> [seed]
Registra (HRAM FFF2 = modo?, FFCA = banco atual) quando mudam.
"""
import sys, os, random, hashlib
from pyboy import PyBoy

rom_path, out, frames = sys.argv[1], sys.argv[2], int(sys.argv[3])
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
os.makedirs(out, exist_ok=True)
random.seed(seed)
pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
hashes = set()
last = None
log = open(os.path.join(out, 'log.txt'), 'w')
n = 0
hold = None
hold_left = 0
for f in range(frames):
    if f < 2400:
        if f % 90 == 30:
            pb.button('start', 6)
        if f % 90 == 60:
            pb.button('a', 6)
    else:
        if hold_left <= 0:
            r = random.random()
            if r < 0.25:
                pb.button('a', 4)
                hold_left = 8
            elif r < 0.30:
                pb.button('b', 4)
                hold_left = 8
            else:
                hold = random.choice(['up', 'down', 'left', 'right'])
                hold_left = random.choice([10, 20, 40])
                pb.button(hold, hold_left)
        hold_left -= 1
    do_render = (f % 30 == 0)
    pb.tick(1, do_render)
    if do_render:
        im = pb.screen.image.convert('RGB')
        h = hashlib.md5(im.resize((40, 36)).tobytes()).hexdigest()
        mode = (pb.memory[0xFFF2], pb.memory[0xFFCA])
        if mode != last:
            log.write(f'{f} mode(FFF2,FFCA)={mode}\n')
            last = mode
        if h not in hashes and n < 400:
            hashes.add(h)
            im.save(os.path.join(out, f's{n:03d}_f{f:06d}.png'))
            n += 1
    if f % 5000 == 0:
        with open(os.path.join(out, f'st_{f:06d}.state'), 'wb') as fh:
            pb.save_state(fh)
log.close()
print('telas novas:', n)
pb.stop()

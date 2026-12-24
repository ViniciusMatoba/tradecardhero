"""Forca cada estado ($C0B1) a partir do mapa inicial e salva screenshot depois de N frames.
Uso: python statejump.py <rom> <pasta_saida> [frames_apos=240]
Ferramenta de analise: escrevemos a variavel de estado direto na WRAM do emulador.
"""
import sys, os, io
from pyboy import PyBoy

rom, out = sys.argv[1], sys.argv[2]
after = int(sys.argv[3]) if len(sys.argv) > 3 else 240
os.makedirs(out, exist_ok=True)
pb = PyBoy(rom, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
m = pb.memory
for f in range(3000):
    if f % 40 == 10:
        pb.button('a', 4)
    pb.tick(1, False)
print('estado base:', hex(m[0xC0B1]))
buf = io.BytesIO()
pb.save_state(buf)
for st in range(0x56):
    buf.seek(0)
    pb.load_state(buf)
    m[0xC0B1] = st
    seq = []
    for f in range(after):
        pb.tick(1, False)
        s = m[0xC0B1]
        if not seq or seq[-1] != s:
            seq.append(s)
        if f == after - 1:
            pb.screen.image.convert('RGB').save(os.path.join(out, f'st{st:02X}.png'))
    print(f'estado {st:02X} -> sequencia', ' '.join(f'{x:02X}' for x in seq[:12]), f'bank={m[0xFFCA]:02X}', flush=True)
pb.stop()

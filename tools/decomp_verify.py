"""Valida o descompressor: roda o jogo no PyBoy e procura blocos descomprimidos dentro da VRAM.
Uso: python decomp_verify.py <rom> <csv_blocks> [frames]
"""
import sys, os, csv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from decomp import decompress
from pyboy import PyBoy

rom_path, csv_path = sys.argv[1], sys.argv[2]
frames = int(sys.argv[3]) if len(sys.argv) > 3 else 1500
rom = open(rom_path, 'rb').read()

blocks = {}
for r in csv.DictReader(open(csv_path)):
    if r['status'].startswith('ok') and r['destino'] in ('8000', '8800', '9000', '9800', '8B00', '9040', '9280', '8030'):
        key = (int(r['banco'], 16), int(r['origem'], 16))
        if key in blocks:
            continue
        data, _ = decompress(rom, *key)
        if len(data) >= 64:
            blocks[key] = data
print('blocos candidatos a VRAM:', len(blocks))

pb = PyBoy(rom_path, window='null', sound_emulated=False)
pb.set_emulation_speed(0)
found = {}
for f in range(frames):
    if f % 90 == 30:
        pb.button('start', 6)
    if f % 90 == 60:
        pb.button('a', 6)
    pb.tick(1, False)
    if f % 5 == 0:
        vr = bytes(pb.memory[0x8000:0x9800])
        try:
            vr1 = bytes(pb.memory[1, 0x8000:0x9800])
        except Exception:
            vr1 = b''
        blob = vr + b'\x00' * 16 + vr1
        for k, d in blocks.items():
            if k in found:
                continue
            probe = d[:48] if len(d) >= 48 else d
            if probe in blob:
                found[k] = f
pb.stop()
print(f'validados na VRAM: {len(found)} de {len(blocks)}')
for k, f in sorted(found.items()):
    print(f'  banco {k[0]:02X}:{k[1]:04X} apareceu no frame {f}')

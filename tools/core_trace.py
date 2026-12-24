"""Rastro leve do PyBoy, uma linha por leitura de joypad, para achar onde o nucleo diverge.

Uso: python tools/core_trace.py <script.json> <saida.txt> <leituras>
Colunas: leitura vblanks timers rng(FFCF FFD0) estado banco
Compare com: node web/tests/core_trace.mjs <saida.txt>
"""
import io, json, os, sys, time

time.time = lambda: 1700000000.0
from pyboy import PyBoy  # noqa: E402

script = json.load(open(sys.argv[1]))
total = int(sys.argv[3])
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rom = open(os.path.join(ROOT, 'rom', 'cardhero.gbc'), 'rb').read()
pb = PyBoy(io.BytesIO(rom), ram_file=io.BytesIO(bytes(32768)), window='null', sound_emulated=True)  # sem isso NRxx le 0 e o jogo diverge
pb.set_emulation_speed(0)
m = pb.memory
BITS = ['a', 'b', 'select', 'start', 'right', 'left', 'up', 'down']
cnt = {'read': 0, 'vb': 0, 'tm': 0}
out = open(sys.argv[2], 'w')


seen = []  # botoes que o jogo de fato calculou em cada leitura ($FFB0)


def on_read(_):
    # o PyBoy repete o hook se uma interrupcao cair na instrucao: cada leitura e um par entrada -> fim
    if len(seen) != cnt['read']:
        return
    cnt['read'] += 1
    out.write(f"{cnt['read']} {cnt['vb']} {cnt['tm']} {m[0xFFCF]:02x}{m[0xFFD0]:02x} {m[0xC0B1]:02x} {m[0xFFCA]:02x}\n")


def bump(k):
    cnt[k] += 1


cur = 0
pb.hook_register(0, 0x05B8, on_read, None)


def on_read_done(_):  # $FFB0 ja atualizado
    if len(seen) < cnt['read']:
        seen.append(m[0xFFB0])


pb.hook_register(0, 0x05DA, on_read_done, None)
pb.hook_register(0, 0x0231, bump, 'vb')
pb.hook_register(0, 0x0364, bump, 'tm')
si = frame = 0
while cnt['read'] < total and frame < total * 8 + 2000:
    while si < len(script) and script[si][0] <= cnt['read']:
        mask = script[si][1]
        for i, name in enumerate(BITS):
            if (mask ^ cur) & (1 << i):
                (pb.button_press if mask & (1 << i) else pb.button_release)(name)
        cur = mask
        si += 1
    pb.tick(1, True)
    frame += 1
pb.stop(save=False)
out.close()
json.dump(seen, open(sys.argv[2] + '.inputs.json', 'w'))

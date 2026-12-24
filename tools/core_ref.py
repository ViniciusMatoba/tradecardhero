"""Gera a referencia no PyBoy para web/tests/core_compare.mjs.

Uso: python tools/core_ref.py <pasta_saida> [--reads N] [--every K] [--seed S] [--script script.json] [--ram save] [--state s]

Sincronia: o "tempo" das entradas e a quantidade de leituras do joypad (rotina 00:05B8), que e igual nos dois
emuladores mesmo que o boot e o alinhamento de quadros difiram. O relogio do cartucho e congelado.
Nunca toca nos .ram/.rtc ao lado da ROM (a ROM e passada como BytesIO).

Saida: <pasta>/script.json, <pasta>/inputs.json (mascara vista por cada leitura, usada pelo teste em node)
e <pasta>/ref.bin (um registro fixo por ponto de verificacao).
"""
import argparse, io, json, os, random, struct, time

FIXED_NOW = 1700000000.0
time.time = lambda: FIXED_NOW  # o RTC do PyBoy usa time.time()

from pyboy import PyBoy  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('--reads', type=int, default=6000, help='leituras de joypad a simular')
ap.add_argument('--every', type=int, default=100, help='intervalo entre pontos de verificacao')
ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--script', help='usar um script.json existente')
ap.add_argument('--start', type=int, default=0, help='so grava a partir desta leitura')
ap.add_argument('--state', help='savestate do PyBoy de onde partir (ex.: out/explore/estado0A_seed11.state);'
                ' o estado da maquina e exportado em transplant.json para o nucleo continuar do mesmo ponto')
ap.add_argument('--ram', help='save do cartucho (32 KB) para continuar de onde o jogador parou; so leitura')
args = ap.parse_args()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rom = open(os.path.join(ROOT, 'rom', 'cardhero.gbc'), 'rb').read()
os.makedirs(args.out, exist_ok=True)

BITS = ['a', 'b', 'select', 'start', 'right', 'left', 'up', 'down']


def make_script(n, seed):
    """lista de [leitura_inicial, mascara]; a mascara vale ate a proxima entrada"""
    rnd = random.Random(seed)
    ev, t = [[0, 0]], 40
    while t < n:
        b = rnd.choice([1, 1, 1, 1, 2, 64, 128, 32, 16, 8])
        hold = rnd.choice([3, 4, 8, 16, 32]) if b >= 16 else 3
        ev.append([t, b])
        ev.append([t + hold, 0])
        t += hold + rnd.choice([3, 6, 12])
    return ev


script = json.load(open(args.script)) if args.script else make_script(args.reads, args.seed)
json.dump(script, open(os.path.join(args.out, 'script.json'), 'w'))

ram = bytes(32768)
if args.ram:
    with open(args.ram, 'rb') as fh:
        ram = fh.read(32768)
pb = PyBoy(io.BytesIO(rom), ram_file=io.BytesIO(ram), window='null', sound_emulated=True)  # sem isso NRxx le 0 e o jogo diverge
pb.set_emulation_speed(0)
m = pb.memory
reads = 0
cur = 0
seen = []  # botoes que o jogo de fato calculou em cada leitura ($FFB0)


transplant = None


def on_read(_):
    global reads, transplant
    if args.state and transplant is None:
        transplant = dump_machine()  # no ponto de entrada da rotina 00:05B8
    # o PyBoy repete o hook se uma interrupcao cair na instrucao: cada leitura e um par entrada -> fim
    if len(seen) == reads:
        reads += 1


def on_read_done(_):
    # em 00:05DA o jogo ja gravou $FFB0; o quadro pode virar entre a entrada da rotina e a leitura de $FF00,
    # por isso nao basta anotar os botoes pressionados na entrada
    if len(seen) < reads:
        seen.append(m[0xFFB0])


def dump_machine():
    r = pb.register_file
    io_regs = {f'{a:02X}': m[0xFF00 + a] for a in (
        0x04, 0x05, 0x06, 0x07, 0x0F, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x47, 0x48, 0x49, 0x4A, 0x4B, 0x4F, 0x70, 0xFF,
        0x10, 0x11, 0x12, 0x14, 0x16, 0x17, 0x19, 0x1A, 0x1C, 0x1E, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26)}
    mem = {
        'wram': banked(0, 0xC000, 0xD000) + b''.join(banked(i, 0xD000, 0xE000) for i in range(1, 8)),
        'vram': banked(0, 0x8000, 0xA000) + banked(1, 0x8000, 0xA000),
        'sram': b''.join(banked(i, 0xA000, 0xC000) for i in range(4)),
        'oam': bytes(m[0xFE00:0xFEA0]), 'hram': bytes(m[0xFF80:0xFFFF]), 'wave': bytes(m[0xFF30:0xFF40]),
        'bgpal': pal(0xFF68), 'objpal': pal(0xFF6A),
    }
    return {
        'regs': {'a': r.A, 'f': r.F, 'b': r.B, 'c': r.C, 'd': r.D, 'e': r.E, 'h': r.HL >> 8, 'l': r.HL & 255,
                 'sp': r.SP, 'pc': 0x05B8},
        'romBank': m[0xFFCA], 'sramBank': m[0xFFCB], 'io': io_regs,
        'mem': {k: v.hex() for k, v in mem.items()},
    }


pb.hook_register(0, 0x05B8, on_read, None)
pb.hook_register(0, 0x05DA, on_read_done, None)
if args.state:
    with open(args.state, 'rb') as fh:
        pb.load_state(fh)

# contagem de entradas nas rotinas de interrupcao (VBlank, STAT, Timer)
irq = [0, 0, 0]


def on_irq(i):
    irq[i] += 1


for i, addr in enumerate((0x0231, 0x0320, 0x0364)):
    pb.hook_register(0, addr, on_irq, i)


def banked(bank, a, b):
    """fatia [a,b) de um banco (o fim exclusivo no limite da regiao nao e aceito pelo PyBoy)"""
    return bytes(m[bank, a:b - 1]) + bytes([m[bank, b - 1]])


def pal(index_reg):
    old = m[index_reg]
    out = bytearray(64)
    for i in range(64):
        m[index_reg] = i
        out[i] = m[index_reg + 1]
    m[index_reg] = old & 0xBF
    return bytes(out)


def snapshot(frame):
    wram = banked(0, 0xC000, 0xD000) + b''.join(banked(i, 0xD000, 0xE000) for i in range(1, 8))
    hram = bytes(m[0xFF80:0xFFFF])
    vram = banked(0, 0x8000, 0xA000) + banked(1, 0x8000, 0xA000)
    oam = bytes(m[0xFE00:0xFEA0])
    sram = b''.join(banked(i, 0xA000, 0xC000) for i in range(4))
    screen = pb.screen.ndarray[:, :, :3].tobytes()
    head = struct.pack('<IIBBBBIII', reads, frame, m[0xC0B1], m[0xFF40], 0, 0, *irq)
    return head + wram + hram + vram + oam + pal(0xFF68) + pal(0xFF6A) + sram + screen


si = 0
nxt = args.every
frame = 0
count = 0
t0 = time.perf_counter()
with open(os.path.join(args.out, 'ref.bin'), 'wb') as fh:
    while reads < args.reads and frame < args.reads * 8 + 2000:
        while si < len(script) and script[si][0] <= reads:
            mask = script[si][1]
            for i, name in enumerate(BITS):
                if (mask ^ cur) & (1 << i):
                    (pb.button_press if mask & (1 << i) else pb.button_release)(name)
            cur = mask
            si += 1
        pb.tick(1, True)
        frame += 1
        if reads >= max(nxt, args.start):
            fh.write(snapshot(frame))
            count += 1
            while nxt <= reads:  # um registro por tick, mesmo que varios limiares tenham passado
                nxt += args.every
pb.stop(save=False)
json.dump(seen, open(os.path.join(args.out, 'inputs.json'), 'w'))
tp = os.path.join(args.out, 'transplant.json')
if transplant:
    json.dump(transplant, open(tp, 'w'))
elif os.path.exists(tp):
    os.remove(tp)
print(f'referencia: {count} pontos, {reads} leituras, {frame} quadros do PyBoy, {time.perf_counter() - t0:.1f}s')

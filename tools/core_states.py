"""Forca cada cena do jogo ($C0B1) no PyBoy, salva um estado de cada e compara o nucleo a partir dele.

Uso: python tools/core_states.py [--ram rom/cardhero.gbc.ram] [--reads 1200] [--from 0] [--to 0x56]
Tudo vai para <tmp>/cardhero-core/scenes (nada no repositorio). Forcar a variavel de estado nao e um percurso
natural (a cena pode ficar parada ou desenhar lixo), mas os dois emuladores tem de fazer exatamente o mesmo.
"""
import argparse, io, os, re, subprocess, sys, tempfile, time

time.time = lambda: 1700000000.0
from pyboy import PyBoy  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('--ram', help='save do cartucho usado como base (so leitura)')
ap.add_argument('--reads', type=int, default=1200)
ap.add_argument('--from', dest='first', type=lambda v: int(v, 0), default=0)
ap.add_argument('--to', dest='last', type=lambda v: int(v, 0), default=0x56)
args = ap.parse_args()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(tempfile.gettempdir(), 'cardhero-core', 'scenes' + ('_ram' if args.ram else ''))
os.makedirs(out, exist_ok=True)
rom = open(os.path.join(ROOT, 'rom', 'cardhero.gbc'), 'rb').read()
ram = bytes(32768)
if args.ram:
    with open(args.ram, 'rb') as fh:
        ram = fh.read(32768)

pb = PyBoy(io.BytesIO(rom), ram_file=io.BytesIO(ram), window='null', sound_emulated=True)
pb.set_emulation_speed(0)
m = pb.memory
for f in range(3000):  # titulo -> jogo, apertando A
    if f % 40 == 10:
        pb.button('a', 4)
    pb.tick(1, False)
base = io.BytesIO()
pb.save_state(base)
for st in range(args.first, args.last):
    base.seek(0)
    pb.load_state(base)
    m[0xC0B1] = st
    for f in range(30):
        pb.tick(1, False)
    with open(os.path.join(out, f'st{st:02X}.state'), 'wb') as fh:
        pb.save_state(fh)
pb.stop(save=False)

env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
rows = []
for st in range(args.first, args.last):
    cmd = ['node', os.path.join(ROOT, 'web', 'tests', 'core_compare.mjs'), '--reads', str(args.reads), '--every', '60',
           '--state', os.path.join(out, f'st{st:02X}.state'), '--dir', os.path.join(out, f'st{st:02X}')]
    r = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=600, errors='replace')
    t = r.stdout
    screen = re.search(r'tela identica \(mesmo quadro\): (\d+)/(\d+)\s+identica \(\+-3 quadros\): (\d+)/\d+\s+>=99%: (\d+)/', t)
    if not screen or screen.group(2) == '0':
        rows.append((st, None))
        print(f'cena {st:02X}: sem comparacao (o jogo nao voltou a ler o joypad)', flush=True)
        continue
    exact, total, near, good = map(int, screen.groups())
    mem = {k: float(v) for k, v in re.findall(r'^\s+(wram|hram|vram|oam|bgpal|objpal|sram)\s+([\d.]+)%', t, re.M)}
    rows.append((st, (exact, near, good, total, mem)))
    low = ' '.join(f'{k} {v:.2f}%' for k, v in mem.items() if v < 99.9)
    print(f'cena {st:02X}: tela {exact}/{total} (+-3: {near}, >=99%: {good}) {low}', flush=True)

done = [r for _, r in rows if r]
print(f'\n{len(done)} cenas comparadas, {sum(r[3] for r in done)} pontos: tela identica {sum(r[0] for r in done)}, '
      f'+-3 quadros {sum(r[1] for r in done)}, >=99% {sum(r[2] for r in done)}')
print('cenas com tela <99% em algum ponto:', ' '.join(f'{st:02X}' for st, r in rows if r and r[2] < r[3]) or 'nenhuma')

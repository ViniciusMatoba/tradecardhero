"""Varre a ROM inteira atras de fluxos comprimidos validos e encadeados com os conhecidos.
Uso: python -I decomp_brute.py <rom> <blocks.csv> <saida_dir>
Gera <saida>/streams.csv (banco,addr,len_saida,len_comp,origem) e <saida>/bin/BB_AAAA.bin
origem: 'chamada' (achado em CD 8F 30), 'cadeia' (comeca onde outro fluxo conhecido termina).
"""
import sys, os, csv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from decomp import decompress

rom = open(sys.argv[1], 'rb').read()
out = sys.argv[3]
os.makedirs(os.path.join(out, 'bin'), exist_ok=True)

known = {}  # (bank, addr) -> (data, used, origem)
for r in csv.DictReader(open(sys.argv[2])):
    if r['status'].startswith('ok'):
        k = (int(r['banco'], 16), int(r['origem'], 16))
        if k not in known:
            d, u = decompress(rom, *k)
            known[k] = (d, u, 'chamada')

# todos os fluxos validos (>=32 B de saida) em qualquer offset dos bancos 1..127
valid = {}
for bank in range(1, 128):
    base = bank * 0x4000
    if rom[base:base + 0x4000].count(0xFF) > 0x3F00:
        continue
    for a in range(0x4000, 0x8000):
        if rom[base + a - 0x4000] >= 0xF8:   # primeiro comando nao pode ser o fim
            continue
        try:
            d, u = decompress(rom, bank, a, max_out=0x4000)
        except Exception:
            continue
        # criterios estritos: tamanho multiplo de 16 (tiles) ou tilemap/dados, >=64 B, comprime de verdade
        if len(d) >= 64 and len(d) % 16 == 0 and u < len(d) and a - 0x4000 + u <= 0x4000:
            valid[(bank, a)] = (d, u)
print('fluxos validos (qualquer offset):', len(valid))

# cadeia: inicio == fim de fluxo ja aceito
by_start = valid
changed = True
while changed:
    changed = False
    for k, (d, u, o) in list(known.items()):
        nxt = (k[0], k[1] + u)
        if nxt in by_start and nxt not in known:
            known[nxt] = (by_start[nxt][0], by_start[nxt][1], 'cadeia')
            changed = True
# (cadeia "para tras" foi descartada: fluxos que comecam no meio de outro ressincronizam e geram falsos positivos)

rows = sorted(known.items())
with open(os.path.join(out, 'streams.csv'), 'w') as f:
    f.write('banco,addr,len_saida,len_comp,origem\n')
    for (b, a), (d, u, o) in rows:
        f.write(f'{b:02X},{a:04X},{len(d)},{u},{o}\n')
        open(os.path.join(out, 'bin', f'{b:02X}_{a:04X}.bin'), 'wb').write(d)
print('aceitos:', len(rows), ' (chamada:', sum(1 for r in rows if r[1][2] == 'chamada'), ' cadeia:', sum(1 for r in rows if r[1][2] == 'cadeia'), ')')

"""Busca relativa (thingy search) de uma palavra na ROM.
Uso: python findtext.py <rom> <palavra>
Acha qualquer codificacao em que as letras sao sequenciais (A..Z consecutivos).
"""
import sys
rom = open(sys.argv[1], 'rb').read()
word = sys.argv[2]
deltas = [ord(word[i + 1]) - ord(word[i]) for i in range(len(word) - 1)]
hits = []
for i in range(len(rom) - len(word)):
    ok = True
    for k, d in enumerate(deltas):
        if (rom[i + k + 1] - rom[i + k]) & 0xFF != d & 0xFF:
            ok = False
            break
    if ok:
        base = (rom[i] - ord(word[0])) & 0xFF
        hits.append((i, base))
for off, base in hits[:40]:
    ctx = rom[off - 4:off + len(word) + 12]
    print(f'{off:06X} (banco {off//0x4000:02X}:{0x4000 + off%0x4000 if off>=0x4000 else off:04X}) offset-de-letra={base:02X}  ctx={ctx.hex(" ")}')
print(len(hits), 'ocorrencias')

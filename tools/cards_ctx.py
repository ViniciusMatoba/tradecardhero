"""Mostra desassemblagem linear ao redor de enderecos do indexador da tabela (banco:addr).
Uso: python cards_ctx.py <rom> BANCO:ADDR [antes=24] [depois=40]
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sm83 import fmt, ilen

rom = open(sys.argv[1], 'rb').read()
b, a = sys.argv[2].split(':')
bank, addr = int(b, 16), int(a, 16)
before = int(sys.argv[3]) if len(sys.argv) > 3 else 24
after = int(sys.argv[4]) if len(sys.argv) > 4 else 40
base = bank * 0x4000 + (addr - 0x4000 if bank else addr)
# achar inicio que sincroniza com o alvo
best = None
for back in range(before, 0, -1):
    p = base - back
    ok = False
    q = p
    while q < base:
        q += ilen(rom[q])
    if q == base:
        best = p
        break
p = best if best is not None else base
end = base + after
while p < end:
    txt, n = fmt(rom, p, 0x4000 + (p - bank * 0x4000))
    print(f'{bank:02X}:{0x4000 + p - bank*0x4000:04X}  {" ".join(f"{rom[p+i]:02X}" for i in range(n)):<9} {txt}' + ('   <== indexador' if p == base else ''))
    p += n

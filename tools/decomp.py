"""Descompressor do Card Hero (rotina $308F do banco 0). Le apenas a ROM.

Entrada da rotina original: A = banco da origem, HL = endereco ($4000-$7FFF), DE = destino.
Formato (byte de comando c, lido em sequencia):
  0xxxxxxx           literal: copia (c+1) bytes, 1..128
  10LLLLOO + b       copia do ja descomprimido: len=LLLL+2 (2..17), dist=(OO<<8)|b (10 bits)
  110LLLLL + b1 + b2 copia: len=((c&0x1F)<<1 | b1>>7)+2 (2..65), dist=((b1&0x7F)<<8)|b2 (15 bits)
  1110HHHH + b + v   preenche: len=((c&0xF)<<8 | b)+3, com o byte v
  11110LLL + v       preenche: len=(c&7)+3 (3..10), com o byte v
  11111xxx           fim do fluxo
A origem da copia e (posicao_atual - dist), copiada byte a byte (pode sobrepor, estilo LZ77).

Uso: python -I decomp.py <rom> <banco_hex> <endereco_hex> [saida.bin]
"""
import sys

BANK = 0x4000


def decompress(rom, bank, addr, max_out=0x10000):
    """Retorna (bytes_descomprimidos, bytes_consumidos_da_rom) ou levanta ValueError."""
    p = bank * BANK + ((addr - 0x4000) if addr >= 0x4000 else addr)
    start = p
    out = bytearray()
    while True:
        if p >= len(rom):
            raise ValueError('fluxo passou do fim da ROM')
        c = rom[p]
        p += 1
        if c < 0x80:
            n = c + 1
            out += rom[p:p + n]
            p += n
        elif c < 0xC0:
            n = ((c >> 2) & 0x0F) + 2
            dist = ((c & 3) << 8) | rom[p]
            p += 1
            _copy(out, dist, n)
        elif c < 0xE0:
            b1 = rom[p]
            b2 = rom[p + 1]
            p += 2
            n = ((((c & 0x1F) << 1) | (b1 >> 7)) + 2)
            dist = ((b1 & 0x7F) << 8) | b2
            _copy(out, dist, n)
        elif c < 0xF0:
            n = (((c & 0x0F) << 8) | rom[p]) + 3
            v = rom[p + 1]
            p += 2
            out += bytes([v]) * n
        elif c < 0xF8:
            n = (c & 7) + 3
            v = rom[p]
            p += 1
            out += bytes([v]) * n
        else:
            break
        if len(out) > max_out:
            raise ValueError('saida grande demais (provavel offset invalido)')
    return bytes(out), p - start


def _copy(out, dist, n):
    if dist == 0 or dist > len(out):
        raise ValueError(f'distancia invalida {dist} (saida={len(out)})')
    for _ in range(n):
        out.append(out[-dist])


if __name__ == '__main__':
    rom = open(sys.argv[1], 'rb').read()
    bank = int(sys.argv[2], 16)
    addr = int(sys.argv[3], 16)
    data, used = decompress(rom, bank, addr)
    print(f'{len(data)} bytes ({len(data)//16} tiles) a partir de {used} bytes comprimidos')
    if len(sys.argv) > 4:
        open(sys.argv[4], 'wb').write(data)

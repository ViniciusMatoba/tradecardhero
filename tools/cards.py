"""Decodifica a tabela de dados de unidades/cartas (banco 0x20-0x2B, $4000-$5114) e o texto do jogo.

Uso:
    python cards.py <rom.gbc> <pasta_out>
Gera: <out>/cards.json, <out>/strings_sample.txt

Ver docs/CARTAS.md para o significado (e as incertezas) dos campos.
"""
import sys, os, json, re, collections

BLK_BANK = 0x20
BLK_LEN = 0x1115
FONT_BANK, FONT_ADDR = 0x64, 0x63A0  # glifo(c) = FONT_BANK:FONT_ADDR + 16*c  (2bpp)

# ---------------------------------------------------------------- tabela de caracteres
# Verificado com strings reais da ROM: お=47 じ=55 い=41 ち=5E ゃ=80 ん=90 に=68 か=48 ね=6A を=8F
# カ=9B ー=8E ド=B9 ヒ=C2 ロ=DE. O restante e inferido do layout (ordem gojuon) -> "inferido".
def _build_charmap():
    cm = {}
    for i in range(10):
        cm[i] = str(i)
    for i in range(26):
        cm[0x0A + i] = chr(ord('A') + i)
    for i in range(26):  # a-z; alguns slots foram trocados por icones
        cm[0x24 + i] = chr(ord('a') + i)
    icons = {0x27: '[seta-baixo]', 0x2B: '[coracao]', 0x2F: '[icone-2F]', 0x37: '[icone-37]',
             0x38: '[seta-cima]', 0x3A: '[icone-3A]', 0x3B: '[icone-3B]', 0x3C: '[botao-A]', 0x3D: '[botao-B]'}
    cm.update(icons)
    # layout verificado: 3E=ぁ 3F=あ ... mas "ただ ちぢ" tem 'だ' entre 'た' e 'ち':
    hira = ('ぁあぃいぅうぇえぉお'
            'かがきぎくぐけげこご'
            'さざしじすずせぜそぞ'
            'ただちぢっつづてでとど'
            'なにぬねの'
            'はばぱひびぴふぶぷへべぺほぼぽ'
            'まみむめも'
            'ゃやゅゆょよ'
            'らりるれろ'
            'ゎわ')
    for i, ch in enumerate(hira):
        cm[0x3E + i] = ch
    cm[0x8D] = '+'
    cm[0x8E] = 'ー'
    cm[0x8F] = 'を'
    cm[0x90] = 'ん'
    kata = ('ァアィイゥウェエォオ'
            'カガキギクグケゲコゴ'
            'サザシジスズセゼソゾ'
            'タダチヂッツヅテデトド'
            'ナニヌネノ'
            'ハバパヒビピフブプヘベペホボポ'
            'マミ')
    for i, ch in enumerate(kata):
        cm[0x91 + i] = ch
    cm[0xD0] = ':'
    for i, ch in enumerate('ムメモャヤュユョヨラリルレロ'):
        cm[0xD1 + i] = ch
    cm[0xDF] = '!'
    cm[0xE0] = 'ワ'
    cm[0xE1] = '[E1]'
    cm[0xE2] = '[E2]'
    cm[0xE3] = 'ヲ'
    cm[0xE4] = 'ン'
    cm[0xE5] = 'ヴ'
    cm[0xE6] = '-'
    cm[0xE7] = '/'
    return cm


CHARMAP = _build_charmap()
VERIFIED = {0x47: 'お', 0x55: 'じ', 0x41: 'い', 0x5E: 'ち', 0x80: 'ゃ', 0x90: 'ん', 0x68: 'に', 0x48: 'か',
            0x6A: 'ね', 0x8F: 'を', 0x9B: 'カ', 0x8E: 'ー', 0xB9: 'ド', 0xC2: 'ヒ', 0xDE: 'ロ'}
for _c, _ch in VERIFIED.items():
    assert CHARMAP.get(_c) == _ch, (hex(_c), CHARMAP.get(_c), _ch)


def decode(bs):
    return ''.join(CHARMAP.get(b, f'<{b:02X}>') for b in bs)


def rd(rom, bank, addr, n):
    o = bank * 0x4000 + addr - 0x4000
    return rom[o:o + n]


# ---------------------------------------------------------------- tabela de unidades/cartas
def parse_table(rom):
    blk = rom[BLK_BANK * 0x4000: BLK_BANK * 0x4000 + BLK_LEN]
    # replicado identico nos bancos 0x20-0x2B
    same = all(rom[b * 0x4000: b * 0x4000 + BLK_LEN] == blk for b in range(0x20, 0x2C))
    groups = []
    for g in range(56):
        row = list(blk[0x1000 + g * 4: 0x1000 + g * 4 + 4])
        groups.append([x for x in row if x != 0xFF])
    slot_ptrs = [blk[0x1100 + 2 * i] | blk[0x1101 + 2 * i] << 8 for i in range(10)]
    id2group = collections.defaultdict(list)
    for g, mem in enumerate(groups):
        for st, i in enumerate(mem):
            id2group[i].append((g, st))
    recs = []
    for i in range(0x100):
        r = blk[i * 16: i * 16 + 16]
        if i >= 0x75 and i < 0xB0:
            kind = 'vazio'
        elif i < 0x75:
            kind = 'familia'  # ids 0x00-0x74 pertencem aos grupos da tabela $5000
        elif i < 0xF0:
            kind = 'extra'    # ids 0xB0-0xEF: registros de formato diferente (2 sub-registros de 7 bytes)
        else:
            kind = 'fora'
        rec = {'id': i, 'kind': kind, 'raw': r.hex(' ').upper(), 'bytes': list(r)}
        rec['sub1'] = list(r[0:7])
        rec['sub2'] = list(r[7:14])
        rec['tail'] = list(r[14:16])
        if kind == 'familia':
            fam = id2group.get(i, [])
            rec['familia'] = {
                'grupo': fam[0][0] if fam else None,
                'estagio': r[13],                 # 0..3, posicao na linha de evolucao (confirmado vs. grupo)
                'arte_slot': r[12],               # = 4*grupo + estagio (confirmado), indexa tabela $5000 e arte
                'tier': r[14],                    # 0..3 (hipotese)
                'atributo_1a6': r[15],            # 1..6 (hipotese: elemento/nivel)
                'paleta_dmg': r[9],               # FF ou valores tipo BGP (E4,E1,...) (hipotese)
                'script_idx': r[10],              # B0..BD (hipotese: indice de rotina de batalha)
                'ref_11': r[11],                  # 0x29..0x75 ou FF (desconhecido)
                'campo7': r[7],                   # 1 ou 3
            }
            if len(fam) > 1:
                rec['familia']['tambem_em'] = [{'grupo': g, 'estagio': s} for g, s in fam[1:]]
        recs.append(rec)
    return {
        'bloco_identico_nos_bancos_20_2B': same,
        'tamanho_bloco': BLK_LEN,
        'layout': {
            '0x0000-0x0FFF': '256 registros de 16 bytes, indexados por id: addr = $4000 + id*16 (codigo: swap a; ...)',
            '0x1000-0x10DF': '56 grupos x 4 ids (FF=vazio): linhas da "arvore de evolucao"; indexada por (arte_slot) em $5000',
            '0x1100-0x1113': 'ponteiros de 10 slots de batalha em WRAM ($CB00 + 0x40*n)',
        },
        'slots_wram': [f'{p:04X}' for p in slot_ptrs],
        'grupos': [{'grupo': g, 'ids': m} for g, m in enumerate(groups)],
        'registros': recs,
    }


# ---------------------------------------------------------------- xrefs de codigo
def field_xrefs(rom):
    """Sites de codigo que indexam a tabela: swap a / and F0 / add NN. Retorna {campo: {banco: n}}."""
    pats = [re.compile(rb'\xCB\x37\x4F\xE6\x0F\xC6\x40\x47\x79\xE6\xF0\xC6(.)\x4F', re.S),
            re.compile(rb'\xCB\x37\x6F\xE6\x0F\xC6\x40\x67\x7D\xE6\xF0\xC6(.)\x6F', re.S)]
    out = collections.defaultdict(lambda: collections.Counter())
    sites = []
    for p in pats:
        for m in p.finditer(rom):
            o = m.start()
            bank = o // 0x4000
            field = m.group(1)[0]
            out[field][f'{bank:02X}'] += 1
            sites.append({'bank': f'{bank:02X}', 'addr': f'{(o % 0x4000) + (0x4000 if bank else 0):04X}', 'campo': field})
    return {str(k): dict(v) for k, v in sorted(out.items())}, sites


# ---------------------------------------------------------------- strings
KANA = set(range(0x3E, 0xE5)) - {0x8D}
def scan_strings(rom, banks=None, minlen=5):
    res = []
    for b in banks or range(len(rom) // 0x4000):
        base = b * 0x4000
        d = rom[base: base + 0x4000]
        for m in re.finditer(rb'[\x00-\xe7 ]{%d,60}\xff' % minlen, d):
            s = m.group(0)[:-1]
            n_kana = sum(1 for c in s if c in KANA)
            if n_kana / len(s) >= 0.8 and len(set(s)) >= 3:
                res.append((b, m.start() + (0x4000 if b else 0), s))
    return res


def main():
    rom_path, out = sys.argv[1], sys.argv[2]
    rom = open(rom_path, 'rb').read()
    os.makedirs(out, exist_ok=True)
    tab = parse_table(rom)
    xr, sites = field_xrefs(rom)
    tab['xrefs_campos_por_banco'] = xr
    tab['xrefs_sites'] = sites
    tab['texto'] = {
        'fonte': f'{FONT_BANK:02X}:{FONT_ADDR:04X} (glifo = 16 bytes 2bpp; codigo c -> endereco +16*c)',
        'terminador': 'FF',
        'verificado': {f'{k:02X}': v for k, v in VERIFIED.items()},
        'charmap': {f'{k:02X}': v for k, v in sorted(CHARMAP.items())},
    }
    with open(os.path.join(out, 'cards.json'), 'w', encoding='utf-8') as f:
        json.dump(tab, f, ensure_ascii=False, indent=1)
    ss = scan_strings(rom, banks=list(range(0x10, 0x20)) + [0x54, 0x5A])
    with open(os.path.join(out, 'strings_sample.txt'), 'w', encoding='utf-8') as f:
        for b, a, s in ss:
            f.write(f'{b:02X}:{a:04X}  {decode(s)}\n')
    print('ok: registros', len(tab['registros']), 'grupos', len(tab['grupos']), 'strings', len(ss))


if __name__ == '__main__':
    main()

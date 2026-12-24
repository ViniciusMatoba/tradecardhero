"""Extrai as mensagens do Card Hero a partir dos tres formatos de texto do jogo.

A  dialogo de mundo (motor 12:762B; bancos 15-1A, 2D, 54-5A, 76):
   caixa = ate 4 linhas de ate 16 colunas, cada uma terminada por FF; caixa com menos de 4 linhas
   termina com uma linha vazia (FF FF). Os codigos 28-36 sao abreviacoes (tabela em 11:50D6) e 39 e o
   nome do jogador. Cada caixa tem um ponteiro de 16 bits numa lista terminada em 0000 ou por um
   comando do script (palavra com bit 15 ligado = chamada de rotina).
B  fala de batalha (impressora 00:1216; bancos 61, 6B-6F):
   caixa = linhas de ate 14 colunas separadas por FE, terminada por FF. Referencias em listas de
   ponteiros little-endian ou big-endian (lista big-endian terminada por 00, seguida das caixas).
F  textos fixos (menus, efeitos de cartas, regras, nomes de lugares): string terminada por FF e
   apontada por um ponteiro do mesmo banco.

Um modelo de bigramas treinado nas caixas A confirmadas separa japones de lixo grafico.

Uso: python -X utf8 extract_text.py <rom> <pasta_saida> [pasta_ja]
Saidas: <saida>/messages.json, messages.txt, orfaos.txt, stats.json; <pasta_ja>/ja.json (original).
"""
import sys, os, json, math, collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chtext import TABLE, DICT, decode, decode_a

ROM = open(sys.argv[1], 'rb').read()
OUT = sys.argv[2]
JA = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'text')
os.makedirs(OUT, exist_ok=True)
os.makedirs(JA, exist_ok=True)

SYM = {0x2B, 0x27, 0x38, 0xEB, 0xEC, 0xF1, 0xF2, 0xF4, 0xF5, 0xF6, 0xF7}
NAME = {0x24, 0x25, 0x26, 0x39, 0xF8, 0xF9, 0xFA, 0xFB, 0xFC, 0xFD}
VALID_A = set(TABLE) | set(DICT) | SYM | {0x24, 0x25, 0x26, 0x39}
VALID_B = set(TABLE) | SYM | NAME | {0x29, 0x2A, 0x32, 0x33, 0x35, 0x36}
BANKS_B = (0x61, 0x6B, 0x6C, 0x6D, 0x6E, 0x6F)
T_LIST = -4.3   # limiar do escore medio (log natural) para texto apontado
T_LOOSE = -3.9  # limiar para texto sem ponteiro (criterio de cobertura)


def is_kana(b):
    return 0x3E <= b <= 0x8A or 0x8C <= b <= 0xCF or 0xD1 <= b <= 0xDE or b in (0xE0, 0xE3, 0xE4, 0xE5)


def bank_data(b):
    return ROM[b * 0x4000:(b + 1) * 0x4000]


def width_a(line):
    return sum(len(DICT[b]) if b in DICT else 1 for b in line)


def box_a(d, o):
    """Caixa do formato A em d[o:]. Retorna (linhas, fim) ou None."""
    lines = []
    i = o
    for _ in range(4):
        j = d.find(0xFF, i, i + 20)
        if j < 0:
            return None
        seg = d[i:j]
        if not seg:
            return (lines, j + 1) if lines else None
        if any(c not in VALID_A for c in seg) or width_a(seg) > 17:
            return None
        lines.append(seg)
        i = j + 1
    return lines, i


def box_b(d, o):
    """Caixa do formato B. Retorna (linhas, fim) ou None."""
    j = d.find(0xFF, o, o + 70)
    if j < 0:
        return None
    lines = d[o:j].split(b'\xfe')
    if len(lines) > 4 or not any(lines):
        return None
    for line in lines:
        if any(c not in VALID_B for c in line) or len(line) > 15:
            return None
    return lines, j + 1


# ---------- modelo de bigramas ----------
class Bigram:
    def __init__(self):
        self.pair = collections.Counter()
        self.uni = collections.Counter()

    def train(self, line):
        prev = -1
        for c in list(line) + [-2]:
            self.pair[prev, c] += 1
            self.uni[prev] += 1
            prev = c

    def score(self, lines):
        total = n = 0
        for line in lines:
            prev = -1
            for c in list(line) + [-2]:
                total += math.log((self.pair[prev, c] + 0.1) / (self.uni[prev] + 0.1 * 200))
                n += 1
                prev = c
        return total / n if n else -99


def kana_count(lines):
    return sum(1 for line in lines for c in line if is_kana(c) or c in DICT or c in (0x24, 0x25, 0x26, 0x39))


def word(d, i):
    return d[i] | d[i + 1] << 8


def scan_lists_a(d):
    """Listas do formato A: [(posicao, [enderecos de caixa])]."""
    cache = {}

    def good(w):
        if not 0x4001 <= w < 0x8000:
            return False
        if w not in cache:
            o = w - 0x4000
            r = box_a(d, o)
            # a caixa tem de vir depois de um fim de string, de um `ret` ou de um `jp nn`; aspas de fala
            # (0xEF) no inicio de uma das primeiras linhas dispensa a proporcao de kana
            speech = bool(r) and any(line[:1] == bytes([0xEF]) for line in r[0][:2]) and kana_count(r[0]) >= 2
            if r and not (d[o - 1] in (0xFF, 0x00, 0xC9) or d[o - 3] == 0xC3):
                r = None
            if r:
                body = b''.join(r[0])
                n = sum(1 for c in body if c != 0xF0)
                punct = all(c in (0xF3, 0xDF, 0x8B, 0xF0, 0xEF, 0xE8, 0xE9, 0xE2, 0x2B, 0xEA, 0x8E) for c in body)
                if not speech and not punct and not (n and kana_count(r[0]) >= 0.5 * n):
                    r = None
            cache[w] = r
        return cache[w] is not None

    out = []
    i = 0
    while i < 0x3FFE:
        run = []
        j = i
        while j < 0x3FFF and good(word(d, j)):
            run.append(word(d, j))
            j += 2
        if run and j < 0x3FFF:
            t = word(d, j)
            if t == 0 or t & 0x8000:
                out.append((i, run))
                i = j
                continue
        i += 1
    return out


# 1) treino: listas A com pelo menos 2 caixas nos bancos de dialogo
model = Bigram()
TRAIN_BANKS = [*range(0x15, 0x1B), 0x2D, *range(0x54, 0x5B), 0x76]
for b in TRAIN_BANKS:
    d = bank_data(b)
    for _, run in scan_lists_a(d):
        if len(run) >= 2:
            for p in run:
                for line in box_a(d, p - 0x4000)[0]:
                    model.train(line)

messages = {}                      # id -> mensagem
covered = collections.defaultdict(set)
boxes_seen = {}                    # (banco, endereco) -> linhas


def add(bank, fmt, addrs, listref, parser):
    d = bank_data(bank)
    base = 0x4000 if bank else 0
    boxes = []
    for p in addrs:
        lines, end = parser(d, p - 0x4000)
        covered[bank].update(range(p - 0x4000, end))
        boxes_seen[bank, p] = lines
        boxes.append(lines)
    key = f'{bank:02X}:{addrs[0]:04X}'
    ref = f'{bank:02X}:{base + listref:04X}'
    m = messages.get(key)
    if m is None or len(m['at']) < len(addrs):
        dec = decode_a if fmt == 'A' else decode
        refs = m['refs'] if m else []
        messages[key] = m = {'id': key, 'bank': bank, 'addr': addrs[0], 'fmt': fmt,
                             'at': [f'{p:04X}' for p in addrs],
                             'pages': ['\n'.join(dec(x) for x in b) for b in boxes],
                             'refs': refs}
    if ref not in m['refs']:
        m['refs'].append(ref)


# 2) formato A
for b in range(1, 128):
    d = bank_data(b)
    if b in BANKS_B:
        continue
    for pos, run in scan_lists_a(d):
        lines = [line for p in run for line in box_a(d, p - 0x4000)[0]]
        limit = T_LIST if b in TRAIN_BANKS else T_LOOSE
        if model.score(lines) >= limit and (b in TRAIN_BANKS or kana_count(lines) >= 4):
            add(b, 'A', run, pos, box_a)

# 3) formato B
for b in BANKS_B:
    d = bank_data(b)
    cache = {}

    def good(p, d=d, cache=cache):
        if not 0x4001 <= p < 0x8000 or d[p - 0x4001] not in (0xFF, 0x00):
            return False
        if p not in cache:
            r = box_b(d, p - 0x4000)
            cache[p] = bool(r) and kana_count(r[0]) >= 2 and model.score(r[0]) >= -4.8
        return cache[p]

    # listas big-endian terminadas em 00 e seguidas imediatamente da primeira caixa
    def plain(p, d=d):
        if not 0x4001 <= p < 0x8000 or d[p - 0x4001] != 0x00 and d[p - 0x4001] != 0xFF:
            return False
        r = box_b(d, p - 0x4000)
        return bool(r) and kana_count(r[0]) >= 2

    i = 0
    while i < 0x3FFC:
        run, j = [], i
        while plain(d[j] << 8 | d[j + 1]):
            run.append(d[j] << 8 | d[j + 1])
            j += 2
        if run and d[j] == 0 and run[0] == 0x4000 + j + 1:
            add(b, 'B', run, i, box_b)
            i = j + 1
            continue
        i += 1
    # tabelas LE cuja 1a caixa vem colada no fim da tabela (sem FF/00 antes), ex.: tutorial 61:4000
    for i in range(0x3FF0):
        first = word(d, i)
        size = first - 0x4000 - i
        if size < 4 or size % 2 or size > 400 or i + size > 0x3FF0:
            continue
        ptrs = [word(d, i + k) for k in range(0, size, 2)]
        if not all(first <= p < 0x8000 for p in ptrs):
            continue
        parsed = [box_b(d, p - 0x4000) for p in ptrs]
        if not all(parsed) or sum(kana_count(r[0]) >= 2 for r in parsed) < 0.8 * len(ptrs):
            continue
        if b == 0x61:
            for k, p in enumerate(ptrs):
                add(b, 'B', [p], i + 2 * k, box_b)
        else:
            add(b, 'B', ptrs, i, box_b)
        covered[b].update(range(i, i + size))
    # listas/tabelas little-endian
    i = 0
    while i < 0x3FFE:
        run, j = [], i
        while j < 0x3FFF and good(word(d, j)) and word(d, j) - 0x4000 not in (j, j + 1):
            run.append(word(d, j))
            j += 2
        if len(run) >= 2 or (run and j < 0x3FFF and word(d, j) == 0):
            if b == 0x61:                  # tabela indexada: cada caixa e uma mensagem
                for k, p in enumerate(run):
                    add(b, 'B', [p], i + 2 * k, box_b)
            elif not all((b, p) in boxes_seen for p in run):
                add(b, 'B', run, i, box_b)
            i = j
            continue
        i += 1

# 3b) ponteiros "far" de 3 bytes (lo, hi, banco) para caixas B
for b in BANKS_B:
    d = bank_data(b)
    for i in range(0x3FFD):
        p = word(d, i)
        if d[i + 2] != b or not 0x4001 <= p < 0x8000 or (b, p) in boxes_seen or p - 0x4000 in covered[b]:
            continue
        r = box_b(d, p - 0x4000)
        if r and kana_count(r[0]) >= 3 and model.score(r[0]) >= -4.6 and d[p - 0x4001] in (0xFF, 0x00, b):
            add(b, 'B', [p], i, box_b)

# 4) textos fixos: strings FF apontadas por ponteiro do mesmo banco
for b in range(1, 128):
    d = bank_data(b)
    if b in BANKS_B:
        continue
    targets = {}
    for i in range(0x3FFE):
        p = word(d, i)
        if 0x4001 <= p < 0x8000:
            targets.setdefault(p, i)
    for p in sorted(targets):
        o = p - 0x4000
        if o in covered[b] or d[o - 1] not in (0xFF, 0x00):
            continue
        j = d.find(0xFF, o, o + 200)
        if j < 0:
            continue
        lines = d[o:j].split(b'\xfe')
        if any(c not in VALID_B | set(DICT) for line in lines for c in line):
            continue
        body = sum(1 for line in lines for c in line if c != 0xF0)
        k = kana_count(lines)
        if k >= 3 and k >= 0.5 * body and model.score(lines) >= T_LOOSE:
            add(b, 'F', [p], targets[p], lambda dd, oo: (dd[oo:dd.find(0xFF, oo)].split(b'\xfe'), dd.find(0xFF, oo) + 1))

# 5) contiguidade: caixas coladas a uma caixa confirmada (alcancadas por indice calculado, ponteiro far
#    de 3 bytes ou argumento de script)
def str_box(d, o):
    j = d.find(0xFF, o, o + 200)
    if j < 0 or j == o:
        return None
    lines = d[o:j].split(b'\xfe')
    if any(c not in VALID_B | set(DICT) for line in lines for c in line):
        return None
    return lines, j + 1


for b in sorted(covered):
    d = bank_data(b)
    fmt, parser = ('B', box_b) if b in BANKS_B else ('A', box_a) if b in TRAIN_BANKS else ('F', str_box)
    pending = sorted(x + 1 for x in covered[b] if x + 1 < 0x4000 and x + 1 not in covered[b])
    while pending:
        o = pending.pop()
        skip = 0
        while o < 0x3FFF and d[o] in (0xFF, 0x00) and skip < 8:
            o += 1
            skip += 1
        if o in covered[b] or o >= 0x3FFF:
            continue
        r = parser(d, o)
        if not r:
            continue
        lines, end = r
        k = kana_count(lines)
        body = sum(1 for line in lines for c in line if c != 0xF0)
        if k >= 3 and k >= 0.5 * body and model.score(lines) >= (T_LOOSE if fmt == 'F' else -4.6):
            add(b, fmt, [0x4000 + o], -0x4000 if b else 0, parser)
            messages[f'{b:02X}:{0x4000 + o:04X}']['refs'] = []
            pending.append(end)

# 6) bancos de texto corrido (perfis 30, regras 4F, fichas de cartas 78): leitura linear
for b in (0x30, 0x4F, 0x78):
    d = bank_data(b)
    o = 0
    while o < 0x3FFF:
        j = d.find(0xFF, o)
        if j < 0:
            break
        k = j
        while k > o and d[k - 1] in VALID_B | set(DICT):
            k -= 1
        lines = d[k:j].split(b'\xfe')
        body = sum(1 for line in lines for c in line if c != 0xF0)
        n = kana_count(lines)
        if n >= 4 and n >= 0.5 * body and model.score(lines) >= T_LOOSE and not covered[b] & set(range(k, j)):
            add(b, 'F', [0x4000 + k], -0x4000, str_box)
            messages[f'{b:02X}:{0x4000 + k:04X}']['refs'] = []
        o = j + 1

# tira o cabecalho "lista big-endian + 00" que sobra no inicio de textos fixos (ex.: paginas de regras)
for key in list(messages):
    m = messages[key]
    if m['fmt'] != 'F':
        continue
    d = bank_data(m['bank'])
    o = m['addr'] - 0x4000
    j = o
    while j < o + 20 and d[j] != 0 and 0x40 <= d[j] < 0x80:
        j += 2
    if j > o and d[j] == 0 and (d[o] << 8 | d[o + 1]) == 0x4001 + j:
        del messages[key]
        add(m['bank'], 'F', [0x4001 + j], -0x4000, str_box)
        messages[f'{m["bank"]:02X}:{0x4001 + j:04X}']['refs'] = m['refs']
        boxes_seen.pop((m['bank'], m['addr']), None)

# ---------- cobertura: linhas japonesas na ROM, com ou sem ponteiro ----------
jp_total = jp_cov = 0
orphans = []
per_bank = collections.defaultdict(lambda: [0, 0])
for b in range(1, 128):
    d = bank_data(b)
    start = 0
    for i, c in enumerate(d):
        if c not in (0xFF, 0xFE):
            continue
        k = i
        while k > start and d[k - 1] in VALID_A | VALID_B:
            k -= 1
        seg = d[k:i]
        start = i + 1
        if len(seg) < 5:
            continue
        kk = kana_count([seg])
        if kk < 4 or kk < 0.6 * sum(1 for x in seg if x != 0xF0):
            continue
        # tenta cortar um prefixo de codigo/script antes da frase
        best = max(range(0, len(seg) - 4), key=lambda s: model.score([seg[s:]]) if s <= 8 else -99)
        if model.score([seg[best:]]) < T_LOOSE:
            continue
        seg = seg[best:]
        k += best
        inside = sum(1 for p in range(k, i) if p in covered[b])
        jp_total += len(seg)
        jp_cov += inside
        per_bank[b][0] += len(seg)
        per_bank[b][1] += inside
        if inside < len(seg) / 2:
            orphans.append((b, 0x4000 + k, decode_a(seg)))

ordered = sorted(messages.values(), key=lambda m: (m['bank'], m['addr']))
for name in (os.path.join(OUT, 'messages.json'), os.path.join(JA, 'ja.json')):
    with open(name, 'w', encoding='utf-8') as f:
        json.dump(ordered, f, ensure_ascii=False, indent=1)
with open(os.path.join(OUT, 'messages.txt'), 'w', encoding='utf-8') as f:
    for m in ordered:
        f.write(f'### {m["id"]} {m["fmt"]}\n' + '\n---\n'.join(m['pages']) + '\n\n')
with open(os.path.join(OUT, 'orfaos.txt'), 'w', encoding='utf-8') as f:
    for b, a, t in orphans:
        f.write(f'{b:02X}:{a:04X}\t{t}\n')

stats = {'mensagens': len(ordered), 'caixas_unicas': len(boxes_seen),
         'caracteres_unicos': sum(len(x) for lines in boxes_seen.values() for x in lines),
         'por_formato': {f: {'mensagens': sum(1 for m in ordered if m['fmt'] == f),
                             'caixas': len({(m['bank'], a) for m in ordered if m['fmt'] == f for a in m['at']}),
                             'caracteres': sum(len(x) for k, v in {(m['bank'], int(a, 16)): boxes_seen[m['bank'], int(a, 16)]
                                               for m in ordered if m['fmt'] == f for a in m['at']}.items() for x in v)}
                         for f in 'ABF'},
         'cobertura': {'criterio': 'bytes de linhas japonesas (bigramas) dentro de mensagens extraidas',
                       'linhas_japonesas_bytes': jp_total, 'cobertos': jp_cov,
                       'percentual': round(100 * jp_cov / jp_total, 2),
                       'orfaos': len(orphans)},
         'por_banco': {f'{b:02X}': {'mensagens': sum(1 for m in ordered if m['bank'] == b),
                                    'jp_bytes': per_bank[b][0], 'cobertos': per_bank[b][1]}
                       for b in sorted({m['bank'] for m in ordered} | set(per_bank))}}
with open(os.path.join(OUT, 'stats.json'), 'w') as f:
    json.dump(stats, f, indent=1)
print(json.dumps({k: v for k, v in stats.items() if k != 'por_banco'}, indent=1))
for b, v in stats['por_banco'].items():
    print(f'{b}:{v["mensagens"]}:{v["cobertos"]}/{v["jp_bytes"]}', end='  ')
print()

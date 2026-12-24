"""Divide o que falta traduzir em lotes, confere cada lote e replica caixas repetidas.

  python -X utf8 tools/lotes.py gerar          cria out/lotes/<lote>.txt (japones, fora do git)
  python -X utf8 tools/lotes.py conferir W1    confere text/pt/W1*.txt contra o lote W1
  python -X utf8 tools/lotes.py repetidas      cria text/pt/zz_repetidas.txt a partir das traducoes
"""
import glob, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
OUT = os.path.join(ROOT, 'out', 'lotes')
sys.path.insert(0, HERE)
from build_pt import COLS, MAX_LINES, wrap, width  # noqa: E402

GRUPOS = {
    'W1': (0x15, 0x16, 0x17),
    'W2': (0x18, 0x19, 0x1A, 0x2D),
    'W3': (0x35, 0x54, 0x55, 0x56, 0x76),
    'W4': (0x57, 0x58, 0x59, 0x5A),
    'F': (0x02, 0x10, 0x11, 0x13, 0x14, 0x30, 0x4F, 0x61, 0x78, 0x7E),
}
BATALHA = (0x6B, 0x6C, 0x6D, 0x6E, 0x6F)   # falas dos oponentes, em 2 lotes B1 e B2
LINE = re.compile(r'([0-9A-F]{2}:[0-9A-F]{4}) (?:\[([^\]]+)\] ?)?(.*)$')


def limpar(key, page):
    """Japones como o tradutor deve ver: nome do jogador = {P}, sem cabecalho de script."""
    if 0x6B <= int(key[:2], 16) <= 0x6F:
        page = re.sub(r'^[^\n]{2}0', '', page)
    return page.replace('<F8><F9><FA><FB><FC>', '{P}').replace('vvvvv', '{P}')


def caixas():
    with open(os.path.join(ROOT, 'text', 'ja.json'), encoding='utf-8') as f:
        messages = json.load(f)
    out = {}
    for m in messages:
        for a, p in zip(m['at'], m['pages']):
            key = f'{m["bank"]:02X}:{a}'
            out[key] = limpar(key, p)
    return dict(sorted(out.items()))


def traducoes(pattern='*.txt'):
    out = {}
    for path in sorted(glob.glob(os.path.join(ROOT, 'text', 'pt', pattern))):
        if os.path.basename(path) == 'zz_repetidas.txt':
            continue
        for line in open(path, encoding='utf-8'):
            m = LINE.match(line.rstrip('\n'))
            if m:
                out[m.group(1)] = (m.group(2), m.group(3))
    return out


def gerar():
    os.makedirs(OUT, exist_ok=True)
    ja, feitas = caixas(), traducoes()
    vistos = {ja[k] for k in feitas if k in ja}
    unicas = {}
    for k, p in ja.items():
        if k not in feitas and p not in vistos:
            vistos.add(p)
            unicas[k] = p

    lotes = {n: [k for k in unicas if int(k[:2], 16) in bancos] for n, bancos in GRUPOS.items()}
    batalha = [k for k in unicas if int(k[:2], 16) in BATALHA]
    total = sum(len(unicas[k]) for k in batalha)
    acc = 0
    for k in batalha:
        lotes.setdefault(f'B{min(2, acc * 2 // total + 1)}', []).append(k)
        acc += len(unicas[k])

    for nome, keys in lotes.items():
        with open(os.path.join(OUT, f'{nome}.txt'), 'w', encoding='utf-8', newline='\n') as f:
            for k in keys:
                f.write(f'### {k}\n{unicas[k]}\n')
        print(f'{nome}: {len(keys)} caixas, {sum(len(unicas[k].replace(chr(10), "")) for k in keys)} caracteres')
    sem_lote = [k for k in unicas if not any(k in v for v in lotes.values())]
    if sem_lote:
        print('SEM LOTE', sem_lote[:20])


def conferir(nome):
    with open(os.path.join(OUT, f'{nome}.txt'), encoding='utf-8') as f:
        partes = re.split(r'^### ([0-9A-F]{2}:[0-9A-F]{4})\n', f.read(), flags=re.M)
    lote = dict(zip(partes[1::2], partes[2::2]))
    feitas = traducoes(f'{nome}*.txt')
    erros = []
    for k, p in lote.items():
        if k not in feitas:
            erros.append(f'{k} falta')
            continue
        texto = feitas[k][1]
        linhas = wrap(texto)
        if len(linhas) > MAX_LINES or any(width(x) > COLS for x in linhas):
            erros.append(f'{k} nao cabe ({len(linhas)} linhas, maior {max(map(width, linhas))})')
        if re.search(r'[぀-ヿ一-鿿　]', texto + (feitas[k][0] or '')):
            erros.append(f'{k} ainda tem japones')
        if not texto.strip():
            erros.append(f'{k} vazia')
        for marca in ('{P}', '{A}', '{B}', '{C}'):
            if (marca in p) != (marca in texto):
                erros.append(f'{k} aviso: {marca} so de um lado')
    erros += [f'{k} nao pertence ao lote' for k in feitas if k not in lote]
    print(f'{nome}: {sum(k in feitas for k in lote)} de {len(lote)} caixas; {len(erros)} problemas')
    for e in erros[:60]:
        print(' ', e)


def repetidas():
    ja, feitas = caixas(), traducoes()
    por_texto = {}
    for k, v in feitas.items():
        if k in ja:
            por_texto.setdefault(ja[k], v)
    linhas = []
    for k, p in ja.items():
        if k not in feitas and p in por_texto:
            quem, texto = por_texto[p]
            linhas.append(f'{k} {f"[{quem}] " if quem else ""}{texto}')
    with open(os.path.join(ROOT, 'text', 'pt', 'zz_repetidas.txt'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('# Gerado por tools/lotes.py repetidas: mesmo japones de uma caixa ja traduzida. Nao editar.\n')
        f.write('\n'.join(linhas) + '\n')
    print(f'{len(linhas)} caixas repetidas; {sum(k not in feitas and ja[k] not in por_texto for k in ja)} sem traducao')


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'gerar':
        gerar()
    elif cmd == 'conferir':
        conferir(sys.argv[2])
    elif cmd == 'repetidas':
        repetidas()
    else:
        print(__doc__)

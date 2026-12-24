"""Compila as traducoes de text/pt/*.txt em web/text/pt.json.

Fonte (uma caixa por linha):   BB:AAAA  [Quem] texto
  - BB:AAAA e o endereco da caixa (text/ja.json / out/text/messages.json);
  - [Quem] so quando a caixa japonesa traz o nome do falante;
  - '/' forca quebra de linha (opcoes de menu preservam os espacos); o resto e quebrado sozinho;
  - {P} nome do jogador, {A} {B} {C} textos inseridos pelo jogo.
Linhas que comecam com '#' sao comentarios.

Tambem compila em "_telas" o que o tradutor procura direto na tela (menus, confirmacoes, nomes de cartas,
perfis, regras): text/telas.txt (formato no cabecalho do arquivo) e as caixas fixas dos bancos de TELA_BANKS.
Cada item e [onde, texto]: `onde` sao enderecos da ROM, nunca o japones.

Uso: python -X utf8 tools/build_pt.py
"""
import json, os, re, sys, glob, textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
sys.path.insert(0, HERE)
from chtext import encode

COLS = 28
MAX_LINES = 4
NAME_LEN = 5          # largura reservada para {P}
# bancos cujas caixas sao desenhadas fora do dialogo (o tradutor as procura na tela)
TELA_BANKS = {0x10, 0x11, 0x13, 0x14, 0x30, 0x4F, 0x78, 0x7E}
COLUNAS = {0x02, 0x10, 0x11, 0x13, 0x14, 0x7E}   # menus: opcoes lado a lado viram itens separados
ICONES = {0x37, 0x3A, 0x3B}                     # pictogramas da fonte, fora do texto
VARIAVEL = {0x24, 0x25, 0x26, 0x39, 0xF8, 0xF9, 0xFA, 0xFB, 0xFC, 0xFD}
SEGMENTO = r'(?:\*|[0-9A-F]{2}:[0-9A-F]{4}(?:\+\d+)?)'
TELA = re.compile(rf'({SEGMENTO}(?:[,|]{SEGMENTO})*) (.+)$')
SPEAKERS = {'じいちゃん': 'Vovô', 'クミ': 'Kumi', 'ためお': 'Tameo'}   # nomes da caixa de batalha (rom: kana)


def fnv1a(bs):
    h = 0x811C9DC5
    for b in bs:
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return f'{h:08x}'


def wrap(text):
    out = []
    for part in text.split('/'):
        if part.startswith(' ') or not part.strip():
            out.append(part.rstrip())
            continue
        probe = part.replace('{P}', '\x01' * NAME_LEN).replace(' ...', ' ...')
        for line in textwrap.wrap(probe, COLS, break_long_words=False, break_on_hyphens=False):
            out.append(re.sub('\x01+', '{P}', line))
    return out


def width(line):
    return len(line.replace('{P}', 'x' * NAME_LEN))


def rom_off(bank, addr):
    return bank * 0x4000 + addr - 0x4000 if addr >= 0x4000 else addr


def marcas(text):
    """as caixas de troca trazem 'aaaaaaa'/'bbbbbbb' no lugar do texto inserido"""
    return re.sub('b{5,}', '{B}', re.sub('a{5,}', '{A}', text))


def parts(rom, bank, addr, count):
    """linhas (separadas por FF ou FE) de uma caixa: [(endereco, bytes)]"""
    out, start = [], rom_off(bank, addr)
    end = start
    while len(out) < count:
        if rom[end] in (0xFF, 0xFE):
            out.append((addr + start - rom_off(bank, addr), rom[start:end]))
            start = end + 1
        end += 1
    return out


def trim(addr, bs):
    bs = list(bs)
    while bs and bs[0] in ICONES | {0xF0}:
        bs.pop(0)
        addr += 1
    while bs and bs[-1] in ICONES | {0xF0}:
        bs.pop()
    return addr, bytes(bs)


def segment(bank, addr, bs):
    """trecho de linha em segmentos de _telas; texto inserido pelo jogo vira '*'"""
    out, i = [], 0
    while i < len(bs):
        wild = bs[i] in VARIAVEL
        j = i
        while j < len(bs) and (bs[j] in VARIAVEL) == wild:
            j += 1
        out.append('*' if wild else f'{bank:02X}:{addr + i:04X}+{j - i}')
        i = j
    return ','.join(out)


def box_screens(rom, key, page, source):
    """itens de _telas de uma caixa fixa (japones na ROM, texto de origem em portugues)"""
    bank, addr = int(key[:2], 16), int(key[3:], 16)
    lines = [trim(a, b) for a, b in parts(rom, bank, addr, page.count('\n') + 1)]
    lines = [(a, b) for a, b in lines if b]
    if not lines:
        return []
    if bank in COLUNAS:
        frags = []
        for a, b in lines:
            for m in re.finditer(rb'(?:(?!\xf0\xf0).)+', b, re.S):
                fa, fb = trim(a + m.start(), m.group())
                if fb:
                    frags.append((fa, fb))
        ptf = [f.strip() for p in source.split('/') for f in re.split(r'\s{2,}', p.strip()) if f.strip()]
        if len(frags) > len(lines) and len(frags) == len(ptf):
            return [[segment(bank, a, b), t] for (a, b), t in zip(frags, ptf)]
    text = '\n'.join(x.strip() for x in source.split('/') if x.strip())
    # os espacos do comeco de cada linha ficam: o tradutor confere o recuo na tela
    whole = [(a, b) for a, b in parts(rom, bank, addr, page.count('\n') + 1) if trim(a, b)[1]]
    return [['|'.join(segment(bank, a, b.rstrip(bytes(ICONES | {0xF0}))) for a, b in whole), text]]


def screens(rom, path, problems):
    """le text/telas.txt"""
    out = []
    if not os.path.exists(path):
        return out
    for n, line in enumerate(open(path, encoding='utf-8'), 1):
        line = line.rstrip('\n')
        if not line.strip() or line.startswith('#'):
            continue
        m = TELA.match(line)
        if not m:
            problems.append(f'telas.txt:{n}: linha mal formada')
            continue
        spec, text = m.groups()
        out.append([spec, '\n'.join(x.strip() for x in text.split('/') if x.strip())])
    return out


def main():
    with open(os.path.join(ROOT, 'text', 'ja.json'), encoding='utf-8') as f:
        messages = json.load(f)
    known = {f'{m["bank"]:02X}:{a}' for m in messages for a in m['at']}

    boxes, sources, problems = {}, {}, []
    for path in sorted(glob.glob(os.path.join(ROOT, 'text', 'pt', '*.txt'))):
        for n, line in enumerate(open(path, encoding='utf-8'), 1):
            line = line.rstrip('\n')
            if not line.strip() or line.startswith('#'):
                continue
            m = re.match(r'([0-9A-F]{2}:[0-9A-F]{4}) (?:\[([^\]]+)\] ?)?(.*)$', line)
            where = f'{os.path.basename(path)}:{n}'
            if not m:
                problems.append(f'{where}: linha mal formada')
                continue
            key, who, text = m.groups()
            text = marcas(text)
            sources[key] = text
            lines = wrap(text)
            if key not in known:
                problems.append(f'{where}: {key} nao existe na extracao')
            if key in boxes:
                problems.append(f'{where}: {key} repetido')
            if len(lines) > MAX_LINES or any(width(x) > COLS for x in lines):
                problems.append(f'{where}: {key} nao cabe ({len(lines)} linhas, max {max(map(width, lines))})')
            boxes[key] = (who, '\n'.join(lines))

    rom_path = os.path.join(ROOT, 'rom', 'cardhero.gbc')
    rom = open(rom_path, 'rb').read() if os.path.exists(rom_path) else None
    pages = {f'{m["bank"]:02X}:{a}': p for m in messages for a, p in zip(m['at'], m['pages'])}
    telas = screens(rom, os.path.join(ROOT, 'text', 'telas.txt'), problems)
    if rom is None:
        problems.append('sem rom/cardhero.gbc: caixas fixas e nomes de batalha ficam fora de _telas')
    else:
        for key in sorted(boxes):
            if int(key[:2], 16) in TELA_BANKS and key in pages and not boxes[key][0]:
                telas += box_screens(rom, key, pages[key], sources[key])

    # entradas por mensagem (todas as caixas traduzidas); sobras ficam como entrada de uma caixa
    speakers = {}
    for spec, text in telas:
        m = re.match(r'([0-9A-F]{2}):([0-9A-F]{4})\+(\d+)$', spec)
        if rom is not None and text.startswith('@') and m:
            o = rom_off(int(m[1], 16), int(m[2], 16))
            speakers[fnv1a(rom[o:o + min(int(m[3]), 5)].rstrip(b'\xf0'))] = text[1:]
    speakers.update({fnv1a(encode(k)): v for k, v in SPEAKERS.items()})
    out = {'_speakers': speakers}
    done = set()

    def emit(key, addrs):
        ids = [f'{key[:2]}:{a}' for a in addrs]
        entry = {'boxes': [boxes[i][1] for i in ids]}
        if addrs != [key[3:]]:
            entry['at'] = addrs
        if any(boxes[i][0] for i in ids):
            entry['speakers'] = [boxes[i][0] for i in ids]
        out[key] = entry
        done.update(ids)

    for m in sorted(messages, key=lambda m: -len(m['at'])):
        ids = [f'{m["bank"]:02X}:{a}' for a in m['at']]
        if all(i in boxes for i in ids) and any(i not in done for i in ids):
            emit(m['id'], m['at'])
    for key in boxes:
        if key not in done:
            emit(key, [key[3:]])

    dest = os.path.join(ROOT, 'web', 'text', 'pt.json')
    with open(dest, 'w', encoding='utf-8', newline='\n') as f:
        head = {k: out[k] for k in ['_speakers']}
        body = {k: out[k] for k in sorted(out) if k != '_speakers'}
        rows = [f' {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' for k, v in {**head, **body}.items()]
        rows.append(' "_telas": [\n  ' + ',\n  '.join(json.dumps(t, ensure_ascii=False) for t in telas) + '\n ]')
        f.write('{\n' + ',\n'.join(rows) + '\n}\n')

    ja = {}
    for m in messages:
        for a, p in zip(m['at'], m['pages']):
            ja[f'{m["bank"]:02X}:{a}'] = p
    total_chars = sum(len(p.replace('\n', '')) for p in ja.values())
    done_chars = sum(len(ja[k].replace('\n', '')) for k in boxes if k in ja)
    print(f'caixas traduzidas: {len(boxes)} de {len(ja)}; japones coberto: {done_chars} de {total_chars} '
          f'caracteres; portugues: {sum(len(t) for _, t in boxes.values())} caracteres; entradas: {len(out) - 1}; '
          f'itens de tela: {len(telas)}')
    by_bank = {}
    for k, p in ja.items():
        b = by_bank.setdefault(k[:2], [0, 0, 0, 0])
        b[0] += 1
        b[1] += len(p.replace('\n', ''))
        if k in boxes:
            b[2] += 1
            b[3] += len(p.replace('\n', ''))
    print('por banco (caixas feitas/total):', ' '.join(f'{b}={v[2]}/{v[0]}' for b, v in sorted(by_bank.items()) if v[2]))
    for p in problems:
        print('AVISO', p)
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())

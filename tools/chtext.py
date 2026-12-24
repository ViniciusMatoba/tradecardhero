"""Tabela de caracteres do Card Hero (conferida visualmente com a fonte em 64:63A0) e utilitarios.
Codigos sem caractere conhecido aparecem como <HH>."""

import re

_D = '0123456789' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
_low = {0x24: 'a', 0x25: 'b', 0x26: 'c', 0x27: '↓', 0x28: 'e', 0x29: 'f', 0x2A: 'g', 0x2B: '♡', 0x2C: 'i',
        0x2D: 'j', 0x2E: 'k', 0x30: 'm', 0x31: 'n', 0x32: 'o', 0x33: 'p', 0x34: 'q', 0x35: 'r', 0x36: 's',
        0x38: '↑', 0x39: 'v'}
_HIRA = 'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろ'
_KATA = 'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミ'

TABLE = {i: c for i, c in enumerate(_D)}
TABLE.update(_low)
TABLE.update({0x3E + i: c for i, c in enumerate(_HIRA)})          # 3E..8A = ぁ..ろ
TABLE.update({0x8B: '？', 0x8C: 'わ', 0x8D: '+', 0x8E: 'ー', 0x8F: 'を', 0x90: 'ん'})
TABLE.update({0x91 + i: c for i, c in enumerate(_KATA)})          # 91..CF = ァ..ミ
TABLE.update({0xD0: '：', 0xD1: 'ム', 0xD2: 'メ', 0xD3: 'モ', 0xD4: 'ャ', 0xD5: 'ヤ', 0xD6: 'ュ', 0xD7: 'ユ',
              0xD8: 'ョ', 0xD9: 'ヨ', 0xDA: 'ラ', 0xDB: 'リ', 0xDC: 'ル', 0xDD: 'レ', 0xDE: 'ロ', 0xDF: '！',
              0xE0: 'ワ', 0xE1: '、', 0xE2: '。', 0xE3: 'ヲ', 0xE4: 'ン', 0xE5: 'ヴ', 0xE6: '-', 0xE7: '/',
              0xE8: '「', 0xE9: '」', 0xEA: '～', 0xED: '（', 0xEE: '）', 0xEF: '『', 0xF0: '　', 0xF3: '‥'})

END = 0xFF
INV = {}
for k, v in TABLE.items():
    INV.setdefault(v, k)


def decode(bs):
    return ''.join(TABLE.get(b, f'<{b:02X}>') for b in bs)


# No dialogo de mundo (formato A) os codigos 28-36 sao abreviacoes (tabela em 11:50D6) e 39 e o nome
# do jogador; na fonte esses codigos sao letras latinas, por isso decode() os mostra como letras.
DICT = {0x28: 'じいちゃん', 0x29: 'おかあさん', 0x2A: 'クミ', 0x2C: 'タクミ', 0x2D: 'クラマ', 0x2E: 'てんちょう',
        0x30: 'テツオ', 0x31: 'シロウ', 0x32: 'デッキ', 0x33: 'バトル', 0x34: 'モンスター', 0x36: 'カード'}


def decode_a(bs):
    """Texto do dialogo de mundo, com abreviacoes expandidas; {P} = nome do jogador (39 39 39 39 39) e
    {A}/{B}/{C} = textos inseridos em tempo de execucao (sequencias de 24/25/26)."""
    s = ''.join(DICT[b] if b in DICT else {0x39: '', 0x24: '', 0x25: '', 0x26: ''}.get(b)
                or TABLE.get(b, f'<{b:02X}>') for b in bs)
    for mark, tag in (('', '{P}'), ('', '{A}'), ('', '{B}'), ('', '{C}')):
        s = re.sub(mark + '+', tag, s)
    return s


def encode(s):
    return bytes(INV[c] for c in s)


def rom_addr(off):
    return (off // 0x4000, off % 0x4000 + (0x4000 if off >= 0x4000 else 0))

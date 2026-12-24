"""Aponta caixas cuja traducao nao usa a forma combinada de um nome ou termo.

  python -X utf8 tools/termos.py
"""
import re
from lotes import caixas, traducoes

# japones (com traco de vogal longa '-') -> formas aceitas em pt
TERMOS = {
    'とくぎふうじ': ['Selo'], 'メイクスト-ン': ['Criar Pedra'], 'テレポ': ['Telepo'],
    'バウンシ-ルド': ['Escudo Mola'], 'ヒ-リング': ['Cura'], 'ブレンドくん': ['Blend'],
    'とめぞう': ['Tomezo'], 'ぎんじ': ['Ginji'], 'ジェニ-': ['Jenny'], 'げんぞう': ['Genzo'],
    'マナトット': ['Mana'], 'ヴァルテル': ['Valtel'], 'ポリゴマ': ['Polygoma'], 'ボムゾウ': ['Bomzo'],
    'ボムノスケ': ['Bomnosuke'], 'ヤンバル': ['Yanbaru'], 'タコッケ-': ['Takokke'], 'ビヨンド': ['Beyond'],
    'モ-ガン': ['Morgan'], 'ル-ジュ': ['Rouge'], 'クラマ': ['Kurama'], 'タクミ': ['Takumi'],
    'ためお': ['Tameo'], 'シロウ': ['Shiro'], 'すぎやま': ['Sugiyama'], 'こまい': ['Komai'],
    'ワンダ-マスタ-': ['Mestre Maravilha'], 'マジカルマスタ-': ['Mestre Mágico'], 'マルヒゲヤ': ['Maruhige'],
}


def norm(s):
    return s.replace('ー', '-')


def main():
    ja, pt = caixas(), traducoes()
    achados = {}
    for k, (quem, texto) in pt.items():
        if k not in ja:
            continue
        j = norm(ja[k])
        for termo, formas in TERMOS.items():
            if norm(termo) in j:
                alvo = f'{quem or ""} {texto}'.replace('/', ' ').lower()
                if not any(f.lower() in alvo for f in formas):
                    achados.setdefault(termo, []).append((k, texto))
    for termo, lista in achados.items():
        print(f'{termo} -> {TERMOS[termo]}: {len(lista)}')
        for k, t in lista[:6]:
            print('   ', k, t)


if __name__ == '__main__':
    main()

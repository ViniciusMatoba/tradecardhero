# Tabela de unidades/cartas e texto — Card Hero (GBC)

Agente B. Ferramenta: `tools/cards.py <rom> <out>` → `out/cards.json`, `out/strings_sample.txt`.
Legenda: **[C]** confirmado (código e dados batem), **[H]** hipótese, **[?]** desconhecido.

## 1. Onde fica a tabela

- Bloco de **0x1115 bytes no início ($4000–$5114) de cada banco 0x20…0x2B**, idêntico nos 12 bancos **[C]**
  (cada banco depois do bloco tem código de batalha próprio; o bloco duplicado deixa os dados visíveis
  qualquer que seja o banco carregado).
- Os bancos 0x20–0x2C contêm código que indexa a tabela com a sequência
  `swap a; ld c,a; and 0F; add 40; ld b,a; ld a,c; and F0; add NN; ld c,a` → `$4000 + id*16 + NN`.
  132 sites em 13 bancos; campos lidos: +2, +3, +4, +6, +7, +9, +10, +12, +13, +14, +15 (lista em `cards.json → xrefs_sites`).
  O campo mais lido é o +3 e o +9 (bancos 20, 22, 24–2A, 29), depois +4, +2 (bancos 25, 2C, 28).

| Offset no bloco | Conteúdo |
|---|---|
| 0x0000–0x0FFF | 256 registros de 16 bytes, índice = **id** (0x00–0xFF) **[C]** |
| 0x1000–0x10DF | 56 linhas × 4 ids (FF = vazio): **grupos/famílias** **[C]** |
| 0x1100–0x1113 | 10 ponteiros de 16 bits = **slots de batalha em WRAM** `$CB00 + 0x40·n` (n = 0..9) **[C]** |

### Faixas de id

| ids | forma | observação |
|---|---|---|
| 0x00–0x74 (117) | "família": campos de §2 | todos os 117 estão em algum grupo **[C]** |
| 0x75–0xAF | vazio (`FF 00 00 00 00 00 00 FF 00 …`) | placeholder, 2 sub-registros vazios |
| 0xB0–0xEF (64) | "extra": 2 sub-registros de 7 bytes | formato diferente, ver §3 |
| 0xF0–0xFF | (dentro do bloco, 0xF0+ não usado/zero) | — |

## 2. Registros "família" (ids 0x00–0x74)

Registro de 16 bytes `b0…b15`. Estrutura sugerida: `sub1 = b0..b6`, `sub2 = b7..b13`, `tail = b14,b15`.

| Campo | Valores | Significado | Estado |
|---|---|---|---|
| b13 | 0–3 | **estágio** (posição na linha de evolução) — igual à coluna do id no grupo em 117/117 registros | **[C]** |
| b12 | 0x00–0xD8 | **slot de arte** = `4·grupo + estágio` em 117/117 registros | **[C]** |
| `$5000 + (b12 & FC)` | — | byte da tabela de grupos = id do **1º estágio** da família; o código (2A:7B06) usa isso para comparar "mesma família" (`cp c; jp z`) | **[C]** |
| b14 | 0–3 | 0 = grupo de 1 estágio; 1 = 2 estágios; 2 = 3; 3 só no grupo 39 (4 estágios). Em grupos de 3 estágios os dois primeiros têm 1 e o último 2 → "geração" | [H] |
| b15 | 1–6 | atributo/nível/elemento (6 valores; constante na família na maioria dos grupos, cresce nos grupos 11 e 22) | [H] |
| b7 | 1 ou 3 | 3 aparece nos registros "especiais" (b13=2 ou 3 e raros: ids 02, 07, 0E, 0F…) | [?] |
| b8 | sempre 0x55 | constante em todos os 117 | [?] |
| b9 | FF ou E0…EE | parece valor de paleta DMG (E4 = padrão); FF = sem | [H] |
| b10 | 0xB0–0xBD | 14 valores; 46× B2, 25× B3, 20× B0… Em 26:6305 o valor é usado como índice `3·v` (8 bits) numa tabela `$5E00+…` de 3 bytes (banco/endereço) → **índice de rotina/script de batalha** | [H] |
| b11 | 0x29–0x75 ou FF | referência (provavelmente a outro id/animação); FF em ~30% | [?] |
| b0–b6 | `05 00 0A C1 10 11 12` (ids 0–A), `FF 00…` (0B–0F, 1C–2F), `02 FF xx yy zz FF 0w` (0x10–0x1B), `00 FF …` (0x30–0x74) | bloco "A": ids 0x00–0x0A têm 3 ids de tile (b4–b6 = 10 11 12 / 13 14 15 / 16 17 18…) | [?] |
| b2 em 20:6953/6A93/25:… | 0–3,6,F | lido em código e comparado com `$FF9E` (valor disponível) com +2/×2 quando certos bits do slot estão ligados → **custo/requisito** | [H] |

### Grupos (tabela em +0x1000)

56 linhas de 4 bytes; 55 não vazias (0–54); 117 ids distintos em 119 posições (o id 0x02 é **último estágio de dois grupos**: 15 e 20).
Exemplo: grupo 6 = ids 0B, 0C, 0D (estágios 0–2, b12 = 18, 19, 1A); grupo 39 = 53, 54, 0F, 10 (4 estágios).
Tudo em `cards.json → grupos`.

### Slots de batalha (WRAM)

10 slots de 0x40 bytes em `$CB00…$CD40` (5 por lado, **[H]** pelo uso `cp $0A` em 20:77E8 e pelos 8+2 loops). Rotina de carga 20:77B5:
`slot+2` = id; copia `b4..b7` do registro para `slot+0x1D..0x20`; `b9` do registro 0 (slot vazio) para `slot+0x1B`; `slot[1]` para `slot+0x24`; `slot[0]` para `slot+0x23`. Mapeamento completo ainda a fazer.

## 3. Registros "extra" (ids 0xB0–0xEF)

Dois sub-registros de 7 bytes por registro, p.ex. id 0xE0 `06 FF 00 30 01 FF 02 | 02 FF 02 39 20 FF 00 | 00 00`.
Padrão `[tipo, FF, custo?, ref, valor, FF, extra]`. Para id 0xE0 o código (20:68AA) lê `b9` (= 2 aqui, o campo "custo?" do 2º sub-registro) e faz `sub` contra um valor do slot — compatível com **custo de habilidade** **[H]**.
Os ids 0xB0–0xBD (`04 9B 00 26 30 FF 0x …`) variam só em `b4` (30–33) e `b6` → provavelmente **variantes de efeito** [?].
Interpretação do significado de cada efeito **não** foi feita.

## 4. Texto

- **Fonte**: tiles 2bpp crus em `64:63A0` (+16 bytes por glifo, código de 1 byte; vai até ≈`64:71xx` = códigos 0x00–0xF0). Tira-se os glifos direto da ROM; não há compressão.
- **Strings**: 1 byte por caractere = índice do glifo; **`FF` termina a string**. Controles vistos: `E1` (quebra de linha/pausa), `E2` (fim de bloco/aguarda tecla) **[H]**.
- **Tabela de caracteres** (em `cards.py → CHARMAP`; completa em `cards.json → texto.charmap`):
  `00–09` dígitos, `0A–23` A–Z, `24–3D` a–z (alguns slots são ícones: 27 ↓, 2B ♥, 38 ↑, 3C Ⓐ, 3D Ⓑ),
  `3E–90` hiragana em ordem gojūon com pequenos e dakuten (3E ぁ, 3F あ, 47 お, 48 か … 8E ー, 8F を, 90 ん),
  `91–E7` katakana (91 ァ, 9B カ, B9 ド, C2 ヒ, DE ロ, E4 ン …), `E8–FD` ainda sem leitura (kanji/ícones?).
  **Verificados** com strings reais: お じ い ち ゃ ん に か ね を カ ー ド ヒ ロ (15 códigos; o resto é inferido pela ordem e confere nas âncoras).
- Exemplos: `47 55 41 5E 80 90 68 FF` = **おじいちゃんに** (18:48D0, 18:4AA4, 54:5CA7, 54:5EF1, 5A:661C); `9B 8E B9 C2 8E DE 8E` = **カードヒーロー** (54 ocorrências em 0x11–0x16…); `こうえんを / とおりかかりました` (11:60B7) etc.
- A área de texto está espalhada em muitos bancos (0x09–0x16, 0x18, 0x54, 0x5A…): `out/strings_sample.txt` tem ~4 000 candidatos (muito ruído: heurística de ≥80 % kana).
- **Não encontrado**: tabela de nomes de cartas. Varri sequências de strings `FF`-terminadas e só achei ruído; nomes podem usar kanji (códigos `E8+`) ou outro formato (a investigar).

## 5. Incertezas / pendências

1. O que são exatamente as "cartas": a tabela é de **unidades (id → família/estágio/arte/script)**; não vi ainda atributos de ataque/defesa/custo nomeados. Para fechar, preciso chegar a uma tela de batalha ou de lista de cartas e comparar com valores na tela (não consegui: a exploração automática chegou até a loja de cartas, mas não a uma batalha).
2. Tabela `$5E00+3·v` (script por `b10`): o uso `3·v` em 8 bits parece coerente só para alguns v; falta mapear.
3. Sem varredura dos slots de WRAM durante uma batalha para confirmar `slot+0x1D…`.
4. `E8–FD` do charset e o significado de `E1/E2`.

## 6. Arquivos

- `tools/cards.py` — parser + decodificador de texto (rodar com `-X utf8` se imprimir no console).
- `tools/cards_ctx.py` — desassemblagem linear ao redor de um sítio `BANCO:ADDR`.
- `tools/cards_scan.py, cards_play.py, cards_explore.py, cards_font.py, cards_text.py` — scripts de exploração com PyBoy (o jogo **não é determinístico**: RTC; salvar estados é melhor que reexecutar).
- `out/cards.json`, `out/strings_sample.txt`, `out/font/*.png` (grade de glifos por código), `out/text1/*` (capturas de diálogo).

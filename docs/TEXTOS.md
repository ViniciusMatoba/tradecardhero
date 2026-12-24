# Textos

Endereços são `banco:endereço` em hexadecimal. "Conferido" = observado no PyBoy (registradores/WRAM) e/ou no
núcleo de `web/core/` (tela).

## Codificação
- 1 byte por caractere (índice do glifo na fonte `64:63A0`, 16 bytes por glifo); tabela em `tools/chtext.py`.
- `E1`=「、」 `E2`=「。」 `8B`=「？」 `E8/E9`=「」 `EF`=『 `F0`=espaço, `FF`=fim de caixa.
- Sem caractere conhecido: F1, F2, F4–F7, EB, EC.

## Três formatos
| | Diálogo de mundo (A) | Fala de batalha (B) | Textos fixos (F) |
|---|---|---|---|
| Bancos | 15–1A, 2D, 54–5A, 76 | 61 (tutorial/história), 6B–6F (oponentes) | 02, 11, 13, 30, 4F, 78… |
| Linhas | até 4, cada uma termina em `FF`; caixa curta termina com linha vazia | até 4 de ≤14, separadas por `FE`; caixa termina em `FF` | `FF` (às vezes `FE`) |
| Nome do jogador | `39`×5 | `F8..FC` ou `39`×5 | |

No formato B o jogo **omite o `FE` depois de uma linha cheia** (14 caracteres) ao copiar para a WRAM.
Há tabelas cuja 1ª caixa vem colada no fim da tabela (ex.: `61:4000` → `61:4148`); em 6D–6F há mensagens
com cabeçalho de 3 bytes (`xx yy 00`, significado desconhecido).

### Abreviações (só no formato A)
Tabela de ponteiros em `11:50D6`, textos (precedidos do tamanho) em `11:50F0`, rotina `11:50A4`:
`28` じいちゃん, `29` おかあさん, `2A` クミ, `2C` タクミ, `2D` クラマ, `2E` てんちょう, `30` テツオ,
`31` シロウ, `32` デッキ, `33` バトル, `34` モンスター, `36` カード.

## Como o jogo imprime

### Diálogo de mundo (motor no banco 12, `12:762B`, tabela de subestados em `12:7637`)
Início: `call $368C` com HL → registro `{lo, hi, banco}` de uma **lista de caixas** (conferido). A lista são
ponteiros de 16 bits; `0000` encerra; valores com o bit 15 ligado são comandos de script com argumentos.

| WRAM | Conteúdo (conferido) |
|---|---|
| `$C400` | byte alto do endereço VRAM do 1º espaço de texto (`$94` → tiles 0x40..0x7F) |
| `$C402` | subestado (1 = início … 0 = esperando botão) |
| `$C403/4` | ponteiro da lista |
| `$C405` | banco da lista e do texto |
| `$C406/7`, `$C408` | ponteiro/banco do caractere atual |
| `$C409` | linha, a partir de 1; **índice da caixa = (`$C409`−1) >> 2** |
| `$C40D`, `$C40E` | linha na caixa, coluna |
| `$C432`, `$C440`, `$C44E` | textos inseridos pelos códigos `24`, `25`, `26` |
| `$C497..$C49B` | nome do jogador (cópia de SRAM `$A02E`) |

**Mensagem na tela** = banco `$C405`, endereço = palavra em `lista + 2 × índice`.

Os glifos são copiados sem alteração para os tiles (16 por linha, `base + linha × 0x100`), então dá para
confirmar na VRAM que a caixa está mesmo desenhada. Na tela é a **janela** (`LCDC=E3`, `WY=96`, `WX=7`, mapa
`9C00`; texto nas linhas 1–4, colunas 2–17) ou o **fundo** com a janela desligada (narração em tela branca,
`LCDC=83`, texto a partir de y=40). As variáveis e os tiles continuam com o texto antigo depois que a caixa
fecha: a visibilidade vem do mapa de tiles.

**Caixa de nome:** não existe no mundo; o nome é a 1ª linha do próprio texto.
**Menus de escolha** (sim/não etc.): as opções são a 4ª linha do texto; o cursor são dois sprites 8×8
(tiles `1E/1F`), x < 64 = opção da esquerda.

### Fala de batalha (motor de script no banco 62, impressora no banco 60)
O banco 62 copia a caixa da ROM para `$CF00` e chama `00:12AB` (em `62:505B`; HL=`$CF00`, DE=`$9090`);
a impressora escreve letra a letra (`$CA8C`=3).

| Rotina | Uso | Registradores |
|---|---|---|
| `00:12AB` | fala | HL = texto, DE = destino na VRAM, A = máximo |
| `00:12B7` | **caixa de nome** (chamada em `03:4BC7`) | HL = `$C8EE` (5 letras), DE = `$9040` |
| `00:1216` | textos e menus de batalha | HL = texto, B = banco, A = contagem, DE = destino |
| `6B:48E7` | falas dos oponentes (conferido com o computador de treino) | HL = texto em `$DBF3`, DE = posição no mapa (`$99A6`); glifos a partir de `$9090` |

O motor `6B` troca os 5 bytes `39` do nome do jogador pelo nome sem os espaços finais (o texto encolhe).

Na tela: fundo `9800`, linhas 13–16, colunas 6–19 (x=48, y=104, 112×32); 1º tile de texto `0x09`; espaços
usam o tile `0x01`; o nome ocupa os tiles `0x04..0x08` na linha 13, colunas 0–4. Essa impressora altera os
glifos (sombra), então a conferência é pelo mapa de tiles. `$C0B1` vale `0x0A/0x0B` durante a batalha.

## Tradução em tempo real (`web/text/translator.js`)
Três fontes; o tradutor não contém japonês, tudo é comparado com bytes lidos da ROM do usuário.
- **Mundo:** lê `$C400..$C409` a cada quadro (sem hooks), acha a fileira de 16 tiles na janela ou no fundo e
  compara os 4 primeiros glifos com a fonte. Enquanto a próxima caixa não começa a ser escrita mantém a
  anterior; com a primeira linha apagada não devolve nada. Quando o jogo reimprime uma caixa e a contagem
  passa do fim da lista, vale a caixa anterior cujo começo está desenhado.
- **Batalha:** hooks em `0:12AB`, `0:1216`, `0:12B7` e `6B:48E7`; a caixa é identificada comparando os bytes
  com os da ROM (curingas no nome e nas inserções, `FE` ignorado).
- **Todo o resto** (menus, confirmações, cartas, golpes, perfis, regras): os tiles visíveis da janela e do
  fundo são convertidos de volta em códigos da fonte e comparados com os modelos de `pt.json` `_telas`.
  Um modelo só vale se os vizinhos não forem kana (não é pedaço de outra palavra); os mais longos têm
  prioridade; o que está dentro da caixa de diálogo/fala é ignorado. O resultado só é recalculado quando a
  tela muda (medido: média 0,04 ms por quadro, máximo cerca de 5 ms).
- **Textos inseridos** (`{A}`, `{B}`, `{C}`): o jogo imprime um caractere do buffer por byte `24/25/26`, e a
  mesma caixa pode usar um buffer duas vezes (nome de 7 + quantidade de 1, como em `58:5B67`). Cada
  sequência de bytes iguais recebe o seu pedaço do buffer.
- Devolve `{x,y,w,h,speaker,text}` e as extensões opcionais `speakerRect` (nome na batalha) e
  `labels: [{x,y,w,h,text}]` (um retângulo por texto fixo). Só com `labels`, a caixa principal vem com
  `w = h = 0`. Com escolha na tela, a opção marcada recebe `▶` no texto.
- Desenho: `web/render/dialog.js` pinta cada label com a cor de fundo da área e `renderer.js` descarta os
  que caem em área de uma cor só (fade). `web/ui/render-classic.js` não desenha `labels`.
- Testes: `node web/tests/text_translator.mjs` (GameBoy falso; com a ROM presente, partida real de 100 mil
  quadros no núcleo).

### `text/telas.txt` (textos fixos)
Uma linha por texto: `ENDEREÇOS tradução`. Não há japonês no arquivo.
- `BB:AAAA+N` = N bytes da ROM (sem `+N`, até o `FF`); `FE` quebra linha.
- `,` junta trechos na mesma linha da tela (dá para montar um texto que na ROM é uma figura);
  `|` separa linhas consecutivas da tela; `*` é um trecho variável, que entra na tradução como `{A}`/`{B}`
  na ordem em que aparece; `{P}` é o nome do jogador.
- `@Nome` = nome próprio (carta, golpe, pessoa), também usado quando o nome é inserido em outra frase.
- `/` na tradução força quebra de linha.

`tools/build_pt.py` junta esses itens com os que saem das caixas F de `text/pt/*.txt` (bancos 10, 11, 13,
14, 30, 4F, 78 e 7E; menus são separados por coluna).

### `web/text/pt.json`
```json
{ "_speakers": { "<fnv1a dos bytes do nome>": "Vovô" },
  "_telas": [["02:402E+11", "Uma carta a mais"], ["10:4226+5", "@Jabel"]],
  "19:498C": { "boxes": ["..."], "speakers": ["Vovô"] },
  "54:5C10": { "boxes": ["...", "..."], "at": ["5C10", "5C3F"], "speakers": ["Mãe", null] } }
```
Extensões sobre o contrato: `at` (endereço de cada caixa, no mesmo banco), `speakers`, `_speakers` e `_telas`.

## Como traduzir
Fontes em `text/pt/*.txt` (só português), uma caixa por linha: `BB:AAAA [Quem] texto`; `/` força quebra.
`python -X utf8 tools/build_pt.py` quebra em 28 colunas, valida (≤4 linhas) e gera `pt.json`.
Glossário em `text/glossario.md`; dúvidas em `text/duvidas.md`.

## Extração
`python -X utf8 tools/extract_text.py rom/cardhero.gbc out/text` → `out/text/messages.json/.txt`,
`orfaos.txt`, `stats.json` e `text/ja.json` (original, fora do git).

Último resultado: **5.638 mensagens, 7.437 caixas, ~229 mil caracteres** (A 122 mil, B 97 mil, F 8 mil).

**Cobertura: 97,5 %** (123.188 de 126.344 bytes). Critério: em toda a ROM (bancos 1–127), trechos separados
por `FF/FE` com ≥5 bytes, ≥4 kana, ≥60 % de kana e pontuação de bigramas compatível com o japonês do jogo
contam como "linha japonesa"; está coberta se cai dentro de uma mensagem extraída. Limites da medida: não vê
linhas curtas nem textos em outra codificação, e é o próprio detector que define o total. A partida real
revelou 3 caixas que faltavam (recuperadas); os órfãos restantes incluem falas reais.

Onde faltam: 78 (dicas de cartas), 30 (perfis), 4F (regras), 11, 02, 13 (menus/placas).

## Pendências
- Falas: ver a contagem impressa por `tools/build_pt.py`.
- Continua em japonês por ser figura (não há texto na ROM para comparar): faixas de turno e de batalha,
  tipo "Frente/Retaguarda/Super" das cartas, cabeçalhos de status/comando, o aviso de "pensando",
  letras grandes e a tela de montagem do treino (borda e texto desenhados juntos).
- Telas de depuração (ajuste da IA, modo de batalha) não foram traduzidas.
- Durante a rolagem de uma caixa de diálogo, um nome ou contagem dela pode receber um label por alguns
  quadros.
- Motor `6B:48E7`: conferido só com o computador de treino, não com os oponentes da história.

## Avisos de comando da batalha
"Qual?", "Mover?" e afins são desenhados com **sprites** (OAM), não como texto. O tradutor reconhece a
fileira pelo hash FNV-1a dos tiles (`PROMPTS` em `translator.js`) e devolve um label no lugar.

## Textos desenhados como figura
Faixas de turno, janela de dinheiro, tipo das cartas, tela de data e afins não usam a fonte. Ficam em
`web/text/figuras.js`: hash do tile-âncora + hash da região + tradução (nenhum desenho no repositório).
O tradutor procura as âncoras nos tiles visíveis; um sprite 8x8 encaixado na célula vale no lugar do fundo
(é assim que o jogo desenha o primeiro kanji do dia da semana). Para incluir uma figura nova, carregue a
tela no emulador, leia os tiles do retângulo (mapa de fundo ou janela) e calcule os mesmos hashes.

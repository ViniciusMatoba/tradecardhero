# Compressão

## A rotina

O descompressor está no **banco 0, $308F** (chamado por `CD 8F 30`). Convenção de chamada:

| Registrador | Significado |
|---|---|
| `A` | banco da origem (trocado via `LD ($2100),A`, espelhado em HRAM `$FFCA`) |
| `HL` | endereço da origem na janela `$4000-$7FFF` |
| `DE` | destino (VRAM `$8000-$97FF`, tilemaps `$9800/$9C00`, WRAM `$C8D3/$CB00/$D000/$DBF3`, SRAM `$A000`) |

Variáveis de HRAM usadas: `$FF8B` byte de comando, `$FF8C/8D` contador, `$FF8E/8F` ponteiro de destino,
`$FF90/91` ponteiro de origem, `$FF94` byte de preenchimento, `$FF95/96` ponteiro da cópia.
Helpers do banco 0: `$08E4` (memcpy HL→DE, BC bytes), `$099F` (troca de banco), `$09DF` (chamada em outro banco: B=banco, HL=endereço).

## Formato (LZ77 + RLE, um byte de comando `c` por vez)

| Comando | Significado |
|---|---|
| `0xxxxxxx` | **literal**: copia `c+1` bytes (1..128) |
| `10LLLLOO` + `b` | **cópia**: `len = LLLL+2` (2..17), `dist = (OO<<8)\|b` (10 bits) |
| `110LLLLL` + `b1` + `b2` | **cópia longa**: `len = (((c&0x1F)<<1)\|(b1>>7)) + 2` (2..65), `dist = ((b1&0x7F)<<8)\|b2` (15 bits) |
| `1110HHHH` + `b` + `v` | **preenchimento longo**: `len = ((c&0xF)<<8 \| b) + 3`, byte `v` |
| `11110LLL` + `v` | **preenchimento curto**: `len = (c&7)+3` (3..10), byte `v` |
| `11111xxx` | **fim** do fluxo |

A cópia lê de `posição_atual − dist` byte a byte (sobreposição permitida, como LZ77). `dist = 0` é inválido.
Referência em Python: [`tools/decomp.py`](../tools/decomp.py) (`decompress(rom, banco, endereco)` → `(bytes, consumidos)`).

## Validação

`tools/decomp_verify.py` roda o jogo no PyBoy e procura os blocos descomprimidos dentro da VRAM:
**9 blocos apareceram byte a byte idênticos** em 1500 frames de boot
(08:41C4, 1E:70A3, 33:766B, 33:79BE, 36:4A88, 36:58F7, 4A:6BD0, 4B:473D, 5C:650D). Os outros blocos
só não foram carregados nesse trecho do jogo. Outro indício: tamanhos de saída são múltiplos exatos de 16 bytes
(ex.: 6144 B = 384 tiles) e as imagens resultantes são gráficos legíveis (fonte, kana, "BATTLE", sprites).

## Onde ficam os ponteiros dos blocos

Não existe tabela central: o código carrega cada bloco com `LD A,banco / LD HL,origem / LD DE,destino / CALL $308F`.
`tools/decomp_scan.py` achou **256 chamadas** (`out/blocks.csv`): 221 resolvidas estaticamente (196 blocos únicos),
as outras 35 recebem argumentos de WRAM/tabelas (por ex. `00:3DA2`, `13:5E53`, `30:410B`, `35:6902`, `51:4936`).
Chamadas ficam principalmente nos bancos 01, 02, 05, 10, 11, 13, 1D, 2F-36, 51, 7E.

Os blocos costumam estar **empacotados em sequência** (o início de um é o fim do anterior).
`tools/decomp_brute.py` aproveita isso: parte dos blocos conhecidos e segue a cadeia para a frente, achando
mais 168. Total: **364 fluxos**, 151 398 B comprimidos → 361 172 B (ratio 0,42).

Bancos com blocos (qtd): 08:17 1B:3 1D:14 1E:33 1F:11 2F:5 31:14 32:1 33:24 35:1 36:28 4A:16 4B:10 53:4
5C:34 5D:47 5E:30 5F:21 63:14 64:10 66:7 7C:1 7D:6 7E:13.

## Arquivos gerados (`out/`)

- `blocks.csv` – chamadas a `$308F` com banco/origem/destino/status.
- `streams/streams.csv` + `streams/bin/BB_AAAA.bin` – cada fluxo descomprimido (nome = banco_endereço de origem).
- `gfx/tiles/BB_AAAA.png` – 72 folhas de tiles 2bpp (16 tiles por linha, cinza; paleta real ainda não aplicada).
- `gfx/maybe/` – 100 blocos de destino desconhecido renderizados como tiles (muitos são tilemaps/dados, ignore o lixo).
- `gfx/index.csv` – tipo por bloco: `tiles` (72), `tilemap` (63, destino `$9800/$9C00`), `dados-wram` (59), `sram?` (2), `desconhecido` (168).

## Achados úteis para os outros agentes

- **A fonte do texto é gráfica**: os tiles contêm letras latinas ("NAME: MASARU KADO", "AGE", "AS CARD HERO") e kana
  (ひろし, てつお, ワンダー, パワーモンスター, さいしょのデッキ, ブラック, パソコンルーム). O texto do jogo é, portanto,
  uma sequência de índices de tile — a tabela de caracteres = ordem dos tiles da folha de fonte
  (ex.: `1F_4000`, `5F_4000`, `63_46E5`). Por isso a busca relativa por ASCII não achou nada.
- Blocos de 576 B (= 32×18) e 564 B são tilemaps de tela cheia; blocos de 192/160/96 B no destino `$DBF3` são provavelmente
  dados pequenos de tela/objeto.
- Os blocos de destino `$C8D3` (20) e `$CB00` (17) em WRAM parecem ser dados de jogo (mapas, listas) e não gráficos: bons candidatos
  para a tabela de cartas/mapas.

## Pendente

1. Resolver as 35 chamadas dinâmicas (achar as tabelas de ponteiros que alimentam `A/HL`) e as 2 com argumentos
   mal detectados (`01:409C`, `31:40FC`) e a que falhou (`33:438A`, provável parse errado dos argumentos).
2. Aplicar as paletas CGB reais (BCPD/OCPD) para exportar PNGs coloridos; hoje saem em 4 níveis de cinza.
3. Montar tilemaps ($9800/$9C00) com seus tilesets para reconstruir as telas inteiras (cartas, menus, batalha).
4. Classificar os 168 blocos "desconhecido" (muitos vêm da cadeia, sem destino conhecido) e conferir se há fluxos
   que nenhuma cadeia alcança.
5. Procurar descompressores secundários: alguns bancos de entropia alta e imagem "tabelada" (20-2B após o bloco comum) não
   foram explicados por este formato.

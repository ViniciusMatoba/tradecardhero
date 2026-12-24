# Cenas, paletas e gráficos coloridos

## Como funciona
O jogo monta a tela a partir de: tiles 2bpp em VRAM (banco 0 e 1), tilemap em `$9800/$9C00` (banco 0 = id do tile,
banco 1 = atributos CGB: paleta 0-7, banco do tile, flip X/Y), 8 paletas BG + 8 OBJ e OAM (sprites).
As paletas ficam num buffer em **WRAM banco 2, `$D080`** (64 B BG + 64 B OBJ), que a rotina `00:0C57` copia para BCPD/OCPD.

## Ferramentas (rodar sem `-I`; precisam de numpy/Pillow/PyBoy instalados no usuário)
| Script | Função |
|---|---|
| `tools/scenes.py <rom> <pasta> [frames] [estado.state]` | roda o jogo, captura cenas e **remonta cada tela** a partir de VRAM+tilemap+atributos+paletas+OAM; compara com o emulador |
| `tools/link_scenes.py <rom> <raiz>` | procura paletas na ROM e liga fluxos descomprimidos a VRAM/tilemaps de cada cena |
| `tools/colorize.py <rom> <raiz>` | gera `palette_tables.json` e as folhas de tiles coloridas |
| `tools/play.py` | abre o jogo para jogar |

## Resultados
- **Remontagem**: 83 cenas "verificadas" (≥99% dos pixels iguais ao emulador) em `out/scenes/boot` e `out/scenes/battle`
  (`scene_N_*.png` remontada, `_real.png` emulador, `_bg.png` mapa 256x256, `_tiles.png`, `.npz` dados brutos).
  Visão geral: `out/scenes/overview.png`. Cenas que falham (~15%) são fades/LCD desligado: a paleta de staging
  difere da paleta ao vivo naquele quadro; a geometria está correta.
- **Paletas**: 82 das 111 paletas distintas vistas aparecem **cruas na ROM** (formato BGR555 little-endian, 8 B por paleta).
  Tabela principal: **banco 09, a partir de `$4760`** (89 paletas contíguas) e blocos menores em `09:4C70…65C8`.
  Detalhe em `out/links/palette_tables.json` e `out/links/palettes_found.json`. 29 paletas não foram achadas
  (provavelmente calculadas em fades ou vindas de fluxos comprimidos).
- **Gráficos coloridos**: 12 folhas em `out/gfx/color/` (tela de título, fonte do diálogo, sprites...). Os outros 60 fluxos
  de tiles ainda estão em cinza porque não foram carregados em nenhuma cena capturada.
- **Ligação fluxo→VRAM→tilemap**: `out/links/stream_vram.json` e `out/links/screens.json` (63 cenas com o fluxo de tilemap identificado).

## Limites / próximos passos
1. A cobertura depende de chegar às telas no emulador: só há boot, intro e a batalha tutorial. Para colorir o resto
   (mundo, lojas, cartas, batalhas reais) precisam-se de savestates dessas áreas (o jogo não é determinístico por causa do RTC).
2. Efeitos de scanline (STAT, scroll por linha) não são reproduzidos na remontagem.
3. O texto dos diálogos é **kana/katakana** (ex.: 「では、レディーファーストで クミちゃんの ターンから…」), então a tradução parte do japonês.

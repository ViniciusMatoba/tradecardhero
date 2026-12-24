# Renderizador HD (`web/render/`)

## Uso
```js
import { Renderer, loadAssetPack } from './render/renderer.js';
const r = new Renderer(canvas, { filter: 'hd', colorCorrection: false }); // 'nitido' | 'suave' | 'hd'
r.resize(larguraCss, alturaCss);                 // ajusta width/height/style (10:9, devicePixelRatio)
r.render({ ...gb.getVideoState(), frameBuffer: gb.frameBuffer }, dialog);
await r.setAssetPack(await loadAssetPack('pacote/pack.json'));   // null = gráficos originais
r.dispose();                                     // depois disso, usar um canvas novo
```
`setAssetPack` devolve `{tiles, errors}`. `r.stats` traz `{fallbackLines, quads}`; `r.isWebGL` diz o backend.

| Arquivo | Função |
|---|---|
| `renderer.js` | API |
| `compose.js` | PPU do CGB em JS (fundo, janela, sprites, prioridades, 10 por linha); puro, roda no Node |
| `gl.js` | WebGL2: filtros, retângulos do pacote, caixa de diálogo |
| `pack.js` | hashes FNV-1a, carregamento do pacote, atlas, lista de retângulos |
| `dialog.js` | quebra de linha e desenho da caixa |
| `canvas2d.js` | reserva sem WebGL2 (sem pacote de arte; `hd` = Scale2x) |

## Filtros
- **nitido**: só múltiplos inteiros de pixels físicos (a tela pode ficar um pouco menor que o espaço).
- **suave**: bilinear com a transição concentrada em ~60% de um pixel de origem.
- **hd**: implementação própria no estilo xBR (sem código de terceiros). Passada 1 (160x144) decide, para
  cada canto de cada pixel, se há uma diagonal (45°, rasa ou íngreme) comparando cores numa vizinhança
  5x5 em YUV; passada 2, na resolução da tela, antisserrilha a borda em qualquer escala com no máximo
  3 leituras de textura por pixel.
- **Correção de cor**: `R=(26r+4g+2b)/32, G=(24g+8b)/32, B=(6r+4g+22b)/32` (aproxima o LCD do GBC).

## Efeitos por linha (scanline)
O `videoState` do contrato tem um valor de registradores por quadro, então scroll/janela mudados por STAT
não apareceriam. Duas extensões opcionais resolvem:
- `lineRegs` (Uint8Array 144x5: lcdc, scx, scy, wx, wy): o núcleo já fornece; a composição e o pacote
  usam os valores de cada linha.
- `frameBuffer`: linhas em que a composição diverge do núcleo **por dois quadros seguidos** (p.ex. troca de
  paleta no meio do quadro) são copiadas dele, filtradas normalmente e sem arte do pacote. Divergência de um
  quadro só é o jogo escrevendo na VRAM durante o desenho; aí mantém-se o videoState (um quadro adiantado).

Se o núcleo passar a aplicar correção de cor própria no `frameBuffer`, todas as linhas divergirão (a imagem
continua certa, mas sem pacote de arte).

## Pacote de arte
```json
{ "version": 1, "tiles": {
  "<tileHash>":            { "src": "a.png" },
  "<tileHash>:<palHash>":  { "src": "b.png" },
  "<tileHash>:<palHash>":  { "src": "folha.png", "x": 0, "y": 32, "w": 32, "h": 32 },
  "<tileHash>":            { "src": "c.png", "recolor": true } } }
```
- Hash = FNV-1a 32 (8 hex) dos 16 bytes do tile e dos 8 bytes BGR555 da paleta. A chave com paleta vence.
- A arte é desenhada **sem espelhamento** (o renderizador aplica os flips do jogo), de 2x a 8x (o normal é
  4x = 32x32). Sprites usam alfa; 8x16 são dois tiles.
- Campos opcionais (extensões do contrato): `x,y,w,h` (recorte numa folha) e `recolor` (arte em cinza
  255/170/85/0 = cores 0..3, colorida pela paleta atual, com tons intermediários interpolados; **acompanha
  fades e trocas de paleta**).
- Arte colorida com `:palHash` some durante fades (volta o original); sem `palHash`, não escurece no fade.
- A chave não distingue fundo de sprite: mesmo tile e mesma paleta nos dois compartilham a arte.
- `loadAssetPack(url)` baixa o pacote; para arquivos escolhidos pelo usuário passe o JSON com
  `images: Map(src -> ImageBitmap)`.

### Ferramentas (`tools/render_pack.py`)
```
python tools/render_pack.py exportar [--cinza]        # out/render/modelo_pacote: tiles/, pack.json, folha.png,
                                                      # indice.json (onde cada tile aparece), cenas/*_fundo.png
python tools/render_pack.py fatiar <cena.npz> <pintura.png> --saida <pasta>
python tools/render_pack.py exemplo                   # out/render/pack_exemplo
```
`fatiar` é o caminho prático de redesenho: pinte por cima de `cenas/<nome>_fundo.png` e a ferramenta corta
em tiles só o que mudou (só fundo/janela; sprites se editam tile a tile). O exemplo (grama, setas, gemas de
HP e o indicador ▼, este um sprite) é arte feita por código. Os PNGs exportados são gráficos do jogo:
ficam em `out/` (fora do git) e não podem ser publicados.

## Caixa de diálogo
`dialog = { x, y, w, h, speaker, text, speakerRect? }` em pixels do Game Boy.
- A caixa cobre o retângulo por inteiro, com as cores tiradas do que o jogo desenhou ali (acompanha fades).
- Texto com fonte do sistema na resolução da tela (nada é baixado; o desenho varia um pouco entre
  aparelhos). Corpo máximo de 8 px do GB: primeiro respeita as quebras `\n` (reduzindo até 85%), depois
  requebra, depois reduz; nunca corta texto.
- `speakerRect` (opcional, extensão): onde o jogo escreve o nome original, para cobri-lo com o nome
  traduzido. Na batalha tutorial: caixa `{x:44,y:104,w:116,h:40}`, nome `{x:0,y:104,w:42,h:8}`; no quarto:
  `{x:4,y:98,w:152,h:45}` sem `speakerRect`.

## Testes
```
python tools/render_fixtures.py && node web/tests/render_compose_test.mjs
python tools/render_verify.py  && node web/tests/render_verify_test.mjs
node web/tests/render_core_test.mjs                       # contra o núcleo web/core
python tools/render_pack.py exemplo && python tools/render_serve.py 8102
#   abrir http://127.0.0.1:8102/web/tests/render_test.html e clicar em "rodar testes" (grava out/visual/)
```
Resultados neste PC (Windows 10, RTX 3060 Ti, Chrome 156):
- 83 dumps: 73 idênticos ao emulador; os 10 restantes divergem exatamente como na remontagem do
  `tools/scenes.py` (instante da captura e paleta de staging em fades).
- Captura ao vivo com paleta do hardware: 160/173 quadros idênticos, os outros 13 com até 0,25% de diferença.
- GPU em 1x = composição em JS (0 pixels); pacote "identidade" (arte = o próprio tile) em 183 estados, reais
  e aleatórios, 65 mil retângulos: 0 pixels diferentes, normal e `recolor`.
- Núcleo web, 12.000 quadros: 122 quadros (1%) usaram alguma linha do `frameBuffer`.
- Tempo por quadro: composição ~0,2 ms; `render()` + sincronização da GPU < 1 ms em 1120x1008.

**Não medido em celular.** A estimativa de 60 fps vem da carga: ~23 mil pixels na CPU, uma passada de
análise de 160x144 e uma passada final com até 3 leituras por pixel.

## Limitações
- O filtro `hd` arredonda o que é muito pequeno (ícones de 4-6 px, como as gemas de HP, mudam de forma) e não
  cria detalhe: para isso existe o pacote de arte.
- Pacote de arte ignora o limite de 10 sprites por linha e usa uma única altura de sprite (8 ou 16) por quadro.
- Com arte HD no fundo, a borda suavizada de um sprite vizinho fica reta naquele tile.
- O atlas tem no máximo 4096x4096 (cerca de 14 mil tiles em 32 px; menos em GPUs com textura menor).
- Cobertura de cenas: só boot, intro e batalha tutorial foram conferidas.

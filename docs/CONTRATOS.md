# Contratos entre os módulos (leva 1)

Projeto: `C:\Users\Usuario\Projects\cardhero`. ROM do usuário: `rom/cardhero.gbc` (nunca vai para o git nem para a web).

## Regras gerais
- JavaScript puro em módulos ES (`web/package.json` tem `"type":"module"`), com JSDoc. **Sem build, sem npm,
  sem baixar código ou binários de terceiros.** Precisa funcionar em Chrome/Edge/Safari móvel.
- Cada agente escreve SÓ nas suas pastas. Mudança de contrato: descreva no relatório final, não edite este arquivo.
- Não fazer commit nem push. Não usar o repositório `matobafinancias` (não tem relação).

| Agente | Pode escrever em | Porta de teste |
|---|---|---|
| A núcleo | `web/core/`, `web/tests/core_*`, `tools/core_*`, `docs/NUCLEO.md` | 8101 |
| B visual | `web/render/`, `web/tests/render_*`, `tools/render_*`, `docs/VISUAL.md` | 8102 |
| C texto | `web/text/`, `text/`, `tools/` (arquivos de texto), `docs/TEXTOS.md`, `web/tests/text_*` | - |
| D interface | `web/index.html`, `web/ui/`, `web/serve.mjs`, `web/manifest.webmanifest`, `web/sw.js`, `web/tests/ui_*`, `docs/INTERFACE.md` | 8103 |

## 1. Núcleo — `web/core/gbc.js` (agente A)
```js
export class GameBoy {
  constructor(rom /* Uint8Array */, opts = { sampleRate: 48000 })
  runFrame()                 // avança até o próximo VBlank (~70224 ciclos)
  frameBuffer                // Uint8ClampedArray RGBA 160x144
  setButtons(mask)           // A=1 B=2 Select=4 Start=8 Direita=16 Esquerda=32 Cima=64 Baixo=128
  readAudio()                // Float32Array estéreo intercalado desde a última chamada
  getVideoState()            // { lcdc, scx, scy, wx, wy,
                             //   vram0: Uint8Array(0x2000), vram1: Uint8Array(0x2000),  // mapas em 0x1800
                             //   oam: Uint8Array(160), bgPal: Uint8Array(64), objPal: Uint8Array(64) } // paletas do hardware
  read(addr, bank)           // lê memória (bank opcional: ROM/VRAM/WRAM/SRAM) sem efeitos colaterais
  addExecHook(bank, addr, fn) // fn(regs) antes de executar; regs = {a,f,b,c,d,e,h,l,sp,pc}. NÃO altera a ROM
  saveRam() / loadRam(u8)    // SRAM + relógio MBC3
  saveState() / loadState(obj)
}
```

## 2. Visual — `web/render/renderer.js` (agente B)
```js
export class Renderer {
  constructor(canvas, options)      // options: { filter: 'nitido'|'suave'|'hd', colorCorrection: bool }
  setOptions(options)
  setAssetPack(pack)                // ver abaixo; null = gráficos originais
  render(videoState, dialog = null) // desenha o quadro e, se houver, a caixa de diálogo traduzida
  resize(cssWidth, cssHeight)       // mantém proporção 10:9, respeita devicePixelRatio
}
```
`dialog = { x, y, w, h /* pixels do Game Boy */, speaker: string|null, text: string /* \n separa linhas */ }`.

Pacote de arte (`pack.json`): `{ "version":1, "tiles": { "<tileHash>[:<palHash>]": {"src":"arquivo.png"} } }`,
hash = FNV-1a 32 bits (8 hex) dos 16 bytes do tile; palHash = idem dos 8 bytes da paleta.

## 3. Texto — `web/text/translator.js` (agente C)
```js
export class Translator {
  constructor(gb /* GameBoy */, translations /* objeto de pt.json */)
  update()      // chamar após cada runFrame(); retorna `dialog` (formato acima) ou null
  dispose()
}
```
Tradução: `web/text/pt.json` = `{ "BB:AAAA": { "boxes": ["linha1\nlinha2", "..."] } }` (chave = banco:endereço
em `out/text/messages.json`). O original japonês NÃO vai para `web/`.

## 4. Interface — `web/index.html` + `web/ui/` (agente D)
- Liga os três módulos com `import()` dinâmico e **tolera a falta de qualquer um** (usa `web/ui/mockcore.js`
  com a mesma API enquanto o núcleo não existir).
- Tela de carregar a ROM (arquivo do aparelho, guardada em IndexedDB), laço a ~59,73 fps, áudio,
  teclado/gamepad/toque, save automático, PWA.
- `web/serve.mjs`: servidor estático `node web/serve.mjs [porta]`, só em 127.0.0.1; com `--dev-rom` expõe
  `/dev-rom` (rom/cardhero.gbc) para testes. O service worker nunca guarda a ROM fora do IndexedDB.

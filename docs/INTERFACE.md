# Interface (`web/index.html` + `web/ui/`)

JavaScript puro, sem build e sem dependências.

## Rodar
```
node web/serve.mjs 8080            # http://127.0.0.1:8080/
node web/serve.mjs 8103 --dev-rom  # testes: rotas /dev-rom e /dev-scenes; abrir /?dev=1
```
O servidor escuta só em 127.0.0.1. Parâmetros da página: `?dev=1` (carrega a ROM de desenvolvimento e expõe
`window.cardhero`, só em localhost), `?core=mock` (núcleo falso), `?render=classic`.

## Abrir no celular ou tablet
Por padrão o servidor não é exposto na rede. Há três caminhos:

1. **Android por cabo (recomendado para testar).** Com a depuração USB ligada e o `adb` (platform-tools do
   Android) no PC: rode `node web/serve.mjs 8080` e depois `adb reverse tcp:8080 tcp:8080`. No Chrome do
   celular abra `http://localhost:8080`. Conta como contexto seguro: service worker, instalação e
   AudioWorklet funcionam.
2. **Hospedagem estática com HTTPS (para iPhone/iPad e uso no dia a dia).** Publicar só o conteúdo de
   `web/` (motor e tradução) em qualquer hospedagem estática, por exemplo GitHub Pages. Os caminhos são
   relativos, então funciona em subpasta. A ROM é escolhida no aparelho e nunca sai dele. Antes de publicar,
   confira que `web/` não ganhou ROM, save nem gráficos extraídos do jogo. Publicar é uma decisão sua.
3. **Mesma rede Wi‑Fi, por http.** `node web/serve.mjs 8080 --lan` mostra o endereço para abrir no
   celular (o firewall do Windows pode pedir permissão; libere só em redes privadas). Sem HTTPS
   não há service worker, instalação, uso offline nem "manter a tela ligada"; o som usa o modo de reserva.
   O jogo, o toque e o save funcionam.

No iPhone/iPad: Compartilhar → Adicionar à Tela de Início. O app instalado tem armazenamento separado do
Safari (escolher a ROM de novo; levar o progresso com Exportar/Importar save).

## Arquivos
| Arquivo | Função |
|---|---|
| `ui/app.js` | telas, ROM, partida, save import/export, ciclo de vida da página |
| `ui/emulator.js` | laço de passo fixo, vídeo, áudio, tradução, save automático, estados |
| `ui/modules.js` | `import()` dinâmico de núcleo, renderizador e tradutor, com reservas |
| `ui/mockcore.js` | núcleo falso com a API do contrato (cartão de teste; cenas de `out/scenes` em dev) |
| `ui/render-classic.js` | renderizador 2D (framebuffer): reserva e opção "Clássico" |
| `ui/audio.js`, `ui/audio-worklet.js` | AudioWorklet; ScriptProcessor quando não há contexto seguro |
| `ui/input.js`, `ui/touch.js`, `ui/touch-math.js` | teclado, gamepad, multitoque |
| `ui/layout.js`, `ui/style.css` | retrato, paisagem, tela larga; tela sempre 10:9 |
| `ui/menu.js`, `ui/settings.js`, `ui/storage.js`, `ui/rom.js`, `ui/pwa.js` | menu, preferências, IndexedDB, validação, PWA |
| `sw.js`, `manifest.webmanifest`, `ui/icons/` | PWA; ícones próprios gerados por `node web/ui/make-icons.mjs` |

## Controles
| Ação | Teclado | Gamepad |
|---|---|---|
| Direcional | setas | direcional ou analógico esquerdo |
| A / B | X ou A / Z ou S (remapeável) | botão de baixo / da direita (invertível); os de cima e da esquerda repetem |
| Start / Select | Enter / Backspace ou Shift direito | Start / Select |
| Acelerar (segurar) | Espaço | RB ou RT |
| Menu / Pausa / Som | Esc / P / M | Start+Select, LB ou botão central |
| Estado rápido salvar/carregar | F2 / F4 | pelo menu |
| Tela cheia | F | pelo menu |

Toque: direcional com diagonais, A e B que aceitam deslizar (o dedo no meio aperta os dois), Start e Select.
Aparecem sozinhos em telas de toque (ajustável: tamanho, opacidade, vibração).

## Save e estados
- **Save do cartucho**: gravado quando a SRAM muda (verificado a cada 2 s), a cada 60 s para o relógio, ao
  abrir o menu, ao esconder a aba e ao sair. A cada início de sessão o save anterior vira cópia de segurança
  ("Restaurar anterior").
- **Continuar de onde parei**: estado automático a cada 15 s e nos mesmos momentos acima. Só é oferecido se
  não houver save mais novo que ele.
- **4 estados manuais**, com miniatura. O 1 é o rápido (F2/F4).
- **Exportar/Importar**: arquivo `.sav` = o que `gb.saveRam()` devolve (32 KB + 48 bytes de relógio).
  Importar aceita de 32768 a 33280 bytes.
- IndexedDB `cardhero`, chaves `rom`, `sram`, `sram-backup`, `state:auto`, `state:1..4`. Com o núcleo de
  teste as chaves de save levam o prefixo `mock:`, para nunca estragar um save real. Preferências em
  `localStorage` (`cardhero.settings`).
- Duas abas não jogam ao mesmo tempo (Web Locks).
- O navegador pode apagar os dados de um site pouco usado (em especial o Safari): exporte o save de vez em quando.

## PWA
Rede primeiro, cache como reserva (atualizações chegam sozinhas quando há internet). O service worker
ignora `/dev-*` e arquivos `.gbc/.gb/.sav/.ram/.rtc/.state/.zip`; a ROM existe só no IndexedDB.

## Integração com os outros módulos
Além do contrato, a interface:
- passa `{ ...gb.getVideoState(), frameBuffer: gb.frameBuffer }` ao renderizador (extensão descrita em
  `docs/VISUAL.md`) e chama `renderer.dispose()` antes de criar outro canvas;
- usa `gb.ramVersion`, se existir, para não copiar a SRAM à toa;
- usa `gb.demoDialog()` apenas no mockcore;
- só cria o tradutor se `text/pt.json` existir.

Observações para os donos dos módulos:
- `Translator.dispose()` não remove os hooks (o núcleo devolve a função de remoção em `addExecHook`). Hoje
  não acumula, porque a interface só cria um tradutor por `GameBoy` novo.
- Depois de carregar um estado, o tradutor não é reiniciado; ele se reajusta lendo a memória.
- A interface ainda não carrega pacote de arte (`setAssetPack`).

Extensões do `serve.mjs` sobre o contrato: rota `/dev-scenes/` (só com `--dev-rom`) e recusa das rotas
`/dev-*` quando o `Host` não é local.

## Testes
```
node --test web/tests/ui_logic.test.mjs web/tests/ui_server_sw.test.mjs
node web/tests/ui_browser.mjs 8103     # Edge/Chrome sem janela, perfil temporário; precisa da ROM
```
`ui_browser.mjs` cobre service worker, instalabilidade, uso offline, ROM pelo seletor de arquivo em http sem
contexto seguro e as duas saídas de áudio.

## Não verificado
- Nenhum aparelho real (Android, iPhone, iPad): toque físico, vibração, desempenho, bateria.
- Safari/iOS em geral (desbloqueio de áudio, seletor de arquivo, instalação, chave de silencioso), Firefox.
- Qualidade do som de ouvido; gamepad físico (só simulado); compartilhamento de arquivo; o botão de instalar.
- Acesso pela rede local ou por `adb reverse`.
- Diálogo traduzido de batalha dentro do app (o `pt.json` atual só tem o banco 61, não alcançado nos testes).

## Laterais (telas largas)
`web/ui/sidebar.js`: painel esquerdo com o historico das falas traduzidas (ate 80, so nesta sessao) e fundo ambiente
(tela reduzida a 20x18, esticada e desfocada; ajuste `ambient`). No celular em retrato nao ha painel.

### Publicação
`python tools/publicar.py` envia o conteúdo de `web/` (sem testes e sem o servidor) do último commit
para a branch `gh-pages`. O site pede para não ser indexado, mas qualquer pessoa com o endereço abre.

Atualização: `publicar.py` grava a versão dentro de `sw.js`; o app procura versão nova ao abrir, ao voltar
para a tela e a cada 5 minutos. Na tela inicial recarrega na hora; durante a partida, espera o jogador
sair do app, salva tudo e retoma de onde parou.

## Save na nuvem (conta Google)
`ui/cloud.js` guarda o save do cartucho em `saves/{uid}` no Firestore. Para ligar: criar um projeto no
Firebase, ativar o login com Google, autorizar o domínio do site, criar o Firestore com as regras
abaixo e colar a configuração Web em `web/cloud-config.js` (`export default { apiKey: ..., }`).

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /saves/{uid} {
      allow read: if request.auth != null && request.auth.uid == uid;
      allow write: if request.auth != null && request.auth.uid == uid
                   && request.resource.data.sram.size() < 60000;
    }
  }
}
```
Sincroniza ao entrar, na tela inicial, ao sair do app e a cada minuto de jogo. Se o aparelho e a nuvem
mudaram desde a última vez, nada é sobrescrito: a pessoa escolhe no menu.

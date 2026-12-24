# Plano do port

Objetivo (prioridade do usuário): **visual melhorado**, rodar no **PC** e também no **navegador em celular/tablet**,
com **diálogos em português**.

## Arquitetura: uma base web só
TypeScript + WebGL. Roda no navegador (PC/celular/tablet), instalável como PWA; `.exe` opcional (Tauri) no fim.
- **Núcleo**: emulador de Game Boy Color em WebAssembly executa as regras originais (candidato: binjgb;
  conferir licença, suporte a MBC3+RTC e acesso a VRAM/paletas antes de adotar).
- **Renderizador próprio**: desenha a tela em alta resolução a partir de VRAM/tilemaps/OAM/paletas
  (protótipo provado em `tools/scenes.py`: 83 telas idênticas ao emulador).
- **Pacote de arte**: substituição de tiles/sprites por versões HD, identificadas por hash do tile.
- **Texto**: intercepta a mensagem do jogo e desenha a tradução em caixa própria, com fonte HD.
- **ROM**: o usuário carrega a própria ROM no aparelho (fica no armazenamento local). Nunca hospedar ROM
  nem gráficos extraídos; publicar só o motor e a tradução.

## Divisão em subagentes
Passo 0 (coordenador): contratos e estrutura de pastas + `git init`
(API do núcleo, formato do pacote de arte, id de mensagem `banco:endereço`).

### Leva 1 (em paralelo)
| Agente | Pasta | Entrega |
|---|---|---|
| A Núcleo web | `web/core/` | ROM carrega no navegador; vídeo, som, entrada, save, relógio |
| B Renderizador HD | `web/render/` | telas a partir dos dumps `out/scenes/*.npz`; escala HD/filtros; troca de tiles |
| C Texto e tradução | `text/` | cobertura completa, rotina de impressão, glossário, primeiras falas em PT |
| D Interface móvel | `web/ui/` | controles de toque, retrato/paisagem, menus, PWA |

### Leva 2 (depois de integrar)
- E Integração e testes (PC, celular, tablet).
- F Arte HD (retratos, cartas, personagens).
- G Cobertura: savestates de mundo, loja, cartas e batalhas (para arte e texto).
- Tradução em lotes, um agente por grupo de bancos, depois do glossário fechado.

## Decisões pendentes do usuário
1. Arte HD: (a) filtro automático de ampliação (grátis, imediato; recomendado para começar),
   (b) redesenho com ferramenta de IA externa, (c) arte manual. A arquitetura aceita trocar depois.
2. Tela larga: painéis laterais com informações (o campo original é 10:9 e não se estica).

## Estado atual
Extraídos: gráficos (364 blocos), paletas, telas, textos (docs/TEXTOS.md), mapa do motor (docs/MOTOR.md).
Falta: rotina de texto, cobertura de cenas além de boot/intro/tutorial, regras de batalha (não necessárias
nesta arquitetura, pois o emulador as executa). Jogar o original: `python tools/play.py`.

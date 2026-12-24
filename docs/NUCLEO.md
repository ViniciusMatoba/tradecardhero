# Núcleo (web/core) — emulador de Game Boy Color

JavaScript puro em módulos ES, sem dependências e sem build. API da seção 1 de `docs/CONTRATOS.md`.

## Uso

```js
import { GameBoy, BUTTONS } from './core/gbc.js';
const gb = new GameBoy(romUint8Array, { sampleRate: audioContext.sampleRate });
gb.loadRam(saveAnterior);            // opcional
const img = new ImageData(gb.frameBuffer, 160, 144);  // o mesmo array vale para sempre
// a cada ~16,74 ms:
gb.setButtons(BUTTONS.A | BUTTONS.UP);
gb.runFrame();
ctx.putImageData(img, 0, 0);
const audio = gb.readAudio();        // Float32Array estéreo intercalado (cópia; pode transferir)
```

## API — detalhes além do contrato

| Item | Comportamento |
|---|---|
| `new GameBoy(rom, {sampleRate, now})` | `now()` em ms é o relógio do RTC (padrão `Date.now`). Começa no estado pós boot ROM do CGB (`A=$11`). |
| `runFrame()` | Retorna no início do VBlank, **antes** da ISR: VRAM/OAM/paletas são as do quadro mostrado. Com o LCD desligado retorna a cada 70224 dots. Quando o jogo liga o LCD no meio de um quadro, essa chamada pode durar até ~2 quadros emulados (o número de amostras de áudio acompanha). |
| `frameBuffer` | RGBA 160x144, só muda no VBlank. Cor = `(c5<<3)\|(c5>>2)`, sem correção de cor (é papel do renderizador). |
| `readAudio()` | Amostras desde a última chamada. Sem leitura, o buffer interno (~0,34 s) é descartado. |
| `getVideoState()` | Objeto reutilizado com **referências vivas** (usar antes do próximo `runFrame`). `lcdc/scx/scy/wx/wy` = valores da linha 0; extra `lineRegs` (144 x `[lcdc,scx,scy,wx,wy]`) para efeitos por linha. |
| `read(addr, bank?)` | Sem efeitos colaterais (mostra VRAM/OAM mesmo quando a CPU não poderia ler). `bank` vale para ROM `$4000-$7FFF`, VRAM, SRAM (mesmo desligada) e WRAM `$D000-$DFFF`. |
| `addExecHook(bank, addr, fn)` | Devolve uma função que remove o hook (também há `removeExecHook`). Abaixo de `$4000` o banco é ignorado. `regs` é um objeto reutilizado, só leitura. Custo zero fora dos endereços marcados. |
| `saveRam()` | 32 KB de SRAM + 48 bytes de RTC (formato VBA-M/BGB). `loadRam` aceita também 32 KB puros (`.sav`/`.ram`). Ao carregar, o relógio avança o tempo em que ficou desligado. |
| `ramVersion` | (extra) contador que muda quando SRAM/RTC são escritos; serve para o save automático. Ao calcular hash do save, use só os primeiros 32 KB (o rodapé do RTC muda com o tempo). |
| `saveState()/loadState(obj)` | Objeto clonável (IndexedDB aceita direto, ~200 KB). Inclui a SRAM: carregar um estado **volta o save do cartucho**. `loadState` lança erro **sem alterar nada** se versão, ROM, forma (tipos e tamanhos) ou faixas não conferirem. |

## Organização

| Arquivo | Conteúdo |
|---|---|
| `gbc.js` | API pública |
| `cpu.js` | SM83. **Gerado** por `tools/core_gencpu.py` (switch expandido) — editar o gerador |
| `bus.js` | mapa de memória (páginas de 4 KB), E/S, timer, serial, joypad, OAM DMA, GDMA/HDMA, double speed, agenda de eventos |
| `ppu.js` | máquina de modos (STAT/LYC, LY=153) e renderização por scanline CGB |
| `apu.js` | 4 canais, sequenciador a 512 Hz, mixagem estéreo, passa-altas |
| `cart.js` | MBC3, SRAM, RTC |

Temporização: cada acesso à memória avança 1 M-ciclo; PPU/timer/serial são eventos agendados em "dots"; o APU é
gerado sob demanda (antes de cada acesso a registrador e no fim do quadro).

## Validação (PyBoy 2.9.1 como referência)

| Teste | Comando | O que mede |
|---|---|---|
| Unitários | `node web/tests/core_cpu.mjs` | ciclos de todas as instruções, ALU/DAA exaustivos, EI/HALT, timer, serial, MBC3/RTC, DMA, VRAM no modo 3, APU pela especificação, savestate, hooks |
| Estados salvos | `node web/tests/core_state.mjs [--quick]` | restaurar reproduz tela, áudio, SRAM e a máquina inteira: entre instruções numa ROM sintética (`core_stressrom.mjs`: HDMA, OAM DMA, interrupções, serial, RTC, HALT, velocidade dupla) e por quadro no jogo; estados inválidos |
| Save do cartucho | `node web/tests/core_save.mjs` | ida e volta de SRAM/RTC, tempo desligado, carry, relógio parado/atrasado, `.sav` puro, arquivos ruins |
| Sanidade do áudio | `node web/tests/core_audiosan.mjs` | sem NaN, dentro de [-1, 1], amostras = tempo x taxa (8 a 192 kHz), registradores aleatórios |
| CPU diferencial | `node web/tests/core_cpudiff.mjs` | 1458 casos (todas as instruções, inclusive CB): registradores e memória contra o PyBoy |
| Jogo, tela e memória | `node web/tests/core_compare.mjs [--reads N --every K --seed S --png --verbose --dump k]` | tela, WRAM, HRAM, VRAM, OAM, paletas, SRAM em pontos de verificação |
| Batalha | o mesmo com `--state out/explore/estado0A_seed11.state` | transplanta o savestate do PyBoy para o núcleo e segue em paralelo |
| Continuando o save | o mesmo com `--ram rom/cardhero.gbc.ram` | os dois partem do save do jogador (só leitura); chega a batalhas |
| Cenas forçadas | `python tools/core_states.py [--ram ...]` | força cada valor de `$C0B1` no PyBoy e compara a partir dali |
| Jogo, lógica | `python tools/core_trace.py <script.json> t.txt N` e `node web/tests/core_trace.mjs t.txt` | RNG, estado, banco e VBlanks a cada leitura do joypad |
| Áudio | `node web/tests/core_audio.mjs [quadros] [--wav pasta]` | espectro e volume contra o PyBoy |
| Desempenho | `node web/tests/core_bench.mjs [quadros]` | ms por quadro e por tick em velocidade 4x |

Arquivos temporários vão para `%TEMP%/cardhero-core/`. Os `.ram/.rtc` ao lado da ROM nunca são tocados.

### Como a comparação é sincronizada (e armadilhas do PyBoy)
- O "tempo" das entradas é o número da leitura do joypad (`00:05B8`); cada leitura do núcleo recebe exatamente o
  `$FFB0` que a leitura de mesmo número produziu no PyBoy.
- O `tick()` do PyBoy termina na linha 0 (depois do VBlank); os testes avançam o núcleo até o mesmo ponto.
- `sound_emulated=False` faz os `NRxx` lerem 0 e **muda o comportamento do jogo** (o motor de som relê os registradores).
- Um hook do PyBoy dispara duas vezes se uma interrupção cai na instrução marcada.
- O RTC do PyBoy anda com o tempo emulado; os testes fazem o mesmo via `opts.now`.
- Ignorados na memória: pilha `$C200-$C27F` (lixo de interrupções abaixo do SP) e `$FFFC` (resto do boot ROM do PyBoy).

### Resultados (24/12/2026)

Unitários: 282725/282725. CPU diferencial: 1458 casos, 0 opcodes com diferença. Estados salvos: 1792/1792.
Save do cartucho: 34/34. Sanidade do áudio: 26/26.

| Percurso | Pontos | Tela idêntica no mesmo quadro | com folga de ±3 quadros | >=99% |
|---|---|---|---|---|
| do zero, sementes 1 2 3 7 11 21, 100.000 leituras cada | 1200 | 1186 | 1196 | 1200 |
| continuando o save, sementes 1 2 3 5 7 11, 30.000 leituras cada | 1200 | 1190 | 1193 | 1200 |
| batalha (savestate), 30.000 leituras | 300 | 300 | 300 | 300 |
| 75 cenas forçadas a partir do save (11 valores de `$C0B1` travam o jogo e ficam fora) | 1482 | 1476 | 1479 | 1482 |

VRAM, paletas e SRAM: 99,999% dos bytes ou mais. WRAM >= 99,9%, HRAM >= 99,2% (motor de som e contadores que
dependem da fase das interrupções).

Áudio (60 s de introdução): correlação do espectro por notas 0,94 (mediana); volume por blocos de 100 ms 0,83
depois do boot. Durante o boot o jogo deixa o canal de onda em frequência ultrassônica: o PyBoy gera aliasing
audível, o núcleo usa o nível médio. Não houve audição humana nem comparação com aparelho real.

### O jogo depende de a VRAM estar bloqueada no modo 3
Na batalha, uma rotina de sprites (`00:24D7`) às vezes recebe um ponteiro para a VRAM. No aparelho a leitura
devolve `$FF`, cujo bit 0 marca "último sprite", e o laço para. Sem o bloqueio o núcleo lia 0 e enchia a OAM
de sprites de lixo (10 a 15% dos bytes da OAM diferentes do PyBoy nas batalhas). Só a **leitura** é bloqueada:
descartar escritas não melhorou nenhuma comparação (piorou um quadro da batalha), porque a duração do modo 3
aqui é aproximada.

### Desempenho (node 24, desktop x86)

| Modo | média | p95 | p99 |
|---|---|---|---|
| normal (20.000 quadros, com áudio e hooks) | 0,23 ms/quadro | 0,27 ms | 0,41 ms |
| `--jitless` (sem JIT, pior caso) | 3,9 ms/quadro | 4,5 ms | 4,8 ms |
| 4x, por tick de 16,7 ms (4 quadros + decimação do áudio, com batalhas) | 0,9 ms/tick | | 1,3 ms |
| 4x com `--jitless` | 15,6 ms/tick | | 19 ms |

Sem JIT (ex.: navegador com JIT desligado) a velocidade 4x não se sustenta, ainda mais somando o desenho e a
tradução.

`saveState` ~0,1 ms, `saveRam` < 0,01 ms. O orçamento de um quadro é 16,7 ms. **Não foi medido em celular nem
em navegador**; a folga indica que deve rodar a 60 fps, mas isso precisa ser confirmado no aparelho.

### Diferenças conhecidas
- Com o LCD desligado o PyBoy pinta a tela com a cor 0 do BGP (verde); o núcleo mostra branco, como o hardware.
- A fase exata do timer em relação ao VBlank depende do boot (o PyBoy usa um boot ROM próprio). Isso desloca em
  alguns quadros o momento de certos eventos e o estado do motor de som `$DF00-$DFAF`, sem mudar a lógica.
- Cores: o PyBoy usa `c5<<3`; o núcleo replica os bits altos.

## Não implementado / simplificações
- Modo DMG (o jogo é CGB), cabo link (serial sem parceiro: recebe `$FF`), SGB, infravermelho (sem sinal).
- Escritas na VRAM durante o modo 3 são aceitas; OAM e paletas nunca são bloqueadas (o jogo escreve paletas no
  modo 3 milhares de vezes, o que no aparelho se perderia); OAM DMA é instantâneo; troca de registradores no meio do
  modo 3 vale para a linha inteira.
- Duração do modo 3 aproximada (SCX, janela e sprites); atraso de recarga do TIMA (4 ciclos) não emulado.
- MBC: só MBC3.

## Para o agente do link (futuro)
`Bus.writeSc/serialDone` é o ponto de extensão: hoje o clock interno completa com `$FF` e o externo nunca completa.

## Som com o jogo acelerado
`setAudioPace(n)` faz cada amostra cobrir n vezes mais tempo emulado, com osciladores e envelopes no
ritmo normal. `ui/emulator.js` (`steadyMusic`) pula a rotina de música do jogo (70:4003) para ela rodar
só 1 vez a cada n chamadas. Tom e andamento ficam como em 1×.

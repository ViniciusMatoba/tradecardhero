# Card Hero (GBC) — mapa do motor do jogo

Gerado por `tools/sm83.py` (desassembler por descida recursiva) + observacao em emulador (PyBoy). Listagens em `out/disasm/bankXX.asm`; indice de chamadas em `out/disasm/indice.txt`; uso de hardware em `out/disasm/hwuse.txt`; callers de rotinas do banco 0 em `out/disasm/xref_bank0.txt`.

> **Confianca:** itens marcados *(confirmado)* foram verificados rodando a ROM; *(inferido)* vem so do codigo; *(hipotese)* e palpite. O desassembly cobre ~37 mil instrucoes em 37 bancos alcancaveis a partir dos vetores, da tabela de estados, de `FarCall`s com constantes e de tabelas de ponteiros; o que nao e alcancado aparece como `db`.

## 1. Hardware / cartucho

- MBC3 + RTC + RAM com bateria, 2 MB (128 bancos). Troca de banco por `ld ($2100),a` (faixa $2000-$3FFF).
- CGB (flag $80) com SGB: banco `01:498F` envia pacotes SGB pelo joypad (P1) *(inferido)*.
- Interrupcoes: VBlank `$0231`, STAT `$0320`, Timer `$0364`, Serial `$03D1`. Joypad = `reti`.

## 2. Troca de banco e chamadas longas (banco 0)

| Rotina | Funcao |
|---|---|
| `$099F` SetBank(A) | grava `$FFCA` e `$2100` *(confirmado: HRAM `$FFCA` = banco atual)* |
| `$09DF` FarCall | `B`=banco, `HL`=endereco; chama, preserva e restaura o banco |
| `$09B5` FarCallAlt | banco em `$C8A1`, argumento/retorno em `$C8A2` (usado por `$0EF2`, handlers em `$0BEF-$0C3F`) |
| `$09D2` FarCallTabela | `A`=indice, `HL`=base+2; entradas de 3 bytes `lo,hi,banco` |
| `$0913` / `$3678` / `$308F` | copias/leituras com banco temporario |
| `$3936` | `call SetBank; ret` (usado pelos stubs de estado) |
| `$37DB` | `pop af; jp SetBank` — epilogo dos stubs que preservam o banco |
| `rst $20` | JumpTable: `A`=indice, tabela de ponteiros logo apos o RST |
| `$09B0` / `$09AF` | SetWRAMBank(A) / banco 0 (`$FF70`, sombra em `$FFCD`) |
| `$09A5` / `$09A9` | VRAM bank 1 / 0 (`$FF4F`, sombra `$FFCC`) |

## 3. Loop principal e maquina de estados

```
$0632: $C0B1=0; $FFC8=0
$0638 loop:
  call $0666   ; DespachaEstado: FarCallTabela(tabela $066F, indice $C0B1)
  call $0891   ; limpa sprites OAM nao usados ($FFD2 = proximo slot)
  $FFF4=1      ; pede OAM DMA no proximo VBlank
  call $0786   ; le joypad (+link) e espera VBlank
  inc $FFB8    ; contador de frames (confirmado: +1/frame)
  jr $0638
```

- Estado atual: `$C0B1` (WRAM, confirmado). A tabela de 86 estados fica em `00:066F` (3 bytes/entrada: `lo,hi,banco`).
- Muitos handlers sao *stubs* no banco 0 (`$3947..$39D4`): `ldh a,($FFCA); push af; set bank; call rotina; jp $37DB`.
- Estados mudam gravando `$C0B1` (ex.: `$212E` faz `inc ($C0B1)`; `$2120` avanca quando `$FFF3==8` no link).
- Forcar `$C0B1` a partir do mapa **nao** funciona em geral (telas ficam em branco): cada estado espera seu proprio init *(confirmado por experimento)*.

### Tabela de estados ($C0B1 -> banco:endereco)

| Estado | Handler | Observado |
|---|---|---|
| `$00` | `05:407C` | Boot/logo/intro e tela de nome ("NAME: MASARU KADO / AGE: 11 / AS CARD HERO") — handler longo; fica ativo ~1900 frames |
| `$01` | `10:7064` |  |
| `$02` | `06:4000` |  |
| `$03` | `00:0A0D` |  |
| `$04` | `02:767B` |  |
| `$05` | `00:0A5A` |  |
| `$06` | `00:38F1` |  |
| `$07` | `00:39A9` |  |
| `$08` | `00:39B2` |  |
| `$09` | `77:45BC` |  |
| `$0A` | `03:40B3` | **Batalha: preparacao** (cena de duelo na mesa, marcadores HP). Ao fim faz `$C0B1=$0B` |
| `$0B` | `03:4000` | **Batalha: loop por frame** (despacha sub-estado em `$C936`) |
| `$0C` | `02:49FD` |  |
| `$0D` | `02:4ADE` |  |
| `$0E` | `10:5D1D` |  |
| `$0F` | `00:069C` |  |
| `$10` | `34:61A5` |  |
| `$11` | `34:61A5` |  |
| `$12` | `00:06A5` |  |
| `$13` | `12:4153` |  |
| `$14` | `13:52D0` | Mapa externo (caminho/rio) |
| `$15` | `00:3947` | Transicao (tela em branco) |
| `$16` | `13:5C5A` | Interior de casa (quarto), barra de dinheiro/medalhas |
| `$17` | `13:720E` |  |
| `$18` | `11:51D6` |  |
| `$19` | `13:6A80` |  |
| `$1A` | `00:39D4` | Interior de loja (barra de dinheiro) |
| `$1B` | `12:6BF8` | Interior andando (caixa de texto vazia embaixo) |
| `$1C` | `00:3958` | Dialogo/caixa de texto sobre o interior |
| `$1D` | `12:4153` |  |
| `$1E` | `35:5C43` | **Colecao de cartas** (tela "MASTER", lista de monstros 1/35) |
| `$1F` | `00:0BFE` | Colecao de cartas (variante) |
| `$20` | `00:0C06` |  |
| `$21` | `00:0BEF` |  |
| `$22` | `00:0C33` | Menu "コレクション じょうほう (ちゅうだん)" sobre o interior |
| `$23` | `00:0C24` |  |
| `$24` | `00:0C15` |  |
| `$25` | `31:4000` | Loja com o mesmo menu |
| `$26` | `10:7307` |  |
| `$27` | `36:43D1` |  |
| `$28` | `4F:4477` |  |
| `$29` | `13:40FE` |  |
| `$2A` | `12:6325` |  |
| `$2B` | `10:7596` |  |
| `$2C` | `52:4000` | Interior de loja (sem menu) |
| `$2D` | `00:3958` |  |
| `$2E` | `12:6FA3` |  |
| `$2F` | `13:54CC` |  |
| `$30` | `00:36D5` |  |
| `$31` | `13:59A3` | Interior com janela de dinheiro (500円 / medalhas) |
| `$32` | `11:58DE` | Interior de casa com janela de dinheiro |
| `$33` | `1D:4000` |  |
| `$34` | `13:5AE8` | Transicao (tela em branco) |
| `$35` | `13:5AB0` |  |
| `$36` | `13:5BB4` | Transicao (tela em branco) |
| `$37` | `00:0714` |  |
| `$38` | `13:5A3B` |  |
| `$39` | `35:752C` |  |
| `$3A` | `33:4075` |  |
| `$3B` | `33:5207` |  |
| `$3C` | `00:397A` |  |
| `$3D` | `2F:5E7A` |  |
| `$3E` | `00:0BFE` | **Premio de cartas** ("おとこのコ には この3まいを あげよう!", 3 cartas) |
| `$3F` | `31:6EF5` |  |
| `$40` | `35:65DD` |  |
| `$41` | `35:79CF` |  |
| `$42` | `00:0735` |  |
| `$43` | `35:7F60` |  |
| `$44` | `35:7E44` |  |
| `$45` | `30:4000` |  |
| `$46` | `30:428C` | Loja com menu de colecao |
| `$47` | `00:3969` |  |
| `$48` | `31:797C` |  |
| `$49` | `31:5A8E` |  |
| `$4A` | `31:585E` |  |
| `$4B` | `7E:4000` |  |
| `$4C` | `7C:4839` |  |
| `$4D` | `30:552C` |  |
| `$4E` | `30:7414` |  |
| `$4F` | `35:5C8D` |  |
| `$50` | `30:762B` |  |
| `$51` | `31:61C9` |  |
| `$52` | `30:7678` |  |
| `$53` | `7E:4F46` |  |
| `$54` | `7E:591D` |  |
| `$55` | `7D:4000` |  |

## 4. Interrupcoes e quadro

- **VBlank** (`$0231`): se `$FFFA` bit2 (CGB) -> forca SVBK=0 durante o corpo. `$0255`: se `$FFF4!=0` chama a rotina DMA em `$FF80` (copiada de `$05AE` por `$065B`); aplica sombras `$FFC0..$FFC7` -> BGP/OBP0/OBP1/SCX/SCY/WX/WY; LCDC <- `$FFB9`; marca `$FFC8` bit1; se `$FFFA` bit5, copia paletas CGB (`$0C57`).
- **Sombras HRAM** *(confirmado/inferido)*: `$FFC0` BGP, `$FFC1` OBP0, `$FFC2` OBP1, `$FFC4` SCX, `$FFC5` SCY, `$FFC6` WX, `$FFC7` WY, `$FFB9` LCDC, `$FFC9` IE, `$FFC3` TMA.
- **STAT** (`$0320`): efeito de scanline (LYC em `$30/$47/$60`), scroll parcial lido de `$C84E/$C84F`.
- Paletas CGB: buffers em **WRAM banco 2**: `$0CB0/$0CB5` escrevem em `$D000`/`$D040` (indexado por `C&$3E`); `$0C57` copia 64+64 bytes de `$D080` para BCPD/OCPD. Relacao exata entre os dois buffers: nao confirmada.
- OAM: buffer `$C000` (40 sprites), indice `$FFD2`.

## 5. Entrada (joypad) e RNG

- `$05B8` le P1 e produz: `$FFB0` = botoes mantidos, `$FFB2` = pressionados neste frame, `$FFB4` = com auto-repeat (delay 16, depois 7).
- Bits de `$FFB0` *(confirmado no emulador)*: `$01` A, `$02` B, `$04` Select, `$08` Start, `$10` Direita, `$20` Esquerda, `$40` Cima, `$80` Baixo.
- A+B+Select+Start (`$0F`) = soft reset -> `FarCall 02:4AB2` (`$0796`).
- RNG em `$060D`: LFSR de 8 bits em `$FFCF/$FFD0`, resultado em `$FFCE` (semente = DIV no boot).

## 6. Save (SRAM) e relogio (RTC)

- 4 bancos de SRAM (32 KB). `$2C2B` SRAM_Abre(B): escreve `$0A` em `$0000` e o banco em `$4000`, guarda em `$FFCB`. `$2B36` fecha (`$00` em `$0000`). `$2C14/$2C1C/$2C21/$2C26` abrem banco 0..3.
- Cabecalho de validacao: `$A000` = checksum, `$A001` = `~checksum`; `$2C5D` grava, `$2C37` verifica; `$2C6C` calcula soma de 8 bits (`$03D8*4` bytes de `$A002` no banco N e `$0800*4` bytes de `$A000` no banco N+2).
- Slots/estruturas: `$A010` (copia de `$C479`, 0x4E bytes), `$A06A/$A20E/$A3B2` (tabelas por `$DE64`), `$A2FC` (flags de modo, usado em `03:40CF`), `$A89D`, `$A623`.
- **RTC** (`35:71C0` LeRTC): latch escrevendo `0` e `1` em `$6000`; seleciona registradores `$08..$0C` em `$4000` e le `$A000`: segundos -> `$DDF2`, minutos -> `$DDF1`, horas -> `$DDF0`, dia -> ... *(inferido; usos em `35:71CB..73CA`)*.

## 7. Link cable (serial)

- Variaveis HRAM *(inferido do codigo)*: `$FFF2` modo (=`$FF` sem link — confirmado em jogo solo), `$FFD8` flags de papel/estado (bit7 mestre, bit5, bit4 erro), `$FFD9` ultimo byte recebido, `$FFDA` ultimo enviado, `$FFF3` contador de bytes trocados (sincronia usa `$FFF3>=N`), filas circulares de 8 bytes em `$FFE2-$FFE9` (RX) e `$FFEA-$FFF1` (TX) com indices `$FFDC..$FFE1`.
- Mestre: o **Timer ISR** (`$0364`) dispara `SC=$81`; escravo responde no **Serial ISR** (`$03D1`). Erro/timeout chama `FarCall 77:4030` (banco `77` = servico de link, usa `$DEC3..$DEF8`) *(inferido)*.
- `$2120` avanca o estado quando `$FFF3==8`; `$2137(B)` espera `$FFF3>=B`. Estados `$1F-$24` (handlers `00:0BEF..$0C33`) usam FarCallAlt para bancos 34/35 *(inferido)*.

## 8. Audio

- Banco `70` = motor de som: `70:4000` init, `70:4003` tick (chamado por `$08AD` a cada frame), `70:4006` toca musica/efeito (`$0EF2(A)`), estado em WRAM `$DF00..$DFAF` (mais escritos em jogo: `$DF51-$DFAB`). 45 acessos a NRxx *(confirmado em hwuse.txt)*.

## 9. Motor de batalha de cartas

**Localizado (confirmado por emulador):** estados `$0A` (preparacao, `03:40B3`) e `$0B` (loop, `03:4000`), no banco `03`. Capturado savestate em `out/explore/estado0A_seed11.state` (batalha tutorial: *Vovo/Jiichan ensina Kumi*, "RIVAL: クミ 1ターン スタート!", pedras ストーン e cartas MONSTER/MAGIC).

- Estado `$0B` faz `call 03:4022` = `FarCallTabela` indexada por **`$C936` (sub-estado da batalha)** com tabela em `03:402B`: `0:03:4248, 1:03:4342, 2:03:4385, 3:03:442D, 4:03:4385, 5:03:4441, 6:02:5701, 7:02:57AA, 8:02:58BA, 9:62:7F72, A:01:411E, B:02:4AB1, C:01:46D6, D:03:405B, E:03:4074, F:03:4091`.
- Dentro de cada sub-estado, **`$C933`** e o passo (tabelas aninhadas em `03:4257`, `03:4394` e `rst $20` em `03:4349`).
- `$C936=9` no tutorial = handler de **script/dialogo** em `62:7F72` (em `$C8DC..$C8DE` ha os bytes `50 62 7F`, provavelmente o ponteiro/bank do script — nao decodificado) — o tutorial e dirigido por script, nao pela IA.
- `$C8D5` = copia de `$FFD8` (0 = partida local, !=0 = link). `$C4AB` = tipo de cenario/oponente (!=0 forca `$C936=9`). `$C855` = lado do jogador (0/1). `$CAE0` = flags de turno/menu.
- Candidato a contador de **pedras** (ストーン) do jogador: `$CD80` (valia 3 e passou a 2 quando a pedra foi usada; unico endereco a mudar 3->2 no intervalo) *(hipotese de 1 amostra)*.
- Rotinas de apoio chamadas pelos sub-estados: `$1F90/$1F97` (espera animacao/dialogo), `$0F37` (retorno comum), `$1523`, `$1203`, `$1710`, `$1635`, `$10AC`, `$0FDA` (UI de batalha), bancos `51` (UI/efeitos, 3181 instr), `60` (tabelas/animacao), `20:760F`.
- **Nao mapeado:** formulas de dano, regras de turno, IA do oponente, efeitos das cartas (tabelas de 16 bytes nos bancos 20-2B parecem ser parte disso). Proximo passo: continuar o tutorial ate ver HP/dano mudar e diffar WRAM `$CB00-$CFFF` (o bloco `$CB00..$CD7F` e salvo no SRAM por `03:4556`, 0x280 bytes = estado da partida) .

## 12. Mapa de enderecos relevantes

| Endereco | Uso | Confianca |
|---|---|---|
| `$C0B1` | estado do jogo (indice da tabela `00:066F`) | confirmado |
| `$FFCA` | banco ROM atual | confirmado |
| `$FFCB` | banco SRAM atual | inferido |
| `$FFCD` / `$FFCC` | sombra de SVBK / VBK | inferido |
| `$FFB8` | contador de frames | confirmado |
| `$FFB0/B2/B4` | joypad mantido / novo / repeticao | confirmado |
| `$FFCE`, `$FFCF/$FFD0` | RNG | inferido |
| `$FFC8` | flags de quadro (bit1 VBlank, bit6 byte serial recebido, bit7 timer) | inferido |
| `$FFFA` | flags de sistema (bit2 CGB, bit5 paletas sujas, bit7 SGB desligado) | inferido |
| `$FFF4` | pedido de OAM DMA | inferido |
| `$FFD2` | proximo slot de sprite no buffer OAM | inferido |
| `$FFD8`, `$FFF2`, `$FFF3`, `$FFD9/$FFDA` | link: papel, modo, contador, ultimo RX/TX | inferido |
| `$C000-$C09F` | buffer OAM (40 sprites) | confirmado |
| `$C0A0-$C0AE` | copia de joypad vinda do link | inferido |
| `$C84E/$C84F` | scroll por scanline (STAT) | inferido |
| `$C8A1/$C8A2` | banco/retorno de FarCallAlt | inferido |
| `$C936`, `$C933` | sub-estado e passo da batalha | confirmado (valores observados 0 e 9) |
| `$C8D5`, `$C4AB`, `$C855`, `$CAE0` | link-flag, cenario, lado, flags de turno | inferido |
| `$CB00-$CD7F` | estado da partida salvo em SRAM (`03:4556`) | inferido |
| `$CD80` | candidato: contador de pedras | hipotese |
| `$DDF0-$DDF2` | relogio: horas/min/seg | inferido |
| `$DE64` | selecao de slot de save | inferido |
| `$DEC3..$DEF8` | estado do servico de link (banco 77) | inferido |
| `$DF00-$DFAF` | estado do motor de som | confirmado (mais escritos) |

## 10. Mapa de bancos (papel inferido)

| Banco | Papel |
|---|---|
| `00` | nucleo: ISRs, loop, FarCall, memcpy, paletas, SRAM, stubs de estado |
| `01` | pacotes SGB; rotinas auxiliares (estados `$0D/$1C/$2C/$31/$35`... retornam aqui) |
| `02` | soft reset `4AB2`, dados de texto (`$F0` = branco, `$FF` = fim), estados `$04/$0C/$0D` |
| `03` | **batalha** (estados `$0A/$0B`), menus com SRAM |
| `05` | boot/intro (estado `$00`), fades/transicoes, estados `$1E/$1F/$31` |
| `10-14` | mundo/mapas/eventos (estados de andar, dialogo, interiores) |
| `1D` | rotinas auxiliares chamadas por `$3A0D` |
| `20-2B` | tabelas de registros (16 bytes) + codigo/dados por banco |
| `30/31/33/34/35/36` | estados tardios (colecao, loja, premio, link, RTC `35:71C0`) |
| `51` | UI/efeitos de batalha e geral (2º maior volume de codigo) |
| `60/62` | animacao/dados; `62` = scripts (tutorial) |
| `70` | **audio** |
| `77` | servico de link |
| `7C/7D/7E` | estados finais `$4B/$4C/$53/$54/$55` |

## 11. Limitacoes

- Banco `3` e os demais ainda tem blocos `db` que sao codigo (alcancados so por tabelas de ponteiros dinamicas). A cobertura e boa para o fluxo principal, nao exaustiva.
- Nao reproduzi nada por jogo longo: exploracao aleatoria (150 mil frames x3 sementes) alcancou 19 dos 86 estados.
- Ferramentas: `tools/sm83.py` (desassembler), `statetrace.py`, `explore.py`, `statejump.py`, `battleprobe.py`, `battlewatch.py`, `hotspots.py` (profiling por hooks — lento, nao usar).

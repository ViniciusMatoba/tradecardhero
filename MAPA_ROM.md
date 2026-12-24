# Card Hero (GBC) — mapa da ROM

ROM: Trade & Battle Card Hero (Japan) (Rev 1), SHA1 `C6C1E0365166B53D25A1F84BC380948A9661DF30`

## Cabeçalho
- 2 MB = 128 bancos de 16 KB; MBC3 + RTC + RAM com bateria (32 KB); CGB-compatível; SGB.
- Entrada em $0100: `NOP; JP $0150`. RST $00 -> `JP $0152`; RST $20 = jump-table (`pop hl; ... jp hl`).
- Interrupções: VBlank `JP $0231`, STAT `JP $0320`, Timer `JP $0364`, Serial `JP $03D1`, Joypad `RETI`.

## Estrutura por banco (out/banks/banks.txt, out/banks/all_banks.png)
- Bancos vazios (100% $FF): 07, 2E, 43, 72-75, 79-7B. Quase vazios: 01, 06, 08, 4B, 5B, 77, 7C.
- Muitos bancos têm entropia 6.5-7.2 bits/byte => **dados comprimidos** (gráficos, texto, mapas).
- Tiles 2bpp crus visíveis (renderizando como tiles): 09, 0F, 1B-1C, 44-48, 4E-51, 64-68 (conferir).
- Bancos 20-2B: começam com um **bloco comum de 0x1115 bytes**, idêntico em todos os 12 bancos.
  - 0x0000-0x10DF: tabela de registros de 16 bytes (~270 registros).
    Ex.: `05 00 0A C1 10 11 12 01 55 FF B0 45 00 00 01 03`. Campos ainda não decodificados
    (parecem ligar ids de tile/sprite e atributos/paleta; byte 12 cresce em passos de 1..4 = id).
  - 0x10E0-0x10FF: preenchimento $FF.
  - 0x1100-0x1114: ponteiros WRAM ($CB00, $CB40, $CB80...).
  - Depois do bloco comum, cada banco tem conteúdo próprio (provavelmente comprimido).

## Texto
- Busca relativa por "MASARU", "NAME": **nenhum texto em ASCII/sequencial** na ROM.
- Tela mostra "NAME: MASARU KADO / AGE: 11 / AS CARD HERO" em letras latinas, então o texto é
  comprimido ou renderizado a partir de fonte própria. **Pendente**: achar a rotina de descompressão.

## Emulador de apoio
- PyBoy 2.9.1 (`pip install --user pyboy`). `tools/boot.py` roda a ROM sem janela e salva screenshots.
- Com 1800 frames: logo, intro com Masaru Kado, tela de nome, cenas de batalha/cartas (out/shots/).

## Próximos passos
1. Achar a rotina de descompressão (traçar o PC enquanto a VRAM é escrita; ou procurar loops
   de LDI/LD (DE) com flags de repetição na bank 0).
2. Escrever o descompressor em Python e extrair todos os blocos para PNG.
3. Decodificar a tabela de 16 bytes (cartas) cruzando com cartas vistas na tela.
4. Fonte e tabela de caracteres -> extrair todos os textos.
5. Mapear o motor de batalha (regras, IA) a partir do código dos bancos 00-1F.

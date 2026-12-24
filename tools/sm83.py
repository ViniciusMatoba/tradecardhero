"""Mini desassemblador SM83 (Game Boy): descida recursiva + formatacao de mnemonicos.

Uso como script:
    python sm83.py <rom> <pasta_out> [bancos]    -> gera out/disasm/bankXX.asm
"""
import sys, os, collections

LEN2 = {0x06, 0x0E, 0x16, 0x1E, 0x26, 0x2E, 0x36, 0x3E, 0x18, 0x20, 0x28, 0x30, 0x38,
        0xE0, 0xF0, 0xE8, 0xF8, 0xC6, 0xCE, 0xD6, 0xDE, 0xE6, 0xEE, 0xF6, 0xFE, 0xCB, 0x10}
LEN3 = {0x01, 0x11, 0x21, 0x31, 0x08, 0xC3, 0xC2, 0xCA, 0xD2, 0xDA, 0xCD, 0xC4, 0xCC,
        0xD4, 0xDC, 0xEA, 0xFA}
JR = {0x18, 0x20, 0x28, 0x30, 0x38}
JPCC = {0xC2, 0xCA, 0xD2, 0xDA}
CALLCC = {0xC4, 0xCC, 0xD4, 0xDC}
RST = {0xC7: 0x00, 0xCF: 0x08, 0xD7: 0x10, 0xDF: 0x18, 0xE7: 0x20, 0xEF: 0x28, 0xF7: 0x30, 0xFF: 0x38}
ILLEGAL = {0xFF, 0xD3, 0xDB, 0xDD, 0xE3, 0xE4, 0xEB, 0xEC, 0xED, 0xF4, 0xFC, 0xFD}

R8 = ['b', 'c', 'd', 'e', 'h', 'l', '(hl)', 'a']
R16 = ['bc', 'de', 'hl', 'sp']
R16S = ['bc', 'de', 'hl', 'af']
CC = ['nz', 'z', 'nc', 'c']
ALU = ['add a,', 'adc a,', 'sub ', 'sbc a,', 'and ', 'xor ', 'or ', 'cp ']
CBR = ['rlc', 'rrc', 'rl', 'rr', 'sla', 'sra', 'swap', 'srl']

IO = {0x00: 'P1', 0x01: 'SB', 0x02: 'SC', 0x04: 'DIV', 0x05: 'TIMA', 0x06: 'TMA', 0x07: 'TAC',
      0x0F: 'IF', 0x40: 'LCDC', 0x41: 'STAT', 0x42: 'SCY', 0x43: 'SCX', 0x44: 'LY', 0x45: 'LYC',
      0x46: 'DMA', 0x47: 'BGP', 0x48: 'OBP0', 0x49: 'OBP1', 0x4A: 'WY', 0x4B: 'WX', 0x4D: 'KEY1',
      0x4F: 'VBK', 0x51: 'HDMA1', 0x52: 'HDMA2', 0x53: 'HDMA3', 0x54: 'HDMA4', 0x55: 'HDMA5',
      0x68: 'BCPS', 0x69: 'BCPD', 0x6A: 'OCPS', 0x6B: 'OCPD', 0x70: 'SVBK', 0xFF: 'IE'}
for i, n in enumerate(['NR10', 'NR11', 'NR12', 'NR13', 'NR14', None, 'NR21', 'NR22', 'NR23', 'NR24',
                       'NR30', 'NR31', 'NR32', 'NR33', 'NR34', None, 'NR41', 'NR42', 'NR43', 'NR44',
                       'NR50', 'NR51', 'NR52']):
    if n:
        IO[0x10 + i] = n


def ilen(op):
    return 2 if op in LEN2 else 3 if op in LEN3 else 1


def s8(v):
    return v - 256 if v > 127 else v


def fmt(rom, off, a):
    """Retorna (mnemonico, comprimento). off=offset na ROM, a=endereco de CPU."""
    op = rom[off]
    n1 = rom[off + 1] if off + 1 < len(rom) else 0
    n2 = rom[off + 2] if off + 2 < len(rom) else 0
    nn = n1 | n2 << 8
    if op == 0xCB:
        x = n1
        r = R8[x & 7]
        k = x >> 6
        b = (x >> 3) & 7
        if k == 0:
            return f'{CBR[b]} {r}', 2
        return f'{["", "bit", "res", "set"][k]} {b},{r}', 2
    if op < 0x40:
        lo = op & 7
        hi = op >> 3
        if op == 0x00:
            return 'nop', 1
        if op == 0x10:
            return 'stop', 2
        if op == 0x08:
            return f'ld (${nn:04X}),sp', 3
        if op == 0x18:
            return f'jr ${a + 2 + s8(n1):04X}', 2
        if op in (0x20, 0x28, 0x30, 0x38):
            return f'jr {CC[(op >> 3) & 3]},${a + 2 + s8(n1):04X}', 2
        if lo == 1 and not op & 8:
            return f'ld {R16[op >> 4]},${nn:04X}', 3
        if lo == 1:
            return f'add hl,{R16[op >> 4]}', 1
        if lo == 2:
            t = ['(bc)', '(de)', '(hl+)', '(hl-)'][op >> 4]
            return (f'ld {t},a' if not op & 8 else f'ld a,{t}'), 1
        if lo == 3:
            return (f'inc {R16[op >> 4]}' if not op & 8 else f'dec {R16[op >> 4]}'), 1
        if lo == 4:
            return f'inc {R8[hi]}', 1
        if lo == 5:
            return f'dec {R8[hi]}', 1
        if lo == 6:
            return f'ld {R8[hi]},${n1:02X}', 2
        return {0x07: 'rlca', 0x0F: 'rrca', 0x17: 'rla', 0x1F: 'rra', 0x27: 'daa', 0x2F: 'cpl',
                0x37: 'scf', 0x3F: 'ccf'}[op], 1
    if op < 0x80:
        if op == 0x76:
            return 'halt', 1
        return f'ld {R8[(op >> 3) & 7]},{R8[op & 7]}', 1
    if op < 0xC0:
        return f'{ALU[(op >> 3) & 7]}{R8[op & 7]}', 1
    if op in (0xC6, 0xCE, 0xD6, 0xDE, 0xE6, 0xEE, 0xF6, 0xFE):
        return f'{ALU[(op >> 3) & 7]}${n1:02X}', 2
    if op & 7 == 0 and op < 0xE0:
        return f'ret {CC[(op >> 3) & 3]}', 1
    if op & 0xCF == 0xC1:
        return f'pop {R16S[(op >> 4) & 3]}', 1
    if op & 0xCF == 0xC5:
        return f'push {R16S[(op >> 4) & 3]}', 1
    if op in JPCC:
        return f'jp {CC[(op >> 3) & 3]},${nn:04X}', 3
    if op in CALLCC:
        return f'call {CC[(op >> 3) & 3]},${nn:04X}', 3
    if op in RST:
        return f'rst ${RST[op]:02X}', 1
    tab = {0xC3: f'jp ${nn:04X}', 0xCD: f'call ${nn:04X}', 0xC9: 'ret', 0xD9: 'reti', 0xE9: 'jp hl',
           0xE0: f'ldh (${0xFF00 + n1:04X}),a' + (f' ; {IO[n1]}' if n1 in IO else ''),
           0xF0: f'ldh a,(${0xFF00 + n1:04X})' + (f' ; {IO[n1]}' if n1 in IO else ''),
           0xE2: 'ld (c),a', 0xF2: 'ld a,(c)', 0xE8: f'add sp,{s8(n1)}', 0xF8: f'ld hl,sp+{s8(n1)}',
           0xEA: f'ld (${nn:04X}),a', 0xFA: f'ld a,(${nn:04X})', 0xF3: 'di', 0xFB: 'ei', 0xF9: 'ld sp,hl'}
    if op in tab:
        return tab[op], ilen(op)
    return f'db ${op:02X} ; ilegal', 1


def disasm_bank(rom, base, size, seeds, bank_limit=None, ext=None, dwtabs=None):
    """Descida recursiva. Retorna dict addr_cpu -> (opcode, len, offset_rom).
    base..base+size = janela de CPU; bank_limit = offset da ROM em que a janela comeca.
    ext: lista que recebe (origem, destino, opcode) de saltos/calls para fora da janela.
    dwtabs: dict que recebe tabelas de ponteiros apos 'rst $20' (addr -> [alvos])."""
    lo, hi = base, base + size
    org = bank_limit or 0
    seen = {}
    stack = list(seeds)
    while stack:
        a = stack.pop()
        while lo <= a < hi:
            off = a - lo + org
            if a in seen:
                break
            op = rom[off]
            if op in ILLEGAL:
                break
            n = ilen(op)
            seen[a] = (op, n, off)
            nxt = a + n
            if op in JR:
                stack.append(nxt + s8(rom[off + 1]))
                if op == 0x18:
                    break
            elif op in JPCC or op in CALLCC or op in (0xC3, 0xCD):
                tgt = rom[off + 1] | rom[off + 2] << 8
                if lo <= tgt < hi:
                    stack.append(tgt)
                elif ext is not None:
                    ext.append((a, tgt, op))
                if op == 0xC3:
                    break
            elif op in RST:
                if op == 0xE7:  # tabela de ponteiros embutida apos o RST $20
                    tab = []
                    p = a + 1
                    while len(tab) < 96 and lo <= p and p + 1 < hi:
                        o2 = p - lo + org
                        w = rom[o2] | rom[o2 + 1] << 8
                        if not (0x0150 <= w < 0x8000):
                            break
                        if p - 2 <= w < p + 2 * 96:
                            break
                        if lo <= w < hi:
                            stack.append(w)
                            tab.append(w)
                        elif w < 0x4000:
                            tab.append(w)
                            if ext is not None:
                                ext.append((p, w, 0xE7))
                        else:
                            break
                        p += 2
                    if dwtabs is not None and tab:
                        dwtabs[a + 1] = tab
                    break
                if lo <= RST[op] < hi:
                    stack.append(RST[op])
            elif op in (0xC9, 0xD9, 0xE9):
                break
            a = nxt
    return seen


def listing(rom, bank, ins, base, dwtabs=None, names=None):
    """Texto de listagem para uma janela de 16 KB. ins = dict de disasm_bank.
    names: dict addr_cpu -> nome (rotulo legivel) opcional."""
    org = bank * 0x4000
    dwtabs = dwtabs or {}
    names = names or {}
    lines = []
    labels = set()
    for a, (op, n, off) in ins.items():
        if op in JR:
            labels.add(a + 2 + s8(rom[off + 1]))
        elif op in JPCC or op in CALLCC or op in (0xC3, 0xCD):
            labels.add(rom[off + 1] | rom[off + 2] << 8)
    a = base
    end = base + 0x4000
    while a < end:
        if a in dwtabs:
            for w in dwtabs[a]:
                lines.append(f'  {bank:02X}:{a:04X}  dw ${w:04X}')
                a += 2
            continue
        if a in ins:
            op, n, off = ins[a]
            txt, _ = fmt(rom, off, a)
            if a in labels or a in names:
                lab = f'L_{bank:02X}_{a:04X}' if base >= 0x4000 else f'L_{a:04X}'
                if a in names:
                    lab += f'  ; {names[a]}'
                lines.append(f'\n{lab}:')
            hexb = ' '.join(f'{rom[off + i]:02X}' for i in range(n))
            lines.append(f'  {bank:02X}:{a:04X}  {hexb:<9} {txt}')
            a += n
        else:
            # bloco de dados ate a proxima instrucao alcancada (max 16 por linha)
            b = a
            while b < end and b not in ins and b - a < 16:
                b += 1
            chunk = rom[org + a - base: org + b - base]
            if all(c == 0xFF for c in chunk):
                tag = ''
            else:
                tag = ''
            lines.append(f'  {bank:02X}:{a:04X}  db {",".join(f"${c:02X}" for c in chunk)}{tag}')
            a = b
    return '\n'.join(lines) + '\n'


# ---------------------------------------------------------------------------
# Driver: desassembla todos os bancos alcancaveis (ponto fixo) e escreve out/disasm/
# ---------------------------------------------------------------------------
SETBANK, FARTAB, FARCALL = 0x099F, 0x09D2, 0x09DF
SETBANK_ALIASES = {0x099F, 0x3936}      # $3936 = 'call SetBank; ret'
STATE_TABLE, STATE_N = 0x066F, 86      # tabela da maquina de estados (lo,hi,bank) x86

# Nomes legiveis de rotinas (banco, endereco) -> nome. Preenchido apos a analise.
NAMES = {
    (0, 0x0000): 'RESET (rst $00) -> $0152',
    (0, 0x0020): 'rst $20: JumpTable (A=indice, tabela de ponteiros logo apos o RST)',
    (0, 0x0040): 'vetor VBlank -> $0231', (0, 0x0048): 'vetor STAT -> $0320',
    (0, 0x0050): 'vetor Timer -> $0364', (0, 0x0058): 'vetor Serial -> $03D1',
    (0, 0x0150): 'Entry (RGBFIX $0100 -> aqui)', (0, 0x0152): 'Boot: espera VBlank, LCD off, limpa VRAM/WRAM/HRAM/OAM, init',
    (0, 0x0231): 'VBlankISR', (0, 0x0255): 'VBlankBody (OAM DMA, registradores shadow, LCDC)',
    (0, 0x02BF): 'ExecFilaVBlank (lista de ponteiros em $C2FD..$C2FF, flag $FFD1)',
    (0, 0x02D7): 'RestauraIE', (0, 0x02F4): 'DesligaLCD shadow + espera', (0, 0x02FD): 'EsperaVBlank',
    (0, 0x0303): 'EsperaVBlank (loop)', (0, 0x0314): 'LimpaTelaBG+OAM',
    (0, 0x0320): 'STATISR (efeitos por scanline: scroll via $C84E/$C84F)',
    (0, 0x0364): 'TimerISR', (0, 0x0388): 'TimerBody (clock mestre do link)',
    (0, 0x03C4): 'SerialISR: recepcao sem fila (modo $FF)', (0, 0x03D1): 'SerialISR',
    (0, 0x050B): 'PreencheBGMap0 ($9800)', (0, 0x0512): 'PreencheBGMap1 ($9C00)',
    (0, 0x0589): 'LimpaBufferOAM ($C000, 40 sprites)',
    (0, 0x05A2): 'RotinaOAMDMA (template; copiada p/ $FF80 por $065B)',
    (0, 0x05B8): 'LeJoypad -> $FFB0 mantido, $FFB2 novo, $FFB4 repete',
    (0, 0x05EF): 'LeNibbleJoypad', (0, 0x060D): 'RNG -> $FFCE',
    (0, 0x0632): 'MainLoop (init estado=0)', (0, 0x0638): 'MainLoop: ciclo por frame',
    (0, 0x065B): 'CopiaRotinaDMA->HRAM', (0, 0x0666): 'DespachaEstado ($C0B1, tabela $066F x3 bytes)',
    (0, 0x0771): 'PollEntrada (sem link) / espera VBlank', (0, 0x0786): 'PollEntrada (com link)',
    (0, 0x0796): 'SoftReset (A+B+Select+Start) -> 02:4AB2',
    (0, 0x07AD): 'EntradaLink: escolhe fonte local/serial', (0, 0x0891): 'LimpaOAMRestante',
    (0, 0x08AD): 'SomTick -> 70:4003 (guard $FFF8 bit5)',
    (0, 0x08C7): 'memcpy B bytes HL->DE', (0, 0x08E4): 'memcpy BC bytes HL->DE',
    (0, 0x08F5): 'memset B bytes', (0, 0x08FA): 'memset BC bytes', (0, 0x0909): 'memset16 (DE) BC vezes',
    (0, 0x0913): 'memcpy BC de banco A', (0, 0x099F): 'SetBank(A) -> $FFCA e $2100',
    (0, 0x09A5): 'SetVRAMBank1', (0, 0x09A9): 'SetVRAMBank0', (0, 0x09AF): 'SetWRAMBank0',
    (0, 0x09B0): 'SetWRAMBank(A)', (0, 0x09B5): 'FarCallAlt (banco em $C8A1, A->$C8A2)',
    (0, 0x09D2): 'FarCallTabela (A=indice, HL=base+2; entradas lo,hi,banco)',
    (0, 0x09DF): 'FarCall (B=banco, HL=endereco, preserva banco)',
    (0, 0x0A87): 'EsperaFrames(A)', (0, 0x0C57): 'CopiaPaletasCGB ($D080 WRAM2 -> BCPD/OCPD)',
    (0, 0x0C71): 'CopiaPaletas BG+OBJ', (0, 0x0C80): 'CopiaPaletaBloco',
    (0, 0x0CB0): 'GravaPaletaBG ($D000 wram2)', (0, 0x0CB5): 'GravaPaletaOBJ ($D040 wram2)',
    (0, 0x0EF2): 'TocaSom(A) -> 70:4006', (0, 0x2137): 'SincLink(B): espera $FFF3>=B',
    (0, 0x2120): 'AvancaEstadoLink', (0, 0x212E): 'IncEstado', (0, 0x2133): 'ZeraContLink',
    (0, 0x2B36): 'SRAM_Fecha', (0, 0x2C14): 'SRAM_AbreBanco0', (0, 0x2C1C): 'SRAM_AbreBanco1',
    (0, 0x2C21): 'SRAM_AbreBanco2', (0, 0x2C26): 'SRAM_AbreBanco3', (0, 0x2C2B): 'SRAM_Abre(B=banco)',
    (0, 0x2C37): 'SRAM_VerificaCabecalho', (0, 0x2C5D): 'SRAM_GravaCabecalho (B, ~B)',
    (0, 0x2C6C): 'SRAM_Checksum', (0, 0x3A1B): 'SRAM_AbreLimpaCab', (0, 0x3A31): 'SRAM_FechaPreserva',
    (0, 0x3936): 'SetBank+ret', (0, 0x37DB): 'RestauraBancoRet',
    (0x35, 0x71C0): 'LeRTC (latch $6000, regs $08-$0C -> $DDF0..)',
    (0x70, 0x4000): 'Som_Init', (0x70, 0x4003): 'Som_Tick (por frame)', (0x70, 0x4006): 'Som_Toca(A)',
    (0x70, 0x400F): 'Som_?',
    (0x01, 0x498F): 'SGB_EnviaPacote (P1)',
}


def valid_ptr(bank, addr):
    return (bank == 0 and 0x0150 <= addr < 0x4000) or (1 <= bank < 0x80 and 0x4000 <= addr < 0x8000)


def parse_fartab(rom, hl, bank=0, limit=128):
    out = []
    base = hl - 2
    for i in range(limit):
        a = base + 3 * i
        if a < 0x4000:
            o = a
        elif a + 2 < 0x8000:
            o = bank * 0x4000 + (a - 0x4000)
        else:
            break
        lo_, hi_, b = rom[o], rom[o + 1], rom[o + 2]
        addr = lo_ | hi_ << 8
        if not valid_ptr(b, addr):
            break
        out.append((b, addr))
    return out


def scan_bank(rom, bank, ins, ext, seeds, info):
    """Infere bancos de destino (ld a,N / call SetBank; ld b,N + ld hl,X + call FarCall)."""
    cur = bank if bank else None
    a_imm = b_imm = hl_imm = c8a1 = None
    age = 0
    for a in sorted(ins):
        op, n, off = ins[a]
        age += 1
        if age > 8:
            a_imm = b_imm = hl_imm = c8a1 = None
        nn = (rom[off + 1] | rom[off + 2] << 8) if n == 3 else None
        if op == 0x3E:
            a_imm, age = rom[off + 1], 0
        elif op == 0x06:
            b_imm, age = rom[off + 1], 0
        elif op == 0x21:
            hl_imm, age = nn, 0
        elif op in (0xCD, 0xC3) and nn in SETBANK_ALIASES:
            if a_imm is not None:
                cur = a_imm
        elif op == 0xEA and nn is not None and 0x2000 <= nn < 0x4000:
            if a_imm is not None:
                cur = a_imm
        elif op == 0xEA and nn == 0xC8A1:          # variavel do banco usado por FarCallAlt ($09B5)
            if a_imm is not None:
                c8a1 = a_imm
        elif op in (0xCD, 0xC3) and nn == 0x09B5:
            if c8a1 is not None and hl_imm is not None and valid_ptr(c8a1, hl_imm):
                seeds[c8a1].add(hl_imm)
                info['farcalls'].add((bank, a, c8a1, hl_imm))
        elif op in (0xCD, 0xC3) and nn == FARCALL:
            if b_imm is not None and hl_imm is not None and valid_ptr(b_imm, hl_imm):
                seeds[b_imm].add(hl_imm)
                info['farcalls'].add((bank, a, b_imm, hl_imm))
        elif op in (0xCD, 0xC3) and nn == FARTAB:
            if hl_imm is not None:
                for b, ad in parse_fartab(rom, hl_imm, bank):
                    seeds[b].add(ad)
                info['fartabs'].add((bank, a, hl_imm))
        elif op in (0xCD, 0xC3, 0xC2, 0xCA, 0xD2, 0xDA, 0xC4, 0xCC, 0xD4, 0xDC) and nn is not None:
            if 0x4000 <= nn < 0x8000:
                if cur is not None:
                    seeds[cur].add(nn)
                else:
                    info['unresolved'].add((bank, a, nn))
        if op in (0xC9, 0xD9, 0xC3, 0xE9, 0x18):
            cur = bank if bank else None
            a_imm = b_imm = hl_imm = c8a1 = None
    for (a, tgt, op) in ext:
        if tgt < 0x4000 and bank != 0:
            seeds[0].add(tgt)


def run_all(rom):
    seeds = collections.defaultdict(set)
    seeds[0] |= {0x0000, 0x0020, 0x0040, 0x0048, 0x0050, 0x0058, 0x0060, 0x0150}
    for i in range(STATE_N):
        o = STATE_TABLE + 3 * i
        b, ad = rom[o + 2], rom[o] | rom[o + 1] << 8
        if valid_ptr(b, ad):
            seeds[b].add(ad)
    info = {'farcalls': set(), 'fartabs': set(), 'unresolved': set()}
    res = {}
    for _ in range(30):
        before = {b: len(s) for b, s in seeds.items()}
        info = {'farcalls': set(), 'fartabs': set(), 'unresolved': set()}
        res = {}
        for bank in sorted(seeds):
            base = 0 if bank == 0 else 0x4000
            ext, dws = [], {}
            ins = disasm_bank(rom, base, 0x4000, sorted(seeds[bank]), bank * 0x4000, ext, dws)
            res[bank] = (ins, dws, ext)
            scan_bank(rom, bank, ins, ext, seeds, info)
        after = {b: len(s) for b, s in seeds.items()}
        if before == after:
            break
    return seeds, res, info


def write_all(rom, outdir):
    os.makedirs(outdir, exist_ok=True)
    seeds, res, info = run_all(rom)
    summary = []
    for bank, (ins, dws, ext) in sorted(res.items()):
        base = 0 if bank == 0 else 0x4000
        names = {a: n for (b, a), n in NAMES.items() if b == bank}
        for i in range(STATE_N):
            o = STATE_TABLE + 3 * i
            if rom[o + 2] == bank and valid_ptr(bank, rom[o] | rom[o + 1] << 8):
                ad = rom[o] | rom[o + 1] << 8
                names[ad] = (names[ad] + ' | ' if ad in names else '') + f'ESTADO ${i:02X}'
        txt = listing(rom, bank, ins, base, dws, names)
        with open(os.path.join(outdir, f'bank{bank:02X}.asm'), 'w', encoding='utf-8') as f:
            f.write(f'; Banco {bank:02X}  ({len(ins)} instrucoes alcancadas, {len(seeds[bank])} entradas)\n')
            f.write(txt)
        summary.append((bank, len(ins), len(seeds[bank])))
    # xref: chamadas para rotinas do banco 0
    xr = collections.Counter()
    for bank, (ins, dws, ext) in res.items():
        for a, (op, n, off) in ins.items():
            if op in (0xCD,) or op in CALLCC:
                t = rom[off + 1] | rom[off + 2] << 8
                if t < 0x4000:
                    xr[t] += 1
    with open(os.path.join(outdir, 'xref_bank0.txt'), 'w') as f:
        f.write('rotina_banco0  n_chamadas\n')
        for t, c in xr.most_common():
            f.write(f'{t:04X}  {c}\n')
    with open(os.path.join(outdir, 'indice.txt'), 'w') as f:
        f.write('banco instrucoes entradas\n')
        for b, n, s in summary:
            f.write(f'{b:02X} {n} {s}\n')
        f.write('\nchamadas-longe (FarCall $09DF): banco_origem addr_origem -> banco:addr\n')
        for (b, a, tb, ta) in sorted(info['farcalls']):
            f.write(f'{b:02X}:{a:04X} -> {tb:02X}:{ta:04X}\n')
        f.write('\ntabelas-longe ($09D2): banco_origem addr_origem hl\n')
        for (b, a, h) in sorted(info['fartabs']):
            f.write(f'{b:02X}:{a:04X} {h:04X}\n')
        f.write('\nchamadas para $4000-$7FFF sem banco inferido:\n')
        for (b, a, t) in sorted(info['unresolved']):
            f.write(f'{b:02X}:{a:04X} -> ??:{t:04X}\n')
    return summary


if __name__ == '__main__':
    rom = open(sys.argv[1], 'rb').read()
    s = write_all(rom, sys.argv[2])
    print(len(s), 'bancos com codigo;', sum(n for _, n, _ in s), 'instrucoes')


def hwuse(rom, res):
    """Relatorio de uso de hardware: MBC3 (RTC/SRAM), serial, joypad, DMA, paletas, timer."""
    rep = collections.defaultdict(list)
    for bank, (ins, dws, ext) in sorted(res.items()):
        for a, (op, n, off) in sorted(ins.items()):
            nn = (rom[off + 1] | rom[off + 2] << 8) if n == 3 else None
            n1 = rom[off + 1] if n == 2 else None
            if op in (0xE0, 0xF0) and n1 is not None:
                r = n1
                key = None
                if r == 0x00: key = 'joypad P1 (FF00)'
                elif r in (0x01, 0x02): key = 'serial/link SB,SC (FF01,FF02)'
                elif r in (0x04, 0x05, 0x06, 0x07): key = 'timer DIV/TIMA/TMA/TAC'
                elif r == 0x46: key = 'OAM DMA (FF46)'
                elif r in (0x68, 0x69, 0x6A, 0x6B): key = 'paletas CGB (BCPS/BCPD/OCPS/OCPD)'
                elif r in (0x51, 0x52, 0x53, 0x54, 0x55): key = 'HDMA CGB (FF51-FF55)'
                elif r == 0x4F: key = 'VRAM bank VBK (FF4F)'
                elif r == 0x70: key = 'WRAM bank SVBK (FF70)'
                elif r == 0x4D: key = 'KEY1 (double speed)'
                elif 0x10 <= r <= 0x26: key = 'audio NRxx (FF10-FF26)'
                if key:
                    rep[key].append((bank, a, 'W' if op == 0xE0 else 'R'))
            if op == 0xEA and nn is not None:
                if nn < 0x2000: rep['MBC3: RAM/RTC enable ($0000-$1FFF)'].append((bank, a, 'W'))
                elif nn < 0x4000: rep['MBC3: ROM bank select ($2000-$3FFF)'].append((bank, a, 'W'))
                elif nn < 0x6000: rep['MBC3: RAM bank / RTC reg select ($4000-$5FFF)'].append((bank, a, 'W'))
                elif nn < 0x8000: rep['MBC3: RTC latch ($6000-$7FFF)'].append((bank, a, 'W'))
                elif 0xA000 <= nn < 0xC000: rep['SRAM/RTC data write ($A000-$BFFF)'].append((bank, a, 'W'))
            if op == 0xFA and nn is not None and 0xA000 <= nn < 0xC000:
                rep['SRAM/RTC data read ($A000-$BFFF)'].append((bank, a, 'R'))
    return rep

// Testes do nucleo que nao dependem de PyBoy nem da ROM do jogo (ROM sintetica).
// Uso: node web/tests/core_cpu.mjs   (os testes de estado/hook usam a ROM real se ela existir)

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';

let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; if (failures < 30) console.log('FALHA:', msg); }
}
const eq = (a, b, msg) => ok(a === b, `${msg}: ${a} != ${b}`);
const x = (v) => v.toString(16);

function blankRom() {
  const rom = new Uint8Array(0x20000);
  rom[0x147] = 0x10;
  return rom;
}

/** maquina com LCD desligado e sem interrupcoes, pronta para executar codigo em WRAM */
function machine(code = [], opts = {}) {
  const gb = new GameBoy(blankRom(), { sampleRate: 48000, now: opts.now || (() => 0) });
  gb.bus.wr(0xFF40, 0);
  gb.bus.ie = 0; gb.bus.iflag = 0;
  gb.cpu.pc = 0xC000; gb.cpu.sp = 0xDFF0;
  gb.bus.wram.set(code, 0);
  return gb;
}

// ---------- duracao (M-ciclos) de todas as instrucoes ----------
// desvios condicionais: valor "nao tomado"; o tomado e testado a parte
const T = [
  '1322112 1 5222112 1', '1322112 1 3222112 1', '2322112 1 2222112 1', '2322333 1 2222112 1',
];
const cyc = [];
for (const row of T) cyc.push(...row.replace(/ /g, '').split('').map(Number));
for (let op = 0x40; op < 0xC0; op++) {
  const src = op & 7;
  const dstHL = op >= 0x70 && op < 0x78;
  cyc[op] = op === 0x76 ? 1 : (src === 6 || dstHL ? 2 : 1);
}
const hi = [
  '2 3 3 4 3 4 2 4 2 4 3 0 3 6 2 4', '2 3 3 0 3 4 2 4 2 4 3 0 3 0 2 4',
  '3 3 2 0 0 4 2 4 4 1 4 0 0 0 2 4', '3 3 2 1 0 4 2 4 3 2 4 1 0 0 2 4',
];
hi.forEach((row, r) => row.split(' ').forEach((v, i) => { cyc[0xC0 + r * 16 + i] = Number(v); }));

function run1(code, setup) {
  const gb = machine(code);
  if (setup) setup(gb);
  const t = gb.bus.cycles;
  gb.cpu.step();
  return { gb, m: (gb.bus.cycles - t) / 4 };
}
const takenFlags = { 0: 0x00, 1: 0x80, 2: 0x00, 3: 0x10 }; // NZ, Z, NC, C
for (let op = 0; op < 256; op++) {
  if (!cyc[op] || op === 0xCB || op === 0x10) continue;
  // para os condicionais, escolhe flags que NAO tomam o desvio
  const cond = (op & 0xE7) === 0x20 || (op & 0xE7) === 0xC0 || (op & 0xE7) === 0xC2 || (op & 0xE7) === 0xC4;
  const cc = (op >> 3) & 3;
  const f = cond ? takenFlags[cc] ^ (cc < 2 ? 0x80 : 0x10) : 0;
  const r = run1([op, 0x00, 0xC1], (g) => { g.cpu.f = f; g.cpu.h = 0xC8; g.cpu.l = 0; });
  eq(r.m, cyc[op], `ciclos do opcode ${x(op)}`);
  if (cond) {
    const t = run1([op, 0x10, 0xC1], (g) => { g.cpu.f = takenFlags[cc]; });
    const taken = (op & 0xE7) === 0x20 ? 3 : (op & 0xE7) === 0xC0 ? 5 : (op & 0xE7) === 0xC2 ? 4 : 6;
    eq(t.m, taken, `ciclos do opcode ${x(op)} com desvio`);
  }
}
for (let op = 0; op < 256; op++) {
  const want = (op & 7) === 6 ? (op >= 0x40 && op < 0x80 ? 3 : 4) : 2;
  const r = run1([0xCB, op], (g) => { g.cpu.h = 0xC8; g.cpu.l = 0; });
  eq(r.m, want, `ciclos de CB ${x(op)}`);
}

// ---------- ALU e DAA contra um modelo independente ----------
{
  const gb = machine();
  const c = gb.cpu;
  for (let a = 0; a < 256; a++) {
    for (let v = 0; v < 256; v++) {
      for (let cy = 0; cy < 2; cy++) {
        c.a = a; c.add(v, cy);
        const s = a + v + cy;
        const hf = (a % 16) + (v % 16) + cy > 15;
        ok(c.a === s % 256 && c.f === ((s % 256 === 0) << 7 | hf << 5 | (s > 255) << 4), `add ${a}+${v}+${cy}`);
        c.a = a;
        const res = c.sub(v, cy);
        const d = a - v - cy;
        const hb = (a % 16) - (v % 16) - cy < 0;
        ok(res === ((d + 512) % 256) && c.f === (((d + 512) % 256 === 0) << 7 | 0x40 | hb << 5 | (d < 0) << 4), `sub ${a}-${v}-${cy}`);
      }
    }
  }
  // DAA: apos somar/subtrair dois numeros BCD o resultado deve ser o BCD correto
  const bcd = (n) => ((Math.floor(n / 10) << 4) | (n % 10));
  for (let i = 0; i < 100; i++) {
    for (let j = 0; j < 100; j++) {
      c.a = bcd(i); c.add(bcd(j), 0); c.daa();
      ok(c.a === bcd((i + j) % 100) && !!(c.f & 0x10) === (i + j > 99) && !(c.f & 0x20), `daa ${i}+${j}`);
      c.a = bcd(i); c.a = c.sub(bcd(j), 0); c.daa();
      ok(c.a === bcd((i - j + 100) % 100) && !!(c.f & 0x10) === (i < j), `daa ${i}-${j}`);
    }
  }
}

// ---------- interrupcoes, EI, HALT ----------
{
  // EI so vale depois da instrucao seguinte
  const gb = machine([0xFB, 0x3C, 0x3C]); // EI; INC A; INC A
  gb.bus.ie = 1; gb.bus.iflag = 1; gb.cpu.a = 0;
  gb.cpu.step(); gb.cpu.step();
  eq(gb.cpu.a, 1, 'instrucao apos EI executa');
  const t = gb.bus.cycles;
  gb.cpu.step();
  eq(gb.cpu.pc, 0x40, 'vetor VBlank');
  eq((gb.bus.cycles - t) / 4, 5, 'atendimento leva 5 M-ciclos');
  eq(gb.bus.iflag & 1, 0, 'IF limpo');
}
{
  // HALT bug: IME=0 com interrupcao pendente repete o byte seguinte
  const gb = machine([0x76, 0x3C, 0x00]); // HALT; INC A
  gb.bus.ie = 1; gb.bus.iflag = 1; gb.cpu.a = 0;
  gb.cpu.step(); gb.cpu.step(); gb.cpu.step();
  eq(gb.cpu.a, 2, 'HALT bug');
}
{
  // HALT espera o timer
  const gb = machine([0x76, 0x3C]);
  gb.bus.wr(0xFF07, 5); gb.bus.wr(0xFF05, 0xF0); gb.bus.ie = 4; gb.bus.iflag = 0;
  const t = gb.bus.cycles;
  let n = 0;
  while (gb.cpu.pc !== 0xC002 && n++ < 1000) gb.cpu.step();
  ok(gb.cpu.a === 0x12 && gb.bus.cycles - t > 200 && gb.bus.cycles - t < 300, `HALT acorda pelo timer (${gb.bus.cycles - t} dots)`);
}

// ---------- timer e DIV ----------
for (const [tac, period] of [[4, 1024], [5, 16], [6, 64], [7, 256]]) {
  const gb = machine();
  gb.bus.wr(0xFF04, 0); gb.bus.wr(0xFF05, 0); gb.bus.wr(0xFF07, tac);
  for (let i = 0; i < period * 10; i++) gb.bus.tick();
  ok(Math.abs(gb.bus.rd(0xFF05) - 40) <= 1, `TIMA com TAC=${tac}`);
}
{
  const gb = machine();
  gb.bus.wr(0xFF04, 0);
  for (let i = 0; i < 64 * 7; i++) gb.bus.tick();
  eq(gb.read(0xFF04), 7, 'DIV');
  // TMA recarrega e pede interrupcao
  gb.bus.wr(0xFF06, 0xF0); gb.bus.wr(0xFF05, 0xFF); gb.bus.iflag = 0; gb.bus.wr(0xFF07, 5);
  for (let i = 0; i < 8; i++) gb.bus.tick();
  ok(gb.bus.iflag & 4 && gb.read(0xFF05) >= 0xF0, 'estouro do TIMA');
}

// ---------- serial sem cabo ----------
{
  const gb = machine();
  gb.bus.wr(0xFF01, 0x55); gb.bus.wr(0xFF02, 0x81); gb.bus.iflag = 0;
  for (let i = 0; i < 1100; i++) gb.bus.tick();
  ok(gb.bus.rd(0xFF01) === 0xFF && (gb.bus.iflag & 8) && !(gb.bus.rd(0xFF02) & 0x80), 'serial recebe FF');
}

// ---------- MBC3, RTC, save ----------
{
  const rom = blankRom();
  for (let b = 0; b < 8; b++) rom[b * 0x4000 + 1] = b;
  let now = 1_000_000_000;
  const gb = new GameBoy(rom, { now: () => now });
  const b = gb.bus;
  b.wr(0x2000, 0); eq(b.rd(0x4001), 1, 'banco 0 vira 1');
  b.wr(0x2000, 5); eq(b.rd(0x4001), 5, 'banco 5');
  eq(gb.read(0x4001, 3), 3, 'read() com banco');
  eq(b.rd(0xA000), 0xFF, 'RAM desligada');
  b.wr(0x0000, 0x0A); b.wr(0x4000, 2); b.wr(0xA000, 0x77); eq(b.rd(0xA000), 0x77, 'SRAM banco 2');
  b.wr(0x4000, 0); eq(b.rd(0xA000), 0, 'SRAM banco 0');
  eq(gb.read(0xA000, 2), 0x77, 'read() SRAM por banco');
  now += (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000;
  b.wr(0x6000, 0); b.wr(0x6000, 1);
  const reg = (r) => { b.wr(0x4000, r); return b.rd(0xA000); };
  eq([reg(8), reg(9), reg(10), reg(11), reg(12)].join(), '5,4,3,2,0', 'RTC conta o tempo');
  now += 10000;
  eq(reg(8), 5, 'valor travado nao muda sem novo latch');
  b.wr(0x4000, 0x0C); b.wr(0xA000, 0x40); // halt
  now += 100000;
  b.wr(0x6000, 0); b.wr(0x6000, 1);
  eq(reg(8), 15, 'RTC parado');
  b.wr(0x4000, 0x0C); b.wr(0xA000, 0x00);
  const save = gb.saveRam();
  eq(save.length, 0x8000 + 48, 'tamanho do save');
  now += 60000;
  const g2 = new GameBoy(rom, { now: () => now });
  g2.loadRam(save);
  eq(g2.cart.sram[2 * 0x2000], 0x77, 'SRAM restaurada');
  eq([g2.cart.rtc[0], g2.cart.rtc[1]].join(), '15,5', 'RTC avanca pelo tempo desligado');
  g2.loadRam(new Uint8Array(0x8000));
  eq(g2.cart.sram[2 * 0x2000], 0, 'aceita .sav de 32 KB');
}

// ---------- DMA ----------
{
  const gb = machine();
  const b = gb.bus;
  for (let i = 0; i < 0x100; i++) b.wram[0x100 + i] = i ^ 0x5A;
  b.wr(0xFF46, 0xC1);
  eq(gb.ppu.oam[159], 159 ^ 0x5A, 'OAM DMA');
  b.wr(0xFF51, 0xC1); b.wr(0xFF52, 0x00); b.wr(0xFF53, 0x08); b.wr(0xFF54, 0x00);
  const t = b.cycles;
  b.wr(0xFF55, 0x03); // GDMA 4 blocos
  eq(gb.ppu.vram[0x0800 + 63], 63 ^ 0x5A, 'GDMA');
  eq(b.cycles - t - 4, 128, 'GDMA para a CPU por 32 dots por bloco');
  eq(b.rd(0xFF55), 0xFF, 'HDMA5 apos GDMA');
}

// ---------- double speed, HDMA por HBlank, STAT/LYC ----------
{
  const gb = machine([0x3E, 0x01, 0xE0, 0x4D, 0x10, 0x00, 0x00]); // LD A,1; LDH (KEY1),A; STOP; NOP
  for (let i = 0; i < 3; i++) gb.cpu.step();
  eq(gb.read(0xFF4D), 0xFE, 'KEY1 em velocidade dupla');
  const t = gb.bus.cycles;
  gb.cpu.step();
  eq(gb.bus.cycles - t, 2, 'M-ciclo vale 2 dots em velocidade dupla');
  gb.bus.wr(0xFF04, 0);
  for (let i = 0; i < 64 * 9; i++) gb.bus.tick();
  eq(gb.read(0xFF04), 9, 'DIV em velocidade dupla');
}
{
  const gb = machine();
  const b = gb.bus;
  for (let i = 0; i < 0x40; i++) b.wram[0x100 + i] = i + 1;
  b.wr(0xFF45, 10); b.wr(0xFF41, 0x40); b.wr(0xFF40, 0x91); b.iflag = 0;
  while (gb.ppu.line !== 5 || gb.ppu.mode !== 2) b.tick();
  b.wr(0xFF51, 0xC1); b.wr(0xFF52, 0x00); b.wr(0xFF53, 0x08); b.wr(0xFF54, 0x00); b.wr(0xFF55, 0x83);
  eq(b.rd(0xFF55), 3, 'HDMA pendente');
  eq(gb.ppu.vram[0x800], 0, 'nada antes do HBlank');
  while (gb.ppu.line < 6) b.tick();
  eq(gb.ppu.vram[0x800 + 15], 16, 'um bloco no HBlank');
  eq(gb.ppu.vram[0x800 + 16], 0, 'so um bloco por linha');
  eq(b.rd(0xFF55), 2, 'restam 3 blocos');
  eq(b.iflag & 2, 0, 'sem STAT antes de LY=LYC');
  while (gb.ppu.line < 10) b.tick();
  eq(b.rd(0xFF55), 0xFF, 'HDMA terminado');
  eq(gb.ppu.vram[0x800 + 63], 64, 'todos os blocos');
  ok(b.iflag & 2, 'interrupcao STAT por LYC');
}

// ---------- VRAM no modo 3 ----------
{
  const gb = machine();
  const b = gb.bus;
  b.wr(0x8000, 0x12);
  b.wr(0xFF40, 0x91);
  while (gb.ppu.mode !== 3) b.tick();
  eq(b.rd(0x8000), 0xFF, 'VRAM le FF no modo 3');
  b.wr(0xFF4F, 1); b.wr(0xFF4F, 0);
  eq(b.rd(0x8000), 0xFF, 'trocar o banco da VRAM nao libera');
  eq(gb.read(0x8000), 0x12, 'read() mostra o conteudo mesmo no modo 3');
  while (gb.ppu.mode !== 0) b.tick();
  eq(b.rd(0x8000), 0x12, 'VRAM livre no HBlank');
  while (gb.ppu.mode !== 3) b.tick();
  b.wr(0xFF40, 0x11);
  eq(b.rd(0x8000), 0x12, 'desligar o LCD libera a VRAM');
}

// ---------- APU contra a especificacao do hardware ----------
{
  const gb = machine();
  const b = gb.bus;
  const RATE = 48000;
  const second = (dots = 4194304) => { // avanca o tempo e devolve o canal esquerdo
    const out = [];
    for (let t = 0; t < dots; t += 4096) {
      b.cycles += Math.min(4096, dots - t);
      gb.apu.run(b.cycles);
      const s = gb.readAudio();
      for (let i = 0; i < s.length; i += 2) out.push(s[i]);
    }
    return out;
  };
  const hz = (x) => { let n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] <= 0 && x[i] > 0) n++; return n / (x.length / RATE); };
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const w = (r, v) => b.wr(0xFF00 + r, v);
  const reset = () => { w(0x26, 0); w(0x26, 0x80); w(0x24, 0x77); w(0x25, 0xFF); second(400000); };
  b.ie = 0;
  reset(); w(0x16, 0x80); w(0x17, 0xF0); w(0x18, 0x00); w(0x19, 0x87); // pulso 2, 512 Hz
  ok(Math.abs(hz(second()) - 512) < 3, 'frequencia do pulso');
  reset(); w(0x1A, 0x80); for (let i = 0; i < 16; i++) w(0x30 + i, i < 8 ? 0xFF : 0); w(0x1C, 0x20); w(0x1D, 0x00); w(0x1E, 0x87); // onda, 256 Hz
  ok(Math.abs(hz(second()) - 256) < 3, 'frequencia do canal de onda');
  reset(); w(0x16, 0x80); w(0x17, 0xF1); w(0x18, 0x00); w(0x19, 0x87); // envelope: -1 a cada 1/64 s
  second(4194304 / 8);
  eq(gb.apu.ch[1].vol, 7, 'envelope apos 1/8 s');
  second(4194304 / 8);
  eq(gb.apu.ch[1].vol, 0, 'envelope apos 1/4 s');
  reset(); w(0x16, 0x80 | 32); w(0x17, 0xF0); w(0x19, 0xC7); // length 32/256 s
  second(4194304 * 0.11);
  ok(gb.read(0xFF26) & 2, 'canal ainda ligado antes do fim do length');
  second(4194304 * 0.03);
  ok(!(gb.read(0xFF26) & 2), 'length desliga o canal');
  reset(); w(0x10, 0x11); w(0x12, 0xF0); w(0x13, 0x00); w(0x14, 0x84); // sweep para cima ate estourar
  second(4194304 / 4);
  ok(!(gb.read(0xFF26) & 1), 'sweep desliga o canal ao estourar');
  reset(); w(0x21, 0xF0); w(0x22, 0x33); w(0x23, 0x80);
  ok(rms(second(400000)) > 0.05, 'ruido audivel');
  w(0x25, 0x00); second(400000);
  ok(rms(second(400000)) < 0.001, 'NR51 silencia');
  w(0x26, 0); eq(gb.read(0xFF26), 0x70, 'APU desligada');
  eq(gb.read(0xFF24), 0, 'registradores zerados');
}

// ---------- com a ROM do jogo: determinismo, savestate, hooks, audio ----------
const romPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'rom', 'cardhero.gbc');
if (existsSync(romPath)) {
  const rom = new Uint8Array(readFileSync(romPath));
  const gb = new GameBoy(rom, { sampleRate: 48000, now: () => 1700000000000 });
  const hash = (g) => {
    let h = 0x811C9DC5;
    for (const arr of [g.frameBuffer, g.bus.wram, g.ppu.vram, g.bus.hram, g.ppu.oam]) {
      for (let i = 0; i < arr.length; i++) h = Math.imul(h ^ arr[i], 16777619);
    }
    return h >>> 0;
  };
  let hooks = 0;
  let badBank = 0;
  const remove = gb.addExecHook(0, 0x05B8, (r) => { hooks++; if (r.pc !== 0x05B8) badBank++; });
  let tick = 0;
  gb.addExecHook(0x70, 0x4003, () => { tick++; }); // tick do motor de som (banco $70)
  gb.addExecHook(0x6F, 0x4003, () => { badBank++; });
  const script = (g, from, to) => {
    let samples = 0;
    let peak = 0;
    for (let i = from; i < to; i++) {
      g.setButtons(i % 30 < 3 ? 1 : 0);
      g.runFrame();
      const a = g.readAudio();
      samples += a.length / 2;
      for (let k = 0; k < a.length; k++) peak = Math.max(peak, Math.abs(a[k]));
    }
    return { samples, peak };
  };
  const a = script(gb, 0, 1500);
  ok(hooks > 100 && tick > 100 && badBank === 0, `hooks de execucao (${hooks}, ${tick}, ${badBank})`);
  remove();
  const before = hooks;
  const state = structuredClone(gb.saveState());
  const r1 = script(gb, 1500, 2500);
  eq(hooks, before, 'hook removido');
  const h1 = hash(gb);
  gb.loadState(state);
  script(gb, 1500, 2500);
  eq(hash(gb), h1, 'savestate reproduz a execucao');
  const g2 = new GameBoy(rom, { sampleRate: 48000, now: () => 1700000000000 });
  g2.loadState(state);
  script(g2, 1500, 2500);
  eq(hash(g2), h1, 'savestate em outra instancia');
  const perFrame = a.samples / 1500;
  ok(Math.abs(perFrame - 48000 * 70224 / 4194304) < 1, `amostras por quadro (${perFrame.toFixed(1)})`);
  ok(r1.peak > 0.05 && r1.peak <= 1.2, `audio audivel (pico ${r1.peak.toFixed(2)})`);
  const v = gb.getVideoState();
  ok(v.vram0.length === 0x2000 && v.vram1.length === 0x2000 && v.oam.length === 160 && v.bgPal.length === 64 && v.objPal.length === 64 && typeof v.lcdc === 'number', 'getVideoState');
}

console.log(`${checks - failures}/${checks} verificacoes passaram`);
process.exit(failures ? 1 : 0);

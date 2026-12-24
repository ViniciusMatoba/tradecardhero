// Sanidade do audio (nao compara com referencia; para isso ha core_audio.mjs): sem NaN, dentro de [-1, 1],
// numero de amostras igual a tempo emulado x taxa, sem laco sem fim com registradores aleatorios.
// Uso: node web/tests/core_audiosan.mjs

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';
import { stressRom } from './core_stressrom.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLOCK = 4194304;
let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; if (failures <= 20) console.log('FALHA:', msg); }
}

function meter() {
  const m = { frames: 0, peak: 0, bad: 0, sum: 0, clip: 0 };
  m.add = (a) => {
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (!Number.isFinite(v)) { m.bad++; continue; }
      const x = Math.abs(v);
      if (x > m.peak) m.peak = x;
      if (x > 1) m.clip++;
      m.sum += v;
    }
    m.frames += a.length / 2;
  };
  return m;
}

/** dots emulados numa chamada de runFrame (considera o rebase dos relogios) */
function frameDots(gb) {
  const t = gb.bus.cycles;
  gb.runFrame();
  const d = gb.bus.cycles - t;
  return d < 0 ? d + 2 ** 28 : d;
}

let s = 7;
const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16;

const RATES = [8000, 22050, 32000, 44100, 48000, 96000, 192000];
const blank = new Uint8Array(0x8000);

// ---------- registradores aleatorios ----------
for (const rate of RATES) {
  const gb = new GameBoy(blank, { sampleRate: rate });
  const b = gb.bus;
  const m = meter();
  const t0 = b.cycles;
  for (let i = 0; i < 60000; i++) {
    let reg = 0x10 + (rnd() % 0x30);
    let v = rnd() & 0xFF;
    if (reg === 0x26) v = rnd() % 16 ? 0x80 : 0; // quase sempre ligado
    if (rnd() % 4 === 0) { reg = [0x14, 0x19, 0x1E, 0x23][rnd() % 4]; v |= 0x80; } // muitos disparos
    b.wr(0xFF00 + reg, v);
    if (rnd() % 8 === 0) b.rd(0xFF00 + 0x10 + (rnd() % 0x30));
    b.cycles += (rnd() % 3000) * 4;
    b.runEvents();
    gb.apu.run(b.cycles);
    m.add(gb.readAudio());
  }
  const want = (b.cycles - t0) * rate / CLOCK;
  ok(!m.bad && m.peak <= 1, `aleatorio ${rate} Hz: NaN ${m.bad}, pico ${m.peak}`);
  ok(Math.abs(m.frames - want) < 3, `aleatorio ${rate} Hz: ${m.frames} amostras, esperado ${want.toFixed(0)}`);
}

// ---------- tudo no maximo ----------
for (const rate of [44100, 48000]) {
  const gb = new GameBoy(blank, { sampleRate: rate });
  const b = gb.bus;
  const m = meter();
  const w = (r, v) => b.wr(0xFF00 + r, v);
  w(0x26, 0x80); w(0x24, 0x77); w(0x25, 0xFF);
  for (let i = 0; i < 16; i++) w(0x30 + i, 0xFF);
  for (let k = 0; k < 200; k++) { // 4 canais, volume maximo, ligando e desligando para forcar o passa-altas
    w(0x25, k & 1 ? 0 : 0xFF);
    w(0x12, 0xF0); w(0x13, 0); w(0x14, 0x80 | (k % 8));
    w(0x17, 0xF0); w(0x18, 0); w(0x19, 0x80 | (k % 8));
    w(0x1A, 0x80); w(0x1C, 0x20); w(0x1D, 0); w(0x1E, 0x80 | (k % 8));
    w(0x21, 0xF0); w(0x22, 0x50); w(0x23, 0x80);
    b.cycles += 100000; b.runEvents(); gb.apu.run(b.cycles);
    m.add(gb.readAudio());
  }
  ok(!m.bad && m.peak > 0.7 && m.peak <= 1, `maximo ${rate} Hz: pico ${m.peak.toFixed(3)}`);
  console.log(`4 canais no volume maximo (${rate} Hz): pico ${m.peak.toFixed(3)}`);
  w(0x26, 0);
  for (let k = 0; k < 20; k++) { b.cycles += 100000; b.runEvents(); gb.apu.run(b.cycles); gb.readAudio(); }
  b.cycles += 10000; gb.apu.run(b.cycles);
  ok(gb.readAudio().every((v) => Math.abs(v) < 1e-3), 'silencio depois de desligar (sem nivel continuo)');
}

// ---------- ninguem le o audio por muito tempo ----------
{
  const gb = new GameBoy(stressRom(), { sampleRate: 192000 });
  for (let i = 0; i < 300; i++) gb.runFrame();
  const a = gb.readAudio();
  ok(a.length <= 2 * 16384 && a.every(Number.isFinite), `buffer limitado (${a.length})`);
  ok(gb.readAudio().length === 0, 'segunda leitura vazia');
}

// ---------- quadro a quadro: taxa certa (inclui velocidade dupla e LCD desligado) ----------
function run(name, rom, frames, rate, input) {
  const gb = new GameBoy(rom, { sampleRate: rate, now: () => 1700000000000 });
  const m = meter();
  let dots = 0;
  let longest = 0;
  for (let i = 0; i < frames; i++) {
    gb.setButtons(input(i));
    dots += frameDots(gb);
    const a = gb.readAudio();
    longest = Math.max(longest, a.length / 2);
    m.add(a);
  }
  const want = dots * rate / CLOCK;
  ok(!m.bad && m.peak <= 1, `${name}: NaN ${m.bad}, pico ${m.peak}`);
  ok(Math.abs(m.frames - want) < 3, `${name}: ${m.frames} amostras, esperado ${want.toFixed(0)}`);
  console.log(`${name} (${rate} Hz): ${(dots / CLOCK).toFixed(0)} s, ${(m.frames / (dots / CLOCK)).toFixed(2)} amostras/s, pico ${m.peak.toFixed(3)}, `
    + `media ${(m.sum / (2 * m.frames)).toExponential(1)}, maior bloco ${longest}`);
}
run('ROM sintetica', stressRom(), 6000, 48000, () => 0);
const romPath = join(ROOT, 'rom', 'cardhero.gbc');
if (existsSync(romPath)) {
  const rom = new Uint8Array(readFileSync(romPath));
  const input = (i) => (i % 14 < 3 ? (i % 280 < 14 ? 8 : 1) : 0);
  run('jogo', rom, 40000, 48000, input); // atravessa varias vezes o rebase (64 s)
  run('jogo', rom, 10000, 44100, input);
}

console.log(`${checks - failures}/${checks} verificacoes passaram`);
process.exit(failures ? 1 : 0);

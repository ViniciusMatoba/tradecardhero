// Desempenho do nucleo (ms por quadro emulado, com audio e hooks como na aplicacao).
// Uso: node web/tests/core_bench.mjs [quadros]
//      node --jitless web/tests/core_bench.mjs 600   (pior caso: sem compilador JIT)
// A segunda parte simula a velocidade 4x continuando o save ao lado da ROM (se houver; so leitura), com batalhas.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const gb = new GameBoy(new Uint8Array(readFileSync(join(root, 'rom', 'cardhero.gbc'))), { sampleRate: 48000 });
let hooks = 0;
for (const a of [0x12ab, 0x1216, 0x12b7]) gb.addExecHook(0, a, () => { hooks++; }); // os mesmos do tradutor

const total = Number(process.argv[2] || 20000);
const times = new Float64Array(total);
let samples = 0;
let seed = 12345;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
let mask = 0;
for (let i = 0; i < total; i++) {
  if (i % 12 === 0) mask = [0, 1, 1, 1, 2, 16, 32, 64, 128, 8][rnd() % 10];
  gb.setButtons(i % 12 < 4 ? mask : 0);
  const t = performance.now();
  gb.runFrame();
  samples += gb.readAudio().length;
  gb.getVideoState();
  times[i] = performance.now() - t;
}
const sorted = times.slice().sort();
const pct = (p) => sorted[Math.min(total - 1, Math.floor(total * p))].toFixed(3);
const mean = times.reduce((a, b) => a + b, 0) / total;
console.log(`${total} quadros (${(total / 59.7275).toFixed(0)} s de jogo), estado $C0B1=${gb.read(0xC0B1).toString(16)}, hooks ${hooks}, ${samples / 2} amostras`);
console.log(`ms/quadro: media ${mean.toFixed(3)}  p50 ${pct(0.5)}  p95 ${pct(0.95)}  p99 ${pct(0.99)}  max ${pct(1)}`);
console.log(`velocidade: ${(16.7427 / mean).toFixed(0)}x o tempo real`);

// custo do save/estado (usados pelo save automatico)
let t = performance.now();
for (let i = 0; i < 200; i++) gb.saveRam();
console.log(`saveRam: ${((performance.now() - t) / 200).toFixed(3)} ms`);
t = performance.now();
for (let i = 0; i < 200; i++) gb.saveState();
console.log(`saveState: ${((performance.now() - t) / 200).toFixed(3)} ms`);

// ---------- velocidade 4x: o que a interface faz a cada tick de 16,7 ms (sem desenhar) ----------
{
  const rom = new Uint8Array(readFileSync(join(root, 'rom', 'cardhero.gbc')));
  const ramPath = join(root, 'rom', 'cardhero.gbc.ram');
  const g = new GameBoy(rom, { sampleRate: 48000 });
  if (existsSync(ramPath)) g.loadRam(new Uint8Array(readFileSync(ramPath)));
  const speed = 4;
  const ticks = Math.ceil(total / speed);
  const cost = new Float64Array(ticks);
  const states = new Map();
  let frame = 0;
  let out = 0;
  for (let t = 0; t < ticks; t++) {
    const start = performance.now();
    const chunks = [];
    for (let k = 0; k < speed; k++, frame++) {
      if (frame % 12 === 0) mask = [0, 1, 1, 1, 2, 16, 32, 64, 128, 8][rnd() % 10];
      g.setButtons(frame % 12 < 4 ? mask : 0);
      g.runFrame();
      chunks.push(g.readAudio().slice());
    }
    // decimacao do audio como em web/ui/emulator.js (mixDown) e copia do save que o auto-save faz
    const frames = chunks.reduce((n, c) => n + (c.length >> 1), 0);
    const mix = new Float32Array(Math.floor(frames / speed) * 2);
    for (let i = 0, c = 0, first = 0; i < mix.length / 2; i++) {
      const src = i * speed;
      while (src >= first + (chunks[c].length >> 1)) first += chunks[c++].length >> 1;
      mix[i * 2] = chunks[c][(src - first) * 2];
      mix[i * 2 + 1] = chunks[c][(src - first) * 2 + 1];
    }
    if (t % 120 === 0) g.saveRam();
    g.getVideoState();
    cost[t] = performance.now() - start;
    out += mix.length / 2;
    const s = g.read(0xC0B1).toString(16);
    states.set(s, (states.get(s) || 0) + speed);
  }
  const sortedCost = cost.slice().sort();
  const at = (p) => sortedCost[Math.min(ticks - 1, Math.floor(ticks * p))];
  const meanCost = cost.reduce((a, b) => a + b, 0) / ticks;
  console.log(`
4x: ${ticks} ticks de 4 quadros, estados $C0B1 (quadros): ${[...states].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`ms por tick: media ${meanCost.toFixed(3)}  p99 ${at(0.99).toFixed(3)}  max ${at(1).toFixed(3)}  (orcamento 16,7)`);
  console.log(`usa ${(100 * meanCost / 16.7427).toFixed(1)}% do tick; audio entregue ${(out / ticks).toFixed(0)} amostras por tick (tempo real: ${(48000 * 16.7427 / 1000).toFixed(0)})`);
}

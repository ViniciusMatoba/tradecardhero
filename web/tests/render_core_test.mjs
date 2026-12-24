// Integração com o núcleo do agente A (web/core/gbc.js): roda a ROM local, compõe cada quadro a partir do
// videoState e compara com o frameBuffer do núcleo.
//   node web/tests/render_core_test.mjs [rom] [quadros=6000]
import { readFileSync } from 'node:fs';
import { GameBoy } from '../core/gbc.js';
import { Compositor } from '../render/compose.js';

const rom = process.argv[2] || new URL('../../rom/cardhero.gbc', import.meta.url);
const frames = Number(process.argv[3] || 6000);
const gb = new GameBoy(new Uint8Array(readFileSync(rom)));
const comp = new Compositor();
const fb = () => new Uint32Array(gb.frameBuffer.buffer, gb.frameBuffer.byteOffset, 160 * 144);

const tally = () => ({ exact: 0, lines: 0, worst: 0 });
const perLine = tally(), global = tally();
let total = 0, time = 0, scanline = 0;
const live = new Compositor(); // como o renderizador usa: todos os quadros, com frameBuffer
let replaced = 0, replacedFrames = 0;
for (let f = 0; f < frames; f++) {
  gb.setButtons(f % 90 >= 30 && f % 90 < 36 ? 8 : f % 90 >= 60 && f % 90 < 66 ? 1 : 0);
  gb.runFrame();
  live.compose({ ...gb.getVideoState(), frameBuffer: gb.frameBuffer });
  replaced += live.fallbackLines;
  if (live.fallbackLines) replacedFrames++;
  if (f % 7) continue;
  total++;
  const vs = gb.getVideoState();
  const regs = vs.lineRegs;
  if (regs && vs.lcdc & 0x80) {
    for (let y = 1; y < 144; y++) if ([0, 1, 2, 3, 4].some((i) => regs[y * 5 + i] !== regs[i])) { scanline++; break; }
  }
  for (const [t, state] of [[perLine, vs], [global, { ...vs, lineRegs: null }]]) {
    const start = performance.now();
    comp.compose(state);
    time += performance.now() - start;
    const a = comp.pixels, b = fb();
    let lines = 0;
    for (let y = 0; y < 144; y++) {
      for (let x = 0; x < 160; x++) {
        if ((a[y * 160 + x] ^ b[y * 160 + x]) & 0xf8f8f8) { lines++; break; }
      }
    }
    if (!lines) t.exact++;
    t.lines += lines;
    t.worst = Math.max(t.worst, lines);
  }
}
console.log(`${total} quadros (${scanline} com registradores mudando no meio do quadro)`);
for (const [name, t] of [['com lineRegs', perLine], ['sem lineRegs', global]]) {
  console.log(`  ${name}: ${t.exact} idênticos ao frameBuffer; linhas divergentes no total ${t.lines}, `
    + `pior quadro ${t.worst}`);
}
console.log(`  uso ao vivo (frameBuffer junto): ${replaced} linhas trocadas em ${replacedFrames} de ${frames} quadros`);
console.log(`composição: ${(time / total / 2).toFixed(3)} ms por quadro (Node, este PC)`);

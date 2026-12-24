// Acha a primeira divergencia em relacao ao rastro de tools/core_trace.py.
// Uso: node web/tests/core_trace.mjs <rastro.txt>   (le tambem <rastro.txt>.inputs.json)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';
import { alignWithPyBoy, tickLikePyBoy } from './core_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const inputs = JSON.parse(readFileSync(`${process.argv[2]}.inputs.json`));
const ref = readFileSync(process.argv[2], 'utf8').trim().split('\n');
const gb = new GameBoy(new Uint8Array(readFileSync(join(ROOT, 'rom', 'cardhero.gbc'))), { now: () => 1700000000000 });
alignWithPyBoy(gb);
let reads = 0;
let vb = 0;
let tm = 0;
const lines = [];
const hex = (v) => v.toString(16).padStart(2, '0');
gb.addExecHook(0, 0x05B8, () => {
  gb.setButtons(inputs[reads] ?? 0);
  reads++;
  lines.push(`${reads} ${vb} ${tm} ${hex(gb.read(0xFFCF))}${hex(gb.read(0xFFD0))} ${hex(gb.read(0xC0B1))} ${hex(gb.read(0xFFCA))}`);
});
gb.addExecHook(0, 0x0231, () => { vb++; });
gb.addExecHook(0, 0x0364, () => { tm++; });
while (reads < ref.length) {
  tickLikePyBoy(gb);
}
// Divergencia de logica = RNG, estado ou banco diferentes na mesma leitura.
// Diferencas na contagem de VBlanks sao so fase (um quadro de carregamento a mais ou a menos).
const cols = (l) => l.trim().split(' ');
let first = -1;
let firstVb = -1;
let vbReads = 0;
let maxVb = 0;
for (let i = 0; i < ref.length; i++) {
  const a = cols(lines[i]);
  const b = cols(ref[i]);
  if (a[3] !== b[3] || a[4] !== b[4] || a[5] !== b[5]) { first = i; break; }
  const d = Math.abs(a[1] - b[1]);
  if (d) { vbReads++; if (firstVb < 0) firstVb = i + 1; }
  if (d > maxVb) maxVb = d;
}
console.log(`leituras com VBlank diferente: ${vbReads} (primeira ${firstVb}), maior diferenca ${maxVb}`);
if (first < 0) console.log(`logica identica (RNG, estado, banco) nas ${ref.length} leituras`);
else {
  console.log(`primeira divergencia de logica na leitura ${first + 1} (colunas: leitura vblanks timers rng estado banco)`);
  for (let i = Math.max(0, first - 6); i < Math.min(ref.length, first + 5); i++) console.log(`  meu ${lines[i].padEnd(30)} pyboy ${ref[i].trim()}`);
}

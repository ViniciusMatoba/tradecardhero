// Teste diferencial da CPU contra o PyBoy (ROM gerada por tools/core_cputest.py).
// Uso: node web/tests/core_cpudiff.mjs [pasta_tmp]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = process.argv[2] || join(tmpdir(), 'cardhero-core', 'cpu');
console.log(execFileSync('python', [join(ROOT, 'tools', 'core_cputest.py'), dir],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());

const gb = new GameBoy(new Uint8Array(readFileSync(join(dir, 'cputest.gbc'))), { now: () => 0 });
let frames = 0;
while (gb.read(0xC000) !== 0x5A && frames++ < 2000) gb.runFrame();
const ref = readFileSync(join(dir, 'pyboy.bin'));
const names = readFileSync(join(dir, 'names.txt'), 'utf8').split('\n');
const mine = gb.cart.sram;
const bad = new Map();
let n = 0;
let empty = 0; // registros nao escritos indicariam layout errado
for (let i = 0; i < names.length; i++) {
  const [o, name] = names[i].split(':');
  const off = Number(o);
  if (ref.subarray(off, off + 12).every((v) => v === 0)) empty++;
  n++;
  const a = Buffer.from(mine.subarray(off, off + 12)).toString('hex');
  const b = ref.subarray(off, off + 12).toString('hex');
  if (a !== b) bad.set(name, `meu ${a} pyboy ${b}`);
}
console.log(`${n} testes, ${bad.size} opcodes com diferenca (registro: L H E D C B F A SPlo SPhi mem mem+1)`);
for (const [k, v] of [...bad].slice(0, 30)) console.log(' ', k, v);
if (empty) console.log(`ATENCAO: ${empty} registros vazios`);
process.exit(bad.size || empty ? 1 : 0);

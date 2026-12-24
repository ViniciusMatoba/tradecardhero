// node web/tests/render_verify_test.mjs   (antes: python tools/render_verify.py)
import { readFileSync } from 'node:fs';
import { Compositor } from '../render/compose.js';
import { parseFixture, diffCount } from './render_fixture.js';

const dir = new URL('../../out/render/verify/', import.meta.url);
const names = JSON.parse(readFileSync(new URL('index.json', dir)));
const comp = new Compositor();
let exact = 0, near = 0;
const rest = [];
for (const name of names) {
  const n = Math.min(...['a', 'd'].map((t) => {
    const f = parseFixture(readFileSync(new URL(`${name}_${t}.bin`, dir)));
    comp.compose(f);
    return diffCount(comp.bytes, f.real);
  }));
  if (n === 0) exact++;
  else {
    if (n <= 230) near++;
    rest.push(`${name}:${n}`);
  }
}
console.log(`${exact}/${names.length} quadros idênticos; ${near} com até 1% de diferença; ${rest.length - near} acima`);
if (rest.length) console.log('  ' + rest.join(' '));

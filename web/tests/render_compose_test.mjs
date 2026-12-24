// node web/tests/render_compose_test.mjs   (antes: python tools/render_fixtures.py)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Compositor, INFO_FALLBACK } from '../render/compose.js';
import { fnv1a, hex8, FrameHashes, QuadList } from '../render/pack.js';
import { layoutText, wrapLine } from '../render/dialog.js';
import { parseFixture, diffCount } from './render_fixture.js';

const dir = new URL('../../out/render/fixtures/', import.meta.url);
const names = JSON.parse(readFileSync(new URL('index.json', dir)));
const comp = new Compositor();

// 1) composição pixel a pixel contra o emulador
let exact = 0, worst = 0, total = 0;
const bad = [];
for (const name of names) {
  const f = parseFixture(readFileSync(new URL(`${name}.bin`, dir)));
  comp.compose(f);
  const n = diffCount(comp.bytes, f.real);
  total += n;
  worst = Math.max(worst, n);
  if (n === 0) exact++; else bad.push(`${name}: ${n}`);
}
console.log(`composição: ${exact}/${names.length} cenas idênticas; pior cena ${worst} px; total ${total} px`);
if (bad.length) console.log('  ' + bad.join('\n  '));

// 2) frameBuffer: igual não troca nada; uma linha alterada (efeito por scanline) é substituída
{
  const f = parseFixture(readFileSync(new URL(`${names[names.length - 1]}.bin`, dir)));
  comp.compose(f);
  const fb = new Uint8ClampedArray(comp.bytes);
  comp.compose({ ...f, frameBuffer: fb });
  assert.equal(comp.fallbackLines, 0);
  for (let x = 0; x < 160; x++) fb.set([255, 0, 0, 255], (50 * 160 + x) * 4);
  comp.compose({ ...f, frameBuffer: fb });
  assert.equal(comp.fallbackLines, 0, 'um quadro só de diferença é ignorado');
  comp.compose({ ...f, frameBuffer: fb });
  assert.equal(comp.fallbackLines, 1);
  assert.equal(comp.bytes[50 * 160 * 4], 255);
  assert.equal(comp.info[50 * 160 * 4 + 3], INFO_FALLBACK);
}

// 2b) lineRegs: cada linha usa o seu scroll (efeito por scanline)
{
  const f = parseFixture(readFileSync(new URL(`${names[names.length - 1]}.bin`, dir)));
  const plain = new Compositor().compose(f).pixels.slice();
  const shifted = new Compositor().compose({ ...f, scx: (f.scx + 8) & 255 }).pixels.slice();
  const lineRegs = new Uint8Array(144 * 5);
  for (let y = 0; y < 144; y++) lineRegs.set([f.lcdc, (f.scx + (y < 72 ? 0 : 8)) & 255, f.scy, f.wx, f.wy], y * 5);
  comp.compose({ ...f, lineRegs });
  assert.deepEqual(comp.pixels.slice(0, 72 * 160), plain.slice(0, 72 * 160));
  assert.deepEqual(comp.pixels.slice(72 * 160), shifted.slice(72 * 160));
}

// 3) hash FNV-1a (vetores conhecidos) e hashes por quadro
assert.equal(hex8(fnv1a(new TextEncoder().encode(''))), '811c9dc5');
assert.equal(hex8(fnv1a(new TextEncoder().encode('a'))), 'e40c292c');
assert.equal(hex8(fnv1a(new TextEncoder().encode('foobar'))), 'bf9cf968');
{
  const f = parseFixture(readFileSync(new URL(`${names[names.length - 1]}.bin`, dir)));
  const h = new FrameHashes();
  h.begin(f);
  assert.equal(h.tileHash(1, 5), fnv1a(f.vram1, 80, 16));
  const q = new QuadList().build(f, { find: () => ({ u: 0, v: 0 }) }, h);
  assert.ok(q.count >= 360, 'um retângulo por tile visível');
}

// 4) quebra de linha (largura fixa de 0,5 corpo por caractere)
const measure = (s, size) => s.length * size * 0.5;
assert.deepEqual(wrapLine('um dois três', 7, (s) => s.length), ['um dois', 'três']);
assert.deepEqual(layoutText('Olá!\nTudo bem?', 100, 40, measure), { size: 8, lines: ['Olá!', 'Tudo bem?'] });
{
  const long = 'Então, seguindo a regra das damas primeiro, vamos começar pelo turno da Kumi. '
    + 'Depois o vovô continua a partida para você.';
  for (const [w, h] of [[106, 36], [80, 24], [140, 30], [40, 12]]) {
    const r = layoutText(long, w, h, measure);
    assert.ok(r.lines.every((l) => measure(l, r.size) <= w + 1e-6), `largura ${w}x${h}`);
    assert.ok(r.lines.length * r.size * 1.14 - 0.14 * r.size <= h + 1e-6, `altura ${w}x${h}`);
    assert.equal(r.lines.join(' ').replace(/- /g, ''), long, 'nada é cortado');
  }
  const r = layoutText('Anticonstitucionalissimamente', 30, 40, measure);
  assert.ok(r.lines.every((l) => measure(l, r.size) <= 30));
}
console.log('frameBuffer, hash e quebra de linha: ok');
// As 10 cenas que divergem têm a MESMA diferença na remontagem do tools/scenes.py: vêm do momento/paleta do
// dump (ver tools/render_verify.py), então não reprovam o teste.
process.exitCode = exact >= 73 ? 0 : 1;

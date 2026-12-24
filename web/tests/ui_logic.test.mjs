// Testes das partes puras da interface. Rodar: node --test web/tests/ui_*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRom, fnv1a, headerChecksumOk } from '../ui/rom.js';
import { BTN, dpadMask, abMask, cleanMask } from '../ui/touch-math.js';
import { computeLayout } from '../ui/layout.js';
import { FRAME_MS, stepsFor, mixDown } from '../ui/emulator.js';
import { sanitize, DEFAULTS, DEFAULT_KEYS } from '../ui/settings.js';
import { RingPlayer } from '../ui/audio-worklet.js';
import { GameBoy } from '../ui/mockcore.js';

function fakeRom(title = 'CARD HERO', size = 0x8000) {
  const rom = new Uint8Array(size);
  [...title].forEach((c, i) => { rom[0x134 + i] = c.charCodeAt(0); });
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - rom[i] - 1) & 0xff;
  rom[0x14d] = x;
  return rom;
}

test('valida a ROM pelo título do cabeçalho', () => {
  assert.equal(validateRom(fakeRom()).ok, true);
  assert.equal(validateRom(fakeRom()).warning, undefined);
  assert.match(validateRom(fakeRom('POKEMON')).error, /POKEMON/);
  assert.match(validateRom(new Uint8Array([0x50, 0x4b, 3, 4])).error, /zip/);
  assert.equal(validateRom(new Uint8Array(100)).ok, false);
  const cut = fakeRom();
  cut[0x148] = 6; // diz ter 2 MB
  assert.match(validateRom(cut).error, /incompleta/);
  const patched = fakeRom();
  patched[0x14d] ^= 1;
  assert.equal(headerChecksumOk(patched), false);
  assert.ok(validateRom(patched).warning);
  assert.equal(fnv1a(new TextEncoder().encode('a')), 'e40c292c');
});

test('direcional: cardeais, diagonais e zona morta', () => {
  assert.equal(dpadMask(0, 0, 70), 0);
  assert.equal(dpadMask(60, 0, 70), BTN.right);
  assert.equal(dpadMask(-60, 5, 70), BTN.left);
  assert.equal(dpadMask(5, -60, 70), BTN.up);
  assert.equal(dpadMask(-5, 60, 70), BTN.down);
  assert.equal(dpadMask(40, 40, 70), BTN.right | BTN.down);
  assert.equal(dpadMask(-40, -40, 70), BTN.left | BTN.up);
  assert.equal(dpadMask(300, 0, 70), BTN.right, 'vale mesmo com o dedo fora do direcional');
});

test('A/B: toque, meio e fora', () => {
  const a = { x: 100, y: 0, r: 30 };
  const b = { x: 20, y: 40, r: 30 };
  assert.equal(abMask(100, 0, a, b), BTN.a);
  assert.equal(abMask(20, 40, a, b), BTN.b);
  assert.equal(abMask(60, 20, a, b), BTN.a | BTN.b);
  assert.equal(abMask(400, 400, a, b), 0);
  assert.equal(cleanMask(BTN.up | BTN.down | BTN.a), BTN.a);
  assert.equal(cleanMask(BTN.left | BTN.right), 0);
});

test('layout cabe em celulares, tablets e computador mantendo 10:9', () => {
  const sizes = [
    [320, 568, true], [360, 740, true], [375, 667, true], [375, 812, true], [430, 932, true],
    [568, 320, true], [667, 375, true], [812, 375, true], [932, 430, true],
    [768, 1024, true], [1024, 768, true], [1366, 1024, true],
    [1280, 720, false], [1920, 1080, false], [400, 800, false],
  ];
  for (const [width, height, touch] of sizes) {
    for (const integer of [false, true]) {
      for (const padScale of [0.7, 1, 1.3]) {
        const l = computeLayout({ width, height, touch, integer, dpr: 2, padScale });
        const tag = `${width}x${height} touch=${touch} int=${integer} pad=${padScale}`;
        assert.ok(l.screenW <= width && l.screenH <= height, `tela cabe: ${tag}`);
        assert.ok(Math.abs(l.screenH / l.screenW - 0.9) < 1e-9, `proporção: ${tag}`);
        if (!touch) continue;
        if (l.layout === 'landscape') {
          const column = (width - l.screenW - 8) / 2;
          assert.ok(l.dpad <= column, `direcional na coluna: ${tag}`);
          assert.ok(l.btn * 2.3 <= column + 4, `A/B na coluna: ${tag} (${l.btn * 2.3} > ${column})`);
        } else {
          assert.ok(l.dpad + l.btn * 2.3 <= width, `controles lado a lado: ${tag}`);
          assert.ok(48 + l.screenH + 8 + l.dpad + 50 <= height + 1, `altura em retrato: ${tag}`);
        }
      }
    }
  }
  // em retrato: controles com 40% da altura; com `fill` a imagem cresce até ocupar o resto
  const normal = computeLayout({ width: 375, height: 812, touch: true });
  const cheio = computeLayout({ width: 375, height: 812, touch: true, fill: true });
  assert.equal(cheio.padH, Math.round(812 * 0.4));
  assert.equal(cheio.screenW, normal.screenW);
  assert.ok(cheio.screenH > normal.screenH * 1.25 && cheio.screenH <= normal.screenH * 1.35);
  assert.ok(48 + cheio.screenH + 8 + cheio.padH <= 812 + 1);
  assert.equal(computeLayout({ width: 812, height: 375, touch: true, fill: true }).screenH,
    computeLayout({ width: 812, height: 375, touch: true }).screenH, 'deitado não estica');
  assert.equal(computeLayout({ width: 1280, height: 800, touch: false }).panels, true);
  assert.equal(computeLayout({ width: 900, height: 800, touch: false }).panels, false);
});

test('passo fixo: taxa média igual à do Game Boy em monitores de 60, 90, 120 e 144 Hz', () => {
  for (const hz of [60, 75, 90, 120, 144]) {
    let acc = 0;
    let frames = 0;
    const seconds = 60;
    for (let i = 0; i < hz * seconds; i++) {
      const r = stepsFor(acc + 1000 / hz, 4);
      acc = r.acc;
      frames += r.frames;
    }
    assert.ok(Math.abs(frames - (seconds * 1000) / FRAME_MS) <= 1, `${hz} Hz: ${frames}`);
  }
  assert.deepEqual(stepsFor(1000, 4), { frames: 4, acc: 0 }, 'não acumula atraso sem fim');
});

test('áudio acelerado é decimado', () => {
  const chunks = [new Float32Array([1, -1, 2, -2, 3, -3]), new Float32Array([4, -4, 5, -5, 6, -6])];
  assert.deepEqual([...mixDown(chunks, 1)], [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]);
  assert.deepEqual([...mixDown(chunks, 2)], [1, -1, 3, -3, 5, -5]);
  assert.equal(mixDown(chunks, 1.5).length, 8);
});

test('fila de áudio: espera encher, toca, sobrevive a falta e a excesso', () => {
  const ring = new RingPlayer(8, 64);
  const left = new Float32Array(4);
  const right = new Float32Array(4);
  const tone = (n, v) => new Float32Array(n * 2).fill(v);
  ring.push(tone(4, 0.5));
  ring.pull(left, right);
  assert.deepEqual([...left], [0, 0, 0, 0], 'abaixo do alvo: silêncio');
  ring.push(tone(8, 0.5));
  ring.pull(left, right);
  assert.ok(left.every((v) => v === 0.5));
  for (let i = 0; i < 10; i++) ring.pull(left, right);
  assert.ok(Math.abs(left[3]) < 0.5, 'sem dados o som decai');
  ring.push(tone(200, 0.25));
  assert.ok(ring.fill <= 32, `latência limitada (${ring.fill})`);
  ring.clear();
  assert.equal(ring.fill, 0);
});

test('preferências inválidas voltam ao padrão', () => {
  const s = sanitize({ filter: 'xyz', volume: 500, translation: 'não', keys: { a: ['KeyQ'], b: 3 } });
  assert.equal(s.filter, DEFAULTS.filter);
  assert.equal(s.volume, 100);
  assert.equal(s.translation, true);
  assert.deepEqual(s.keys.a, ['KeyQ']);
  assert.deepEqual(s.keys.b, DEFAULT_KEYS.b);
  assert.equal(sanitize(null).speed, 1);
});

test('mockcore segue a API do contrato e salva/restaura estado', () => {
  const gb = new GameBoy(fakeRom(), { sampleRate: 48000 });
  gb.setButtons(BTN.a);
  gb.runFrame();
  assert.equal(gb.frameBuffer.length, 160 * 144 * 4);
  assert.ok(gb.readAudio().length > 1500);
  assert.equal(gb.readAudio().length, 0);
  const v = gb.getVideoState();
  assert.deepEqual([v.vram0.length, v.vram1.length, v.oam.length, v.bgPal.length, v.objPal.length], [0x2000, 0x2000, 160, 64, 64]);
  assert.equal(gb.presses, 1);
  const state = structuredClone(gb.saveState());
  const sram = gb.saveRam();
  gb.setButtons(0); gb.runFrame(); gb.setButtons(BTN.a); gb.runFrame();
  assert.equal(gb.presses, 2);
  gb.loadState(state);
  assert.equal(gb.presses, 1);
  const other = new GameBoy(fakeRom());
  other.loadRam(sram);
  assert.equal(other.presses, 1);
  assert.throws(() => other.loadRam(new Uint8Array(10)));
});

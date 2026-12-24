// Compara o audio com o do PyBoy: envelope (RMS por bloco) e espectro (energia por nota) ao longo da introducao.
// Uso: node web/tests/core_audio.mjs [quadros] [--wav pasta]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';
import { alignWithPyBoy, tickLikePyBoy } from './core_util.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const frames = Number(process.argv[2] || 3000);
const wavAt = process.argv.indexOf('--wav');
const dir = wavAt > 0 ? process.argv[wavAt + 1] : join(tmpdir(), 'cardhero-core', 'audio');
mkdirSync(dir, { recursive: true });
const refPath = join(dir, 'pyboy.f32');
execFileSync('python', [join(root, 'tools', 'core_audio.py'), refPath, String(frames)], { stdio: 'ignore' });
const rb = readFileSync(refPath);
const ref = new Float32Array(rb.buffer, rb.byteOffset, rb.length / 4);

const gb = new GameBoy(new Uint8Array(readFileSync(join(root, 'rom', 'cardhero.gbc'))), { sampleRate: 48000, now: () => 1700000000000 });
alignWithPyBoy(gb);
const parts = [];
let len = 0;
for (let i = 0; i < frames; i++) { tickLikePyBoy(gb); const a = gb.readAudio(); parts.push(a); len += a.length; }
const mine = new Float32Array(len);
let p = 0;
for (const a of parts) { mine.set(a, p); p += a.length; }

const mono = (x) => { const m = new Float32Array(x.length >> 1); for (let i = 0; i < m.length; i++) m[i] = (x[2 * i] + x[2 * i + 1]) / 2; return m; };
const A = mono(mine);
const B = mono(ref);
const BLOCK = 4800; // 100 ms
const notes = [];
for (let n = 36; n <= 107; n++) notes.push(440 * 2 ** ((n - 69) / 12));

function analyse(x, off) {
  let mean = 0;
  for (let i = 0; i < BLOCK; i++) mean += x[off + i];
  mean /= BLOCK;
  let e = 0;
  for (let i = 0; i < BLOCK; i++) e += (x[off + i] - mean) ** 2;
  const spec = notes.map((f) => { // Goertzel com janela de Hann
    const c = 2 * Math.cos((2 * Math.PI * f) / 48000);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < BLOCK; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (BLOCK - 1));
      const s = (x[off + i] - mean) * w + c * s1 - s2;
      s2 = s1;
      s1 = s;
    }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2));
  });
  return { rms: Math.sqrt(e / BLOCK), spec };
}
const corr = (a, b) => {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb || 1);
};

const n = Math.floor(Math.min(A.length, B.length) / BLOCK);
const ea = [];
const eb = [];
const sims = [];
for (let k = 0; k < n; k++) {
  const x = analyse(A, k * BLOCK);
  const y = analyse(B, k * BLOCK);
  ea.push(x.rms);
  eb.push(y.rms);
  if (x.rms > 0.01 && y.rms > 1) sims.push(corr(x.spec, y.spec)); // PyBoy usa amostras inteiras
}
sims.sort((a, b) => a - b);
console.log(`amostras: nucleo ${A.length}, PyBoy ${B.length}; ${n} blocos de 100 ms, ${sims.length} com som`);
// os primeiros 7 s (boot, sem musica) ficam fora: la so ha o canal de onda em frequencia ultrassonica,
// que o PyBoy reproduz com aliasing audivel e o nucleo reduz ao nivel medio
console.log(`correlacao do volume (RMS por bloco, apos 7 s): ${corr(ea.slice(70), eb.slice(70)).toFixed(3)}`);
console.log(`correlacao do espectro por notas: mediana ${sims[sims.length >> 1]?.toFixed(3)}  10% piores <= ${sims[Math.floor(sims.length / 10)]?.toFixed(3)}`);

if (wavAt > 0) {
  const wav = (path, data, gain) => {
    const out = Buffer.alloc(44 + data.length * 2);
    out.write('RIFF', 0); out.writeUInt32LE(36 + data.length * 2, 4); out.write('WAVEfmt ', 8);
    out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(48000, 24);
    out.writeUInt32LE(48000 * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
    out.write('data', 36); out.writeUInt32LE(data.length * 2, 40);
    for (let i = 0; i < data.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(data[i] * gain))), 44 + i * 2);
    writeFileSync(path, out);
  };
  wav(join(dir, 'nucleo.wav'), mine, 32767);
  wav(join(dir, 'pyboy.wav'), ref, 256);
  console.log('wav em', dir);
}

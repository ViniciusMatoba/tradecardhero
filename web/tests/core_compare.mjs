// Compara o nucleo com o PyBoy rodando a mesma sequencia de entradas (sincronizada por leituras de joypad).
// Uso: node web/tests/core_compare.mjs [--reads 6000] [--every 100] [--seed 1] [--dir pasta] [--reuse] [--png]
//      [--ram rom/cardhero.gbc.ram] continua o save nos dois;  [--state s.state] parte de um savestate do PyBoy
// Requer: python + PyBoy. Arquivos temporarios vao para <tmp>/cardhero-core (nunca para o repositorio).

import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { GameBoy } from '../core/gbc.js';
import { alignWithPyBoy, tickLikePyBoy, transplant, FRAME_MS } from './core_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean)
  .map((s) => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const reads = +(args.reads || 6000);
const every = +(args.every || 100);
const seed = +(args.seed || 1);
const tag = `${args.ram ? '_ram' : ''}${args.state ? '_state' : ''}`;
const dir = args.dir || join(tmpdir(), 'cardhero-core', `s${seed}_r${reads}_e${every}${tag}`);

if (!args.reuse || !existsSync(join(dir, 'ref.bin'))) {
  const extra = args.state ? ['--state', args.state] : [];
  if (args.start) extra.push('--start', String(args.start));
  if (args.script) extra.push('--script', args.script);
  if (args.ram) extra.push('--ram', args.ram);
  console.log(execFileSync('python', [join(ROOT, 'tools', 'core_ref.py'), dir,
    '--reads', String(reads), '--every', String(every), '--seed', String(seed), ...extra],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
}
const inputs = JSON.parse(readFileSync(join(dir, 'inputs.json')));
const ref = readFileSync(join(dir, 'ref.bin'));

const REGIONS = [['wram', 0x8000], ['hram', 127], ['vram', 0x4000], ['oam', 160], ['bgpal', 64], ['objpal', 64],
  ['sram', 0x8000]];
const SCREEN = 160 * 144 * 3;
const HEAD = 24;
const REC = HEAD + REGIONS.reduce((s, r) => s + r[1], 0) + SCREEN;

const rom = new Uint8Array(readFileSync(join(ROOT, 'rom', 'cardhero.gbc')));
let emulatedMs = 64 * FRAME_MS;
const gb = new GameBoy(rom, { sampleRate: 48000, now: () => 1700000000000 + emulatedMs });
if (args.ram) gb.loadRam(new Uint8Array(readFileSync(args.ram)).subarray(0, 0x8000));
if (existsSync(join(dir, 'transplant.json'))) transplant(gb, JSON.parse(readFileSync(join(dir, 'transplant.json'))));
else alignWithPyBoy(gb); // o boot ROM do PyBoy define DIV e a posicao da PPU ao entrar no jogo

let count = 0;
// cada leitura recebe exatamente os botoes que a leitura de mesmo numero viu no PyBoy
gb.addExecHook(0, 0x05B8, () => { gb.setButtons(inputs[count] ?? 0); count++; });
const irq = [0, 0, 0]; // entradas nas rotinas de VBlank, STAT e Timer
[0x0231, 0x0320, 0x0364].forEach((a, i) => gb.addExecHook(0, a, () => { irq[i]++; }));
const irqDiff = [0, 0, 0];
const states = new Set();
let stateOkNoSound = 0;
const soundState = (name, i) => name === 'wram' && i >= 0x1F00 && i < 0x1FB0; // $DF00-$DFAF (banco 1)

function png(path, rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type), data]);
    let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    const out = Buffer.alloc(b.length + 8); out.writeUInt32BE(data.length, 0); b.copy(out, 4);
    out.writeUInt32BE((c ^ -1) >>> 0, b.length + 4); return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

function mine() {
  const sram = gb.saveRam().subarray(0, 0x8000);
  return {
    wram: gb.bus.wram, hram: gb.bus.hram.subarray(0, 127), vram: gb.ppu.vram, oam: gb.ppu.oam,
    bgpal: gb.ppu.bgPal, objpal: gb.ppu.objPal, sram,
  };
}

// Bytes que dependem do instante exato das interrupcoes ou do boot ROM e nao indicam erro:
//  - WRAM $C200-$C27F: pilha do jogo (SP inicial $C280); abaixo do SP sobra lixo das interrupcoes;
//  - HRAM $FFFC: resto da pilha do boot ROM do PyBoy.
const ignored = (name, i) => (name === 'wram' && i >= 0x200 && i < 0x280) || (name === 'hram' && i === 0x7C);

function myScreen() {
  const f = gb.frameBuffer;
  const out = new Uint8Array(SCREEN);
  for (let i = 0, j = 0; i < f.length; i += 4) { out[j++] = f[i] & 0xF8; out[j++] = f[i + 1] & 0xF8; out[j++] = f[i + 2] & 0xF8; }
  return out;
}

function screenMatch(a, b) {
  let same = 0;
  for (let i = 0; i < SCREEN; i += 3) if (a[i] === (b[i] & 0xF8) && a[i + 1] === (b[i + 1] & 0xF8) && a[i + 2] === (b[i + 2] & 0xF8)) same++;
  return same / (160 * 144);
}

const n = ref.length / REC;
const totals = Object.fromEntries(REGIONS.map((r) => [r[0], 0]));
const diffAddr = new Map();
let frames = 0;
const history = [];
let perfect = 0;
let good = 0;
let exact = 0;
let sumScreen = 0;
let stateOk = 0;
const worst = [];

for (let k = 0; k < n; k++) {
  const base = k * REC;
  const wantReads = ref.readUInt32LE(base);
  const state = ref[base + 8];
  const target = wantReads;
  while (count < target) {
    tickLikePyBoy(gb);
    emulatedMs += FRAME_MS;
    gb.readAudio();
    frames++;
    if (target - count <= 8) { history.push(myScreen()); if (history.length > 4) history.shift(); }
    if (frames > reads * 8 + 2000) break;
  }
  if (count < target) { console.log(`parou: ${count} leituras, esperado ${wantReads}`); break; }

  let off = base + HEAD;
  for (let i = 0; i < 3; i++) irqDiff[i] = Math.max(irqDiff[i], Math.abs(irq[i] - ref.readUInt32LE(base + 12 + i * 4)));
  states.add(state);
  const m = mine();
  let nDiff = 0;
  let allSame = true;
  let allButSound = true;
  for (const [name, len] of REGIONS) {
    const a = m[name];
    let same = 0;
    for (let i = 0; i < len; i++) {
      if (a[i] === ref[off + i] || ignored(name, i)) same++;
      else {
        const key = `${name}+${i.toString(16)}`;
        diffAddr.set(key, (diffAddr.get(key) || 0) + 1);
        if (!soundState(name, i) && name !== 'hram') allButSound = false;
      }
    }
    totals[name] += same / len;
    if (same !== len) allSame = false;
    nDiff += len - same;
    off += len;
  }
  // com o LCD desligado o PyBoy pinta a tela com a cor 0 do BGP (no hardware fica branca)
  const refScreen = ref[base + 9] & 0x80 ? ref.subarray(off, off + SCREEN) : new Uint8Array(SCREEN).fill(248);
  const mineS = myScreen();
  const sc = screenMatch(mineS, refScreen);
  let best = sc; // tambem aceita ate 3 quadros de diferenca de fase (animacoes)
  for (const h of history) best = Math.max(best, screenMatch(h, refScreen));
  if (best < 1) { // olha quadros a frente sem perturbar a execucao (usa saveState/loadState)
    const st = gb.saveState();
    const c = count;
    const saved = irq.slice();
    for (let f = 0; f < 3 && best < 1; f++) {
      tickLikePyBoy(gb);
      best = Math.max(best, screenMatch(myScreen(), refScreen));
    }
    gb.loadState(st);
    count = c;
    irq.splice(0, 3, ...saved);
  }
  sumScreen += best;
  if (sc === 1) exact++;
  if (best === 1) perfect++;
  if (best >= 0.99) good++;
  if (allSame) stateOk++;
  if (allButSound) stateOkNoSound++;
  if (args.dump && String(args.dump).split(',').includes(String(k))) { // bytes diferentes neste ponto
    let o = base + HEAD;
    const cur = mine();
    for (const [name, len] of REGIONS) {
      const d = [];
      for (let i = 0; i < len; i++) if (cur[name][i] !== ref[o + i] && !ignored(name, i) && !soundState(name, i)) d.push(`${i.toString(16)}:${cur[name][i].toString(16)}/${ref[o + i].toString(16)}`);
      if (d.length) console.log(`#${k} ${name} (meu/pyboy) ${d.length}: ${d.slice(0, 40).join(' ')}`);
      o += len;
    }
  }
  if (args.verbose) {
    console.log(`#${k} reads ${wantReads} estado ${state.toString(16)} tela ${(100 * best).toFixed(1)}% irq ${irq.map((v, i) => v - ref.readUInt32LE(base + 12 + i * 4)).join('/')} rng ${gb.read(0xFFCE)}/${ref[base + HEAD + 0x8000 + 0x4E]} difBytes ${nDiff}`);
  }
  if (best < 0.99) worst.push({ k, sc: best, reads: wantReads, state });
  if (args.png && (best < 0.99 || k % 10 === 0)) {
    mkdirSync(join(dir, 'png'), { recursive: true });
    const both = new Uint8Array(SCREEN * 2);
    for (let y = 0; y < 144; y++) {
      both.set(refScreen.subarray(y * 480, (y + 1) * 480), y * 960);
      both.set(mineS.subarray(y * 480, (y + 1) * 480), y * 960 + 480);
    }
    png(join(dir, 'png', `${String(k).padStart(4, '0')}_s${state.toString(16)}_${(best * 100) | 0}.png`), both, 320, 144);
  }
}

console.log(`bytes ignorados: pilha $C200-$C27F e $FFFC`);
console.log(`pontos comparados: ${n}  quadros: ${frames}  leituras: ${count}`);
console.log(`estado final do jogo: ${gb.read(0xC0B1).toString(16)}`);
console.log(`tela identica (mesmo quadro): ${exact}/${n}   identica (+-3 quadros): ${perfect}/${n}   >=99%: ${good}/${n}   media: ${(100 * sumScreen / n).toFixed(3)}%`);
console.log(`memoria (WRAM+HRAM+VRAM+OAM+paletas+SRAM) 100% identica em ${stateOk}/${n} pontos`);
console.log(`WRAM+VRAM+OAM+paletas+SRAM identicas (fora o motor de som $DF00-$DFAF) em ${stateOkNoSound}/${n} pontos`);
console.log(`interrupcoes: VBlank ${irq[0]} STAT ${irq[1]} Timer ${irq[2]} | maior diferenca acumulada: ${irqDiff.join(' / ')}`);
console.log(`estados $C0B1 cobertos: ${[...states].map((x) => x.toString(16)).join(' ')}`);
for (const [name] of REGIONS) console.log(`  ${name.padEnd(7)} ${(100 * totals[name] / n).toFixed(4)}% bytes iguais`);
console.log('enderecos que mais divergem:', [...diffAddr].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([a, c]) => `${a}(${c})`).join(' '));
console.log('piores telas:', worst.slice(0, 15).map((w) => `#${w.k} s${w.state.toString(16)} ${(w.sc * 100).toFixed(1)}%`).join(', ') || 'nenhuma');
process.exit(good >= n * 0.95 ? 0 : 1);

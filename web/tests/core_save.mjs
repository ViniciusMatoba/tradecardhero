// Save do cartucho (SRAM + RTC do MBC3): ida e volta, formatos aceitos e recusa de arquivos ruins.
// Uso: node web/tests/core_save.mjs   (ROM sintetica; o save real ao lado da ROM, se existir, e so lido)

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; if (failures <= 20) console.log('FALHA:', msg); }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const rom = new Uint8Array(0x20000);
rom[0x147] = 0x10;
let now = 1_700_000_000_000;
const make = () => new GameBoy(rom, { now: () => now });

/** acesso como o jogo faria */
function mbc(gb) {
  const b = gb.bus;
  b.wr(0x0000, 0x0A);
  return {
    set: (bank, addr, v) => { b.wr(0x4000, bank); b.wr(addr, v); },
    get: (bank, addr) => { b.wr(0x4000, bank); return b.rd(addr); },
    latch: () => { b.wr(0x6000, 0); b.wr(0x6000, 1); },
    rtc() { this.latch(); return [8, 9, 10, 11, 12].map((r) => this.get(r, 0xA000)); },
    setRtc(values) { values.forEach((v, i) => this.set(8 + i, 0xA000, v)); },
  };
}
const seconds = ([s, m, h, dl, dh]) => s + 60 * m + 3600 * h + 86400 * (dl + ((dh & 1) << 8));

let s = 99;
const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16;

// ---------- SRAM inteira + RTC ----------
const g1 = make();
const m1 = mbc(g1);
for (let bank = 0; bank < 4; bank++) for (let a = 0xA000; a < 0xC000; a++) m1.set(bank, a, rnd() & 0xFF);
m1.setRtc([30, 45, 13, 300 & 0xFF, 1]); // dia 300
m1.latch();
now += 5000;
const save1 = g1.saveRam();
ok(save1.length === 0x8000 + 48, 'tamanho');
{
  const g2 = make();
  g2.loadRam(save1.slice());
  ok(same(g2.saveRam(), save1), 'ida e volta: bytes identicos no mesmo instante');
  const m2 = mbc(g2);
  ok([0, 1, 2, 3].every((bank) => [0, 1, 4095, 8191].every((o) => m2.get(bank, 0xA000 + o) === g1.cart.sram[bank * 0x2000 + o])), 'leitura por banco');
  // o valor travado no save continua travado ate o proximo latch
  ok(m2.get(8, 0xA000) === 30 && m2.get(9, 0xA000) === 45, 'registradores travados restaurados');
  ok(m2.rtc().join() === '35,45,13,44,1', `relogio apos a volta: ${m2.rtc()}`);
}

// buffer do chamador nao fica ligado a maquina; arquivo no meio de um buffer maior (byteOffset)
{
  const big = new Uint8Array(save1.length + 7);
  big.set(save1, 7);
  const g2 = make();
  g2.loadRam(big.subarray(7));
  ok(same(g2.saveRam(), save1), 'loadRam com byteOffset');
  big.fill(0);
  ok(same(g2.saveRam(), save1), 'loadRam copia os dados');
  const out = g2.saveRam();
  out.fill(0);
  ok(same(g2.saveRam(), save1), 'saveRam devolve copia');
}

// tempo desligado: 2 dias, 600 dias (estoura o contador de 9 bits e marca o carry), relogio parado
for (const gap of [2 * 86400 + 3723, 600 * 86400 + 5]) {
  const g2 = make();
  const t0 = now;
  now += gap * 1000;
  g2.loadRam(save1.slice());
  const r = mbc(g2).rtc();
  const total = seconds([35, 45, 13, 44, 1]) + gap;
  ok(seconds(r) === total % (512 * 86400), `${gap} s desligado: ${r}`);
  ok(!!(r[4] & 0x80) === total >= 512 * 86400, `carry apos ${gap} s`);
  now = t0;
}
{
  const g2 = make();
  g2.loadRam(save1.slice());
  const m2 = mbc(g2);
  m2.set(12, 0xA000, 0x40 | 1); // para o relogio
  const stopped = m2.rtc().join();
  const save = g2.saveRam();
  now += 1e9;
  const g3 = make();
  g3.loadRam(save);
  ok(mbc(g3).rtc().join() === stopped, 'relogio parado continua parado apos a volta');
  now -= 1e9;
}

// relogio do aparelho atrasado em relacao ao save: nao anda para tras nem dispara
{
  const g2 = make();
  now -= 86_400_000;
  g2.loadRam(save1.slice());
  const m2 = mbc(g2);
  const a = seconds(m2.rtc());
  ok(a === seconds([35, 45, 13, 44, 1]), `relogio atrasado: ${a}`);
  now += 10_000;
  ok(seconds(m2.rtc()) === a + 10, 'volta a contar dali');
  now += 86_400_000 - 10_000;
}

// muitas idas e voltas com fracoes de segundo: o formato guarda segundos inteiros, erro <= 1 s por volta
{
  let save = save1.slice();
  const t0 = now;
  const start = seconds([35, 45, 13, 44, 1]);
  let g = make();
  for (let i = 0; i < 200; i++) {
    g = make();
    g.loadRam(save);
    now += 1337;
    save = g.saveRam();
  }
  const got = seconds(mbc(g).rtc()) - start;
  const real = Math.floor((now - t0) / 1000);
  ok(got >= real - 1 && got <= real + 200, `deriva apos 200 voltas: ${got - real} s`);
  console.log(`deriva do RTC apos 200 idas e voltas (1,337 s cada): ${got - real} s`);
  now = t0;
}

// .sav puro de 32 KB e rodape de 44 bytes (timestamp de 32 bits)
{
  const g2 = make();
  mbc(g2).setRtc([1, 2, 3, 4, 0]);
  g2.loadRam(save1.subarray(0, 0x8000));
  ok(same(g2.cart.sram, save1.subarray(0, 0x8000)), '32 KB puros');
  ok(mbc(g2).rtc().join() === '1,2,3,4,0', '32 KB puros nao mexem no relogio');
  const g3 = make();
  g3.loadRam(save1.slice(0, 0x8000 + 44));
  ok(same(g3.saveRam(), save1), 'rodape de 44 bytes');
}

// arquivos ruins: recusados sem tocar na maquina
{
  const g2 = make();
  g2.loadRam(save1.slice());
  const before = g2.saveRam();
  const version = g2.ramVersion;
  for (const [name, bad] of [['vazio', new Uint8Array(0)], ['8 KB', new Uint8Array(0x2000)], ['32 KB - 1', new Uint8Array(0x7FFF)],
    ['nulo', null], ['ArrayBuffer', new ArrayBuffer(0x8000)]]) {
    let threw = false;
    try { g2.loadRam(bad); } catch { threw = true; }
    ok(threw, `save ${name} aceito`);
    ok(same(g2.saveRam(), before) && g2.ramVersion === version, `save ${name} alterou a maquina`);
  }
}

// ramVersion: muda so quando o conteudo muda
{
  const g2 = make();
  const m2 = mbc(g2);
  const v0 = g2.ramVersion;
  m2.set(0, 0xA000, 0);
  ok(g2.ramVersion === v0, 'escrever o mesmo valor nao muda ramVersion');
  m2.set(0, 0xA000, 1);
  ok(g2.ramVersion > v0, 'escrever valor novo muda ramVersion');
  g2.bus.wr(0x0000, 0);
  const v1 = g2.ramVersion;
  g2.bus.wr(0xA000, 9);
  ok(g2.ramVersion === v1 && g2.cart.sram[0] === 1, 'SRAM desligada nao grava');
}

// save real do usuario: somente leitura, nada e gravado em disco
const ramPath = join(ROOT, 'rom', 'cardhero.gbc.ram');
if (existsSync(ramPath)) {
  const real = new Uint8Array(readFileSync(ramPath));
  const g = new GameBoy(new Uint8Array(readFileSync(join(ROOT, 'rom', 'cardhero.gbc'))), { now: () => now });
  g.loadRam(real.slice());
  ok(same(g.saveRam().subarray(0, 0x8000), real.subarray(0, 0x8000)), 'save real: SRAM preservada');
  // joga a partir dele e faz a ida e volta do que o jogo gravou
  for (let i = 0; i < 20000; i++) { g.setButtons(i % 14 < 3 ? (i % 280 < 14 ? 8 : 1) : 0); g.runFrame(); g.readAudio(); }
  const after = g.saveRam();
  const changed = after.subarray(0, 0x8000).reduce((n, v, i) => n + (v !== real[i] ? 1 : 0), 0);
  const g2 = new GameBoy(g.cart.rom, { now: () => now });
  g2.loadRam(after.slice());
  ok(same(g2.saveRam(), after), 'save real: ida e volta depois de jogar');
  console.log(`save real: ${changed} bytes de SRAM mudaram em 20000 quadros de jogo`);
}

console.log(`${checks - failures}/${checks} verificacoes passaram`);
process.exit(failures ? 1 : 0);

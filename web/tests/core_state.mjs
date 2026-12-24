// Estados salvos: restaurar tem de reproduzir exatamente quadros, audio, SRAM e a maquina inteira,
// e um estado invalido tem de ser recusado sem tocar em nada.
// Uso: node web/tests/core_state.mjs [--quick]
// A ROM sintetica nao precisa de nada; a parte com o jogo usa rom/cardhero.gbc (e o save ao lado, so leitura).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameBoy } from '../core/gbc.js';
import { stressRom } from './core_stressrom.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const quick = process.argv.includes('--quick');

let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; if (failures <= 25) console.log('FALHA:', msg); }
}

function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 16;
}

/** primeira diferenca entre dois valores clonaveis (null = identicos) */
function diff(a, b, path = '') {
  if (Object.is(a, b)) return null;
  if (ArrayBuffer.isView(a)) {
    if (!ArrayBuffer.isView(b) || a.constructor !== b.constructor || a.length !== b.length) return `${path}: tipo/tamanho`;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return `${path}[${i}]: ${a[i]} != ${b[i]}`;
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = diff(a[k], b[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return `${path}: ${a} != ${b}`;
}

function fnv(h, arr) {
  const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619);
  return h >>> 0;
}

/** maquina com relogio de teste: clock.ms e definido pelo roteiro, nunca pelo tempo real */
function make(rom, rate = 48000) {
  const clock = { ms: 0 };
  const gb = new GameBoy(rom, { sampleRate: rate, now: () => 1700000000000 + clock.ms });
  return { gb, clock };
}

const clone = (v) => structuredClone(v);

// ====================================================================================================
// 1) ROM sintetica: estado salvo ENTRE INSTRUCOES, com DMA, timer, serial, RTC, HALT, velocidade dupla...
// ====================================================================================================
{
  const rom = stressRom();
  const TOTAL = quick ? 400_000 : 1_500_000; // instrucoes
  const SPAN = 6000;                         // instrucoes comparadas depois de cada ponto
  const maskAt = (i) => [0, 1, 0, 2, 0x10, 0, 0x80, 0x0F, 0, 0xF0][Math.floor(i / 1777) % 10];

  /** executa as instrucoes [from, to) e devolve o audio produzido */
  const run = (m, from, to, audio) => {
    const { gb, clock } = m;
    for (let i = from; i < to; i++) {
      clock.ms = i * 7; // o RTC anda rapido: ~7 s a cada 1000 instrucoes
      if (i % 97 === 0) gb.setButtons(maskAt(i));
      gb.cpu.step();
      // como no fim do runFrame(): rebaseia os tempos
      if (gb.bus.cycles > (1 << 22)) { gb.apu.run(gb.bus.cycles); gb.bus.rebase(1 << 22); }
      if (audio && i % 4001 === 0) { gb.apu.run(gb.bus.cycles); audio.push(gb.readAudio()); }
    }
    if (audio) { gb.apu.run(gb.bus.cycles); audio.push(gb.readAudio()); }
  };
  const digest = (m, audio) => {
    let h = 0x811C9DC5;
    for (const a of audio) h = fnv(h, a);
    return { audio: h, samples: audio.reduce((s, a) => s + a.length, 0), screen: fnv(0x811C9DC5, m.gb.frameBuffer), state: m.gb.saveState() };
  };

  const conditions = {
    'HDMA por HBlank pendente': (g) => g.bus.hdmaActive,
    'CPU em HALT': (g) => g.cpu.halted,
    'EI recem-executado': (g) => g.cpu.eiDelay,
    'bug do HALT': (g) => g.cpu.haltBug,
    'interrupcao pendente com IME': (g) => g.cpu.ime && (g.bus.iflag & g.bus.ie & 0x1F),
    'serial em andamento': (g) => g.bus.serialNext !== Infinity,
    'TIMA prestes a estourar': (g) => (g.bus.tac & 4) && g.bus.tima >= 0xFE,
    'velocidade dupla': (g) => g.bus.double,
    'LCD desligado': (g) => !(g.ppu.lcdc & 0x80),
    'PPU modo 3': (g) => g.ppu.mode === 3 && (g.ppu.lcdc & 0x80),
    'PPU modo 0': (g) => g.ppu.mode === 0 && (g.ppu.lcdc & 0x80),
    'VBlank': (g) => g.ppu.mode === 1,
    'linha 153': (g) => g.ppu.line === 153,
    'registrador do RTC selecionado': (g) => g.cart.ramBank >= 8 && g.cart.ramEnabled,
    'latch do RTC no meio': (g) => g.cart.latchPrev === 0,
    'dentro de uma rotina de interrupcao': (g) => g.cpu.pc < 0x150 && g.cpu.pc >= 0x40,
    'rotina de OAM DMA em HRAM': (g) => g.cpu.pc >= 0xFF80,
  };
  const seen = Object.fromEntries(Object.keys(conditions).map((k) => [k, 0]));

  // passagem de referencia (maquina A): salva estados e, SPAN instrucoes depois, o resultado esperado
  const A = make(rom);
  const points = [];
  const pending = []; // pontos a espera do resultado
  const audioA = [];
  const r = rng(5);
  let next = 500;
  let lastByCondition = 0;
  for (let i = 0; i < TOTAL; i++) {
    A.clock.ms = i * 7;
    if (i % 997 === 0) audioA.push(A.gb.readAudio()); // antes que o buffer encha
    let take = i === next;
    if (take) next += 2000 + (r() % 9000);
    if (i - lastByCondition > 300) {
      for (const [k, f] of Object.entries(conditions)) {
        if (seen[k] < 6 && f(A.gb) && i % (1 + (seen[k] * 7) % 13) === 0) { seen[k]++; take = true; lastByCondition = i; break; }
      }
    }
    while (pending.length && pending[0].end === i) {
      const p = pending.shift();
      A.gb.apu.run(A.gb.bus.cycles);
      audioA.push(A.gb.readAudio());
      p.want = digest(A, audioA.slice(p.audioAt));
    }
    if (take && i + SPAN < TOTAL) {
      A.gb.apu.run(A.gb.bus.cycles);
      audioA.push(A.gb.readAudio());
      const p = { at: i, end: i + SPAN, state: clone(A.gb.saveState()), audioAt: audioA.length };
      for (const [k, f] of Object.entries(conditions)) if (f(A.gb)) seen[k] ||= 1;
      points.push(p);
      pending.push(p);
    }
    run(A, i, i + 1);
  }
  const counter = (g) => g.bus.wram[0] | (g.bus.wram[1] << 8);
  ok(counter(A.gb) > 50 && A.gb.bus.wram[2] > 0 && A.gb.bus.wram[3] > 0 && A.gb.bus.wram[4] > 0 && A.gb.bus.wram[5] > 0,
    `a ROM sintetica rodou e recebeu as interrupcoes (voltas ${counter(A.gb)}, ${[...A.gb.bus.wram.subarray(2, 6)]})`);

  const B = make(rom); // reaproveitada: chega "suja" do ponto anterior
  let compared = 0;
  for (const p of points) {
    if (!p.want) continue;
    const m = compared % 5 === 0 ? make(rom) : B; // de vez em quando, instancia nova
    m.gb.setButtons(compared & 1 ? 0xFF : 0); // botoes diferentes dos da hora do save
    m.gb.readAudio();
    m.gb.loadState(clone(p.state));
    const audio = [];
    run(m, p.at, p.end, audio);
    m.clock.ms = p.end * 7; // o mesmo instante em que a referencia foi fotografada
    const got = digest(m, audio);
    const d = diff(got.state, p.want.state);
    ok(!d, `sintetica: ponto ${p.at} diverge no estado ${d}`);
    ok(got.screen === p.want.screen, `sintetica: ponto ${p.at} diverge na tela`);
    ok(got.samples === p.want.samples && got.audio === p.want.audio,
      `sintetica: ponto ${p.at} diverge no audio (${got.samples} x ${p.want.samples})`);
    compared++;
  }
  console.log(`sintetica: ${compared} pontos entre instrucoes, ${counter(A.gb)} voltas do programa`);
  const missing = Object.entries(seen).filter(([, n]) => !n).map(([k]) => k);
  console.log(`  condicoes no instante do save: ${Object.entries(seen).filter(([, n]) => n).map(([k]) => k).join('; ')}`);
  ok(!missing.length, `condicoes nunca salvas: ${missing.join('; ')}`);

  // salvar nao pode mudar a execucao: uma maquina que nunca salvou chega ao mesmo lugar
  const C = make(rom);
  run(C, 0, TOTAL);
  const d = diff(C.gb.saveState(), A.gb.saveState());
  ok(!d, `salvar estados muda a execucao: ${d}`);

  // ------------------------------------------------------------------------------------------------
  // 2) estados invalidos: recusados sem tocar na maquina
  // ------------------------------------------------------------------------------------------------
  const good = clone(points[3].state);
  const victim = make(rom);
  run(victim, 0, 50_000);
  victim.gb.apu.run(victim.gb.bus.cycles);
  victim.gb.readAudio();
  victim.clock.ms = 50_000 * 7;
  const before = clone(victim.gb.saveState());
  const mutate = (fn) => { const s = clone(good); const out = fn(s); return out === undefined ? s : out; };
  const bad = {
    nulo: null,
    vazio: {},
    'nao e objeto': 'abc',
    'versao 0': mutate((s) => { s.version = 0; }),
    'versao futura': mutate((s) => { s.version = 99; }),
    'outra ROM': mutate((s) => { s.checksum ^= 1; }),
    'sem cpu': mutate((s) => { delete s.cpu; }),
    'sem bus': mutate((s) => { delete s.bus; }),
    'sem cart': mutate((s) => { delete s.cart; }),
    'sem ppu': mutate((s) => { delete s.ppu; }),
    'sem apu': mutate((s) => { delete s.apu; }),
    'cpu curta': mutate((s) => { s.cpu.length = 4; }),
    'pc NaN': mutate((s) => { s.cpu[9] = NaN; }),
    'wram curta': mutate((s) => { s.bus.wram = s.bus.wram.slice(0, 100); }),
    'wram longa': mutate((s) => { s.bus.wram = new Uint8Array(0x10000); }),
    'hram ausente': mutate((s) => { delete s.bus.hram; }),
    'bus.v curto': mutate((s) => { s.bus.v.length = 5; }),
    'bus.v longo': mutate((s) => { s.bus.v.push(1, 2, 3); }),
    'svbk invalido': mutate((s) => { s.bus.v[5] = 0; }),
    'ciclos NaN': mutate((s) => { s.bus.v[0] = NaN; }),
    'sram curta': mutate((s) => { s.cart.sram = s.cart.sram.slice(0, 0x2000); }),
    'sram longa': mutate((s) => { s.cart.sram = new Uint8Array(0x20000); }),
    'banco de ROM inexistente': mutate((s) => { s.cart.romBank = 4000; }),
    'rtc ausente': mutate((s) => { delete s.cart.rtc; }),
    'vram curta': mutate((s) => { s.ppu.vram = s.ppu.vram.slice(0, 0x2000); }),
    'vram longa': mutate((s) => { s.ppu.vram = new Uint8Array(0x8000); }),
    'framebuffer curto': mutate((s) => { s.ppu.front = s.ppu.front.slice(0, 10); }),
    'vram como array comum': mutate((s) => { s.ppu.vram = [...s.ppu.vram]; }),
    'ppu.r curto': mutate((s) => { s.ppu.r.length = 3; }),
    'PPU no passado infinito': mutate((s) => { s.ppu.r[22] = -Infinity; }),
    'regs do APU curtos': mutate((s) => { s.apu.regs = s.apu.regs.slice(0, 8); }),
    'canais faltando': mutate((s) => { s.apu.ch.length = 2; }),
    'duty invalido': mutate((s) => { s.apu.ch[0].duty = 9; }),
    'periodo de ruido zero': mutate((s) => { s.apu.ch[3].period = 0; }),
    'frequencia fora da faixa': mutate((s) => { s.apu.ch[1].freq = 2048; }),
    'apu.v curto': mutate((s) => { s.apu.v.length = 2; }),
    'tempo do APU NaN': mutate((s) => { s.apu.v[9] = NaN; }),
    'frameCount texto': mutate((s) => { s.frameCount = 'x'; }),
  };
  for (const [name, state] of Object.entries(bad)) {
    let threw = false;
    try { victim.gb.loadState(state); } catch { threw = true; }
    ok(threw, `estado invalido aceito: ${name}`);
    const changed = diff(victim.gb.saveState(), before);
    ok(!changed, `estado invalido (${name}) alterou a maquina: ${changed}`);
    if (changed) { try { victim.gb.loadState(clone(before)); } catch { /* segue */ } }
  }
  console.log(`estados invalidos testados: ${Object.keys(bad).length}`);
  victim.gb.loadState(clone(good));
  ok(!diff(victim.gb.saveState().bus.wram, good.bus.wram), 'estado bom carrega depois das recusas');

  // o estado carregado nao pode ficar ligado ao objeto de origem (e vice-versa)
  const src = clone(good);
  victim.gb.loadState(src);
  run(victim, points[3].at, points[3].at + 20_000);
  ok(!diff(src, good), 'executar depois do loadState alterou o objeto carregado');
  const snap = victim.gb.saveState();
  const frozen = clone(snap);
  run(victim, points[3].at + 20_000, points[3].at + 40_000);
  ok(!diff(snap, frozen), 'o estado salvo muda quando a maquina continua');
}

// ====================================================================================================
// 3) Jogo real: centenas de quadros comparados um a um depois de cada restauracao
// ====================================================================================================
const romPath = join(ROOT, 'rom', 'cardhero.gbc');
if (existsSync(romPath)) {
  const rom = new Uint8Array(readFileSync(romPath));
  const ramPath = `${romPath}.ram`;
  const userRam = existsSync(ramPath) ? new Uint8Array(readFileSync(ramPath)) : null;
  const scenarios = [['do boot', null, 1], ['outra semente', null, 7]];
  if (userRam) scenarios.push(['continuando o save', userRam, 3], ['continuando o save (2)', userRam, 9]);

  const FRAMES = quick ? 6000 : 30000;
  const SPAN = 120;
  for (const [name, ram, seed] of scenarios) {
    // roteiro de entradas: funcao pura do numero do quadro
    const r = rng(seed);
    const inputs = new Uint8Array(FRAMES + SPAN);
    for (let i = 0; i < inputs.length;) {
      const mask = [1, 1, 1, 1, 2, 16, 32, 64, 128, 8, 4][r() % 11];
      const hold = mask >= 16 ? 4 + (r() % 30) : 3;
      inputs.fill(mask, i, i + hold);
      i += hold + 3 + (r() % 10);
    }
    const frame = (m, i, list) => {
      m.clock.ms = i * 1000; // 1 s de RTC por quadro
      m.gb.setButtons(inputs[i]);
      m.gb.runFrame();
      const a = m.gb.readAudio();
      list?.push(fnv(fnv(0x811C9DC5, m.gb.frameBuffer), a) + a.length * 4294967296);
    };
    const A = make(rom);
    if (ram) A.gb.loadRam(ram.slice());
    const hashes = [];
    const points = [];
    const states = new Set();
    let next = 1;
    for (let i = 0; i < FRAMES; i++) {
      if (i === next) {
        points.push({ at: i, state: clone(A.gb.saveState()) });
        states.add(A.gb.read(0xC0B1));
        next += 1 + (r() % (quick ? 200 : 700));
      }
      frame(A, i, hashes);
      for (const p of points) if (p.at + SPAN - 1 === i) p.want = clone(A.gb.saveState());
    }
    const B = make(rom);
    let compared = 0;
    let frames = 0;
    for (const p of points) {
      if (!p.want) continue;
      const m = compared % 8 === 0 ? make(rom) : B;
      m.gb.setButtons(0xFF);
      m.gb.loadState(clone(p.state));
      const got = [];
      for (let i = p.at; i < p.at + SPAN; i++) frame(m, i, got);
      const bad = got.findIndex((h, k) => h !== hashes[p.at + k]);
      ok(bad < 0, `${name}: estado do quadro ${p.at} diverge (tela/audio) no quadro +${bad}`);
      const d = diff(m.gb.saveState(), p.want);
      ok(!d, `${name}: estado do quadro ${p.at} diverge na maquina: ${d}`);
      compared++;
      frames += SPAN;
    }
    // taxa de amostragem diferente da do save: video identico
    const p = points[points.length >> 1];
    const C = make(rom, 44100);
    C.gb.loadState(clone(p.state));
    let samples = 0;
    let dots = 0; // uma chamada de runFrame pode passar de 70224 dots quando o jogo religa o LCD
    for (let i = p.at; i < p.at + 600 && i < inputs.length; i++) {
      C.clock.ms = i * 1000;
      C.gb.setButtons(inputs[i]);
      const t = C.gb.bus.cycles;
      C.gb.runFrame();
      const d = C.gb.bus.cycles - t;
      dots += d < 0 ? d + 2 ** 28 : d; // 2^28 = rebase dos relogios
      samples += C.gb.readAudio().length / 2;
    }
    ok(Math.abs(samples - dots * 44100 / 4194304) < 3, `${name}: 44,1 kHz a partir de estado de 48 kHz (${samples} amostras, ${dots} dots)`);
    console.log(`jogo, ${name}: ${compared} pontos, ${frames} quadros comparados, estados $C0B1 salvos: ${[...states].map((s) => s.toString(16)).join(' ')}`);
  }
}

console.log(`${checks - failures}/${checks} verificacoes passaram`);
process.exit(failures ? 1 : 0);

// Testes do tradutor. Uso: node web/tests/text_translator.mjs [--sem-rom]
// Parte 1: GameBoy falso (nao precisa da ROM). Parte 2: nucleo real + rom/cardhero.gbc, se existirem.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Translator, romanize, fnv1a } from '../text/translator.js';

/** GameBoy falso: memoria esparsa por "banco:endereco" (ou endereco, fora da ROM). */
class FakeGB {
  constructor() {
    this.mem = new Map();
    this.hooks = new Map();
    this.video = { lcdc: 0xe3, scx: 0, scy: 0, wx: 7, wy: 96, vram0: new Uint8Array(0x2000), oam: new Uint8Array(160) };
  }
  key(addr, bank) { return addr >= 0x4000 && addr < 0x8000 ? `${bank}:${addr}` : `${addr}`; }
  poke(addr, bytes, bank) { bytes.forEach((b, i) => this.mem.set(this.key(addr + i, bank), b)); }
  read(addr, bank) { return this.mem.get(this.key(addr, bank)) ?? 0; }
  addExecHook(bank, addr, fn) { this.hooks.set(addr, fn); return () => this.hooks.delete(addr); }
  getVideoState() { return this.video; }
  run(addr, regs) { this.hooks.get(addr)?.(regs); }
}

const word = (n) => [n & 0xff, n >> 8];
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };

// glifo falso: 16 bytes iguais ao codigo
const glyph = (code) => Array(16).fill(code);

function worldScene(codes) {
  const gb = new FakeGB();
  for (const c of codes) gb.poke(0x63a0 + c * 16, glyph(c), 0x64);
  gb.poke(0xc400, [0x94, 0, 0, ...word(0x4100), 0x19, 0, 0, 0, 1]); // base, lista, banco, linha 1
  gb.poke(0x4100, [...word(0x4200), ...word(0x4300), 0, 0], 0x19);
  gb.poke(0x4200, [...codes, 0xff], 0x19);
  gb.poke(0x4300, [...codes.slice().reverse(), 0xff], 0x19);
  // mapa da janela: linha 1, colunas 2..17 com os tiles 0x40..0x4F
  for (let i = 0; i < 16; i++) gb.video.vram0[0x1c00 + 32 + 2 + i] = 0x40 + i;
  const type = (list) => list.forEach((c, i) => gb.video.vram0.set(glyph(c), 0x1400 + i * 16));
  return { gb, type };
}

const PT = {
  '19:4200': { boxes: ['Oi, {P}!', ['Tudo bem?', '', '     Sim          Nao'].join(String.fromCharCode(10))],
    at: ['4200', '4300'], speakers: ['Vovô', null] },
  '61:4500': { boxes: ['Sua vez, {P}.'] },
  _speakers: { [fnv1a([0x50, 0x51])]: 'Kumi' },
};

test('romaniza o nome digitado', () => {
  assert.equal(romanize([0x48, 0x41]), 'Kai'); // ka i
  assert.equal(romanize([0x0a, 0x0b]), 'AB');
  assert.equal(romanize([]), '');
});

test('dialogo de mundo: so aparece quando a caixa esta desenhada', () => {
  const codes = [0x41, 0x42, 0x43, 0x44];
  const { gb, type } = worldScene(codes);
  const t = new Translator(gb, PT);
  assert.equal(t.update(), null);
  type(codes);
  const d = t.update();
  assert.deepEqual([d.x, d.y, d.w, d.h, d.speaker, d.text], [8, 104, 144, 32, 'Vovô', 'Oi, Jogador!']);
});

test('dialogo: nome do jogador, cursor de escolha e caixa apagada', () => {
  const codes = [0x41, 0x42, 0x43, 0x44];
  const { gb, type } = worldScene(codes);
  const t = new Translator(gb, PT);
  gb.poke(0xc497, [0x48, 0x41, 0xf0, 0xf0, 0xf0]);
  type(codes);
  assert.equal(t.update().text, 'Oi, Kai!');
  gb.poke(0xc409, [5]); // segunda caixa, ainda com os glifos antigos: mantem a anterior
  assert.equal(t.update().text, 'Oi, Kai!');
  type(codes.slice().reverse());
  gb.video.oam.set([145, 40, 0x1e, 0], 0);
  assert.match(t.update().text, /▶ Sim/);
  gb.video.oam.set([145, 88, 0x1e, 0], 0);
  assert.match(t.update().text, /▶ Nao/);
  gb.video.vram0.fill(0, 0x1400, 0x1480);
  gb.poke(0xc409, [1]);
  assert.equal(t.update(), null);
});

test('dialogo sem traducao ou fora da tela devolve null', () => {
  const codes = [0x41, 0x42, 0x43, 0x44];
  const { gb, type } = worldScene(codes);
  const t = new Translator(gb, {});
  type(codes);
  assert.equal(t.update(), null);
  const u = new Translator(gb, PT);
  gb.video.wy = 144;
  assert.equal(u.update(), null);
});

test('fala de batalha: casa os bytes (nome como curinga, sem FE) e o nome de quem fala', () => {
  const gb = new FakeGB();
  gb.poke(0x4500, [0x60, 0x61, 0xfe, 0xf8, 0xf9, 0xfa, 0xfb, 0xfc, 0xff], 0x61);
  const t = new Translator(gb, PT);
  gb.poke(0xc8ee, [0x50, 0x51, 0xf0, 0xf0, 0xf0]);
  gb.run(0x12b7, { d: 0x90, e: 0x40, h: 0xc8, l: 0xee, b: 0 });
  gb.poke(0xcf00, [0x60, 0x61, 0x48, 0x41, 0xf0, 0xf0, 0xf0, 0xff]);
  gb.run(0x12ab, { d: 0x90, e: 0x90, h: 0xcf, l: 0x00, a: 100, b: 0xcf });
  gb.poke(0xc0b1, [0x0b]);
  gb.video.wy = 145;
  assert.equal(t.update(), null); // tile ainda nao esta no mapa
  gb.video.vram0[0x1800 + 13 * 32 + 6] = 0x09;
  const d = t.update();
  assert.deepEqual([d.x, d.y, d.w, d.speaker, d.text], [48, 104, 112, 'Kumi', 'Sua vez, Jogador.']);
  assert.deepEqual(d.speakerRect, { x: 0, y: 104, w: 40, h: 8 });
  // outra fala sem traducao apaga a anterior
  gb.poke(0xcf00, [0x70, 0x71, 0xff]);
  gb.run(0x12ab, { d: 0x90, e: 0x90, h: 0xcf, l: 0x00, a: 100, b: 0xcf });
  assert.equal(t.update(), null);
});

test('fala de oponente (motor 6B): nome do jogador mais curto que o campo de 5', () => {
  const gb = new FakeGB();
  gb.poke(0x4600, [0x60, 0x39, 0x39, 0x39, 0x39, 0x39, 0x61, 0xff], 0x6f);
  const t = new Translator(gb, { '6F:4600': { boxes: ['Vai, {P}!'] } });
  gb.poke(0xc497, [0x48, 0x41, 0xf0, 0xf0, 0xf0]);
  gb.poke(0xdbf3, [0x60, 0x48, 0x41, 0x61, 0xff]); // o jogo ja encolheu o campo
  gb.run(0x48e7, { d: 0x99, e: 0xa6, h: 0xdb, l: 0xf3, a: 0, b: 0 });
  gb.poke(0xc0b1, [0x0b]);
  gb.video.wy = 145;
  gb.video.vram0[0x1800 + 13 * 32 + 6] = 0x09;
  assert.equal(t.update().text, 'Vai, Kai!');
});

test('aviso de comando desenhado com sprites: reconhecido so na batalha', () => {
  const gb = new FakeGB();
  // tres sprites lado a lado em y=136; o "desenho" falso tem o hash trocado pelo de um aviso conhecido
  const tiles = [3, 4, 6];
  tiles.forEach((t, i) => gb.video.oam.set([152, 104 + i * 8, t, 0], i * 4));
  tiles.forEach((t) => gb.video.vram0.set(glyph(t), t * 16));
  const t = new Translator(gb, {});
  gb.poke(0xc0b1, [0x0b]);
  assert.equal(t.update(), null); // desenho desconhecido
  gb.poke(0xc0b1, [0x16]);
  assert.equal(t.update(), null); // fora da batalha
});

test('texto desenhado como figura: reconhecido pelo hash, com o sprite encaixado valendo no lugar do fundo', () => {
  const gb = new FakeGB();
  const tile = (n) => Array.from({ length: 16 }, (_, i) => (n * 7 + i * 13) & 0xff);
  const hash = (...n) => fnv1a(Array.from(n.map((i) => fnv1a(tile(i))).join(''), (c) => c.charCodeAt(0)));
  gb.video.vram0.set(tile(1), 0x900);
  gb.video.vram0.set(tile(2), 0x910);
  gb.video.vram0.set([0x90, 0x91], 0x1800 + 2 * 32 + 3);
  const t = new Translator(gb, {});
  t.figures = new Map([[fnv1a(tile(1)), [[fnv1a(tile(1)), 0, 0, 2, 1, hash(1, 2), 'Teste', 30]]]]);
  const [label] = t.update().labels;
  assert.deepEqual([label.x, label.y, label.w, label.h, label.text], [24, 16, 30, 8, 'Teste']);
  // um sprite sobre a segunda celula muda o desenho; com o desenho certo no sprite, volta a valer
  gb.video.vram0.set(tile(3), 0x50 * 16);
  gb.video.oam.set([16 + 16, 8 + 32, 0x50, 0], 0);
  assert.equal(t.update(), null);
  gb.video.vram0.set(tile(2), 0x50 * 16);
  assert.equal(t.update().labels.length, 1);
});

test('textos inseridos: cada sequencia de bytes da caixa recebe um pedaco do buffer', () => {
  // caixa com nome (3 codigos) e quantidade (1 codigo) no mesmo buffer, como nas trocas
  const codes = [0x41, 0x42, 0x43, 0x44];
  const { gb, type } = worldScene(codes);
  gb.poke(0x4200, [...codes, 0x24, 0x24, 0x24, 0xff, 0x24, 0xff, 0x25, 0x25, 0xff, 0xff], 0x19);
  gb.poke(0xc432, [0x48, 0x41, 0xf0, 0x02, 0xff]); // "kai " + "2"
  gb.poke(0xc440, [0x41, 0x41, 0xff]);
  const t = new Translator(gb, { '19:4200': { boxes: ['{P} "{A}": {A} {B}'] } });
  type(codes);
  assert.equal(t.update().text, 'Jogador "Kai": 2 Ii');
});

// cena de menu: fonte falsa (cada glifo e um desenho diferente) e janela com uma opcao e um nome inserido
function menuScene() {
  const gb = new FakeGB();
  const used = [0x41, 0x42, 0x43, 0x44, 0x45];
  for (const c of used) gb.poke(0x63a0 + c * 16, glyph(c), 0x64);
  gb.poke(0x4000, [0x41, 0x42, 0xfe, 0x43, 0x44, 0xff], 0x10); // "ab" / "cd"
  gb.poke(0x4010, [0x44, 0x45], 0x10);                         // sufixo depois de um nome
  gb.video.oam.fill(0);
  // tiles 1..5 (area 0x9000) com os glifos; o resto fica liso
  used.forEach((c, i) => gb.video.vram0.set(glyph(c), 0x1000 + (i + 1) * 16));
  const put = (row, col, list) => list.forEach((c, i) => {
    gb.video.vram0[0x1c00 + row * 32 + col + i] = c ? used.indexOf(c) + 1 : 0;
  });
  return { gb, put };
}

const TELAS = { _telas: [['10:4000', 'Abre\nfecha'], ['*,10:4010+2', 'Casa de {A}']] };

test('textos fixos: acha os tiles na tela, no lugar certo, e alarga sobre o fundo liso', () => {
  const { gb, put } = menuScene();
  const t = new Translator(gb, TELAS);
  assert.equal(t.update(), null);
  put(1, 3, [0x41, 0x42]);
  put(2, 3, [0x43, 0x44]);
  let d = t.update();
  assert.equal(d.w, 0);
  assert.equal(d.text, '');
  assert.deepEqual(d.labels, [{ x: 24, y: 104, w: 32, h: 16, text: 'Abre\nfecha' }]);
  // um trecho que e pedaco de uma palavra maior nao conta
  put(1, 5, [0x45]);
  assert.equal(t.update(), null);
  put(1, 5, [0]);
  // nome inserido (curinga) com branco antes do que vem depois
  put(4, 0, [0x41, 0x43, 0, 0x44, 0x45]);
  d = t.update();
  assert.ok(d.labels.some((l) => l.y === 128 && l.text === 'Casa de Iu'), JSON.stringify(d.labels));
});

test('textos fixos: nao traduz dentro da caixa de dialogo', () => {
  const { gb, put } = menuScene();
  const t = new Translator(gb, TELAS);
  put(1, 3, [0x41, 0x42]);
  put(2, 3, [0x43, 0x44]);
  gb.video.lcdc &= ~0x80; // tela desligada
  assert.equal(t.update(), null);
});

test('dispose remove os hooks', () => {
  const gb = new FakeGB();
  const t = new Translator(gb, PT);
  assert.equal(gb.hooks.size, 4);
  t.dispose();
  assert.equal(gb.hooks.size, 0);
  assert.equal(t.update(), null);
});

// ---------- com a ROM do usuario ----------
const romUrl = new URL('../../rom/cardhero.gbc', import.meta.url);
const coreUrl = new URL('../core/gbc.js', import.meta.url);
if (!process.argv.includes('--sem-rom') && fs.existsSync(romUrl) && fs.existsSync(coreUrl)) {
  const { GameBoy } = await import(coreUrl);
  const rom = new Uint8Array(fs.readFileSync(romUrl));
  const pt = JSON.parse(fs.readFileSync(new URL('../text/pt.json', import.meta.url), 'utf8'));

  test('pt.json: toda chave aponta para um endereco da ROM e nao ha japones', () => {
    // kana e ideogramas ficam entre U+3040 e U+9FFF
    const semJapones = (text) => [...text].every((c) => c < String.fromCharCode(0x3040) || c > String.fromCharCode(0x9fff));
    for (const [where, text] of pt._telas) {
      assert.match(where, /^[0-9A-F:+*,|]+$/);
      assert.ok(text && semJapones(text), where);
    }
    for (const [key, entry] of Object.entries(pt)) {
      if (key.startsWith('_')) continue;
      assert.match(key, /^[0-9A-F]{2}:[0-9A-F]{4}$/);
      assert.ok(entry.boxes.length === (entry.at ?? [0]).length, key);
      for (const box of entry.boxes) assert.ok(semJapones(box), key);
    }
  });

  // joga do zero (sem save): so o botao A ate a primeira conversa, depois um passeio pseudoaleatorio
  // que passa pela historia inicial e entra na batalha tutorial
  test('partida real: abertura, loja e batalha tutorial traduzidas', () => {
    const gb = new GameBoy(rom.slice(), { sampleRate: 48000, now: () => 0 });
    const t = new Translator(gb, pt);
    const seen = [];
    const labels = new Set();
    let rng = 1;
    let mask = 0;
    for (let f = 0; f < 100000; f++) {
      if (f < 2400) {
        gb.setButtons(f % 40 >= 10 && f % 40 < 14 ? 1 : 0);
      } else {
        if (f % 24 === 0) {
          rng = (rng * 1103515245 + 12345) >>> 0;
          const r = (rng >>> 8) % 100;
          mask = r < 40 ? 1 : r < 55 ? 16 : r < 70 ? 32 : r < 83 ? 64 : r < 96 ? 128 : r < 98 ? 2 : 0;
        }
        gb.setButtons(f % 24 < (mask === 1 || mask === 2 ? 5 : 20) ? mask : 0);
      }
      gb.runFrame();
      gb.readAudio();
      const d = t.update();
      if (d && !seen.some((s) => s.text === d.text)) seen.push(d);
      for (const l of d?.labels ?? []) labels.add(l.text);
    }
    const has = (re) => seen.find((d) => re.test(d.text));
    assert.ok(has(/gruda na/), 'primeira fala da mae');
    assert.ok(has(/nova\s+febre/), 'abertura do anime');
    assert.ok(has(/Maruhigeya/), 'loja');
    const battle = seen.filter((d) => d.w === 112);
    assert.ok(battle.length > 20, `falas de batalha: ${battle.length}`);
    assert.ok(battle.some((d) => d.speaker === 'Vovô') && battle.some((d) => d.speaker === 'Kumi'));
    console.log(`   caixas traduzidas vistas: ${seen.length} (${battle.length} na batalha)`);
    for (const name of ['Usar carta', 'Fim do turno', 'Manatot', 'Maruhigeya']) assert.ok(labels.has(name), name);
    console.log(`   textos fixos vistos: ${[...labels].join(' | ').replace(/\n/g, ' ')}`);
  });
} else {
  console.log('# sem ROM ou nucleo: testes de integracao pulados');
}

console.log(`${passed} testes ok`);

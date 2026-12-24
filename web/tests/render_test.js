// Teste no navegador (python tools/render_serve.py). Antes: python tools/render_fixtures.py e
// python tools/render_pack.py exemplo.
import { Renderer, loadAssetPack } from '../render/renderer.js';
import { rgba555 } from '../render/compose.js';
import { FrameHashes, hex8 } from '../render/pack.js';
import { parseFixture } from './render_fixture.js';

const BASE = '/out/render/';
const $ = (id) => document.getElementById(id);
const log = (s) => { $('log').textContent += `${s}\n`; };

const names = await (await fetch(`${BASE}fixtures/index.json`)).json();
const cache = new Map();
async function scene(part) {
  const name = names.find((n) => n.includes(part));
  if (!cache.has(name)) {
    cache.set(name, parseFixture(new Uint8Array(await (await fetch(`${BASE}fixtures/${name}.bin`)).arrayBuffer())));
  }
  return cache.get(name);
}
const BATTLE = 'battle_scene_011_';
const ROOM = 'boot_scene_039_';
const DIALOGS = {
  [BATTLE]: {
    x: 44, y: 104, w: 116, h: 40, speaker: 'Vovô', speakerRect: { x: 0, y: 104, w: 42, h: 8 },
    text: '...e assim a gente vai\ncriando o clima. Dizem\nque é esse o segredo\npara se divertir!',
  },
  [ROOM]: {
    x: 4, y: 98, w: 152, h: 45, speaker: 'Mamãe',
    text: '“Ai, este menino... Mal chegou em casa\ne já está grudado na televisão!\nAtenção: çãõ áéíóú âêô à ü ÇÃÉ”',
  },
};

const examplePack = await loadAssetPack(`${BASE}pack_exemplo/pack.json`);

// ---------- visualização interativa ----------
const view = new Renderer(document.createElement('canvas'));
$('view').append(view.canvas);
for (const n of names) $('scene').add(new Option(n));
$('scene').value = names.find((n) => n.includes(BATTLE));
async function show() {
  view.setOptions({ filter: $('filter').value, colorCorrection: $('correction').checked });
  await view.setAssetPack($('pack').checked ? examplePack : null);
  view.resize(Math.min(640, innerWidth - 16), Math.min(576, innerHeight - 60));
  const key = Object.keys(DIALOGS).find((k) => $('scene').value.includes(k));
  view.render(await scene($('scene').value), $('dialog').checked && key ? DIALOGS[key] : null);
}
for (const id of ['scene', 'filter', 'correction', 'pack', 'dialog']) $(id).onchange = show;
await show();

// ---------- testes ----------
const canvas = document.createElement('canvas');
const renderer = new Renderer(canvas);

async function draw(part, { filter = 'hd', correction = false, pack = null, dialog = null, scale = 4 } = {}) {
  const dpr = devicePixelRatio || 1;
  renderer.setOptions({ filter, colorCorrection: correction });
  await renderer.setAssetPack(pack);
  renderer.resize((160 * scale) / dpr, (144 * scale) / dpr);
  renderer.render(await scene(part), dialog);
  return canvas;
}

function read() {
  const gl = renderer.backend.gl;
  const w = canvas.width, h = canvas.height, out = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  const top = new Uint8Array(out.length); // vira para a origem no topo
  for (let y = 0; y < h; y++) top.set(out.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return top;
}

const differing = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  return n;
};

/** Monta painéis lado a lado com legenda e grava em out/visual/. */
async function sheet(file, panels, columns = panels.length) {
  const gap = 8, label = 26;
  const w = panels[0][1].width, h = panels[0][1].height;
  const rows = Math.ceil(panels.length / columns);
  const c = Object.assign(document.createElement('canvas'),
    { width: columns * w + (columns - 1) * gap, height: rows * (h + label) + (rows - 1) * gap });
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#16161e';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillStyle = '#fff';
  panels.forEach(([text, img], i) => {
    const x = (i % columns) * (w + gap), y = Math.floor(i / columns) * (h + label + gap);
    ctx.fillText(text, x + 6, y + 18);
    ctx.drawImage(img, x, y + label);
  });
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  await fetch(`/save?name=${file}`, { method: 'POST', body: blob });
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  img.alt = file;
  $('images').append(img);
}

const copy = (src, sx = 0, sy = 0, sw = src.width, sh = src.height, k = 1) => {
  const c = Object.assign(document.createElement('canvas'), { width: sw * k, height: sh * k });
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
  return c;
};

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Estado de vídeo aleatório: 24 tiles, mapas, atributos, 10 sprites, paletas, scroll e janela. */
function randomState(rnd) {
  const byte = () => (rnd() * 256) | 0;
  const vram0 = new Uint8Array(0x2000), vram1 = new Uint8Array(0x2000), oam = new Uint8Array(160);
  for (const v of [vram0, vram1]) for (let i = 0; i < 24 * 16; i++) v[i] = byte();
  for (let i = 0x1800; i < 0x2000; i++) {
    vram0[i] = (rnd() * 24) | 0;
    vram1[i] = byte() & 0xef;
  }
  for (let n = 0; n < 10; n++) {
    oam.set([((rnd() * 160) | 0) + 4, (rnd() * 172) | 0, (rnd() * 22) | 0, byte()], n * 4);
  }
  return {
    lcdc: 0x80 | 0x10 | (byte() & 0x6f), scx: byte(), scy: byte(), wx: (rnd() * 180) | 0, wy: (rnd() * 160) | 0,
    vram0, vram1, oam,
    bgPal: Uint8Array.from({ length: 64 }, byte), objPal: Uint8Array.from({ length: 64 }, byte),
  };
}

/** Acrescenta lineRegs com quatro faixas de registradores diferentes (efeitos por scanline). */
function withLineRegs(vs, rnd) {
  const lineRegs = new Uint8Array(144 * 5);
  let regs;
  for (let y = 0; y < 144; y++) {
    if (y % 36 === 0) {
      const lcdc = y ? 0x80 | (vs.lcdc & 4) | ((rnd() * 256) & 0x7b) : vs.lcdc;
      regs = [lcdc, (rnd() * 256) | 0, (rnd() * 256) | 0, (rnd() * 180) | 0, (rnd() * 160) | 0];
    }
    lineRegs.set(regs, y * 5);
  }
  const [lcdc, scx, scy, wx, wy] = lineRegs;
  return { ...vs, lcdc, scx, scy, wx, wy, lineRegs };
}

/** pack.json em que cada arte é o próprio tile (8x8) com a paleta usada. */
function identityPack(vs, recolor) {
  const tiles = {}, images = new Map(), kind = new Map();
  let collisions = 0;
  const hashes = new FrameHashes();
  hashes.begin(vs);
  const add = (bank, index, palIndex, sprite) => {
    const key = `${hex8(hashes.tileHash(bank, index))}:${hex8(hashes.pal[palIndex])}`;
    if (tiles[key]) {
      if (kind.get(key) !== sprite) collisions++;
      return;
    }
    kind.set(key, sprite);
    const data = bank ? vs.vram1 : vs.vram0;
    const pal = palIndex < 8 ? vs.bgPal : vs.objPal;
    const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
    const ctx = c.getContext('2d');
    const image = ctx.createImageData(8, 8);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const bit = 7 - x, o = index * 16 + y * 2;
        const color = ((data[o] >> bit) & 1) | (((data[o + 1] >> bit) & 1) << 1);
        const i = ((palIndex & 7) * 4 + color) * 2;
        const rgba = rgba555(pal[i] | (pal[i + 1] << 8), false);
        const gray = [255, 170, 85, 0][color];
        const rgb = recolor ? [gray, gray, gray] : [rgba & 255, (rgba >> 8) & 255, (rgba >> 16) & 255];
        image.data.set([...rgb, sprite && !color ? 0 : 255], (y * 8 + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
    images.set(key, c);
    tiles[key] = { src: key, recolor };
  };
  for (let i = 0x1800; i < 0x2000; i++) {
    const id = vs.vram0[i], attr = vs.vram1[i];
    add((attr >> 3) & 1, vs.lcdc & 0x10 || id > 127 ? id : 256 + id, attr & 7, false);
  }
  for (let n = 0; n < 40; n++) {
    const [y, x, tid, attr] = vs.oam.subarray(n * 4, n * 4 + 4);
    if (!y || y >= 160 || !x || x >= 168) continue;
    for (const t of vs.lcdc & 4 ? [tid & 0xfe, tid | 1] : [tid]) add((attr >> 3) & 1, t, 8 + (attr & 7), true);
  }
  return { json: { version: 1, tiles, images }, collisions };
}

async function run() {
  $('log').textContent = '';
  $('images').textContent = '';
  const results = {};
  if (!renderer.isWebGL) return log('sem WebGL2');
  const gl = renderer.backend.gl;

  // 1) caminho completo da GPU em 1x = composição (que o teste do Node confere com o emulador)
  let bad = 0;
  for (const n of names) {
    await draw(n, { filter: 'nitido', scale: 1 });
    bad += differing(read(), renderer.compositor.bytes);
  }
  results.gpu1x = { cenas: names.length, pixelsDiferentes: bad };
  log(`GPU 'nitido' 1x vs composição: ${bad} pixels diferentes em ${names.length} cenas`);

  // nítido em 4x: cada pixel vira um bloco exato
  await draw(BATTLE, { filter: 'nitido', scale: 4 });
  const big = read(), src = renderer.compositor.bytes;
  let blocks = 0;
  for (let y = 0; y < 576; y++) {
    for (let x = 0; x < 640; x++) if (big[(y * 640 + x) * 4] !== src[((y >> 2) * 160 + (x >> 2)) * 4]) blocks++;
  }
  results.nitido4x = blocks;
  log(`nitido 4x, pixels fora do bloco: ${blocks}`);

  // 2) pacote: sem pacote == original; com pacote, muda grama/setas/gemas/indicador, não o retrato
  await draw(BATTLE, { filter: 'nitido' });
  const plain = read();
  await draw(BATTLE, { filter: 'nitido', pack: examplePack });
  const packed = read();
  const region = (x, y, w, h) => {
    let n = 0;
    for (let py = y * 4; py < (y + h) * 4; py++) {
      for (let px = x * 4; px < (x + w) * 4; px++) {
        const i = (py * 640 + px) * 4;
        if (plain[i] !== packed[i] || plain[i + 1] !== packed[i + 1] || plain[i + 2] !== packed[i + 2]) n++;
      }
    }
    return n;
  };
  results.pacote = {
    retangulos: renderer.stats.quads, grama: region(0, 16, 32, 8), indicador: region(152, 136, 8, 8),
    retrato: region(8, 112, 24, 24), personagens: region(72, 40, 16, 16),
  };
  log(`pacote de exemplo: ${JSON.stringify(results.pacote)}`);

  // 2b) pacote "identidade" (arte = o próprio tile): com ou sem pacote a imagem tem de ser a mesma.
  // Exercita prioridades, janela, flips, sprites 8x16, scroll e o modo recolor, em cenas reais e aleatórias.
  const identity = async (vs, recolor) => {
    const { json, collisions } = identityPack(vs, recolor);
    renderer.setOptions({ filter: 'nitido', colorCorrection: false });
    await renderer.setAssetPack(null);
    renderer.resize(160 / (devicePixelRatio || 1), 144 / (devicePixelRatio || 1));
    renderer.render(vs);
    const a = read();
    await renderer.setAssetPack(json);
    renderer.render(vs);
    return { diff: differing(a, read()), quads: renderer.stats.quads, collisions };
  };
  for (const recolor of [false, true]) {
    const sum = { diff: 0, quads: 0, collisions: 0 };
    const states = [];
    for (const n of names) states.push(await scene(n));
    const rnd = random(1234);
    for (let i = 0; i < 60; i++) states.push(randomState(rnd));
    for (let i = 0; i < 40; i++) states.push(withLineRegs(randomState(rnd), rnd));
    for (const vs of states) {
      const r = await identity(vs, recolor);
      for (const k in sum) sum[k] += r[k];
    }
    results[recolor ? 'identidadeRecolor' : 'identidade'] = { estados: states.length, ...sum };
    log(`pacote identidade${recolor ? ' (recolor)' : ''}: ${states.length} estados, ${sum.quads} retângulos, `
      + `${sum.diff} pixels diferentes, ${sum.collisions} colisões fundo/sprite`);
  }

  // 3) desempenho (CPU + GPU, sincronizando com readPixels de 1 px)
  const f = await scene(BATTLE);
  const px = new Uint8Array(4);
  const bench = async (label, opt, scale) => {
    await draw(BATTLE, { ...opt, scale });
    const frames = 240;
    let cpu = 0;
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      const a = performance.now();
      renderer.render(f, opt.dialog || null);
      cpu += performance.now() - a;
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
    const total = (performance.now() - t0) / frames;
    results[label] = { saida: `${canvas.width}x${canvas.height}`, cpuMs: +(cpu / frames).toFixed(2), totalMs: +total.toFixed(2) };
    log(`${label}: ${JSON.stringify(results[label])}`);
  };
  for (const scale of [4, 7]) {
    await bench(`nitido_${scale}x`, { filter: 'nitido' }, scale);
    await bench(`suave_${scale}x`, { filter: 'suave' }, scale);
    await bench(`hd_${scale}x`, { filter: 'hd' }, scale);
    await bench(`hd_pacote_dialogo_${scale}x`, { filter: 'hd', pack: examplePack, dialog: DIALOGS[BATTLE] }, scale);
  }
  results.erroGL = gl.getError();
  log(`gl.getError(): ${results.erroGL}`);

  // 4) reserva em canvas 2D
  const c2 = document.createElement('canvas');
  const r2 = new Renderer(c2, { backend: 'canvas2d', filter: 'hd' });
  r2.resize(320 / (devicePixelRatio || 1), 288 / (devicePixelRatio || 1));
  r2.render(f, DIALOGS[BATTLE]);
  const d2 = c2.getContext('2d').getImageData(0, 0, c2.width, c2.height).data;
  results.canvas2d = { saida: `${c2.width}x${c2.height}`, coresDistintas: new Set(new Uint32Array(d2.buffer)).size };
  log(`canvas 2D: ${JSON.stringify(results.canvas2d)}`);

  // 5) imagens comparativas
  const shots = {
    quarto: ROOM, batalha: BATTLE, tv: 'boot_scene_036_', herois: 'boot_scene_033_', maos: 'boot_scene_011_',
    heroi: 'boot_scene_015_',
  };
  for (const [label, part] of Object.entries(shots)) {
    const before = copy(await draw(part, { filter: 'nitido' }));
    const after = copy(await draw(part, { filter: 'hd' }));
    await sheet(`filtro_${label}.png`, [['antes (pixels originais)', before], ['depois (hd)', after]]);
  }
  const crops = [['herois', 'boot_scene_033_', 80, 46, 48, 40], ['maos', 'boot_scene_011_', 0, 0, 48, 40],
    ['tv', 'boot_scene_036_', 22, 34, 48, 40], ['quarto', ROOM, 68, 14, 48, 40], ['fala', ROOM, 4, 100, 48, 40]];
  for (const [label, part, x, y, w, h] of crops) {
    const panels = [];
    for (const filter of ['nitido', 'suave', 'hd']) {
      const c = await draw(part, { filter, scale: 10 });
      panels.push([filter, copy(c, x * 10, y * 10, w * 10, h * 10)]);
    }
    await sheet(`zoom_${label}.png`, panels);
  }
  for (const [label, part] of [['batalha', BATTLE], ['quarto', ROOM]]) {
    const before = copy(await draw(part, { filter: 'nitido' }));
    const after = copy(await draw(part, { dialog: DIALOGS[part] }));
    await sheet(`dialogo_${label}.png`, [['antes (japonês)', before], ['depois (hd + tradução)', after]]);
  }
  {
    const before = copy(await draw(BATTLE, { filter: 'nitido' }));
    const hd = copy(await draw(BATTLE));
    const pack = copy(await draw(BATTLE, { pack: examplePack }));
    const all = copy(await draw(BATTLE, { pack: examplePack, dialog: DIALOGS[BATTLE] }));
    await sheet('pacote_batalha.png', [['original', before], ['hd', hd], ['hd + pacote de exemplo', pack],
      ['hd + pacote + tradução', all]], 2);
  }
  {
    const off = copy(await draw(ROOM));
    const on = copy(await draw(ROOM, { correction: true }));
    await sheet('correcao_de_cor.png', [['sem correção', off], ['com correção (LCD do GBC)', on]]);
  }
  await renderer.setAssetPack(null);
  await fetch('/save?name=resultados.json', { method: 'POST', body: JSON.stringify(results, null, 1) });
  log('FIM');
  return results;
}
$('run').onclick = run;
window.runTests = run;

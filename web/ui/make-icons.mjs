/**
 * Gera os ícones do app: pixel art própria no clima do jogo (azul profundo, cartas, um monstrinho
 * e letreiro amarelo). Nada aqui vem da ROM.
 * Uso: node web/ui/make-icons.mjs     -> escreve web/ui/icons/*.png e icon.svg
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'icons');
const SIZE = 64;   // grade do desenho

const C = {
  bg: '#0b0b52', ray1: '#15158a', ray2: '#2424c4', ray3: '#3b55e8',
  ink: '#12092e', white: '#fbfbf0', card: '#f4ecd2', blue: '#2f6fe0',
  green: '#3fcf4a', greenDark: '#178a34', gem: '#8dff9a', red: '#e8402c',
  yellow: '#ffe23a', orange: '#ff9a12',
};

let W = SIZE;
let H = SIZE;
let ox = 0;        // deslocamento do desenho dentro da tela
let grid = Array.from({ length: H }, () => Array(W).fill(C.bg));
const dot = (x, y, c) => { if (x + ox >= 0 && y >= 0 && x + ox < W && y < H) grid[y][x + ox] = c; };
const rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) dot(i, j, c); };

/** polígono preenchido (vértices em coordenadas da grade) */
function poly(points, c) {
  for (let y = 0; y < H; y++) {
    for (let x = -ox; x < W - ox; x++) {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        const px = x + 0.5;
        const py = y + 0.5;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) dot(x, y, c);
    }
  }
}

/** contorno de 1 ponto em volta do que `draw` pintar */
function outlined(draw, c = C.ink) {
  const before = grid.map((row) => row.slice());
  draw();
  const painted = grid.map((row, y) => row.map((v, x) => v !== before[y][x]));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (painted[y][x]) continue;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
        .some(([dx, dy]) => painted[y + dy]?.[x + dx])) dot(x - ox, y, c);
    }
  }
}

// ---------- fundo: faixas de luz ----------
rect(10, 0, 44, SIZE, C.ray1);
rect(18, 0, 28, SIZE, C.ray2);
rect(26, 0, 12, SIZE, C.ray3);

function cards() {
// ---------- carta de trás ----------
outlined(() => poly([[9, 9], [28, 4], [35, 32], [16, 37]], C.white));
poly([[11.5, 11], [26.5, 7], [32.5, 30], [17.5, 34]], C.red);
poly([[19, 13], [27, 20], [23, 29], [16, 21]], C.orange);

// ---------- carta da frente, com o monstrinho ----------
outlined(() => poly([[27, 4], [52, 8], [48, 37], [23, 33]], C.white));
poly([[29.5, 6.5], [49.5, 9.8], [46, 34.5], [26, 31]], C.blue);
poly([[27.2, 24], [47.2, 27], [46, 34.5], [26, 31]], C.card);
dot(26, 27, C.card);   // ponto azul que sobra na borda esquerda
outlined(() => {
  poly([[31, 14], [33, 9], [35.5, 15]], C.yellow);           // chifres
  poly([[41, 16], [45, 11.5], [44.5, 18]], C.yellow);
  poly([[31, 16], [35, 13], [41, 14], [45, 18], [45, 25], [41, 28], [33, 27], [30, 22]], C.green);
});
rect(34, 18, 3, 4, C.white);
rect(40, 19, 3, 4, C.white);
rect(35, 20, 2, 2, C.ink);
rect(40, 21, 2, 2, C.ink);
rect(35, 24, 6, 1, C.greenDark);
rect(36, 25, 4, 1, C.ink);
for (const [x, y] of [[29, 28], [34, 29], [39, 30]]) {       // pedras de energia
  rect(x, y, 3, 3, C.greenDark);
  rect(x, y, 2, 2, C.gem);
}

}
cards();

// ---------- letreiro ----------
const FONT = {
  C: ['.###', '#...', '#...', '#...', '.###'],
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
  R: ['###.', '#..#', '###.', '#.#.', '#..#'],
  D: ['###.', '#..#', '#..#', '#..#', '###.'],
  H: ['#..#', '#..#', '####', '#..#', '#..#'],
  E: ['####', '#...', '###.', '#...', '####'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
};
function word(text, y, left = Math.round((SIZE - (text.length * 10 - 2)) / 2)) {   // letras de 8 pontos e 2 de espaço
  outlined(() => {
    [...text].forEach((ch, n) => {
      FONT[ch].forEach((row, j) => {
        [...row].forEach((p, i) => {
          // amarelo na metade de cima, laranja na de baixo
          if (p === '#') rect(left + n * 10 + i * 2, y + j * 2, 2, 2, j < 3 ? C.yellow : C.orange);
        });
      });
    });
  });
}
word('CARD', 39);
word('HERO', 51);

// ---------- saída ----------
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * PNG quadrado. `art` é a fração do lado ocupada pelo desenho (o resto prolonga o fundo, para
 * o ícone recortável); `radius` arredonda os cantos (fração do lado).
 */
function png(side, { art = 1, radius = 0 } = {}) {
  const raw = Buffer.alloc(side * (side * 4 + 1));
  const offset = (side * (1 - art)) / 2;
  const cell = (side * art) / SIZE;
  const r = side * radius;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const gx = Math.floor((x + 0.5 - offset) / cell);
      const gy = Math.floor((y + 0.5 - offset) / cell);
      const cx = Math.max(0, Math.min(SIZE - 1, gx));
      // fora do desenho: só as faixas de luz continuam
      const color = gy >= 0 && gy < SIZE && gx >= 0 && gx < SIZE ? grid[gy][gx] : grid[0][cx];
      const dx = Math.max(r - x - 0.5, x + 0.5 - (side - r), 0);
      const dy = Math.max(r - y - 0.5, y + 0.5 - (side - r), 0);
      const at = y * (side * 4 + 1) + 1 + x * 4;
      raw.set([...rgb(color), Math.hypot(dx, dy) > r ? 0 : 255], at);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** um retângulo por sequência de pontos da mesma cor; pontos vazios ficam transparentes */
function paths() {
  const parts = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W;) {
      let w = 1;
      while (x + w < W && grid[y][x + w] === grid[y][x]) w++;
      if (grid[y][x]) parts.push(`<path fill="${grid[y][x]}" d="M${x} ${y}h${w}v1h-${w}z"/>`);
      x += w;
    }
  }
  return parts.join('');
}

function svg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" shape-rendering="crispEdges">`
    + `<clipPath id="r"><rect width="${SIZE}" height="${SIZE}" rx="11"/></clipPath>`
    + `<g clip-path="url(#r)">${paths()}</g></svg>\n`;
}

mkdirSync(OUT, { recursive: true });
writeFileSync(path.join(OUT, 'icon-192.png'), png(192, { radius: 0.17 }));
writeFileSync(path.join(OUT, 'icon-512.png'), png(512, { radius: 0.17 }));
writeFileSync(path.join(OUT, 'maskable-512.png'), png(512, { art: 0.74 }));
writeFileSync(path.join(OUT, 'apple-touch-icon.png'), png(180));
writeFileSync(path.join(OUT, 'icon.svg'), svg());

// letreiro da tela inicial: as cartas e “CARD HERO” numa linha, sem fundo
[W, H] = [86, 52];
grid = Array.from({ length: H }, () => Array(W).fill(null));
ox = 12;
cards();
ox = 0;
word('CARD', 40, 2);
word('HERO', 40, 46);
writeFileSync(path.join(OUT, 'logo.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}" shape-rendering="crispEdges">${paths()}</svg>\n`);
console.log('ícones gerados em', OUT);

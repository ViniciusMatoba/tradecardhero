/**
 * Gera os ícones do app (arte própria: uma carta dourada com estrela sobre fundo índigo).
 * Uso: node web/ui/make-icons.mjs     -> escreve web/ui/icons/*.png e icon.svg
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'icons');

const BG_TOP = '#3d3389';
const BG_BOTTOM = '#14122b';
const BACK_CARD = '#ff4d79';
const CARD_TOP = '#ffe39a';
const CARD_BOTTOM = '#f29a2e';
const INNER = '#211d47';
const STAR = '#ffcf5c';

// geometria num quadro de 512 x 512
const rotate = (points, deg, cx, cy) => {
  const a = (deg * Math.PI) / 180;
  return points.map(([x, y]) => [
    cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
    cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
  ]);
};
function roundedRect(x, y, w, h, r) {
  const points = [];
  const corners = [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= 8; i++) {
      const a = ((start + i * 11.25) * Math.PI) / 180;
      points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return points;
}
function star(cx, cy, outer, inner, n) {
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = (i * Math.PI) / n - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

const SHAPES = [
  { points: rotate(roundedRect(120, 108, 210, 300, 26), -16, 256, 270), top: BACK_CARD, bottom: '#8f1c48' },
  { points: rotate(roundedRect(164, 96, 220, 316, 28), 9, 270, 256), top: CARD_TOP, bottom: CARD_BOTTOM },
  { points: rotate(roundedRect(184, 116, 180, 276, 16), 9, 270, 256), top: INNER, bottom: '#2f2870' },
  { points: rotate(star(274, 236, 82, 34, 5), 9, 270, 256), top: '#fff3c4', bottom: STAR },
  { points: rotate(star(274, 345, 24, 10, 4), 9, 270, 256), top: BACK_CARD, bottom: BACK_CARD },
];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function inside(points, x, y) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** @param {{size:number, rounded:boolean, scale:number}} o */
function raster({ size, rounded, scale }) {
  const SS = 4;
  const frame = roundedRect(0, 0, 512, 512, 112);
  const shapes = SHAPES.map((s) => {
    const points = s.points.map(([x, y]) => [256 + (x - 256) * scale, 256 + (y - 256) * scale]);
    const ys = points.map((p) => p[1]);
    return { points, min: Math.min(...ys), max: Math.max(...ys), top: hex(s.top), bottom: hex(s.bottom) };
  });
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) * 512) / size;
          const y = ((py + (sy + 0.5) / SS) * 512) / size;
          if (rounded && !inside(frame, x, y)) continue;
          let color = mix(hex(BG_TOP), hex(BG_BOTTOM), y / 512);
          for (const s of shapes) {
            if (y >= s.min && y <= s.max && inside(s.points, x, y)) color = mix(s.top, s.bottom, (y - s.min) / (s.max - s.min));
          }
          color.forEach((v, i) => { sum[i] += v; });
          covered++;
        }
      }
      const o = (py * size + px) * 4;
      if (covered) sum.forEach((v, i) => { rgba[o + i] = Math.round(v / covered); });
      rgba[o + 3] = Math.round((covered * 255) / (SS * SS));
    }
  }
  return rgba;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let c = 0xffffffff;
  for (const b of body) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function svg() {
  const path2 = (points) => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
  const grad = (id, top, bottom) =>
    `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>${grad('bg', BG_TOP, BG_BOTTOM)}${SHAPES.map((s, i) => grad(`g${i}`, s.top, s.bottom)).join('')}</defs>
<rect width="512" height="512" rx="112" fill="url(#bg)"/>
${SHAPES.map((s, i) => `<path fill="url(#g${i})" d="${path2(s.points)}"/>`).join('\n')}
</svg>
`;
}

mkdirSync(OUT, { recursive: true });
const FILES = [
  ['icon-192.png', { size: 192, rounded: true, scale: 1 }],
  ['icon-512.png', { size: 512, rounded: true, scale: 1 }],
  ['maskable-512.png', { size: 512, rounded: false, scale: 0.8 }],   // zona segura
  ['apple-touch-icon.png', { size: 180, rounded: false, scale: 0.92 }], // o iOS arredonda sozinho
];
for (const [name, options] of FILES) writeFileSync(path.join(OUT, name), png(options.size, raster(options)));
writeFileSync(path.join(OUT, 'icon.svg'), svg());
console.log('Ícones gerados em', OUT);

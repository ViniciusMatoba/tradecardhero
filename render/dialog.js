// Caixa de diálogo traduzida: quebra de linha (pura, testável no Node) e desenho em canvas 2D
// na resolução final, com fonte do sistema (acentos do português incluídos, nada é baixado).

export const FONT_STACK = 'ui-rounded, "SF Pro Rounded", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const LINE = 1.14; // altura de linha / corpo

/** Quebra um parágrafo em linhas que caibam em `maxW`. Palavras longas demais são divididas com hífen. */
export function wrapLine(line, maxW, width) {
  const out = [];
  let cur = '';
  for (let word of line.split(/[ \t]+/).filter(Boolean)) {
    const tryLine = cur ? `${cur} ${word}` : word;
    if (width(tryLine) <= maxW) { cur = tryLine; continue; }
    if (cur) out.push(cur);
    cur = '';
    while (width(word) > maxW && word.length > 2) {
      let n = word.length - 1;
      while (n > 1 && width(`${word.slice(0, n)}-`) > maxW) n--;
      out.push(`${word.slice(0, n)}-`);
      word = word.slice(n);
    }
    cur = word;
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

/**
 * Escolhe o corpo e as linhas para o texto caber em maxW x maxH.
 * Preferência: 1) quebras do tradutor (até 85% do corpo máximo); 2) requebrar cada linha; 3) requebrar tudo.
 * @param {string} text linhas separadas por \n
 * @param {(s:string, size:number)=>number} measure largura de `s` no corpo `size`
 * @returns {{size:number, lines:string[]}}
 */
export function layoutText(text, maxW, maxH, measure, { max = 8, min = 5 } = {}) {
  const src = String(text).replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  const fitsH = (n, s) => n * s * LINE - (LINE - 1) * s <= maxH + 1e-6;
  const fits = (lines, s) => fitsH(lines.length, s) && lines.every((l) => measure(l, s) <= maxW + 1e-6);
  const step = max / 32;

  for (let s = max; s >= max * 0.85 - 1e-6; s -= step) if (fits(src, s)) return { size: s, lines: src };
  const joined = src.join(' ');
  for (let s = max; s > 0.5; s -= step) {
    const width = (t) => measure(t, s);
    const each = src.flatMap((l) => wrapLine(l, maxW, width));
    if (fits(each, s)) return { size: s, lines: each };
    const all = wrapLine(joined, maxW, width);
    // abaixo do corpo mínimo confortável continua reduzindo: o texto nunca é cortado
    if (fits(all, s)) return { size: s, lines: all };
    if (s <= min && fits(src, s)) return { size: s, lines: src };
  }
  return { size: 0.5, lines: src };
}

/** Cor mais frequente do quadro original dentro do retângulo (acompanha fades e cenas escuras). */
export function boxColors(pixels, rect) {
  const count = new Map();
  const x1 = Math.min(160, Math.ceil(rect.x + rect.w)), y1 = Math.min(144, Math.ceil(rect.y + rect.h));
  for (let y = Math.max(0, rect.y | 0); y < y1; y++) {
    for (let x = Math.max(0, rect.x | 0); x < x1; x++) {
      const c = pixels[y * 160 + x];
      count.set(c, (count.get(c) || 0) + 1);
    }
  }
  let best = 0xffffffff, n = 0;
  // `paper`: o fundo é a cor clara mais frequente, mesmo que as letras ocupem mais área
  const luma = (c) => 0.299 * (c & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * ((c >> 16) & 255);
  for (const [c, k] of count) if (k > n && (!rect.paper || luma(c) > 128)) { best = c; n = k; }
  const r = best & 255, g = (best >> 8) & 255, b = (best >> 16) & 255;
  const light = 0.299 * r + 0.587 * g + 0.114 * b > 128;
  const css = (a) => `rgb(${a[0]},${a[1]},${a[2]})`;
  const mix = (t, to) => css([r, g, b].map((v, i) => Math.round(v + (to[i] - v) * t)));
  // cor das letras: a segunda mais frequente que contraste com o fundo
  let ink = null, m = 0;
  for (const [c, k] of count) if (k > m && Math.abs(luma(c) - luma(best)) > 50) { ink = c; m = k; }
  return {
    ink: ink === null ? (light ? '#171a2b' : '#f6f6f0') : css([ink & 255, (ink >> 8) & 255, (ink >> 16) & 255]),
    key: best >>> 0,
    flat: count.size < 2, // tela apagada ou em transicao: nao ha texto para cobrir
    fill: css([r, g, b]),
    text: light ? '#171a2b' : '#f6f6f0',
    border: light ? '#2b3252' : '#d9dcea',
    inner: mix(0.22, light ? [60, 80, 150] : [200, 210, 255]),
    tag: light ? '#2748b0' : '#f2c94c',
    tagText: light ? '#ffffff' : '#1c1a10',
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// os filtros de ampliação borram meio pixel para fora do texto original: o rótulo cobre essa sobra
const BLEED = 0.6;

/** Área total ocupada (caixa, etiqueta do nome e rótulos), em px do Game Boy. */
export function dialogBounds(dialog) {
  const labels = (dialog.labels ?? []).map((l) => ({ x: l.x - BLEED, y: l.y - BLEED, w: l.w + 2 * BLEED, h: l.h + 2 * BLEED }));
  const rects = [...labels, ...(dialog.w > 0 ? [boxBounds(dialog)] : [])];
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return {
    x, y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
}

function boxBounds(dialog) {
  const r = dialog.speaker && dialog.speakerRect;
  const above = dialog.speaker && !r ? Math.min(5, dialog.y) : 0;
  const x = Math.min(dialog.x, r ? r.x : dialog.x);
  const y = Math.min(dialog.y - above, r ? r.y : dialog.y);
  return {
    x, y,
    w: Math.max(dialog.x + dialog.w, r ? r.x + r.w : 0) - x,
    h: Math.max(dialog.y + dialog.h, r ? r.y + r.h : 0) - y,
  };
}

/**
 * Desenha a caixa. `s` = pixels de saída por pixel do Game Boy; (ox, oy) = origem em px do GB
 * correspondente ao canto (0,0) do contexto.
 */
export function drawDialog(ctx, dialog, colors, s, ox = 0, oy = 0) {
  for (const label of dialog.labels ?? []) drawLabel(ctx, label, label.colors ?? colors, s, ox, oy);
  if (!(dialog.w > 0)) return null; // so rotulos
  const x = (dialog.x - ox) * s, y = (dialog.y - oy) * s, w = dialog.w * s, h = dialog.h * s;
  ctx.save();
  ctx.fillStyle = colors.fill;
  ctx.fillRect(x, y, w, h); // cobre por inteiro o texto original
  const lw = Math.max(1, 0.9 * s);
  ctx.lineWidth = lw;
  ctx.strokeStyle = colors.border;
  roundRect(ctx, x + lw, y + lw, w - 2 * lw, h - 2 * lw, 3.5 * s);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, 0.5 * s);
  ctx.strokeStyle = colors.inner;
  roundRect(ctx, x + 2.2 * s, y + 2.2 * s, w - 4.4 * s, h - 4.4 * s, 2.4 * s);
  ctx.stroke();

  // etiqueta do nome: montada sobre a borda superior ou, se houver `speakerRect` (extensão opcional),
  // no lugar onde o jogo escreve o nome original
  const nameRect = dialog.speaker ? dialog.speakerRect : null;
  const tagH = 9;
  const tagTop = dialog.y >= 5 ? dialog.y - 4.5 : dialog.y + 1.5;
  let textTop = dialog.y + 3.8;
  if (dialog.speaker && !nameRect) textTop = Math.max(textTop, tagTop + tagH + 1);

  const font = (size, weight = 500) => `${weight} ${size * s}px ${FONT_STACK}`;
  const measure = (t, size) => { ctx.font = font(size); return ctx.measureText(t).width / s; };
  const padX = 4.5;
  const { size, lines } = layoutText(dialog.text, dialog.w - padX * 2, dialog.y + dialog.h - 3 - textTop, measure);
  ctx.fillStyle = colors.text;
  ctx.font = font(size);
  ctx.textBaseline = 'alphabetic';
  lines.forEach((line, i) => {
    ctx.fillText(line, x + padX * s, (textTop - oy + size * 0.82 + i * size * LINE) * s);
  });

  if (dialog.speaker) {
    if (nameRect) {
      ctx.fillStyle = colors.fill;
      ctx.fillRect((nameRect.x - ox) * s, (nameRect.y - oy) * s, nameRect.w * s, nameRect.h * s);
    }
    let size2 = 6.6;
    ctx.font = font(size2, 700);
    const maxName = nameRect ? nameRect.w - 8 : dialog.w - 16;
    const nameW = ctx.measureText(dialog.speaker).width / s;
    if (nameW > maxName) { size2 *= maxName / nameW; ctx.font = font(size2, 700); }
    const tw = ctx.measureText(dialog.speaker).width + 7 * s;
    const tx = nameRect ? (nameRect.x + 0.5 - ox) * s : x + 4 * s;
    const ty = nameRect ? (nameRect.y + (nameRect.h - tagH) / 2 - oy) * s : (tagTop - oy) * s;
    ctx.fillStyle = colors.tag;
    roundRect(ctx, tx, ty, tw, tagH * s, 3 * s);
    ctx.fill();
    ctx.lineWidth = Math.max(1, 0.6 * s);
    ctx.strokeStyle = colors.fill;
    ctx.stroke();
    ctx.fillStyle = colors.tagText;
    ctx.textBaseline = 'middle';
    ctx.fillText(dialog.speaker, tx + 3.5 * s, ty + tagH * s * 0.54);
  }
  ctx.restore();
  return { size, lines };
}

/** Texto fixo da tela (menu, nome de carta, descrição): cobre só o trecho original, sem moldura. */
function drawLabel(ctx, label, colors, s, ox, oy) {
  ctx.save();
  ctx.fillStyle = colors.fill;
  ctx.fillRect((label.x - BLEED - ox) * s, (label.y - BLEED - oy) * s, (label.w + 2 * BLEED) * s, (label.h + 2 * BLEED) * s);
  const font = (size) => `600 ${size * s}px ${FONT_STACK}`;
  const measure = (t, size) => { ctx.font = font(size); return ctx.measureText(t).width / s; };
  const { size, lines } = layoutText(label.text, label.w - 1, label.h - 0.4, measure, { max: 7.4, min: 4 });
  // 'auto' repete a cor das letras originais; cor fixa só vale em fundo claro
  ctx.fillStyle = label.ink === 'auto' ? colors.ink
    : label.ink && colors.text === '#171a2b' ? label.ink : colors.text;
  ctx.font = font(size);
  ctx.textBaseline = 'middle';
  // uma linha só fica centrada na altura; blocos começam no topo
  const top = lines.length === 1 ? label.y + label.h / 2 : label.y + size * 0.62;
  lines.forEach((line, i) => {
    ctx.fillText(line, (label.x + 0.4 - ox) * s, (top - oy + i * size * LINE) * s);
  });
  ctx.restore();
}

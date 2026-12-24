/**
 * Renderizador "clássico": desenha o framebuffer do emulador num canvas 2D, com filtros simples
 * e a caixa de diálogo traduzida. Mesma API do web/render/renderer.js; usado como reserva
 * quando aquele módulo falta ou falha, ou por escolha do usuário.
 */
const W = 160;
const H = 144;

/** Ampliação 2× que preserva contornos (EPX/Scale2x). */
export function scale2x(src, dst, w, h) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = src[i];
      const a = y > 0 ? src[i - w] : p;
      const d = y < h - 1 ? src[i + w] : p;
      const c = x > 0 ? src[i - 1] : p;
      const b = x < w - 1 ? src[i + 1] : p;
      const o = y * w * 4 + x * 2;
      dst[o] = c === a && c !== d && a !== b ? a : p;
      dst[o + 1] = a === b && a !== c && b !== d ? b : p;
      dst[o + w * 2] = d === c && d !== b && c !== a ? c : p;
      dst[o + w * 2 + 1] = b === d && b !== a && d !== c ? d : p;
    }
  }
}

/** Aproximação das cores do LCD do Game Boy Color (menos saturadas). */
function correct(src, dst) {
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    dst[i] = (r * 26 + g * 4 + b * 2) >> 5;
    dst[i + 1] = (g * 24 + b * 8) >> 5;
    dst[i + 2] = (r * 6 + g * 4 + b * 22) >> 5;
    dst[i + 3] = 255;
  }
}

export class ClassicRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    if (!this.ctx) throw new Error('Canvas 2D indisponível');
    this.source = () => null; // () => Uint8ClampedArray RGBA 160x144
    this.small = document.createElement('canvas');
    this.small.width = W;
    this.small.height = H;
    this.smallCtx = this.small.getContext('2d');
    this.image = this.smallCtx.createImageData(W, H);
    this.big = document.createElement('canvas');
    this.big.width = W * 2;
    this.big.height = H * 2;
    this.bigCtx = this.big.getContext('2d');
    this.bigImage = this.bigCtx.createImageData(W * 2, H * 2);
    this.options = { filter: 'nitido', colorCorrection: false };
    this.setOptions(options);
  }

  setOptions(options) { Object.assign(this.options, options); }
  setAssetPack() { /* sem pacote de arte no modo clássico */ }

  resize(cssWidth, cssHeight) {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${cssHeight}px`;
  }

  render(_videoState, dialog = null) {
    const fb = this.source();
    if (!fb) return;
    const { ctx, canvas, options } = this;
    if (options.colorCorrection) correct(fb, this.image.data);
    else this.image.data.set(fb);

    if (options.filter === 'hd') {
      scale2x(new Uint32Array(this.image.data.buffer), new Uint32Array(this.bigImage.data.buffer), W, H);
      this.bigCtx.putImageData(this.bigImage, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.big, 0, 0, canvas.width, canvas.height);
    } else {
      this.smallCtx.putImageData(this.image, 0, 0);
      ctx.imageSmoothingEnabled = options.filter === 'suave';
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.small, 0, 0, canvas.width, canvas.height);
    }
    if (dialog) this.drawDialog(dialog);
  }

  drawDialog({ x, y, w, h, speaker, text }) {
    const { ctx, canvas } = this;
    const s = canvas.width / W;
    const lines = String(text ?? '').split('\n');
    const pad = 4 * s;
    ctx.save();
    ctx.fillStyle = '#fffdf4';
    ctx.strokeStyle = '#2b2350';
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x * s + s, y * s + s, w * s - 2 * s, h * s - 2 * s, 4 * s);
    else ctx.rect(x * s + s, y * s + s, w * s - 2 * s, h * s - 2 * s);
    ctx.fill();
    ctx.stroke();

    let size = Math.min(9 * s, (h * s - 2 * pad) / Math.max(2, lines.length) / 1.22);
    const font = (px) => { ctx.font = `600 ${px}px system-ui, "Segoe UI", sans-serif`; };
    font(size);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
    const room = w * s - 2 * pad;
    if (widest > room) font((size *= room / widest));
    ctx.fillStyle = '#1b1636';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => ctx.fillText(line, x * s + pad, y * s + pad + i * size * 1.22));

    if (speaker) {
      font(7 * s);
      const tw = ctx.measureText(speaker).width + 8 * s;
      const top = Math.max(0, y * s - 8 * s);
      ctx.fillStyle = '#2b2350';
      ctx.fillRect(x * s + 3 * s, top, tw, 10 * s);
      ctx.fillStyle = '#ffcf5c';
      ctx.fillText(speaker, x * s + 7 * s, top + 1.5 * s);
    }
    ctx.restore();
  }
}

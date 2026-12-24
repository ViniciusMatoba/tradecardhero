// Reserva para navegadores sem WebGL2: canvas 2D. Sem pacote de arte; 'hd' vira EPX/Scale2x + suavização.

/** Scale2x (EPX): 160x144 -> 320x288. */
export function scale2x(src, dst, w = 160, h = 144) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, E = src[i];
      const B = y ? src[i - w] : E, H = y < h - 1 ? src[i + w] : E;
      const D = x ? src[i - 1] : E, F = x < w - 1 ? src[i + 1] : E;
      const o = y * 4 * w + x * 2, edge = B !== H && D !== F;
      dst[o] = edge && D === B ? D : E;
      dst[o + 1] = edge && B === F ? F : E;
      dst[o + 2 * w] = edge && D === H ? D : E;
      dst[o + 2 * w + 1] = edge && H === F ? F : E;
    }
  }
}

export class Canvas2DBackend {
  static create(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    return ctx ? new Canvas2DBackend(ctx) : null;
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.buffers = new Map();
  }

  get maxTexture() { return 2048; }

  setPack() {}

  _buffer(w, h) {
    let b = this.buffers.get(w);
    if (!b) {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const ctx = canvas.getContext('2d');
      const image = ctx.createImageData(w, h);
      this.buffers.set(w, (b = { canvas, ctx, image, data: new Uint32Array(image.data.buffer) }));
    }
    return b;
  }

  draw({ compositor, filter, ui }) {
    const ctx = this.ctx, { width, height } = ctx.canvas;
    let b;
    if (filter === 'hd') {
      b = this._buffer(320, 288);
      scale2x(compositor.pixels, b.data);
    } else {
      b = this._buffer(160, 144);
      b.data.set(compositor.pixels);
    }
    b.ctx.putImageData(b.image, 0, 0);
    ctx.imageSmoothingEnabled = filter !== 'nitido';
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(b.canvas, 0, 0, width, height);
    if (ui) ctx.drawImage(ui.canvas, ui.x, ui.y);
  }

  dispose() { this.buffers.clear(); }
}

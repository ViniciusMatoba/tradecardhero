// Renderizador HD do Card Hero (API: docs/CONTRATOS.md, seção 2; detalhes: docs/VISUAL.md).

import { Compositor } from './compose.js';
import { AssetPack, FrameHashes, QuadList, fetchPack } from './pack.js';
import { drawDialog, dialogBounds, boxColors } from './dialog.js';
import { GLBackend } from './gl.js';
import { Canvas2DBackend } from './canvas2d.js';

export { fetchPack as loadAssetPack };

export const FILTERS = ['nitido', 'suave', 'hd'];

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{filter?:'nitido'|'suave'|'hd', colorCorrection?:boolean, backend?:'auto'|'canvas2d'}} [options]
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = { filter: 'hd', colorCorrection: false, ...options };
    this.backend = (options.backend === 'canvas2d' ? null : GLBackend.create(canvas)) || Canvas2DBackend.create(canvas);
    if (!this.backend) throw new Error('sem WebGL2 nem canvas 2D');
    this.compositor = new Compositor();
    this.hashes = new FrameHashes();
    this.quads = new QuadList();
    this.pack = null;
    this.stats = { fallbackLines: 0, quads: 0 };
    this._packToken = 0;
    this._css = null;
    this._ui = null;       // caixa de diálogo já rasterizada
    this._uiCanvas = null;
    this._skip = (bank, tile, pal) => !!this.pack.find(this.hashes.tileHash(bank, tile), this.hashes.pal[8 + pal]);
  }

  get isWebGL() { return this.backend instanceof GLBackend; }

  setOptions(options = {}) {
    const before = this.options.filter;
    Object.assign(this.options, options);
    if (this.options.filter !== before && this._css) this.resize(...this._css);
  }

  /**
   * @param {object|null} pack objeto do pack.json (com `baseUrl` e/ou `images`) ou null.
   * @returns {Promise<{tiles:number, errors:string[]}>} resolve quando as imagens carregam.
   */
  async setAssetPack(pack) {
    const token = ++this._packToken;
    const loaded = !pack ? null : pack instanceof AssetPack ? pack : await AssetPack.load(pack, this.backend.maxTexture);
    if (token !== this._packToken) return { tiles: 0, errors: [] };
    // o canvas 2D de reserva não desenha arte HD: os gráficos originais continuam
    this.pack = this.isWebGL && loaded?.atlas ? loaded : null;
    this.backend.setPack(this.pack);
    return { tiles: loaded?.arts.length || 0, errors: loaded?.errors || [] };
  }

  /**
   * Ajusta o canvas para caber em cssWidth x cssHeight mantendo 10:9 (define largura/altura e style).
   * No modo 'nitido' usa só múltiplos inteiros de pixels físicos.
   */
  resize(cssWidth, cssHeight) {
    this._css = [cssWidth, cssHeight];
    const dpr = globalThis.devicePixelRatio || 1;
    let scale = Math.min(cssWidth / 160, cssHeight / 144) * dpr;
    if (this.options.filter === 'nitido') scale = Math.floor(scale + 1e-6);
    scale = Math.max(1, scale);
    const w = Math.round(160 * scale), h = Math.round(144 * scale);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    if (this.canvas.style) {
      this.canvas.style.width = `${w / dpr}px`;
      this.canvas.style.height = `${h / dpr}px`;
    }
  }

  /** Desenha um quadro. `videoState.frameBuffer` (opcional) cobre efeitos por scanline. */
  render(videoState, dialog = null) {
    if (!videoState) return;
    const c = this.canvas;
    if (!this._css && c.width === 300 && c.height === 150) this.resize(c.clientWidth || 480, 432);
    let skipSprite = null;
    if (this.pack) {
      this.hashes.begin(videoState);
      skipSprite = this._skip;
    }
    const correction = !!this.options.colorCorrection;
    this.compositor.compose(videoState, { correction, skipSprite });
    const quads = this.pack ? this.quads.build(videoState, this.pack, this.hashes) : null;
    this.stats.fallbackLines = this.compositor.fallbackLines;
    this.stats.quads = quads ? quads.count : 0;
    this.backend.draw({
      compositor: this.compositor,
      filter: FILTERS.includes(this.options.filter) ? this.options.filter : 'hd',
      quads,
      correction,
      ui: dialog ? this._dialog(dialog) : null,
    });
  }

  /** Rasteriza a caixa só quando algo muda. */
  _dialog(d) {
    const s = this.canvas.width / 160;
    const colors = boxColors(this.compositor.pixels, d);
    // rótulos de textos fixos: cada um com a cor do próprio fundo; área lisa (fade) fica sem rótulo
    const labels = (d.labels ?? []).map((l) => ({ ...l, colors: boxColors(this.compositor.pixels, l) }))
      .filter((l) => !l.colors.flat);
    const n = d.speakerRect;
    const key = `${s}|${colors.key}|${d.x},${d.y},${d.w},${d.h}|${n ? `${n.x},${n.y},${n.w},${n.h}` : ''}|`
      + `${d.speaker}|${d.text}`
      + labels.map((l) => `|${l.colors.key},${l.colors.ink},${l.x},${l.y},${l.w},${l.h},${l.text},${l.ink ?? ''}`).join('');
    if (this._ui?.key === key) return this._ui;
    if (d.labels) d = { ...d, labels };
    if (!(d.w > 0) && !labels.length) return null;
    const b = dialogBounds(d);
    const x = Math.floor(b.x * s), y = Math.floor(b.y * s);
    const w = Math.max(1, Math.ceil((b.x + b.w) * s) - x), h = Math.max(1, Math.ceil((b.y + b.h) * s) - y);
    const canvas = this._uiCanvas || (this._uiCanvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h) : document.createElement('canvas'));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const layout = drawDialog(ctx, d, colors, s, x / s, y / s);
    this._ui = { key, x, y, canvas, layout };
    return this._ui;
  }

  dispose() {
    this._packToken++;
    this.backend.dispose();
  }
}

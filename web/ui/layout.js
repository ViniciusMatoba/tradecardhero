/** Escolhe o arranjo (retrato, paisagem, largo) e o tamanho da tela 10:9 e dos controles. */

const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
const FRAME = 8;      // moldura (4 px de cada lado)
const MIN_PANEL = 210;
const PAD_SHARE = 0.4;     // em retrato: 60% para o jogo, 40% para os controles
const MAX_STRETCH = 1.35;  // quanto a imagem pode ficar mais alta que o original

/**
 * @param {{width:number, height:number, touch:boolean, integer?:boolean, fill?:boolean, dpr?:number, padScale?:number}} o
 *   width/height já sem as áreas seguras. `fill` estica a imagem na altura em retrato,
 *   porque a largura do celular não deixa crescer mantendo 10:9.
 * @returns {{layout:'portrait'|'landscape'|'wide', screenW:number, screenH:number,
 *            dpad:number, btn:number, pill:number, padH:number, panels:boolean}}
 */
export function computeLayout({ width, height, touch, integer = false, fill = false, dpr = 1, padScale = 1 }) {
  let layout;
  let maxW;
  let maxH;
  let side = 0;
  let padH = 0;
  if (touch && width > height * 1.05) {
    layout = 'landscape';
    side = clamp(140, width * 0.17, 230);
    maxW = width - 2 * side - FRAME;
    maxH = height - FRAME - 4;
  } else if (touch) {
    layout = 'portrait';
    padH = Math.round(Math.max(236, height * PAD_SHARE));
    maxW = width - FRAME - (width > 500 ? 24 : 0);
    maxH = height - 48 - padH - FRAME;
  } else {
    layout = 'wide';
    maxW = width - FRAME - 16;
    maxH = height - 52 - FRAME - 12;
  }

  let screenW = Math.max(160, Math.min(maxW, (maxH * 10) / 9));
  if (integer) {
    const k = Math.floor((screenW * dpr) / 160);
    if (k >= 1) screenW = (160 * k) / dpr;
  }
  let screenH = (screenW * 9) / 10;
  if (fill && !integer && layout === 'portrait') screenH = Math.max(screenH, Math.min(maxH, screenH * MAX_STRETCH));
  const panels = layout === 'wide' && (width - screenW - FRAME) / 2 >= MIN_PANEL;

  let dpad;
  if (layout === 'landscape') {
    const column = (width - screenW - FRAME) / 2;
    // A+B ocupam 2,3 × btn = 0,99 × dpad, então cabem na mesma coluna
    dpad = Math.min(column - 12, height * 0.48, 200);
  } else {
    if (layout === 'wide') padH = height - 48 - screenH - FRAME;
    dpad = Math.min(width * 0.41, padH - 74, 210);
  }
  const maxDpad = layout === 'landscape' ? (width - screenW - FRAME) / 2 - 8 : width / 2 - 12;
  dpad = Math.max(96, Math.min(dpad * padScale, maxDpad));
  return {
    layout,
    screenW,
    screenH,
    panels,
    padH: layout === 'portrait' ? padH : 0,
    dpad: Math.round(dpad),
    btn: Math.round(clamp(46, dpad * 0.43, 92)),
    pill: Math.round(clamp(66, dpad * 0.5, 96)),
  };
}

export class Layout {
  /**
   * @param {import('./settings.js').Settings} settings
   * @param {(cssW:number, cssH:number) => void} onScreenSize
   */
  constructor(settings, onScreenSize) {
    this.settings = settings;
    this.onScreenSize = onScreenSize;
    this.touchSeen = false;
    this.probe = document.getElementById('safe-probe');
    this.box = document.getElementById('screen-box');
    const again = () => this.schedule();
    window.addEventListener('resize', again);
    window.addEventListener('orientationchange', () => { again(); setTimeout(again, 300); });
    window.visualViewport?.addEventListener('resize', again);
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.touchSeen) { this.touchSeen = true; this.schedule(); }
    }, { capture: true });
  }

  wantsTouch() {
    const mode = this.settings.get('touch');
    if (mode !== 'auto') return mode === 'on';
    return this.touchSeen || matchMedia('(pointer: coarse)').matches;
  }

  schedule() {
    if (this.pending) return;
    this.pending = setTimeout(() => { this.pending = 0; this.apply(); }, 16);
  }

  apply() {
    const play = document.getElementById('play');
    if (play.hidden) return;
    const s = getComputedStyle(this.probe);
    const px = (v) => parseFloat(v) || 0;
    const width = document.documentElement.clientWidth - px(s.paddingLeft) - px(s.paddingRight);
    const height = window.innerHeight - px(s.paddingTop) - px(s.paddingBottom);
    const touch = this.wantsTouch();
    const l = computeLayout({
      width,
      height,
      touch,
      integer: this.settings.get('integerScale'),
      fill: this.settings.get('fill'),
      dpr: window.devicePixelRatio || 1,
      padScale: this.settings.get('padScale') / 100,
    });
    const body = document.body;
    body.dataset.layout = l.layout;
    body.classList.toggle('touch', touch);
    body.classList.toggle('panels', l.panels);
    const root = document.documentElement.style;
    root.setProperty('--dpad', `${l.dpad}px`);
    root.setProperty('--btn', `${l.btn}px`);
    root.setProperty('--pill', `${l.pill}px`);
    root.setProperty('--pad-h', `${l.padH}px`);
    root.setProperty('--pad-alpha', String(this.settings.get('padOpacity') / 100));
    this.box.style.width = `${l.screenW}px`;
    this.box.style.height = `${l.screenH}px`;
    this.onScreenSize(l.screenW, l.screenH);
  }
}

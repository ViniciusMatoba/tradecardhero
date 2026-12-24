/**
 * Controles de toque com multitoque (Pointer Events). Cada dedo é seguido separadamente
 * e continua valendo para o grupo onde começou (direcional, A/B, Start ou Select).
 */
import { BTN, abMask, dpadMask } from './touch-math.js';

export class TouchPad {
  /** @param {import('./input.js').Input} input @param {import('./settings.js').Settings} settings */
  constructor(input, settings) {
    this.input = input;
    this.settings = settings;
    /** @type {Map<number, {zone:string, mask:number}>} */
    this.pointers = new Map();
    this.mask = 0;

    this.dpad = document.getElementById('dpad');
    this.ab = document.getElementById('ab');
    this.keyA = document.getElementById('key-a');
    this.keyB = document.getElementById('key-b');
    this.arms = [...this.dpad.querySelectorAll('.arm')];
    this.pills = { select: document.getElementById('key-select'), start: document.getElementById('key-start') };

    const zones = {
      dpad: document.getElementById('pad-left'),
      ab: document.getElementById('pad-right'),
      select: document.getElementById('pad-select'),
      start: document.getElementById('pad-start'),
    };
    for (const [zone, el] of Object.entries(zones)) {
      el.addEventListener('pointerdown', (e) => this.down(zone, el, e));
      el.addEventListener('pointermove', (e) => this.move(e));
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        el.addEventListener(type, (e) => this.up(e));
      }
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      // impede rolagem, zoom por toque duplo e a lupa de seleção no iOS
      el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    }
    input.onRelease = () => this.reset();
  }

  down(zone, el, e) {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* ponteiro já liberado */ }
    this.pointers.set(e.pointerId, { zone, mask: this.maskAt(zone, e) });
    this.update();
  }

  move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p || (p.zone !== 'dpad' && p.zone !== 'ab')) return;
    e.preventDefault();
    p.mask = this.maskAt(p.zone, e);
    this.update();
  }

  up(e) {
    if (this.pointers.delete(e.pointerId)) this.update();
  }

  maskAt(zone, e) {
    if (zone === 'select') return BTN.select;
    if (zone === 'start') return BTN.start;
    if (zone === 'dpad') {
      const r = this.dpad.getBoundingClientRect();
      return dpadMask(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), r.width / 2);
    }
    const circle = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
    };
    return abMask(e.clientX, e.clientY, circle(this.keyA), circle(this.keyB));
  }

  update() {
    let mask = 0;
    for (const p of this.pointers.values()) mask |= p.mask;
    if (mask & ~this.mask && this.settings.get('haptics')) {
      try { navigator.vibrate?.(9); } catch { /* sem vibração */ }
    }
    this.mask = mask;
    this.input.setTouch(mask);
    this.paint();
  }

  paint() {
    const m = this.mask;
    this.keyA.classList.toggle('down-on', !!(m & BTN.a));
    this.keyB.classList.toggle('down-on', !!(m & BTN.b));
    this.pills.select.classList.toggle('down-on', !!(m & BTN.select));
    this.pills.start.classList.toggle('down-on', !!(m & BTN.start));
    for (const arm of this.arms) arm.classList.toggle('down-on', !!(m & BTN[arm.dataset.dir]));
  }

  reset() {
    this.pointers.clear();
    this.mask = 0;
    this.input.touchMask = 0;
    this.paint();
  }
}

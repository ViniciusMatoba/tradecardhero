/**
 * Junta teclado, gamepad e toque numa só máscara de botões.
 * Toques muito curtos (menores que um quadro) ficam "retidos" até o jogo lê-los uma vez.
 */
import { BTN, cleanMask } from './touch-math.js';

export class Input {
  /** @param {import('./settings.js').Settings} settings */
  constructor(settings) {
    this.settings = settings;
    this.keys = new Set();     // e.code pressionados
    this.keyMask = 0;
    this.padMask = 0;
    this.touchMask = 0;
    this.latched = 0;
    this.turboKey = false;
    this.turboPad = false;
    this.enabled = false;      // só durante o jogo
    this.gamepadName = '';
    this.padPrev = 0;
    /** ações: 'menu','pause','quickSave','quickLoad','fullscreen', ... */
    this.onAction = () => {};
    this.onPadButton = null;   // navegação de menu pelo gamepad
    this.capture = null;       // remapeamento de tecla

    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keyup(e));
    window.addEventListener('blur', () => this.releaseAll());
  }

  get turbo() { return this.turboKey || this.turboPad; }

  buttonForCode(code) {
    const map = this.settings.get('keys');
    for (const name of Object.keys(map)) if (map[name].includes(code)) return name;
    return null;
  }

  recompute() {
    let m = 0;
    for (const code of this.keys) {
      const name = this.buttonForCode(code);
      if (name) m |= BTN[name];
    }
    this.latched |= m & ~this.keyMask;
    this.keyMask = m;
  }

  keydown(e) {
    if (this.capture) {
      e.preventDefault();
      e.stopPropagation();
      const done = this.capture;
      this.capture = null;
      done(e.code === 'Escape' ? null : e.code);
      return;
    }
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
    // dentro de um diálogo o teclado navega o diálogo, não o jogo
    if (document.querySelector('dialog[open]')) return;

    const name = this.buttonForCode(e.code);
    if (name) {
      e.preventDefault();
      this.keys.add(e.code);
      this.recompute();
      return;
    }
    const actions = { Escape: 'menu', KeyP: 'pause', F2: 'quickSave', F4: 'quickLoad', KeyF: 'fullscreen', KeyM: 'mute' };
    if (e.code === 'Space') {
      e.preventDefault();
      this.turboKey = true;
    } else if (actions[e.code] && !e.repeat) {
      e.preventDefault();
      this.onAction(actions[e.code]);
    }
  }

  keyup(e) {
    if (e.code === 'Space') this.turboKey = false;
    if (this.keys.delete(e.code)) this.recompute();
  }

  setTouch(mask) {
    this.latched |= mask & ~this.touchMask;
    this.touchMask = mask;
  }

  releaseAll() {
    this.keys.clear();
    this.keyMask = this.touchMask = this.latched = 0;
    this.turboKey = false;
    this.onRelease?.();
  }

  /** Lê os gamepads; chamar uma vez por quadro de animação. */
  pollGamepad() {
    const pads = navigator.getGamepads?.() ?? [];
    let mask = 0;
    let turbo = false;
    let extra = false;
    let name = '';
    const swap = this.settings.get('swapPad');
    for (const pad of pads) {
      if (!pad?.connected) continue;
      name ||= pad.id;
      const down = (i) => !!pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5);
      if (down(swap ? 1 : 0) || down(swap ? 2 : 3)) mask |= BTN.a;
      if (down(swap ? 0 : 1) || down(swap ? 3 : 2)) mask |= BTN.b;
      if (down(8)) mask |= BTN.select;
      if (down(9)) mask |= BTN.start;
      if (down(12) || pad.axes[1] < -0.5) mask |= BTN.up;
      if (down(13) || pad.axes[1] > 0.5) mask |= BTN.down;
      if (down(14) || pad.axes[0] < -0.5) mask |= BTN.left;
      if (down(15) || pad.axes[0] > 0.5) mask |= BTN.right;
      if (down(5) || down(7)) turbo = true;
      if (down(16) || down(4)) extra = true;
    }
    this.gamepadName = name;
    this.turboPad = turbo;

    const combo = extra || (mask & (BTN.select | BTN.start)) === (BTN.select | BTN.start);
    const state = mask | (combo ? 256 : 0);
    const pressed = state & ~this.padPrev;
    this.padPrev = state;

    if (pressed & 256) this.onAction('menu');
    if (document.querySelector('dialog[open]')) {
      if (pressed && !(pressed & 256)) this.onPadButton?.(pressed);
      this.padMask = 0;
      return;
    }
    this.latched |= mask & ~this.padMask;
    this.padMask = mask;
  }

  /** Máscara para o próximo quadro emulado. */
  mask() {
    const m = this.keyMask | this.padMask | this.touchMask | this.latched;
    this.latched = 0;
    return cleanMask(m);
  }
}

/** Preferências (localStorage). A velocidade não é guardada: sempre começa em 1×. */

export const DEFAULT_KEYS = Object.freeze({
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  a: ['KeyX', 'KeyA'],
  b: ['KeyZ', 'KeyS'],
  start: ['Enter', 'NumpadEnter'],
  select: ['Backspace', 'ShiftRight'],
});

export const DEFAULTS = Object.freeze({
  filter: 'hd',            // 'nitido' | 'suave' | 'hd'
  renderer: 'hd',          // 'hd' (web/render) | 'classic' (framebuffer do emulador)
  colorCorrection: false,
  integerScale: false,
  ambient: true,
  fill: true,              // em retrato, estica a imagem para o jogo ficar maior
  icons: true,             // ícones da interface redesenhados (web/pack)
  translation: true,
  sound: true,
  volume: 80,              // 0..100
  touch: 'auto',           // 'auto' | 'on' | 'off'
  padScale: 100,           // %
  padOpacity: 100,         // %
  haptics: true,
  swapPad: false,
});

const KEY = 'cardhero.settings';
const CHOICES = { filter: ['nitido', 'suave', 'hd'], renderer: ['hd', 'classic'], touch: ['auto', 'on', 'off'] };
const RANGES = { volume: [0, 100], padScale: [70, 130], padOpacity: [30, 100] };

/** Mantém só valores válidos; o resto volta ao padrão. */
export function sanitize(raw) {
  const out = { ...DEFAULTS, keys: structuredClone(DEFAULT_KEYS), speed: 1 };
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const v = raw[k];
    if (typeof v !== typeof def) continue;
    if (CHOICES[k] && !CHOICES[k].includes(v)) continue;
    if (RANGES[k]) out[k] = Math.min(RANGES[k][1], Math.max(RANGES[k][0], v));
    else out[k] = v;
  }
  for (const b of Object.keys(DEFAULT_KEYS)) {
    const list = raw.keys?.[b];
    if (Array.isArray(list) && list.every((c) => typeof c === 'string')) out.keys[b] = [...list];
  }
  return out;
}

export class Settings {
  constructor() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* padrão */ }
    this.values = sanitize(raw);
    this.listeners = new Set();
  }

  get(name) { return this.values[name]; }

  set(name, value) {
    this.values[name] = value;
    this.persist();
    for (const fn of this.listeners) fn(name, value);
  }

  onChange(fn) { this.listeners.add(fn); }

  persist() {
    const { speed, ...rest } = this.values;
    try { localStorage.setItem(KEY, JSON.stringify(rest)); } catch { /* modo privado */ }
  }
}

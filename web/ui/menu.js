/** Menu (diálogo com abas), confirmação, avisos e navegação por gamepad. */
import { BTN } from './touch-math.js';
import { DEFAULT_KEYS } from './settings.js';
import { SLOTS } from './emulator.js';

export const BUTTON_LABELS = {
  up: 'Cima', down: 'Baixo', left: 'Esquerda', right: 'Direita', a: 'A', b: 'B', start: 'Start', select: 'Select',
};

export function keyLabel(code) {
  const named = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', NumpadEnter: 'Enter num.',
    Backspace: 'Backspace', ShiftRight: 'Shift dir.', ShiftLeft: 'Shift esq.', Space: 'Espaço',
  };
  return named[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}

export function toast(message, bad = false, tag = bad ? 'Ops' : 'Aviso') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = bad ? 'toast bad' : 'toast';
  el.textContent = message;
  el.dataset.tag = tag; // vira a etiqueta da caixa, como o nome de quem fala no jogo
  // um diálogo modal fica na camada de cima: os avisos vão para dentro dele
  const dialogs = document.querySelectorAll('dialog[open]');
  const host = dialogs.length ? dialogs[dialogs.length - 1] : document.body;
  if (box.parentElement !== host) host.append(box);
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), bad || message.length > 40 ? 6000 : 2600);
}

/** @returns {Promise<boolean>} */
export function confirmBox(text, yes = 'Confirmar') {
  const dialog = document.getElementById('confirm');
  document.getElementById('confirm-text').textContent = text;
  const ok = document.getElementById('confirm-yes');
  const no = document.getElementById('confirm-no');
  ok.textContent = yes;
  if (dialog.open) dialog.close('');
  dialog.returnValue = '';
  dialog.showModal();
  no.focus();
  return new Promise((resolve) => {
    ok.onclick = () => dialog.close('yes');
    no.onclick = () => dialog.close('');
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

export class Menu {
  /** @param {any} app fornece settings, store, input, emu e as ações (ver app.js) */
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('menu');
    this.bind();
    app.settings.onChange(() => this.refresh());
    app.input.onPadButton = (pressed) => this.pad(pressed);
  }

  get isOpen() { return this.el.open; }

  open(tab = 'game') {
    if (this.el.open) return;
    this.app.emu?.pause('menu');
    this.app.emu?.saveAll();
    this.app.input.releaseAll();
    this.showTab(tab);
    this.refresh();
    this.el.showModal();
  }

  close() {
    if (this.el.open) this.el.close();
  }

  showTab(name) {
    for (const t of this.el.querySelectorAll('[data-tab]')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
    for (const p of this.el.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
    if (name === 'states') this.renderSlots();
  }

  bind() {
    const { settings } = this.app;
    this.el.addEventListener('close', () => {
      this.app.input.capture = null;
      this.app.emu?.unpause('menu');
      document.activeElement?.blur?.();
    });
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) { this.close(); return; } // toque fora
      const el = e.target.closest('button');
      if (!el) return;
      if (el.hasAttribute('data-close')) this.close();
      else if (el.dataset.tab) this.showTab(el.dataset.tab);
      else if (el.dataset.value !== undefined) {
        const name = el.parentElement.dataset.setting;
        settings.set(name, name === 'speed' ? Number(el.dataset.value) : el.dataset.value);
      }
    });
    this.el.addEventListener('input', (e) => {
      const input = e.target;
      const name = input.dataset.setting;
      if (!name) return;
      settings.set(name, input.type === 'checkbox' ? input.checked : Number(input.value));
    });
  }

  refresh() {
    const { settings, emu, modules } = this.app;
    for (const seg of this.el.querySelectorAll('.seg')) {
      const value = String(settings.get(seg.dataset.setting));
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.value === value));
    }
    for (const input of this.el.querySelectorAll('input[data-setting]')) {
      const value = settings.get(input.dataset.setting);
      if (input.type === 'checkbox') input.checked = value;
      else {
        input.value = String(value);
        this.el.querySelector(`[data-bind="${input.dataset.setting}"]`).textContent = `${value}%`;
      }
    }
    const noTranslation = modules && !modules.Translator;
    this.el.querySelector('[data-setting="translation"]').disabled = noTranslation;
    document.getElementById('translation-note').textContent = noTranslation ? 'módulo de tradução indisponível' : '';
    if (modules) {
      const core = modules.coreKind === 'real' ? 'emulador' : 'núcleo de TESTE (emulador ausente)';
      const video = emu?.rendererKind ?? (modules.Renderer ? 'aprimorado' : 'clássico');
      this.el.querySelector('[data-bind="modules"]').textContent =
        `Núcleo: ${core} · Vídeo: ${video} · Tradução: ${modules.Translator ? 'disponível' : 'indisponível'}`;
    }
    document.getElementById('btn-restore').disabled = !this.app.hasBackup;
    this.renderKeys();
  }

  renderKeys() {
    const list = document.getElementById('keymap');
    const keys = this.app.settings.get('keys');
    list.replaceChildren(...Object.keys(DEFAULT_KEYS).map((name) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = BUTTON_LABELS[name];
      const current = document.createElement('span');
      for (const code of keys[name]) {
        const k = document.createElement('kbd');
        k.textContent = keyLabel(code);
        current.append(k, ' ');
      }
      const change = document.createElement('button');
      change.type = 'button';
      change.className = 'btn';
      change.textContent = 'Alterar';
      change.onclick = () => {
        change.textContent = 'Aperte uma tecla…';
        this.app.input.capture = (code) => {
          if (code) {
            const next = structuredClone(this.app.settings.get('keys'));
            for (const other of Object.keys(next)) next[other] = next[other].filter((c) => c !== code);
            next[name] = [code];
            this.app.input.releaseAll();
            this.app.settings.set('keys', next);
          } else {
            this.renderKeys();
          }
        };
      };
      li.append(label, current, change);
      return li;
    }));
  }

  async renderSlots() {
    const list = document.getElementById('slots');
    const running = !!this.app.emu;
    const records = await Promise.all(
      Array.from({ length: SLOTS }, (_, i) => this.app.store.get(`${this.app.prefix}state:${i + 1}`)),
    );
    list.replaceChildren(...records.map((rec, i) => {
      const slot = i + 1;
      const li = document.createElement('li');
      const thumb = rec?.thumb ? document.createElement('img') : document.createElement('div');
      thumb.className = 'thumb';
      if (rec?.thumb) { thumb.src = rec.thumb; thumb.alt = `Imagem do espaço ${slot}`; } else thumb.textContent = 'vazio';

      const meta = document.createElement('div');
      meta.className = 'meta';
      const title = document.createElement('b');
      title.textContent = slot === 1 ? 'Espaço 1 (rápido)' : `Espaço ${slot}`;
      const when = document.createElement('span');
      when.textContent = rec ? new Date(rec.savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
      meta.append(title, when);

      const acts = document.createElement('div');
      acts.className = 'acts';
      const button = (text, disabled, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.textContent = text;
        b.disabled = disabled;
        b.onclick = onClick;
        return b;
      };
      acts.append(
        button('Salvar', !running, async () => {
          if (rec && !(await confirmBox(`Substituir o estado do espaço ${slot}?`, 'Substituir'))) return;
          await this.app.saveSlot(slot);
          this.renderSlots();
        }),
        button('Carregar', !running || !rec, async () => {
          if (await this.app.loadSlot(slot)) this.close();
        }),
      );
      li.append(thumb, meta, acts);
      return li;
    }));
  }

  /** Navegação dos diálogos pelo gamepad. */
  pad(pressed) {
    const dialogs = document.querySelectorAll('dialog[open]');
    const top = dialogs[dialogs.length - 1];
    if (!top) return;
    const items = [...top.querySelectorAll('button, input')].filter((el) => !el.disabled && el.offsetParent !== null);
    const at = items.indexOf(document.activeElement);
    const range = document.activeElement?.type === 'range' ? document.activeElement : null;
    if (range && pressed & (BTN.left | BTN.right)) {
      if (pressed & BTN.right) range.stepUp(); else range.stepDown();
      range.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (pressed & (BTN.down | BTN.right)) items[(at + 1) % items.length]?.focus();
    else if (pressed & (BTN.up | BTN.left)) items[(at <= 0 ? items.length : at) - 1]?.focus();
    else if (pressed & BTN.a) items[at]?.click();
    else if (pressed & BTN.b) top.close();
  }
}

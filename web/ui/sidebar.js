/** Aproveitamento das laterais: histórico das falas traduzidas e fundo ambiente. */

const MAX = 80;
const AMBIENT_EVERY = 6; // redesenha o fundo a cada N quadros mostrados

/** Texto corrido de uma caixa, sem quebras nem a marca da opção escolhida. */
export function plainText(text) {
  return String(text ?? '').replace(/▶/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Acrescenta a fala à lista, ignorando a repetição da caixa que já está na tela. */
export function pushLine(lines, speaker, text) {
  const line = { speaker: speaker || '', text: plainText(text) };
  const last = lines[lines.length - 1];
  if (!line.text || (last && last.speaker === line.speaker && last.text === line.text)) return false;
  lines.push(line);
  if (lines.length > MAX) lines.shift();
  return true;
}

export class Sidebar {
  constructor() {
    this.lines = [];
    this.list = document.getElementById('history');
    this.empty = document.getElementById('history-empty');
    this.canvas = document.getElementById('ambient');
    this.ctx = this.canvas?.getContext('2d') ?? null;
    this.frames = 0;
  }

  /** @param {{speaker?:string, text?:string}|null} dialog */
  dialog(dialog) {
    if (!dialog || !this.list || !pushLine(this.lines, dialog.speaker, dialog.text)) return;
    const line = this.lines[this.lines.length - 1];
    const li = document.createElement('li');
    if (line.speaker) {
      const b = document.createElement('b');
      b.textContent = line.speaker;
      li.append(b);
    }
    li.append(line.text);
    const atEnd = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    this.list.append(li);
    while (this.list.children.length > this.lines.length) this.list.firstChild.remove();
    this.empty.hidden = true;
    if (atEnd) this.list.scrollTop = this.list.scrollHeight;
  }

  clear() {
    this.lines.length = 0;
    this.list?.replaceChildren();
    if (this.empty) this.empty.hidden = false;
  }

  /** Chamar logo depois de desenhar `source` (o canvas WebGL só é legível nesse instante). */
  ambient(source, enabled) {
    if (!this.canvas) return;
    this.canvas.hidden = !enabled;
    if (!enabled || !this.ctx || !source || this.frames++ % AMBIENT_EVERY) return;
    this.ctx.drawImage(source, 0, 0, this.canvas.width, this.canvas.height);
  }
}

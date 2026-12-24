/**
 * Descobre qual caixa de texto do jogo esta na tela e devolve a traducao (CONTRATOS.md, secao 3).
 * So usa gb.read(), gb.addExecHook() e gb.getVideoState(); nao altera o jogo. Detalhes e enderecos
 * em docs/TEXTOS.md. O texto japones nunca fica aqui: e lido da ROM do proprio usuario.
 *
 * Quatro fontes:
 *  - dialogo de mundo (motor 12:762B): estado em $C400-$C409, sem hooks;
 *  - fala de batalha (impressoras 00:12AB/1216/12B7 e 6B:48E7): hooks de execucao + mapa de tiles;
 *  - o resto (menus, confirmacoes, nomes de cartas, perfis, regras): le os tiles visiveis como texto
 *    (comparando com a fonte da ROM) e procura os trechos de pt.json "_telas";
 *  - textos desenhados como figura: reconhecidos pelo hash dos tiles (figuras.js).
 */

/**
 * @typedef {{x:number,y:number,w:number,h:number,text:string}} Label
 * @typedef {{x:number,y:number,w:number,h:number,speaker:(string|null),text:string,
 *   speakerRect?:{x:number,y:number,w:number,h:number}, labels?:Label[]}} Dialog
 * `speakerRect` e extensao opcional: onde o jogo escreve o nome na batalha.
 * `labels` e extensao opcional: textos fixos da tela, cada um no lugar do japones. Quando so ha labels,
 * a caixa principal vem vazia e fora da tela (w = h = 0, text = '').
 */

import FIGURES from './figuras.js';

const BATTLE_BANKS = new Set([0x61, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f]);
const DIALOG_BANKS = new Set([0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x2d, 0x54, 0x55, 0x56, 0x57,
  0x58, 0x59, 0x5a, 0x76, 0x7e, 0x13]);
const FONT_BANK = 0x64;
const FONT_ADDR = 0x63a0;

// romanizacao dos codigos de kana (para o nome digitado pelo jogador); indice = codigo - 0x3E / 0x91
const HIRA = ('a a i i u u e e o o ka ga ki gi ku gu ke ge ko go sa za shi ji su zu se ze so zo ta da chi ji _ ' +
  'tsu zu te de to do na ni nu ne no ha ba pa hi bi pi fu bu pu he be pe ho bo po ma mi mu me mo ya ya yu yu ' +
  'yo yo ra ri ru re ro').split(' ');
const KATA = ('a a i i u u e e o o ka ga ki gi ku gu ke ge ko go sa za shi ji su zu se ze so zo ta da chi ji _ ' +
  'tsu zu te de to do na ni nu ne no ha ba pa hi bi pi fu bu pu he be pe ho bo po ma mi').split(' ');
const EXTRA = {
  0x8c: 'wa', 0x90: 'n', 0x8f: 'o', 0x8e: '-', 0xd1: 'mu', 0xd2: 'me', 0xd3: 'mo', 0xd4: 'ya', 0xd5: 'ya',
  0xd6: 'yu', 0xd7: 'yu', 0xd8: 'yo', 0xd9: 'yo', 0xda: 'ra', 0xdb: 'ri', 0xdc: 'ru', 0xdd: 're', 0xde: 'ro',
  0xe0: 'wa', 0xe3: 'wo', 0xe4: 'n', 0xe5: 'vu', 0xe6: '-',
};
// codigos dos kana pequenos ya/yu/yo (fundem com a silaba anterior) e do "tsu" pequeno
const SMALL_Y = new Set([0x83, 0x85, 0x87, 0xd4, 0xd6, 0xd8]);
const SMALL_TSU = new Set([0x60, 0xb3]);

/**
 * Converte codigos da fonte do jogo em texto latino.
 * @param {number[]} codes
 * @returns {string}
 */
export function romanize(codes) {
  let out = '';
  let double = false;
  for (const c of codes) {
    if (c === 0xf0) { out += ' '; continue; }
    if (SMALL_TSU.has(c)) { double = true; continue; }
    let s;
    if (c < 10) s = String(c);
    else if (c < 36) s = String.fromCharCode(55 + c);
    else if (c >= 0x3e && c <= 0x8a) s = HIRA[c - 0x3e];
    else if (c >= 0x91 && c <= 0xcf) s = KATA[c - 0x91];
    else s = EXTRA[c] ?? '';
    if (!s || s === '_') continue;
    if (SMALL_Y.has(c) && out.endsWith('i')) {
      const head = out.slice(0, -1);
      s = /(sh|ch|j)$/.test(head) ? s.slice(1) : s;
      out = head;
    }
    if (s === '-') { out += out.slice(-1); continue; }
    if (double) { s = s[0] + s; double = false; }
    out += s;
  }
  out = out.trim();
  return out ? out[0].toUpperCase() + out.slice(1) : '';
}

/** FNV-1a 32 bits em 8 digitos hexadecimais. @param {number[]} bytes */
export function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const isWildcard = (b) => (b >= 0xf8 && b <= 0xfd) || b === 0x39 || (b >= 0x24 && b <= 0x26);
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');

const SPACE = 0xf0;   // tile liso ou glifo em branco
const WILD = -2;      // trecho variavel num modelo de tela
const ICONS = new Set([0x37, 0x3a, 0x3b]);
const INSERT = { A: [0xc432, 0x24], B: [0xc440, 0x25], C: [0xc44e, 0x26] };
const isGlyph = (c) => c >= 0 && c !== SPACE;
const isKana = (c) => (c >= 0x3e && c <= 0x8a) || c === 0x8c || (c >= 0x8e && c <= 0xcf) ||
  (c >= 0xd1 && c <= 0xde) || c === 0xe0 || (c >= 0xe3 && c <= 0xe6);

// Avisos de comando da batalha ("qual?", "mover?"): o jogo os desenha com sprites de letras azuis.
// Chave: FNV-1a dos bytes dos tiles da fileira; o desenho em si nao fica aqui.
const PROMPTS = {
  '64a56ffd': 'Mover?', '892af681': 'Usar?', '0d27c3a5': 'Alvo?', '8ae8e419': 'Qual?',
  ad9a240f: 'Onde?', '06154b97': 'Para onde?', be4d9c25: 'Chamar?',
};
const PROMPT_INK = '#2748b0';

/**
 * Desenho de um tile: 8 bytes com os pixels de tinta de cada linha, segundo o criterio `ink` (recebe os
 * dois planos da linha). null se nao ha tinta.
 */
function inkMask(data, at, ink) {
  let key = '';
  let any = 0;
  for (let i = 0; i < 16; i += 2) {
    const m = ink(data[at + i] ?? 0, data[at + i + 1] ?? 0) & 255;
    any |= m;
    key += String.fromCharCode(m);
  }
  return any ? key : null;
}
// a fonte usa fundo de cor 3 e tinta nas cores 1 (letras) e 2 (aspas)
const FONT_INK = (lo, hi) => ~(lo & hi);
// na tela o fundo pode ser outro: tenta os criterios nesta ordem
const SCREEN_INKS = [FONT_INK, (lo, hi) => lo & ~hi, (lo, hi) => ~lo & hi, (lo, hi) => lo | hi];

export class Translator {
  /**
   * @param {object} gb GameBoy (ou objeto com read, addExecHook, getVideoState)
   * @param {Record<string, any>} translations conteudo de pt.json
   */
  constructor(gb, translations) {
    this.gb = gb;
    this.active = true;
    /** caixas por endereco "BB:AAAA" */
    this.boxes = new Map();
    /** modelos das falas de batalha, por tamanho em bytes */
    this.templates = new Map();
    this.speakers = translations?._speakers ?? {};
    this.battle = null;       // fala de batalha em exibicao
    this.battleName = null;
    this.current = null;      // ultimo dialogo de mundo verificado

    for (const [key, entry] of Object.entries(translations ?? {})) {
      if (key.startsWith('_') || !entry?.boxes) continue;
      const bank = parseInt(key.slice(0, 2), 16);
      const addrs = entry.at ?? [key.slice(3)];
      entry.boxes.forEach((text, i) => {
        if (typeof text !== 'string' || !addrs[i]) return;
        const addr = parseInt(addrs[i], 16);
        const box = { id: `${hex(bank, 2)}:${hex(addr, 4)}`, text, speaker: entry.speakers?.[i] ?? null };
        if (this.boxes.has(box.id)) return;
        this.boxes.set(box.id, box);
        if (BATTLE_BANKS.has(bank)) {
          // o jogo omite o FE depois de uma linha cheia: compara sem as quebras
          const bytes = this.#string(bank, addr, 80).filter((b) => b !== 0xfe);
          let list = this.templates.get(bytes.length);
          if (!list) this.templates.set(bytes.length, list = []);
          list.push({ bytes, box });
        }
      });
    }
    this.dictionary = this.#readDictionary();
    this.#readFont();
    this.#readScreens(translations?._telas ?? []);
    this.tileCache = new Map();
    /** figuras indexadas pelo tile-ancora */
    this.figures = new Map();
    for (const f of FIGURES) {
      if (!this.figures.has(f[0])) this.figures.set(f[0], []);
      this.figures.get(f[0]).push(f);
    }
    this.hashCache = new Map();
    this.scan = { key: null, labels: [] };
    this.runs = new Map();

    this.unhook = [
      gb.addExecHook(0, 0x12ab, (r) => this.#onPrint(r, true)),
      gb.addExecHook(0, 0x1216, (r) => this.#onPrint(r, false)),
      gb.addExecHook(0, 0x12b7, (r) => this.#onName(r)),
      // falas dos oponentes: outro motor, mesmos tiles de destino (DE ali e a posicao no mapa)
      gb.addExecHook(0x6b, 0x48e7, (r) => this.#onPrint(r, true, 0x9090)),
    ];
  }

  dispose() {
    this.active = false;
    for (const off of this.unhook) off?.();
    this.battle = this.current = null;
  }

  /** Chamar apos cada runFrame(). @returns {Dialog|null} */
  update() {
    if (!this.active) return null;
    const video = this.gb.getVideoState();
    const box = this.#updateBattle(video) ?? this.#updateDialog(video);
    const grids = this.#grids(video);
    const labels = [...this.#scanScreen(video, box, grids), ...this.#figureLabels(video, grids, box),
      ...this.#prompts(video)];
    if (!labels.length) return box;
    if (box) return { ...box, labels };
    return { x: -16, y: -16, w: 0, h: 0, speaker: null, text: '', labels };
  }

  // ---------- leitura ----------
  #read(addr, bank) {
    return this.gb.read(addr, bank) & 0xff;
  }

  #word(addr, bank) {
    return this.#read(addr, bank) | (this.#read(addr + 1, bank) << 8);
  }

  /** bytes ate o FF (sem incluir) */
  #string(bank, addr, max) {
    const out = [];
    const banked = addr < 0x8000 ? bank : undefined;
    for (let i = 0; i < max; i++) {
      const b = this.#read(addr + i, banked);
      if (b === 0xff) break;
      out.push(b);
    }
    return out;
  }

  /** abreviacoes do dialogo (tabela 11:50D6, textos em 11:50F0) */
  #readDictionary() {
    const dict = new Map();
    for (let i = 0; i < 13; i++) {
      const code = this.#read(0x50d6 + 2 * i, 0x11);
      const at = 0x50f0 + this.#read(0x50d7 + 2 * i, 0x11);
      if (dict.has(code)) continue;
      const len = Math.min(this.#read(at, 0x11), 8);
      dict.set(code, Array.from({ length: len }, (_, k) => this.#read(at + 1 + k, 0x11)));
    }
    return dict;
  }

  // ---------- substituicoes ----------
  #stored(addr, max) {
    const codes = [];
    for (let i = 0; i < max; i++) {
      const b = this.#read(addr + i);
      if (b === 0xff) break;
      codes.push(b);
    }
    while (codes.length && codes[codes.length - 1] === 0xf0) codes.pop();
    return codes.every((c) => c === 0) ? [] : codes;
  }

  /**
   * Troca {P} {A} {B} {C}. O jogo imprime um caractere do buffer a cada byte $24/$25/$26 da caixa, entao
   * cada sequencia desses bytes e um pedaco do buffer (ex.: nome de 7 e quantidade de 1 no mesmo buffer):
   * a n-esima ocorrencia de uma marca na traducao recebe a n-esima sequencia.
   */
  #fill(text, id) {
    if (!text.includes('{')) return text;
    const used = { A: 0, B: 0, C: 0 };
    return text.replace(/\{([PABC])\}/g, (_, tag) => {
      if (tag === 'P') return this.#player();
      const [addr] = INSERT[tag];
      const runs = this.#insertRuns(id)[tag];
      const n = used[tag]++;
      let codes;
      if (n < runs.length) {
        const start = runs.slice(0, n).reduce((a, b) => a + b, 0);
        codes = Array.from({ length: runs[n] }, (_, i) => this.#read(addr + start + i));
        const end = codes.indexOf(0xff);
        if (end >= 0) codes.length = end;
        while (codes.length && codes[0] === SPACE) codes.shift();
        while (codes.length && codes[codes.length - 1] === SPACE) codes.pop();
      } else {
        codes = this.#stored(addr, 12);
      }
      return this.#name(codes) || '???';
    });
  }

  /** tamanhos das sequencias de insercao de cada marca na caixa "BB:AAAA" */
  #insertRuns(id) {
    let runs = id && this.runs.get(id);
    if (runs) return runs;
    runs = { A: [], B: [], C: [] };
    if (!id) return runs;
    const bank = parseInt(id.slice(0, 2), 16);
    let addr = parseInt(id.slice(3), 16);
    let last = 0;
    // dialogo de mundo: ate 4 linhas terminadas em FF; batalha: uma cadeia so
    for (let lines = BATTLE_BANKS.has(bank) ? 1 : 4; lines > 0 && addr < 0x8000; addr++) {
      const b = this.#read(addr, bank);
      if (b === 0xff) lines--;
      const tag = b === 0x24 ? 'A' : b === 0x25 ? 'B' : b === 0x26 ? 'C' : null;
      if (tag) {
        if (b === last) runs[tag][runs[tag].length - 1]++;
        else runs[tag].push(1);
      }
      last = b;
    }
    this.runs.set(id, runs);
    return runs;
  }

  #player() {
    return romanize(this.#stored(0xc497, 5)) || 'Jogador';
  }

  /** nome de carta ou de personagem conhecido, senao romanizacao */
  #name(codes) {
    const inner = codes.filter((c) => c !== 0xe8 && c !== 0xef);   // sem a aspa que abre o nome
    return this.names.get(inner.map((c) => this.canon[c]).join()) ?? romanize(inner);
  }

  #dialog(rect, box) {
    const speaker = box.speaker === null ? null : this.#fill(box.speaker, box.id);
    return { ...rect, speaker, text: this.#fill(box.text, box.id) };
  }

  // ---------- fala de batalha ----------
  #onName(r) {
    if (!this.active || ((r.d << 8) | r.e) !== 0x9040) return;
    const hl = (r.h << 8) | r.l;
    const codes = Array.from({ length: 5 }, (_, i) => this.#read(hl + i, hl < 0x8000 ? r.b & 0x7f : undefined));
    while (codes.length && codes[codes.length - 1] === 0xf0) codes.pop();
    this.battleName = this.speakers[fnv1a(codes)] ?? null;
  }

  #onPrint(r, story, dest = (r.d << 8) | r.e) {
    if (!this.active) return;
    const hl = (r.h << 8) | r.l;
    const bytes = this.#string(r.b & 0x7f, hl, 100).filter((b) => b !== 0xfe);
    const found = this.#templateMatch(bytes) ?? this.#templateMatch(this.#padName(bytes));
    if (found) {
      this.battle = { box: found.box, speaker: this.battleName, dest, snapshot: null, seen: 0 };
    } else if (this.battle) {
      const size = (r.a || 1) * 16;
      const overlaps = dest < this.battle.dest + 0x400 && dest + size > this.battle.dest;
      if (story || overlaps) this.battle = null;
    }
  }

  #templateMatch(bytes) {
    return this.templates.get(bytes.length)?.find((t) => t.bytes.every((b, i) => b === bytes[i] || isWildcard(b)));
  }

  /** o motor 6B encolhe o campo do nome do jogador (39 x5) ate o tamanho digitado: volta aos 5 bytes */
  #padName(bytes) {
    const name = this.#stored(0xc497, 5);
    while (name.length && name[name.length - 1] === SPACE) name.pop();
    if (!name.length || name.length >= 5) return bytes;
    const out = [];
    for (let i = 0; i < bytes.length; i++) {
      if (name.every((c, k) => bytes[i + k] === c)) {
        out.push(0x39, 0x39, 0x39, 0x39, 0x39);
        i += name.length - 1;
      } else out.push(bytes[i]);
    }
    return out;
  }

  #updateBattle(video) {
    const battle = this.battle;
    if (!battle) return null;
    const state = this.#read(0xc0b1);
    if (state !== 0x0a && state !== 0x0b) { this.battle = null; return null; }
    const tile = (battle.dest >> 4) & 0xff;
    let pos = this.#findTiles(video, [tile], 96);
    if (pos) {
      battle.y = pos.y;
    } else {
      // falas de 4 linhas rolam na area de 3: sem a primeira linha, vale o topo onde ela estava. Cada
      // linha usa 13 ou 14 tiles em sequencia depois dos da anterior.
      for (let k = 12; k <= 44 && battle.y !== undefined && !pos; k++) {
        pos = this.#findTiles(video, [(tile + k) & 0xff, (tile + k + 1) & 0xff, (tile + k + 2) & 0xff], 96);
      }
      if (pos) pos = { x: pos.x, y: battle.y };
    }
    if (!pos) { battle.seen = 0; return null; }
    // se o desenho do primeiro tile mudar depois de pronto, outra coisa ocupou a area
    const offset = battle.dest & 0x1fff;
    const data = String.fromCharCode(...video.vram0.subarray(offset, offset + 16));
    if (++battle.seen === 8) battle.snapshot = data;
    if (battle.snapshot !== null && data !== battle.snapshot) { this.battle = null; return null; }
    const box = { ...battle.box, speaker: battle.speaker };
    // a area da fala vai das colunas 6 a 19; o primeiro tile pode vir depois de espacos
    const dialog = this.#dialog({ x: 48, y: pos.y, w: 112, h: Math.min(40, 144 - pos.y) }, box);
    if (dialog.speaker) dialog.speakerRect = { x: 0, y: pos.y, w: 40, h: 8 };
    return dialog;
  }

  // ---------- dialogo de mundo ----------
  #updateDialog(video) {
    const base = this.#read(0xc400);
    const bank = this.#read(0xc405);
    const list = this.#word(0xc403);
    const line = this.#read(0xc409);
    if (base < 0x90 || base > 0x94 + 3 || !DIALOG_BANKS.has(bank) || list < 0x4000 || list > 0x7ffd || !line) {
      return (this.current = null);
    }
    // os 16 tiles da primeira linha ficam em sequencia no mapa visivel
    const first = ((base << 8) - 0x9000) >> 4;
    const pos = this.#findTiles(video, Array.from({ length: 16 }, (_, i) => (first + i) & 0xff), 0);
    if (!pos) return (this.current = null);

    // quando o jogo reimprime a caixa (ex.: "explicar de novo?"), a contagem de linhas passa do fim da
    // lista: entao vale a caixa anterior cujo comeco esta desenhado
    const slots = (base << 8) - 0x8000;
    let addr = 0;
    let box = null;
    for (let i = (line - 1) >> 2, exact = true; i >= 0 && i >= ((line - 1) >> 2) - 4; i--, exact = false) {
      addr = this.#word(list + 2 * i, bank);
      box = addr >= 0x4000 && addr < 0x8000 ? this.boxes.get(`${hex(bank, 2)}:${hex(addr, 4)}`) : null;
      if (box && !exact && !this.#glyphsMatch(video, bank, addr, slots)) box = null;
      if (box) break;
    }
    if (!box) return (this.current = null);

    if (this.#glyphsMatch(video, bank, addr, slots)) this.current = box;
    else if (this.#isBlank(video, slots)) this.current = null;
    if (!this.current) return null;
    const rect = { x: Math.max(0, pos.x - 8), y: pos.y, w: 144, h: Math.min(32, 144 - pos.y) };
    const dialog = this.#dialog(rect, this.current);
    dialog.text = this.#choice(video, dialog);
    return dialog;
  }

  /**
   * Caixas com duas opcoes: o cursor do jogo (sprites 8x8 de tiles 0x1E e 0x1F) fica escondido pela caixa
   * traduzida, entao a opcao marcada ganha um sinal no proprio texto.
   */
  #choice(video, rect) {
    const lines = rect.text.split('\n');
    const options = lines[lines.length - 1].match(/^\s+(\S.*?)\s{2,}(\S.*)$/);
    if (!options) return rect.text;
    let selected = -1;
    for (let i = 0; i < 160; i += 4) {
      const y = video.oam[i] - 16;
      const x = video.oam[i + 1] - 8;
      if (y >= rect.y && y < rect.y + rect.h && x >= 0 && x < 160 && (video.oam[i + 2] & 0xfe) === 0x1e) {
        selected = x < 64 ? 0 : 1;
        break;
      }
    }
    const mark = (n) => (selected === n ? '▶ ' : '   ');
    lines[lines.length - 1] = `      ${mark(0)}${options[1]}          ${mark(1)}${options[2]}`;
    // sem linhas em branco: com elas o texto nao cabe e o desenhista junta as opcoes a pergunta
    return lines.filter((l) => l.trim()).join('\n');
  }

  /** confere se os primeiros caracteres da caixa ja estao desenhados na VRAM */
  #glyphsMatch(video, bank, addr, vramOffset) {
    const codes = [];
    for (let i = 0; i < 20 && codes.length < 4; i++) {
      const b = this.#read(addr + i, bank);
      if (b === 0xff || (b >= 0x24 && b <= 0x26) || b === 0x39) break;
      codes.push(...(this.dictionary.get(b) ?? [b]));
    }
    return codes.slice(0, 4).every((code, i) => {
      for (let k = 0; k < 16; k++) {
        if (video.vram0[vramOffset + i * 16 + k] !== this.#read(FONT_ADDR + code * 16 + k, FONT_BANK)) return false;
      }
      return true;
    });
  }

  /** primeira linha da caixa ainda sem nenhum caractere */
  #isBlank(video, vramOffset) {
    const data = video.vram0;
    for (let i = 16; i < 8 * 16; i++) {
      if (data[vramOffset + i] !== data[vramOffset + (i & 15)]) return false;
    }
    return true;
  }

  /**
   * Procura uma sequencia horizontal de tiles na parte visivel (janela e depois fundo).
   * @returns {{x:number,y:number}|null} posicao na tela
   */
  #findTiles(video, tiles, minY) {
    const { lcdc, scx, scy, wx, wy, vram0 } = video;
    const match = (map, row, col) => tiles.every((t, i) => vram0[map + row * 32 + ((col + i) & 31)] === t);
    const windowOn = (lcdc & 0x20) !== 0 && wy < 144 && wx < 167;
    if (windowOn) {
      const map = lcdc & 0x40 ? 0x1c00 : 0x1800;
      for (let row = 0; wy + row * 8 < 144; row++) {
        for (let col = 0; col + tiles.length <= 21; col++) {
          const x = wx - 7 + col * 8;
          const y = wy + row * 8;
          if (y >= minY && match(map, row, col)) return { x: Math.max(0, x), y };
        }
      }
    }
    const map = lcdc & 0x08 ? 0x1c00 : 0x1800;
    for (let row = 0; row < 32; row++) {
      const y = (row * 8 - scy) & 0xff;
      if (y >= 144 || y < minY || (windowOn && y >= wy)) continue;
      for (let col = 0; col < 32; col++) {
        const x = (col * 8 - scx) & 0xff;
        if (x < 160 && match(map, row, col)) return { x, y };
      }
    }
    return null;
  }

  // ---------- avisos de comando (sprites) ----------
  /** @returns {Label[]} */
  #prompts(video) {
    const state = this.#read(0xc0b1);
    const { oam, lcdc, vram0, vram1 } = video;
    if ((state !== 0x0a && state !== 0x0b) || !oam || !(lcdc & 0x02) || lcdc & 0x04) return [];
    const rows = new Map();
    for (let i = 0; i < 160; i += 4) {
      const y = oam[i] - 16;
      const x = oam[i + 1] - 8;
      if (y < 0 || y >= 144 || x < 0 || x >= 160) continue;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x, tile: oam[i + 2], attr: oam[i + 3] });
    }
    const labels = [];
    for (const [y, sprites] of rows) {
      sprites.sort((a, b) => a.x - b.x);
      for (let start = 0, end = 1; end <= sprites.length; end++) {
        if (end < sprites.length && sprites[end].x - sprites[end - 1].x === 8) continue;
        const run = sprites.slice(start, end);
        start = end;
        if (run.length < 3 || run.length > 6) continue;
        const bytes = run.flatMap((s) => Array.from(
          (s.attr & 8 && vram1 ? vram1 : vram0).subarray(s.tile * 16, s.tile * 16 + 16)));
        const text = PROMPTS[fnv1a(bytes)];
        if (!text) continue;
        const x = run[0].x;
        // o portugues pode ser um pouco mais largo que o japones
        labels.push({ x, y, w: Math.min(160 - x, Math.max(run.length * 8, 44)), h: 8, text, ink: PROMPT_INK });
      }
    }
    return labels;
  }

  // ---------- textos desenhados como figura ----------
  #tileHash(data, at) {
    const key = String.fromCharCode.apply(null, data.subarray(at, at + 16));
    let hash = this.hashCache.get(key);
    if (hash === undefined) {
      if (this.hashCache.size > 4000) this.hashCache.clear();
      this.hashCache.set(key, hash = fnv1a(data.subarray(at, at + 16)));
    }
    return hash;
  }

  /** @returns {Label[]} */
  #figureLabels(video, grids, box) {
    const { oam, lcdc, vram0, vram1 } = video;
    // um sprite 8x8 encaixado numa celula (ex.: o kanji do dia da semana) vale no lugar do fundo
    const sprites = new Map();
    if (oam && lcdc & 0x02 && !(lcdc & 0x04)) {
      for (let i = 0; i < 160; i += 4) {
        const data = oam[i + 3] & 8 && vram1 ? vram1 : vram0;
        sprites.set((oam[i] - 16) * 256 + oam[i + 1] - 8, [data, oam[i + 2] * 16]);
      }
    }
    const found = [];
    for (const g of grids) {
      const hashes = [];
      const hashAt = (i) => {
        if (hashes[i] === undefined) {
          const x = g.x0 + (i % g.cols) * 8;
          const y = g.y0 + ((i / g.cols) | 0) * 8;
          const [data, at] = sprites.get(y * 256 + x) ??
            (g.src[i] >= 0x2000 ? [vram1, g.src[i] - 0x2000] : [vram0, g.src[i]]);
          hashes[i] = g.src[i] < 0 ? '' : this.#tileHash(data, at);
        }
        return hashes[i];
      };
      for (let i = 0; i < g.src.length; i++) {
        for (const [, ac, ar, cols, rows, region, text, width, paper] of this.figures.get(hashAt(i)) ?? []) {
          const c0 = (i % g.cols) - ac;
          const r0 = ((i / g.cols) | 0) - ar;
          if (c0 < 0 || r0 < 0 || c0 + cols > g.cols || r0 + rows > g.rows) continue;
          const cells = [];
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push((r0 + r) * g.cols + c0 + c);
          const joined = cells.map(hashAt).join('');
          if (fnv1a(Array.from(joined, (ch) => ch.charCodeAt(0))) !== region) continue;
          const x = Math.max(0, g.x0 + c0 * 8);
          const y = Math.max(0, g.y0 + r0 * 8);
          const w = Math.min(160 - x, width || cols * 8);
          const h = Math.min(144 - y, rows * 8);
          found.push({ g, cells, label: { x, y, w, h, text, ink: 'auto', ...(paper && { paper: true }) } });
        }
      }
    }
    // figuras maiores primeiro; nenhum tile entra em duas, nem sob a caixa de fala
    found.sort((a, b) => b.cells.length - a.cells.length);
    const used = new Map(grids.map((g) => [g, new Set()]));
    return found.filter(({ g, cells, label }) => {
      if (box && label.x < box.x + box.w && label.x + label.w > box.x &&
        label.y < box.y + box.h && label.y + label.h > box.y) return false;
      if (cells.some((i) => used.get(g).has(i))) return false;
      for (const i of cells) used.get(g).add(i);
      return true;
    }).map((f) => f.label);
  }

  // ---------- textos fixos: leitura dos tiles visiveis ----------

  /** desenho de cada glifo da fonte; codigos com o mesmo desenho viram um so (`canon`) */
  #readFont() {
    this.canon = Uint8Array.from({ length: 256 }, (_, i) => i);
    this.glyphs = new Map();
    const font = Array.from({ length: 0xf4 * 16 }, (_, i) => this.#read(FONT_ADDR + i, FONT_BANK));
    for (let c = 0; c < 0xf4; c++) {
      const mask = inkMask(font, c * 16, FONT_INK);
      if (!mask) this.canon[c] = SPACE;
      else if (this.glyphs.has(mask)) this.canon[c] = this.glyphs.get(mask);
      else this.glyphs.set(mask, c);
    }
    // alguns menus desenham o glifo uma linha de pixels acima
    for (let c = 0; c < 0xf4; c++) {
      const mask = inkMask([...font.slice(c * 16 + 2, c * 16 + 16), 255, 255], 0, FONT_INK);
      if (mask && !this.glyphs.has(mask)) this.glyphs.set(mask, this.canon[c]);
    }
  }

  /** linhas de codigos de um endereco de "_telas" (formato em text/telas.txt) */
  #readSpec(spec) {
    return spec.split('|').flatMap((part) => {
      const lines = [[]];
      for (const seg of part.split(',')) {
        if (seg === '*') { lines.at(-1).push(WILD); continue; }
        const m = /^([0-9A-F]{2}):([0-9A-F]{4})(?:\+(\d+))?$/.exec(seg);
        if (!m) return [];
        const bank = parseInt(m[1], 16);
        const addr = parseInt(m[2], 16);
        for (let i = 0; i < Number(m[3] ?? 96); i++) {
          const b = this.#read(addr + i, bank);
          if (b === 0xff) break;
          const line = lines.at(-1);
          if (b === 0xfe) lines.push([]);
          else if (isWildcard(b)) { if (line.at(-1) !== WILD) line.push(WILD); }
          else if (!ICONS.has(b)) line.push(this.canon[b]);
        }
      }
      return lines;
    });
  }

  #template(lines, text) {
    const out = [];
    let size = 0;
    for (const codes of lines) {
      const tokens = [];
      let gap = 0;
      for (const c of codes) {
        if (c === SPACE) { gap++; continue; }
        tokens.push({ c, gap });
        gap = 0;
        if (c !== WILD) size++;
      }
      if (tokens.length) out.push({ indent: tokens[0].gap, tokens });
    }
    return size < 2 ? null : { lines: out, text, size };
  }

  #readScreens(list) {
    /** modelos indexados pelo primeiro caractere fixo */
    this.screens = new Map();
    /** nomes proprios por codigos */
    this.names = new Map();
    this.playerTemplate = null;
    const seen = new Set();
    for (const [spec, raw] of list) {
      const lines = this.#readSpec(spec);
      const named = raw.startsWith('@');
      const text = named ? raw.slice(1) : raw;
      if (named) {
        const key = lines[0]?.join();
        if (key && !this.names.has(key)) this.names.set(key, text);
      }
      const tpl = this.#template(lines, text);
      if (!tpl) continue;
      const id = JSON.stringify(tpl.lines);
      if (seen.has(id)) continue;
      seen.add(id);
      this.#index(this.screens, tpl);
    }
    for (const list2 of this.screens.values()) list2.sort((a, b) => b.size - a.size);
  }

  #index(map, tpl) {
    const anchor = tpl.lines[0].tokens.find((t) => t.c !== WILD);
    let list = map.get(anchor.c);
    if (!list) map.set(anchor.c, list = []);
    list.push(tpl);
  }

  #decodeTile(data, at) {
    const lo = data[at];
    const hi = data[at + 1];
    if ((lo === 0 || lo === 255) && (hi === 0 || hi === 255)) {
      let flat = true;
      for (let i = 2; flat && i < 16; i += 2) flat = data[at + i] === lo && data[at + i + 1] === hi;
      if (flat) return SPACE;
    }
    const key = String.fromCharCode.apply(null, data.subarray(at, at + 16));
    let code = this.tileCache.get(key);
    if (code === undefined) {
      code = -1;
      for (const ink of SCREEN_INKS) {
        const mask = inkMask(data, at, ink);
        if (mask && this.glyphs.has(mask)) { code = this.glyphs.get(mask); break; }
      }
      if (this.tileCache.size > 4000) this.tileCache.clear();
      this.tileCache.set(key, code);
    }
    return code;
  }

  /** grades de caracteres visiveis: janela e fundo */
  #grids(video) {
    const { lcdc, scx, scy, wx, wy, vram0, vram1, oam } = video;
    if (!(lcdc & 0x80)) return [];
    const windowOn = (lcdc & 0x20) !== 0 && wy < 144 && wx < 167;
    const grid = (map, r0, c0, rows, cols, x0, y0, hidden) => {
      const n = rows * cols;
      const g = { rows, cols, x0, y0, code: new Int16Array(n), paint: new Uint8Array(n),
        busy: new Uint8Array(n), used: new Uint8Array(n), src: new Int32Array(n).fill(-1) };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (hidden?.(x0 + c * 8, y0 + r * 8)) { g.code[i] = -1; continue; }
          const at = map + ((r0 + r) & 31) * 32 + ((c0 + c) & 31);
          const tile = vram0[at];
          const attr = vram1?.[at] ?? 0;
          const data = attr & 8 ? vram1 : vram0;
          const offset = (lcdc & 0x10) || tile >= 128 ? tile * 16 : 0x1000 + tile * 16;
          g.src[i] = offset + (attr & 8 ? 0x2000 : 0);
          const code = this.#decodeTile(data, offset);
          g.code[i] = code !== SPACE && attr & 0x60 ? -1 : code;
          g.paint[i] = attr & 7;
        }
      }
      return g;
    };
    const grids = [];
    if (windowOn) {
      const x0 = wx - 7;
      grids.push(grid(lcdc & 0x40 ? 0x1c00 : 0x1800, 0, 0, Math.ceil((144 - wy) / 8),
        Math.min(21, Math.ceil((160 - x0) / 8)), x0, wy));
    }
    const limit = windowOn && wx <= 7 ? wy : 144;
    const x0 = -(scx & 7);
    const y0 = -(scy & 7);
    if (limit > 0) {
      grids.push(grid(lcdc & 0x08 ? 0x1c00 : 0x1800, scy >> 3, scx >> 3, Math.ceil((limit - y0) / 8),
        Math.ceil((160 - x0) / 8), x0, y0, windowOn ? (x, y) => y >= wy || (y + 8 > wy && x + 8 > wx - 7) : null));
    }
    // celulas com sprites (cursor, personagens): a traducao nao se estende sobre elas
    if (lcdc & 0x02) {
      const height = lcdc & 0x04 ? 16 : 8;
      for (let i = 0; i < 160; i += 4) {
        const y = oam[i] - 16;
        const x = oam[i + 1] - 8;
        if (y <= -height || y >= 144 || x <= -8 || x >= 160) continue;
        for (const g of grids) {
          for (let r = Math.max(0, (y - g.y0) >> 3); r < g.rows && g.y0 + r * 8 < y + height; r++) {
            for (let c = Math.max(0, (x - g.x0) >> 3); c < g.cols && g.x0 + c * 8 < x + 8; c++) {
              g.busy[r * g.cols + c] = 1;
            }
          }
        }
      }
    }
    return grids;
  }

  /** o modelo esta escrito a partir da celula (linha, coluna) do primeiro caractere fixo? */
  #match(g, row0, col0, tpl) {
    const at = (r, c) => (c >= 0 && c < g.cols ? g.code[r * g.cols + c] : SPACE);
    const cells = [];
    const captures = [];
    const capture = (r, from, to) => {
      const codes = [];
      for (let c = from; c < to; c++) { codes.push(at(r, c)); cells.push(r * g.cols + c); }
      captures.push(codes);
    };
    let row = row0;
    let col = col0;
    let margin = col0;
    for (let li = 0; li < tpl.lines.length; li++) {
      const { indent, tokens } = tpl.lines[li];
      let k = 0;
      if (li === 0 && tokens[0].c === WILD) {
        let end = col0 - (tokens[1]?.gap ?? 0);
        // nome mais curto que o campo deixa brancos antes do que segue ("Nome  no Deck")
        while (end > 0 && col0 - end < 5 && at(row, end - 1) === SPACE) end--;
        let from = end;
        while (from > 0 && end - from < 8 && isGlyph(at(row, from - 1))) from--;
        if (from === end) return null;
        capture(row, from, end);
        margin = from;
        col = end;
        k = 1;
      } else if (li > 0) {
        if (isKana(at(row, col))) return null;   // a linha de cima continua: e outro texto
        const want = margin + indent - tpl.lines[0].indent;
        let next = row + 1;
        while (next <= row + 3 && next < g.rows && at(next, want) !== tokens[0].c) next++;
        if (next > row + 3 || next >= g.rows) return null;
        row = next;
        col = want;
      }
      for (let first = k === 0; k < tokens.length; k++, first = false) {
        const { c: code, gap } = tokens[k];
        let pos = first ? col : col + gap;
        // texto variavel mais curto que o campo (nome de carta) deixa brancos antes do que segue
        if (k && tokens[k - 1].c === WILD) while (pos < g.cols - 1 && pos - col < 5 && at(row, pos) === SPACE) pos++;
        if (code === WILD) {
          const after = tokens[k + 1];
          let end = pos;
          while (end < g.cols && end - pos < 10 && isGlyph(at(row, end)) &&
            !(after && !after.gap && end > pos && at(row, end) === after.c)) end++;
          if (end === pos) return null;
          capture(row, pos, end);
          col = end;
          continue;
        }
        if (pos < g.cols && at(row, pos) === code) {
          cells.push(row * g.cols + pos);
          col = pos + 1;
          continue;
        }
        // o jogo quebra a linha por largura: continua na margem, uma ou duas linhas abaixo
        if (first || isGlyph(at(row, col))) return null;
        let found = false;
        for (let r = row + 1; r <= row + 2 && r < g.rows && !found; r++) {
          for (let c = margin; c <= margin + 1 && !found; c++) {
            if (at(r, c) === code) { row = r; col = c; found = true; }
          }
        }
        if (!found) return null;
        cells.push(row * g.cols + col);
        col++;
      }
    }
    // nao aceita pedaco de uma palavra maior
    if (isKana(at(row0, margin - 1)) || isKana(at(row, col))) return null;
    return { g, cells, captures, tpl };
  }

  #findTemplates(g, extra) {
    const found = [];
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const code = g.code[r * g.cols + c];
        if (!isGlyph(code)) continue;
        for (const list of [this.screens.get(code), extra.get(code)]) {
          if (!list) continue;
          for (const tpl of list) {
            const m = this.#match(g, r, c, tpl);
            if (m) found.push(m);
          }
        }
      }
    }
    return found;
  }

  /** retangulo do trecho, alargado sobre o fundo liso vizinho quando o portugues e maior */
  #labelRect(match, text) {
    const { g, cells } = match;
    let r0 = g.rows;
    let r1 = 0;
    let c0 = g.cols;
    let c1 = 0;
    for (const i of cells) {
      const r = (i / g.cols) | 0;
      const c = i % g.cols;
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r + 1);
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c + 1);
    }
    const paint = g.paint[cells[0]];
    const free = (r, c) => {
      const i = r * g.cols + c;
      return r < g.rows && c >= 0 && c < g.cols && g.x0 + c * 8 + 8 <= 160 && g.code[i] === SPACE &&
        !g.used[i] && !g.busy[i] && g.paint[i] === paint;
    };
    const every = (from, to, fn) => { for (let i = from; i < to; i++) if (!fn(i)) return false; return true; };
    const lines = text.split('\n');
    const longest = Math.max(...lines.map((l) => l.length));
    // ~2 letras por celula no corpo normal
    const width = Math.ceil(longest / 2) + (longest > 2 ? 1 : 0);
    while (c1 - c0 < width && every(r0, r1, (r) => free(r, c1))) c1++;
    // trecho muito estreito (ex.: nome escrito em coluna): alarga tambem para a esquerda
    while (c1 - c0 < Math.min(width, 3) && every(r0, r1, (r) => free(r, c0 - 1))) c0--;
    const needed = Math.max(lines.length, Math.ceil(text.length / Math.max(1, (c1 - c0) * 1.8)));
    const limit = Math.min(r1 - r0 + 3, needed);
    while (r1 - r0 < limit && every(c0, c1, (c) => free(r1, c))) r1++;
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) g.used[r * g.cols + c] = 1;
    const x = Math.max(0, g.x0 + c0 * 8);
    const y = Math.max(0, g.y0 + r0 * 8);
    return { x, y, w: Math.min(160, g.x0 + c1 * 8) - x, h: Math.min(144, g.y0 + r1 * 8) - y };
  }

  /** @returns {Label[]} textos fixos visiveis, fora da area da caixa `box` */
  #scanScreen(video, box, grids) {
    if (!this.screens.size) return [];
    const name = this.#stored(0xc497, 5);
    const rects = box ? [box, box.speakerRect].filter(Boolean) : [];
    // a tela so e reexaminada quando algo nela muda
    let key = `${name}|${rects.map((r) => `${r.x},${r.y},${r.w},${r.h}`)}`;
    for (const g of grids) {
      key += `|${g.x0},${g.y0}|${String.fromCharCode.apply(null, new Uint16Array(g.code.buffer))}`;
      key += String.fromCharCode.apply(null, g.busy) + String.fromCharCode.apply(null, g.paint);
    }
    if (key === this.scan.key) return this.scan.labels;

    // o nome digitado aparece sozinho em varias telas
    const extra = new Map();
    const playerTpl = this.#template([name.map((c) => this.canon[c])], '{P}');
    if (playerTpl) this.#index(extra, playerTpl);

    const found = [];
    for (const g of grids) {
      for (const r of rects) {
        for (let i = 0; i < g.code.length; i++) {
          const x = g.x0 + (i % g.cols) * 8;
          const y = g.y0 + ((i / g.cols) | 0) * 8;
          if (x + 8 > r.x && x < r.x + r.w && y + 8 > r.y && y < r.y + r.h) g.used[i] = 1;
        }
      }
      found.push(...this.#findTemplates(g, extra));
    }
    // trechos maiores primeiro; nenhum caractere e traduzido duas vezes
    found.sort((a, b) => b.tpl.size - a.tpl.size || b.cells.length - a.cells.length);
    const taken = found.filter((m) => {
      if (m.cells.some((i) => m.g.used[i])) return false;
      for (const i of m.cells) m.g.used[i] = 1;
      return true;
    });
    const labels = taken.map((m) => {
      let n = 0;
      const text = m.tpl.text.replace(/\{([PAB])\}/g, (_, tag) =>
        (tag === 'P' ? this.#player() : this.#name(m.captures[n++] ?? []) || '???'));
      return { ...this.#labelRect(m, text), text };
    });
    this.scan = { key, labels };
    return labels;
  }
}

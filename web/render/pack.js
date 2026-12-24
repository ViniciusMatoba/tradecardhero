// Pacote de arte HD: substituição de tiles 8x8 identificados por hash (docs/CONTRATOS.md, seção 2).
//
// pack.json: { "version":1, "tiles": { "<tileHash>[:<palHash>]": { "src":"arquivo.png",
//              // opcionais (extensões):
//              "x":0, "y":0, "w":32, "h":32,   // recorte dentro de uma folha maior
//              "recolor": true                  // arte em tons de cinza, colorida pela paleta atual
//              // ou "recolor": "mix": R, G e B = cobertura das cores 1, 2 e 3 da paleta (resto = cor 0)
//            } } }

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** FNV-1a de 32 bits sobre bytes[off .. off+len). */
export function fnv1a(bytes, off = 0, len = bytes.length - off) {
  let h = FNV_OFFSET;
  for (let i = off; i < off + len; i++) h = Math.imul(h ^ bytes[i], FNV_PRIME);
  return h >>> 0;
}

export const hex8 = (h) => h.toString(16).padStart(8, '0');

/** Hashes dos tiles e paletas do quadro atual, calculados sob demanda. */
export class FrameHashes {
  constructor() {
    this.stamp = 0;
    this.tileStamp = new Uint32Array(768);
    this.tile = new Uint32Array(768);
    this.pal = new Uint32Array(16); // 0..7 fundo, 8..15 sprites
    this.vs = null;
  }
  /** @param {object} vs videoState */
  begin(vs) {
    this.vs = vs;
    this.stamp++;
    for (let p = 0; p < 8; p++) {
      this.pal[p] = fnv1a(vs.bgPal, p * 8, 8);
      this.pal[8 + p] = fnv1a(vs.objPal, p * 8, 8);
    }
  }
  /** @param {number} bank 0|1 @param {number} index 0..383 */
  tileHash(bank, index) {
    const k = bank * 384 + index;
    if (this.tileStamp[k] !== this.stamp) {
      this.tileStamp[k] = this.stamp;
      this.tile[k] = fnv1a(bank ? this.vs.vram1 : this.vs.vram0, index * 16, 16);
    }
    return this.tile[k];
  }
}

/**
 * Pacote carregado: índice por hash + atlas com todas as artes.
 * Cada arte ocupa uma célula quadrada de `cell` pixels (8*escala) com 1 px de borda replicada.
 */
export class AssetPack {
  constructor() {
    this.index = new Map(); // tileHash -> { any: art|null, pals: Map<palHash, art> }
    this.arts = [];
    this.cell = 32;
    this.atlas = null;      // canvas com o atlas
    this.errors = [];
  }

  /** @returns {object|null} arte para o par (tile, paleta): a chave com paleta tem precedência. */
  find(tileHash, palHash) {
    const e = this.index.get(tileHash);
    if (!e) return null;
    return e.pals.get(palHash) || e.any;
  }

  /**
   * Carrega um pacote já interpretado.
   * @param {object} json conteúdo do pack.json. Campos extras aceitos: `baseUrl` (para resolver `src`) e
   *   `images` (Map ou objeto src -> ImageBitmap/canvas/img, p.ex. arquivos escolhidos pelo usuário).
   * @param {number} [maxTexture] limite de textura da GPU
   */
  static async load(json, maxTexture = 4096) {
    if (!json || json.version !== 1 || !json.tiles) throw new Error('pack.json inválido (version 1 esperado)');
    const pack = new AssetPack();
    const images = json.images instanceof Map ? json.images : new Map(Object.entries(json.images || {}));
    const pending = new Map();
    const getImage = (src) => {
      if (images.has(src)) return Promise.resolve(images.get(src));
      if (!pending.has(src)) {
        pending.set(src, (async () => {
          const res = await fetch(new URL(src, json.baseUrl || globalThis.location?.href));
          if (!res.ok) throw new Error(`${res.status} ${src}`);
          return createImageBitmap(await res.blob());
        })());
      }
      return pending.get(src);
    };

    const loaded = await Promise.all(Object.entries(json.tiles).map(async ([key, def]) => {
      const m = /^([0-9a-f]{8})(?::([0-9a-f]{8}))?$/i.exec(key);
      if (!m) { pack.errors.push(`chave inválida: ${key}`); return null; }
      try {
        const img = await getImage(def.src);
        return {
          tile: parseInt(m[1], 16),
          pal: m[2] ? parseInt(m[2], 16) : null,
          img, sx: def.x || 0, sy: def.y || 0, sw: def.w || img.width, sh: def.h || img.height,
          recolor: !!def.recolor, mix: def.recolor === 'mix',
        };
      } catch (err) {
        pack.errors.push(`${key}: ${err.message}`);
        return null;
      }
    }));
    const arts = loaded.filter(Boolean);
    if (!arts.length) return pack;

    // escala do atlas: a maior arte do pacote (2x a 8x), reduzida se não couber na textura
    let cell = 8 * Math.min(8, Math.max(2, ...arts.map((a) => Math.ceil(a.sw / 8))));
    const side = Math.min(maxTexture, 4096);
    const fits = (c) => Math.floor(side / (c + 2)) ** 2 >= arts.length;
    while (cell > 16 && !fits(cell)) cell -= 8;
    pack.cell = cell;
    const slot = cell + 2;
    const cols = Math.min(Math.floor(side / slot), Math.ceil(Math.sqrt(arts.length)));
    const max = cols * Math.floor(side / slot);
    if (arts.length > max) {
      pack.errors.push(`atlas cheio: ${arts.length - max} artes ignoradas`);
      arts.length = max;
    }
    const rows = Math.ceil(arts.length / cols);
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(cols * slot, rows * slot)
      : Object.assign(document.createElement('canvas'), { width: cols * slot, height: rows * slot });
    const ctx = canvas.getContext('2d');
    arts.forEach((a, i) => {
      ctx.imageSmoothingEnabled = a.sw > cell; // só suaviza ao reduzir
      const x = (i % cols) * slot + 1, y = Math.floor(i / cols) * slot + 1;
      // borda replicada (evita vazamento entre células na amostragem linear)
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
        ctx.drawImage(a.img, a.sx, a.sy, a.sw, a.sh, x + dx, y + dy, cell, cell);
      }
      ctx.clearRect(x, y, cell, cell);
      ctx.drawImage(a.img, a.sx, a.sy, a.sw, a.sh, x, y, cell, cell);
      const art = { u: x, v: y, recolor: a.recolor, mix: a.mix };
      pack.arts.push(art);
      let e = pack.index.get(a.tile);
      if (!e) pack.index.set(a.tile, (e = { any: null, pals: new Map() }));
      if (a.pal === null) e.any = art;
      else e.pals.set(a.pal, art);
    });
    pack.atlas = canvas;
    return pack;
  }
}

/** Baixa um pack.json e devolve o objeto pronto para `renderer.setAssetPack`. */
export async function fetchPack(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const json = await res.json();
  json.baseUrl = res.url;
  return json;
}

/** Floats por instância: x0,y0,x1,y1, ox,oy, u,v, flipX,flipY, rank, behind, kind, recolorPal */
export const QUAD_FLOATS = 14;
export const KIND_BG = 0, KIND_WINDOW = 1, KIND_SPRITE = 2;

/** Lista de retângulos HD do quadro, na ordem de desenho (fundo, janela, sprites do menos ao mais prioritário). */
export class QuadList {
  constructor() {
    this.data = new Float32Array(QUAD_FLOATS * (144 * 44 + 80)); // pior caso: uma faixa por linha
    this.count = 0;
  }

  _push(x0, y0, x1, y1, ox, oy, art, fx, fy, rank, behind, kind, pal) {
    if (x1 <= x0 || y1 <= y0) return;
    const d = this.data, k = this.count++ * QUAD_FLOATS;
    d[k] = x0; d[k + 1] = y0; d[k + 2] = x1; d[k + 3] = y1;
    d[k + 4] = ox; d[k + 5] = oy; d[k + 6] = art.u; d[k + 7] = art.v;
    d[k + 8] = fx; d[k + 9] = fy; d[k + 10] = rank; d[k + 11] = behind;
    d[k + 12] = kind; d[k + 13] = art.recolor ? pal + (art.mix ? 16 : 0) : -1;   // 16+ = mistura por cobertura
  }

  /** @param {object} vs @param {AssetPack} pack @param {FrameHashes} hashes (já com begin(vs)) */
  build(vs, pack, hashes) {
    this.count = 0;
    if (!(vs.lcdc & 0x80)) return this;
    const { vram0, vram1, oam } = vs;
    const regs = vs.lineRegs || null;

    const tileQuad = (lcdc, map, col, row, sx, sy, minX, minY, maxY, kind) => {
      const at = map + row * 32 + col;
      const id = vram0[at], attr = vram1[at];
      const index = lcdc & 0x10 || id > 127 ? id : 256 + id;
      const art = pack.find(hashes.tileHash((attr >> 3) & 1, index), hashes.pal[attr & 7]);
      if (!art) return;
      this._push(Math.max(sx, minX), Math.max(sy, minY), Math.min(sx + 8, 160), Math.min(sy + 8, maxY),
        sx, sy, art, attr & 0x20 ? 1 : 0, attr & 0x40 ? 1 : 0, 0, 0, kind, attr & 7);
    };

    // fundo e janela por faixas de linhas com os mesmos registradores (uma só, sem efeitos de scanline)
    let winLine = 0, spriteLcdc = 0;
    for (let y0 = 0, y1; y0 < 144; y0 = y1) {
      let { lcdc, scx, scy, wx, wy } = vs;
      y1 = 144;
      if (regs) {
        const r = y0 * 5;
        lcdc = regs[r]; scx = regs[r + 1]; scy = regs[r + 2]; wx = regs[r + 3]; wy = regs[r + 4];
        for (y1 = y0 + 1; y1 < 144; y1++) {
          const q = y1 * 5;
          if (regs[q] !== lcdc || regs[q + 1] !== scx || regs[q + 2] !== scy || regs[q + 3] !== wx
            || regs[q + 4] !== wy) break;
        }
      }
      if (!(lcdc & 0x80)) continue;
      if (lcdc & 2 && !spriteLcdc) spriteLcdc = lcdc;
      const winOn = (lcdc & 0x20) && wx <= 166 && wy < y1;
      const winX = wx - 7;

      const bgMap = lcdc & 0x08 ? 0x1c00 : 0x1800;
      for (let sy = y0 - ((scy + y0) & 7); sy < y1; sy += 8) {
        const row = ((scy + sy) & 255) >> 3;
        for (let sx = -(scx & 7); sx < 160; sx += 8) {
          if (winOn && sx >= winX && Math.max(sy, y0) >= wy) continue; // tile inteiro coberto pela janela
          tileQuad(lcdc, bgMap, ((scx + sx) >> 3) & 31, row, sx, sy, 0, y0, y1, KIND_BG);
        }
      }
      if (winOn) {
        const winMap = lcdc & 0x40 ? 0x1c00 : 0x1800;
        const start = Math.max(y0, wy);
        for (let row = winLine >> 3, sy = start - (winLine & 7); sy < y1; row++, sy += 8) {
          for (let col = 0, sx = winX; sx < 160; col++, sx += 8) {
            tileQuad(lcdc, winMap, col, row, sx, sy, Math.max(0, winX), start, y1, KIND_WINDOW);
          }
        }
        winLine += y1 - start;
      }
    }

    if (spriteLcdc) {
      const h16 = !!(spriteLcdc & 4);
      for (let n = 39; n >= 0; n--) {
        const y = oam[n * 4] - 16, x = oam[n * 4 + 1] - 8, tid = oam[n * 4 + 2], attr = oam[n * 4 + 3];
        if (x <= -8 || x >= 160 || y <= -16 || y >= 144) continue;
        for (let part = 0; part < (h16 ? 2 : 1); part++) {
          const tile = h16 ? (tid & 0xfe) | part : tid;
          const art = pack.find(hashes.tileHash((attr >> 3) & 1, tile), hashes.pal[8 + (attr & 7)]);
          if (!art) continue;
          const py = y + (h16 ? (attr & 0x40 ? 1 - part : part) * 8 : 0);
          this._push(Math.max(x, 0), Math.max(py, 0), Math.min(x + 8, 160), Math.min(py + 8, 144), x, py, art,
            attr & 0x20 ? 1 : 0, attr & 0x40 ? 1 : 0, 40 - n, attr & 0x80 ? 1 : 0, KIND_SPRITE, 8 + (attr & 7));
        }
      }
    }
    return this;
  }
}

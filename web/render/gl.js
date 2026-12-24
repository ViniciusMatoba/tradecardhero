// Backend WebGL2: ampliação (nítido / suave / hd), retângulos do pacote de arte e caixa de diálogo.
//
// O filtro 'hd' é uma implementação própria no estilo xBR (detecção de diagonais por diferença de cor),
// em duas passadas: a análise roda só nos 160x144 pixels de origem (23 mil fragmentos) e a passada final,
// na resolução da tela, faz no máximo 3 leituras de textura por pixel e antisserrilha as bordas em
// qualquer escala (inclusive não inteira).

import { QUAD_FLOATS } from './pack.js';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

const VS_FULL = `${HEAD}
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// Coordenada (em pixels de origem, y para baixo) do fragmento atual.
const SRC_POS = `
uniform vec2 uOut; // tamanho do destino em pixels
vec2 srcPos() { return vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y) * vec2(160.0, 144.0) / uOut; }
ivec2 clampSrc(ivec2 i) { return clamp(i, ivec2(0), ivec2(159, 143)); }
`;

const ROT = `
ivec2 rot(ivec2 o, int k) {
  if (k == 1) return ivec2(-o.y, o.x);
  if (k == 2) return -o;
  if (k == 3) return ivec2(o.y, -o.x);
  return o;
}`;

const FS_NEAREST = `${HEAD}
uniform sampler2D uSrc;
out vec4 color;
${SRC_POS}
void main() { color = texelFetch(uSrc, clampSrc(ivec2(srcPos())), 0); }`;

const FS_SMOOTH = `${HEAD}
uniform sampler2D uSrc;
out vec4 color;
${SRC_POS}
void main() {
  vec2 p = srcPos() - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = clamp((fract(p) - 0.5) * 1.6 + 0.5, 0.0, 1.0); // transição em ~60% de um pixel
  vec4 a = mix(texelFetch(uSrc, clampSrc(i), 0), texelFetch(uSrc, clampSrc(i + ivec2(1, 0)), 0), f.x);
  vec4 b = mix(texelFetch(uSrc, clampSrc(i + ivec2(0, 1)), 0), texelFetch(uSrc, clampSrc(i + ivec2(1, 1)), 0), f.x);
  color = mix(a, b, f.y);
}`;

// Passada 1: para cada pixel E e cada um dos 4 cantos, há uma diagonal? Saída: um byte por canto.
// bits: 1 = há borda, 2 = inclinação rasa, 4 = inclinação íngreme, 8 = usar o vizinho "F" (senão "H").
// Vizinhança do canto inferior direito (os outros são rotações):
//        B  C
//     D  E  F  F4
//     G  H  I  I4
//        H5 I5
const FS_ANALYZE = `${HEAD}
uniform sampler2D uSrc;
out vec4 color;
vec3 P[25];
${ROT}
vec3 at(int x, int y, int k) {
  ivec2 o = rot(ivec2(x, y), k);
  return P[(o.y + 2) * 5 + o.x + 2];
}
float d(vec3 a, vec3 b) { return dot(abs(a - b), vec3(1.0, 0.5, 0.5)); }
bool eq(vec3 a, vec3 b) { return d(a, b) < 0.09; }

int corner(int k) {
  vec3 E = at(0,0,k), F = at(1,0,k), H = at(0,1,k), I = at(1,1,k);
  if (d(E, F) < 0.02 || d(E, H) < 0.02) return 0;
  vec3 B = at(0,-1,k), C = at(1,-1,k), D = at(-1,0,k), G = at(-1,1,k);
  vec3 F4 = at(2,0,k), I4 = at(2,1,k), H5 = at(0,2,k), I5 = at(1,2,k);
  float along = d(E,C) + d(E,G) + d(I,F4) + d(I,H5) + 4.0 * d(H,F);  // diagonal F-H
  float across = d(H,D) + d(H,I5) + d(F,I4) + d(F,B) + 4.0 * d(E,I); // diagonal E-I
  if (!(along < across)) return 0;
  bool keep = (!eq(F,B) && !eq(F,C)) || (!eq(H,D) && !eq(H,G))
    || (eq(E,I) && ((!eq(F,F4) && !eq(F,I4)) || (!eq(H,H5) && !eq(H,I5))))
    || eq(E,G) || eq(E,C);
  if (!keep) return 0;
  int bits = 1;
  float fg = d(F,G), hc = d(H,C);
  if (2.0 * fg <= hc && d(E,G) > 0.02 && d(D,G) > 0.02) bits |= 2;
  if (fg >= 2.0 * hc && d(E,C) > 0.02 && d(B,C) > 0.02) bits |= 4;
  if (d(E,F) <= d(E,H)) bits |= 8;
  return bits;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  for (int y = 0; y < 5; y++) {
    for (int x = 0; x < 5; x++) {
      vec3 c = texelFetch(uSrc, clamp(p + ivec2(x - 2, y - 2), ivec2(0), ivec2(159, 143)), 0).rgb;
      P[y * 5 + x] = vec3(dot(c, vec3(0.299, 0.587, 0.114)),
                          dot(c, vec3(-0.169, -0.331, 0.5)),
                          dot(c, vec3(0.5, -0.419, -0.081)));
    }
  }
  color = vec4(float(corner(0)), float(corner(1)), float(corner(2)), float(corner(3))) / 255.0;
}`;

// Passada 2: cobertura da diagonal no ponto exato do fragmento.
const FS_HD = `${HEAD}
uniform sampler2D uSrc;
uniform sampler2D uEdge;
out vec4 color;
${SRC_POS}
${ROT}
void main() {
  vec2 p = srcPos();
  ivec2 i = clampSrc(ivec2(p));
  vec2 q = p - vec2(i);
  vec3 base = texelFetch(uSrc, i, 0).rgb;
  ivec4 flags = ivec4(texelFetch(uEdge, i, 0) * 255.0 + 0.5);
  float scale = uOut.x / 160.0;
  float best = 0.0;
  ivec2 from = ivec2(0);
  for (int k = 0; k < 4; k++) {
    int f = flags[k];
    if ((f & 1) == 0) continue;
    vec2 r = k == 0 ? q : k == 1 ? vec2(q.y, 1.0 - q.x) : k == 2 ? 1.0 - q : vec2(1.0 - q.y, q.x);
    float dist = (r.x + r.y - 1.5) * 0.7071;
    if ((f & 2) != 0) dist = max(dist, (r.x + 2.0 * r.y - 2.0) * 0.4472);
    if ((f & 4) != 0) dist = max(dist, (2.0 * r.x + r.y - 2.0) * 0.4472);
    float cov = clamp(dist * scale + 0.5, 0.0, 1.0);
    if (cov > best) {
      best = cov;
      from = rot((f & 8) != 0 ? ivec2(1, 0) : ivec2(0, 1), k);
    }
  }
  if (best > 0.0) base = mix(base, texelFetch(uSrc, clampSrc(i + from), 0).rgb, best);
  color = vec4(base, 1.0);
}`;

const VS_QUAD = `${HEAD}
layout(location = 0) in vec4 aRect;
layout(location = 1) in vec4 aOriginCell;
layout(location = 2) in vec4 aFlipRank;
layout(location = 3) in vec2 aKindPal;
out vec2 vPos;
flat out vec4 vOriginCell;
flat out vec4 vFlipRank;
flat out vec2 vKindPal;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vPos = mix(aRect.xy, aRect.zw, c);
  vOriginCell = aOriginCell;
  vFlipRank = aFlipRank;
  vKindPal = aKindPal;
  gl_Position = vec4(vPos.x / 80.0 - 1.0, 1.0 - vPos.y / 72.0, 0.0, 1.0);
}`;

const FS_QUAD = `${HEAD}
uniform sampler2D uAtlas;
uniform sampler2D uInfo;
uniform sampler2D uPal;
uniform float uCell;
uniform bool uCorrect;
in vec2 vPos;
flat in vec4 vOriginCell;
flat in vec4 vFlipRank;
flat in vec2 vKindPal;
out vec4 color;
void main() {
  ivec4 inf = ivec4(texelFetch(uInfo, ivec2(vPos), 0) * 255.0 + 0.5);
  if ((inf.a & 2) != 0) discard;                       // linha vinda do frameBuffer
  int kind = int(vKindPal.x + 0.5);
  if (kind == 2) {
    if ((inf.a & 4) != 0) discard;                     // sprites desligados nesta linha
    if (inf.b > 0) discard;                            // fundo com prioridade
    if (vFlipRank.w > 0.5 && inf.g > 0) discard;       // sprite atrás do fundo
    if (inf.r > int(vFlipRank.z + 0.5)) discard;       // sprite mais prioritário por cima
  } else {
    if (inf.r > 0) discard;                            // sprite original por cima
    if (kind == 0 && (inf.a & 1) != 0) discard;        // coberto pela janela
  }
  vec2 local = (vPos - vOriginCell.xy) / 8.0;
  local = mix(local, 1.0 - local, vFlipRank.xy);
  vec2 uv = (vOriginCell.zw + clamp(local * uCell, 0.5, uCell - 0.5)) / vec2(textureSize(uAtlas, 0));
  vec4 c = texture(uAtlas, uv);                        // alfa pré-multiplicado
  if (c.a < 0.004) discard;
  vec3 rgb = c.rgb / c.a;
  if (vKindPal.y > 15.5) {                             // cobertura de cada cor da paleta atual
    int row = int(vKindPal.y + 0.5) - 16;
    vec3 w = clamp(rgb, 0.0, 1.0);
    rgb = texelFetch(uPal, ivec2(0, row), 0).rgb * max(0.0, 1.0 - w.r - w.g - w.b)
      + texelFetch(uPal, ivec2(1, row), 0).rgb * w.r
      + texelFetch(uPal, ivec2(2, row), 0).rgb * w.g
      + texelFetch(uPal, ivec2(3, row), 0).rgb * w.b;
  } else if (vKindPal.y > -0.5) {                      // arte em cinza recolorida pela paleta atual
    float t = (1.0 - rgb.r) * 3.0;
    int row = int(vKindPal.y + 0.5);
    int lo = int(floor(t));
    rgb = mix(texelFetch(uPal, ivec2(lo, row), 0).rgb,
              texelFetch(uPal, ivec2(min(lo + 1, 3), row), 0).rgb, fract(t));
  } else if (uCorrect) {
    rgb = vec3(dot(rgb, vec3(26.0, 4.0, 2.0)), dot(rgb, vec3(0.0, 24.0, 8.0)), dot(rgb, vec3(6.0, 4.0, 22.0))) / 32.0;
  }
  color = vec4(rgb * c.a, c.a);
}`;

const VS_UI = `${HEAD}
uniform vec4 uBox; // x, y, w, h em pixels do destino (y para baixo)
uniform vec2 uOut;
void main() {
  vec2 p = uBox.xy + uBox.zw * vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = vec4(p.x / uOut.x * 2.0 - 1.0, 1.0 - p.y / uOut.y * 2.0, 0.0, 1.0);
}`;

const FS_UI = `${HEAD}
uniform sampler2D uTex;
uniform vec4 uBox;
uniform vec2 uOut;
out vec4 color;
void main() {
  color = texelFetch(uTex, ivec2(floor(vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y) - uBox.xy)), 0);
}`;

function compile(gl, vs, fs) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(sh));
    }
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(prog));
  }
  const uniforms = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) {
    const { name } = gl.getActiveUniform(prog, i);
    uniforms[name] = gl.getUniformLocation(prog, name);
  }
  return { prog, u: uniforms };
}

function texture(gl, w, h, filter = gl.NEAREST) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
  if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return t;
}

export class GLBackend {
  /** @returns {GLBackend|null} null se não houver WebGL2 */
  static create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
    return gl ? new GLBackend(gl) : null;
  }

  constructor(gl) {
    this.gl = gl;
    this.lost = false;
    gl.canvas.addEventListener?.('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    gl.canvas.addEventListener?.('webglcontextrestored', () => { this.lost = false; this._init(); });
    this.pack = null;
    this._init();
  }

  get maxTexture() { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 2048; }

  _init() {
    const gl = this.gl;
    this.programs = {
      nitido: compile(gl, VS_FULL, FS_NEAREST),
      suave: compile(gl, VS_FULL, FS_SMOOTH),
      hd: compile(gl, VS_FULL, FS_HD),
      analyze: compile(gl, VS_FULL, FS_ANALYZE),
      quad: compile(gl, VS_QUAD, FS_QUAD),
      ui: compile(gl, VS_UI, FS_UI),
    };
    this.tSrc = texture(gl, 160, 144);
    this.tInfo = texture(gl, 160, 144);
    this.tEdge = texture(gl, 160, 144);
    this.tPal = texture(gl, 4, 16);
    this.tAtlas = null;
    this.tUi = null;
    this.uiKey = null;
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tEdge, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.emptyVao = gl.createVertexArray();
    this.quadVao = gl.createVertexArray();
    this.quadBuf = gl.createBuffer();
    gl.bindVertexArray(this.quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    let off = 0;
    [4, 4, 4, 2].forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, QUAD_FLOATS * 4, off);
      gl.vertexAttribDivisor(i, 1);
      off += size * 4;
    });
    gl.bindVertexArray(null);
    if (this.pack) this.setPack(this.pack);
  }

  setPack(pack) {
    const gl = this.gl;
    this.pack = pack;
    if (this.tAtlas) gl.deleteTexture(this.tAtlas);
    this.tAtlas = null;
    if (!pack?.atlas) return;
    this.tAtlas = texture(gl, 0, 0, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pack.atlas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  _bind(unit, tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  _upload(tex, w, h, data) {
    const gl = this.gl;
    this._bind(0, tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /**
   * @param {object} f { compositor, filter, quads: QuadList|null, correction, ui: {key, x, y, canvas}|null }
   */
  draw({ compositor, filter, quads, correction, ui }) {
    if (this.lost) return;
    const gl = this.gl;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    this._upload(this.tSrc, 160, 144, compositor.bytes);

    if (filter === 'hd') {
      const p = this.programs.analyze;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, 160, 144);
      gl.useProgram(p.prog);
      this._bind(0, this.tSrc);
      gl.uniform1i(p.u.uSrc, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    const p = this.programs[filter] || this.programs.nitido;
    gl.viewport(0, 0, W, H);
    gl.useProgram(p.prog);
    this._bind(0, this.tSrc);
    gl.uniform1i(p.u.uSrc, 0);
    if (p.u.uEdge !== undefined) {
      this._bind(1, this.tEdge);
      gl.uniform1i(p.u.uEdge, 1);
    }
    gl.uniform2f(p.u.uOut, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (quads?.count && this.tAtlas) {
      const q = this.programs.quad;
      this._upload(this.tInfo, 160, 144, compositor.info);
      this._upload(this.tPal, 4, 16, new Uint8Array(compositor.palette.buffer));
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(q.prog);
      this._bind(0, this.tAtlas);
      this._bind(1, this.tInfo);
      this._bind(2, this.tPal);
      gl.uniform1i(q.u.uAtlas, 0);
      gl.uniform1i(q.u.uInfo, 1);
      gl.uniform1i(q.u.uPal, 2);
      gl.uniform1f(q.u.uCell, this.pack.cell);
      gl.uniform1i(q.u.uCorrect, correction ? 1 : 0);
      gl.bindVertexArray(this.quadVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, quads.data.subarray(0, quads.count * QUAD_FLOATS), gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, quads.count);
      gl.bindVertexArray(this.emptyVao);
    }

    if (ui) {
      const u = this.programs.ui;
      if (ui.key !== this.uiKey) {
        this.uiKey = ui.key;
        if (!this.tUi) this.tUi = texture(gl, 0, 0);
        this._bind(0, this.tUi);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ui.canvas);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(u.prog);
      this._bind(0, this.tUi);
      gl.uniform1i(u.u.uTex, 0);
      gl.uniform2f(u.u.uOut, W, H);
      gl.uniform4f(u.u.uBox, ui.x, ui.y, ui.canvas.width, ui.canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  dispose() {
    const gl = this.gl;
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.prog);
    for (const t of [this.tSrc, this.tInfo, this.tEdge, this.tPal, this.tAtlas, this.tUi]) if (t) gl.deleteTexture(t);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteBuffer(this.quadBuf);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteVertexArray(this.emptyVao);
    // libera o contexto já (navegadores limitam ~16); depois de dispose(), use um canvas novo
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

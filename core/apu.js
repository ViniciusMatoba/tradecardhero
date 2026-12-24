// APU: 2 canais de pulso (1 com sweep), onda e ruido; saida estereo.
// Sintese "preguicosa": run(t) gera as amostras ate o instante t (em dots) antes de cada acesso a registrador.
// Cada amostra e a media do sinal no intervalo (filtro caixa), o que reduz bastante o aliasing.

const CLOCK = 4194304;
const FS_PERIOD = 8192; // sequenciador de quadros a 512 Hz
const BUF_FRAMES = 16384;

const DUTY = [
  [0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 1, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 0],
].map((a) => Uint8Array.from(a));
const DUTY_MEAN = [0.125, 0.25, 0.5, 0.75];

// bits que sempre leem 1, de $FF10 a $FF2F
const READ_MASK = Uint8Array.from([
  0x80, 0x3F, 0x00, 0xFF, 0xBF, 0xFF, 0x3F, 0x00, 0xFF, 0xBF, 0x7F, 0xFF, 0x9F, 0xFF, 0xBF, 0xFF,
  0xFF, 0x00, 0x00, 0xBF, 0x00, 0x00, 0x70, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
]);

function makeChannel(maxLen) {
  return {
    on: false, dac: false, maxLen, length: 0, lenEnable: false,
    freq: 0, timer: 1, pos: 0, duty: 0,
    vol: 0, volInit: 0, envDir: 0, envPeriod: 0, envTimer: 0,
    // onda
    shift: 4, sample: 0,
    // ruido
    lfsr: 0x7FFF, narrow: false, period: 8, frozen: false,
  };
}

export class APU {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.step = CLOCK / sampleRate;
    // jogo acelerado: cada amostra cobre `pace` vezes mais tempo emulado, mas os osciladores e
    // envelopes andam no ritmo normal (o tom nao sobe e nao ha amostras descartadas)
    this.pace = 1;
    this.regs = new Uint8Array(0x30); // $FF10-$FF3F (inclui wave RAM em 0x20)
    this.buf = new Float32Array(BUF_FRAMES * 2);
    // passa-altas (capacitor do hardware)
    this.charge = Math.pow(0.999958, this.step);
    this.reset();
  }

  reset() {
    this.regs.fill(0);
    for (let i = 0; i < 16; i++) this.regs[0x20 + i] = i & 1 ? 0xFF : 0x00;
    this.ch = [makeChannel(64), makeChannel(64), makeChannel(256), makeChannel(64)];
    this.power = true;
    this.nr50 = 0x77; this.nr51 = 0xF3;
    this.regs[0x00] = 0x80; this.regs[0x01] = 0xBF; this.regs[0x02] = 0xF3;
    this.regs[0x14] = 0x77; this.regs[0x15] = 0xF3;
    this.sweepShadow = 0; this.sweepTimer = 0; this.sweepOn = false; this.sweepNeg = false;
    this.fsStep = 0; this.fsAcc = 0;
    this.time = 0; this.frac = 0; this.oscFrac = 0;
    this.pos = 0;
    this.capL = 0; this.capR = 0;
  }

  /** gera amostras ate o instante `now` (dots) */
  run(now) {
    const step = this.step;
    const pace = this.pace;
    for (;;) {
      const f = this.frac + step * pace;
      const n = f | 0;
      if (this.time + n > now) break;
      this.time += n;
      this.frac = f - n;
      if (pace === 1) {
        this.sample(n);
      } else {
        const g = this.oscFrac + step;
        const m = g | 0;
        this.oscFrac = g - m;
        this.sample(m);
      }
    }
  }

  sample(n) {
    let l = 0;
    let r = 0;
    if (this.power) {
      const c = this.ch;
      const p = this.nr51;
      let v = this.pulse(c[0], n);
      if (p & 0x10) l += v;
      if (p & 0x01) r += v;
      v = this.pulse(c[1], n);
      if (p & 0x20) l += v;
      if (p & 0x02) r += v;
      v = this.wave(c[2], n);
      if (p & 0x40) l += v;
      if (p & 0x04) r += v;
      v = this.noise(c[3], n);
      if (p & 0x80) l += v;
      if (p & 0x08) r += v;
      // canais em 0..15*n; 4 canais; volume mestre 1..8
      const k = 1 / (n * 15 * 4 * 8);
      l *= k * (((this.nr50 >> 4) & 7) + 1);
      r *= k * ((this.nr50 & 7) + 1);
      this.fsAcc += n;
      if (this.fsAcc >= FS_PERIOD) { this.fsAcc -= FS_PERIOD; this.clockSequencer(); }
    }
    const ol = l - this.capL;
    const or = r - this.capR;
    this.capL = l - ol * this.charge;
    this.capR = r - or * this.charge;
    if (this.pos >= BUF_FRAMES * 2) this.pos = 0; // ninguem leu: descarta
    this.buf[this.pos++] = ol;
    this.buf[this.pos++] = or;
  }

  // Os tres geradores devolvem a integral da saida digital (0..15) em n dots.
  pulse(c, n) {
    if (!c.on) return 0;
    const duty = DUTY[c.duty];
    const period = (2048 - c.freq) << 2;
    // tom acima de Nyquist (inaudivel): usa o nivel medio para nao gerar aliasing
    if (period * 8 < this.step * 2) return DUTY_MEAN[c.duty] * c.vol * n;
    let out = duty[c.pos] * c.vol;
    let t = c.timer;
    if (t > n) { c.timer = t - n; return out * n; }
    let acc = 0;
    while (t <= n) {
      acc += out * t;
      n -= t;
      c.pos = (c.pos + 1) & 7;
      out = duty[c.pos] * c.vol;
      t = period;
    }
    c.timer = t - n;
    return acc + out * n;
  }

  wave(c, n) {
    if (!c.on) return 0;
    const period = (2048 - c.freq) << 1;
    if (period * 32 < this.step * 2) { // idem (o jogo "silencia" o canal de onda assim)
      let sum = 0;
      for (let i = 0x20; i < 0x30; i++) sum += ((this.regs[i] >> 4) >> c.shift) + ((this.regs[i] & 0x0F) >> c.shift);
      return (sum / 32) * n;
    }
    let out = c.sample >> c.shift;
    let t = c.timer;
    if (t > n) { c.timer = t - n; return out * n; }
    let acc = 0;
    while (t <= n) {
      acc += out * t;
      n -= t;
      c.pos = (c.pos + 1) & 31;
      const b = this.regs[0x20 + (c.pos >> 1)];
      c.sample = c.pos & 1 ? b & 0x0F : b >> 4;
      out = c.sample >> c.shift;
      t = period;
    }
    c.timer = t - n;
    return acc + out * n;
  }

  noise(c, n) {
    if (!c.on) return 0;
    let out = c.lfsr & 1 ? 0 : c.vol;
    if (c.frozen) return out * n;
    let t = c.timer;
    if (t > n) { c.timer = t - n; return out * n; }
    let acc = 0;
    let lfsr = c.lfsr;
    while (t <= n) {
      acc += out * t;
      n -= t;
      const x = (lfsr ^ (lfsr >> 1)) & 1;
      lfsr = (lfsr >> 1) | (x << 14);
      if (c.narrow) lfsr = (lfsr & ~0x40) | (x << 6);
      out = lfsr & 1 ? 0 : c.vol;
      t = c.period;
    }
    c.lfsr = lfsr;
    c.timer = t - n;
    return acc + out * n;
  }

  clockSequencer() {
    const s = this.fsStep;
    this.fsStep = (s + 1) & 7;
    if (!(s & 1)) {
      for (let i = 0; i < 4; i++) {
        const c = this.ch[i];
        if (c.lenEnable && c.length > 0 && --c.length === 0) c.on = false;
      }
    }
    if (s === 2 || s === 6) this.clockSweep();
    if (s === 7) {
      for (let i = 0; i < 4; i++) {
        if (i === 2) continue;
        const c = this.ch[i];
        if (!c.envPeriod) continue;
        if (--c.envTimer <= 0) {
          c.envTimer = c.envPeriod;
          if (c.envDir) { if (c.vol < 15) c.vol++; } else if (c.vol > 0) c.vol--;
        }
      }
    }
  }

  sweepCalc() {
    const nr10 = this.regs[0];
    const delta = this.sweepShadow >> (nr10 & 7);
    let f;
    if (nr10 & 8) { f = this.sweepShadow - delta; this.sweepNeg = true; } else f = this.sweepShadow + delta;
    if (f > 2047) this.ch[0].on = false;
    return f;
  }

  clockSweep() {
    if (--this.sweepTimer > 0) return;
    const nr10 = this.regs[0];
    const period = (nr10 >> 4) & 7;
    this.sweepTimer = period || 8;
    if (!this.sweepOn || !period) return;
    const f = this.sweepCalc();
    if (f <= 2047 && (nr10 & 7)) {
      this.sweepShadow = f;
      this.ch[0].freq = f;
      this.regs[3] = f & 0xFF;
      this.regs[4] = (this.regs[4] & ~7) | (f >> 8);
      this.sweepCalc();
    }
  }

  read(addr) {
    const i = addr - 0xFF10;
    if (i >= 0x20) {
      const c = this.ch[2];
      return this.regs[c.on ? 0x20 + (c.pos >> 1) : i];
    }
    if (i === 0x16) {
      let v = 0x70 | (this.power ? 0x80 : 0);
      for (let k = 0; k < 4; k++) if (this.ch[k].on) v |= 1 << k;
      return v;
    }
    return this.regs[i] | READ_MASK[i];
  }

  write(addr, v) {
    const i = addr - 0xFF10;
    if (i >= 0x20) { this.regs[i] = v; return; }
    if (i === 0x16) {
      const on = !!(v & 0x80);
      if (!on && this.power) {
        this.regs.fill(0, 0, 0x20);
        this.ch = [makeChannel(64), makeChannel(64), makeChannel(256), makeChannel(64)];
        this.nr50 = 0; this.nr51 = 0; this.sweepOn = false;
      } else if (on && !this.power) {
        this.fsStep = 0; this.fsAcc = 0;
      }
      this.power = on;
      return;
    }
    if (!this.power || i > 0x16) return;
    this.regs[i] = v;
    if (i === 0x14) { this.nr50 = v; return; }
    if (i === 0x15) { this.nr51 = v; return; }
    const n = (i / 5) | 0; // canal
    const k = i % 5;       // registrador do canal
    const c = this.ch[n];
    switch (k) {
      case 0:
        if (n === 0) { if (this.sweepNeg && !(v & 8)) c.on = false; }
        else if (n === 2) { c.dac = !!(v & 0x80); if (!c.dac) c.on = false; }
        break;
      case 1:
        if (n === 2) c.length = 256 - v;
        else { c.length = 64 - (v & 0x3F); c.duty = v >> 6; }
        break;
      case 2:
        if (n === 2) {
          const code = (v >> 5) & 3;
          c.shift = code === 0 ? 4 : code - 1;
        } else {
          c.volInit = v >> 4; c.envDir = v & 8; c.envPeriod = v & 7;
          c.dac = !!(v & 0xF8);
          if (!c.dac) c.on = false;
        }
        break;
      case 3:
        if (n === 3) {
          const shift = v >> 4;
          const div = v & 7;
          c.period = (div ? div << 4 : 8) << shift;
          c.narrow = !!(v & 8);
          c.frozen = shift >= 14;
        } else c.freq = (c.freq & 0x700) | v;
        break;
      default: {
        if (n !== 3) c.freq = (c.freq & 0xFF) | ((v & 7) << 8);
        const wasEnabled = c.lenEnable;
        c.lenEnable = !!(v & 0x40);
        // clock extra de length na primeira metade do periodo
        if (!wasEnabled && c.lenEnable && (this.fsStep & 1) && c.length > 0 && --c.length === 0 && !(v & 0x80)) c.on = false;
        if (v & 0x80) this.trigger(n);
      }
    }
  }

  trigger(n) {
    const c = this.ch[n];
    c.on = c.dac;
    if (c.length === 0) {
      c.length = c.maxLen;
      if (c.lenEnable && (this.fsStep & 1)) c.length--;
    }
    c.vol = c.volInit;
    c.envTimer = c.envPeriod || 8;
    if (n === 3) { c.lfsr = 0x7FFF; c.timer = c.period; return; }
    if (n === 2) { c.pos = 0; c.timer = ((2048 - c.freq) << 1) + 6; return; }
    c.timer = (2048 - c.freq) << 2;
    if (n === 0) {
      const nr10 = this.regs[0];
      const period = (nr10 >> 4) & 7;
      this.sweepShadow = c.freq;
      this.sweepTimer = period || 8;
      this.sweepOn = !!(period || (nr10 & 7));
      this.sweepNeg = false;
      if (nr10 & 7) this.sweepCalc();
    }
  }

  /** amostras estereo intercaladas acumuladas desde a ultima chamada (copia) */
  take() {
    const out = this.buf.slice(0, this.pos);
    this.pos = 0;
    return out;
  }

  save() {
    return {
      regs: this.regs.slice(), ch: this.ch.map((c) => ({ ...c })),
      v: [this.power ? 1 : 0, this.nr50, this.nr51, this.sweepShadow, this.sweepTimer, this.sweepOn ? 1 : 0,
        this.sweepNeg ? 1 : 0, this.fsStep, this.fsAcc, this.time, this.frac, this.capL, this.capR],
    };
  }

  load(s) {
    this.regs.set(s.regs);
    this.ch = s.ch.map((c) => ({ ...c }));
    const v = s.v;
    this.power = !!v[0]; this.nr50 = v[1]; this.nr51 = v[2]; this.sweepShadow = v[3]; this.sweepTimer = v[4];
    this.sweepOn = !!v[5]; this.sweepNeg = !!v[6]; this.fsStep = v[7]; this.fsAcc = v[8];
    this.time = v[9]; this.frac = v[10]; this.capL = v[11]; this.capR = v[12];
    this.pos = 0;
  }
}

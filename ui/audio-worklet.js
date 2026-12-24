/**
 * Fila circular de áudio estéreo. Usada pelo AudioWorklet (este mesmo arquivo) e,
 * como reserva quando não há AudioWorklet (página sem HTTPS), por um ScriptProcessor.
 * Ajusta a velocidade de leitura em até ±0,5% para acompanhar o relógio do aparelho.
 */
export class RingPlayer {
  /** @param {number} target quadros acumulados antes de tocar @param {number} [capacity] */
  constructor(target, capacity = 32768) {
    this.target = target;
    this.capacity = capacity;
    this.data = new Float32Array(capacity * 2);
    this.clear();
  }

  clear() {
    this.read = 0;       // posição fracionária de leitura, em quadros
    this.fill = 0;       // quadros disponíveis
    this.write = 0;
    this.playing = false;
    this.lastL = 0;
    this.lastR = 0;
  }

  /** @param {Float32Array} samples estéreo intercalado */
  push(samples) {
    const frames = samples.length >> 1;
    for (let i = 0; i < frames; i++) {
      this.data[this.write * 2] = samples[i * 2];
      this.data[this.write * 2 + 1] = samples[i * 2 + 1];
      this.write = (this.write + 1) % this.capacity;
      if (this.fill < this.capacity) this.fill++;
      else this.read = (this.read + 1) % this.capacity; // cheio: descarta o mais antigo
    }
    // latência acumulada demais: salta para perto do alvo
    const limit = this.target * 4;
    if (this.fill > limit) {
      const skip = Math.floor(this.fill - this.target);
      this.read = (this.read + skip) % this.capacity;
      this.fill -= skip;
    }
  }

  /** @param {Float32Array} left @param {Float32Array} right */
  pull(left, right) {
    if (!this.playing && this.fill >= this.target) this.playing = true;
    const error = Math.max(-1, Math.min(1, (this.fill - this.target) / this.target));
    const step = 1 + error * 0.005;
    for (let i = 0; i < left.length; i++) {
      if (this.playing && this.fill >= 2) {
        const i0 = Math.floor(this.read) % this.capacity;
        const i1 = (i0 + 1) % this.capacity;
        const t = this.read - Math.floor(this.read);
        this.lastL = this.data[i0 * 2] * (1 - t) + this.data[i1 * 2] * t;
        this.lastR = this.data[i0 * 2 + 1] * (1 - t) + this.data[i1 * 2 + 1] * t;
        const before = Math.floor(this.read);
        this.read += step;
        this.fill -= Math.floor(this.read) - before;
        if (this.read >= this.capacity) this.read -= this.capacity;
      } else {
        this.playing = false;          // esvaziou: espera encher de novo
        this.lastL *= 0.96;            // decai suave para evitar estalo
        this.lastR *= 0.96;
      }
      left[i] = this.lastL;
      if (right) right[i] = this.lastR;
    }
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('cardhero-audio', class extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.ring = new RingPlayer(options.processorOptions?.target ?? Math.round(sampleRate * 0.07));
      this.port.onmessage = (e) => {
        if (e.data === 'clear') this.ring.clear();
        else this.ring.push(e.data);
      };
    }

    process(_inputs, outputs) {
      const out = outputs[0];
      this.ring.pull(out[0], out[1]);
      return true;
    }
  });
}

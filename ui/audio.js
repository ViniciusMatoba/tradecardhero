/**
 * Saída de áudio. O AudioContext precisa ser criado/retomado dentro de um toque ou tecla
 * (regra do iOS e da política de autoplay), por isso `unlock()` é síncrono.
 */
import { RingPlayer } from './audio-worklet.js';

export class AudioOutput {
  constructor() {
    this.ctx = null;
    this.gain = null;
    this.node = null;
    this.ring = null;      // só no modo ScriptProcessor
    this.volume = 0.8;
    this.kind = 'sem som';
  }

  get sampleRate() { return this.ctx?.sampleRate ?? 48000; }
  get state() { return this.ctx?.state ?? 'closed'; }

  /** Chamar em resposta a um gesto do usuário. Pode ser chamado várias vezes. */
  unlock() {
    if (!this.ctx) this.create();
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
      try {
        // iOS antigo só libera depois de tocar um buffer dentro do gesto
        const src = this.ctx.createBufferSource();
        src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        src.connect(this.ctx.destination);
        src.start(0);
      } catch { /* opcional */ }
    }
  }

  create() {
    const Ctor = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctor) return;
    try {
      // iOS 17+: toca mesmo com a chave de silencioso ligada
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch { /* opcional */ }
    try {
      this.ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.volume;
    this.gain.connect(this.ctx.destination);
    this.ready = this.attach().catch((err) => {
      console.warn('Áudio indisponível:', err);
    });
  }

  async attach() {
    const target = Math.round(this.ctx.sampleRate * 0.07);
    if (this.ctx.audioWorklet) {
      try {
        await this.ctx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
        this.node = new AudioWorkletNode(this.ctx, 'cardhero-audio', {
          numberOfInputs: 0,
          outputChannelCount: [2],
          processorOptions: { target },
        });
        this.node.connect(this.gain);
        this.kind = 'AudioWorklet';
        return;
      } catch (err) {
        console.warn('AudioWorklet falhou, usando modo de reserva:', err);
      }
    }
    // Páginas sem contexto seguro (http na rede local) não têm AudioWorklet.
    if (this.ctx.createScriptProcessor) {
      this.ring = new RingPlayer(Math.max(target, 4096));
      this.node = this.ctx.createScriptProcessor(2048, 0, 2);
      this.node.onaudioprocess = (e) => {
        this.ring.pull(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1));
      };
      this.node.connect(this.gain);
      this.kind = 'ScriptProcessor';
    }
  }

  /** @param {Float32Array} samples estéreo intercalado; o array passa a pertencer à saída */
  push(samples) {
    if (!samples.length || this.ctx?.state !== 'running') return;
    if (this.ring) this.ring.push(samples);
    else this.node?.port?.postMessage(samples, [samples.buffer]);
  }

  clear() {
    if (this.ring) this.ring.clear();
    else this.node?.port?.postMessage('clear');
  }

  /** @param {number} v 0..1 */
  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v;
  }

  suspend() {
    this.clear();
    if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
  }

  resume() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
}

// Emulador de Game Boy Color — API publica (docs/CONTRATOS.md, secao 1). Detalhes em docs/NUCLEO.md.

import { APU } from './apu.js';
import { Bus } from './bus.js';
import { Cart } from './cart.js';
import { CPU } from './cpu.js';
import { PPU } from './ppu.js';

export const BUTTONS = Object.freeze({
  A: 1, B: 2, SELECT: 4, START: 8, RIGHT: 16, LEFT: 32, UP: 64, DOWN: 128,
});

const STATE_VERSION = 1;
const REBASE_AT = 1 << 28;

// ---------- validacao de estados salvos ----------
/** `v` tem a mesma forma (chaves, tipos e tamanhos) de `ref`? */
function sameShape(v, ref) {
  if (typeof v !== typeof ref) return false;
  if (typeof ref === 'number') return !Number.isNaN(v);
  if (typeof ref !== 'object') return true;
  if (!v || Object.prototype.toString.call(v) !== Object.prototype.toString.call(ref)) return false;
  if (ArrayBuffer.isView(ref)) return v.length === ref.length;
  if (Array.isArray(ref) && v.length !== ref.length) return false;
  return Object.keys(ref).every((k) => sameShape(v[k], ref[k]));
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/**
 * Recusa valores que quebrariam a maquina (indice fora da faixa, laco sem fim).
 * `s` ja passou por sameShape.
 */
function saneState(s, romBanks) {
  const cpu = s.cpu;
  const b = s.bus.v;
  const p = s.ppu.r;
  const a = s.apu.v;
  const cycles = b[0];
  const near = (t) => Math.abs(t - cycles) <= (1 << 24);
  const counter = (cycles - b[8]) * (b[1] ? 2 : 1);
  return int(s.frameCount, 0, Number.MAX_SAFE_INTEGER)
    && cpu.every((v, i) => int(v, 0, i < 8 ? 0xFF : i < 10 ? 0xFFFF : 1))
    // barramento
    && int(cycles, 0, Number.MAX_SAFE_INTEGER) && int(b[5], 1, 7) && int(b[6], 0, 1)
    && Math.abs(counter - b[9]) <= (1 << 24) && int(b[10], 0, 0xFF) && int(b[11], 0, 0xFF)
    && (b[13] === Infinity || near(b[13])) && (b[16] === Infinity || near(b[16]))
    && int(b[17], 0, 0xFFFF) && int(b[18], 0, 0x1FFF) && int(b[19], 0, 0x7F)
    // cartucho
    && int(s.cart.romBank, 0, romBanks - 1) && int(s.cart.ramBank, 0, 15) && Number.isFinite(s.cart.rtcBase)
    // PPU
    && int(p[14], 0, 3) && int(p[15], 0, 153) && int(p[20], 0, 7) && int(p[23], 0, 10)
    && near(p[22]) && Number.isFinite(p[21]) && (!(p[0] & 0x80) || near(p[21]))
    && s.ppu.spr.every((v) => v < 160)
    // APU
    && a.every((v) => Number.isFinite(v)) && int(a[7], 0, 7) && near(a[9]) && a[10] >= 0 && a[10] < 1
    && s.apu.ch.every((c) => int(c.duty, 0, 3) && int(c.pos, 0, 31) && int(c.shift, 0, 4) && int(c.vol, 0, 15)
      && int(c.freq, 0, 2047) && int(c.period, 8, 1 << 23) && int(c.lfsr, 0, 0x7FFF) && Math.abs(c.timer) <= (1 << 24));
}

export class GameBoy {
  /**
   * @param {Uint8Array} rom
   * @param {{sampleRate?: number, now?: () => number}} [opts] `now` = relogio do RTC em ms (padrao Date.now)
   */
  constructor(rom, opts = { sampleRate: 48000 }) {
    this.cart = new Cart(rom, opts.now);
    this.apu = new APU(opts.sampleRate || 48000);
    this.bus = new Bus(this.cart, this.apu);
    this.ppu = new PPU(this.bus);
    this.bus.attach(this.ppu);
    this.bus.reset();
    this.ppu.reset();
    this.bus.reschedule();
    this.cpu = new CPU(this.bus);
    this.checksum = (this.cart.rom[0x14E] << 8) | this.cart.rom[0x14F];
    /** numero de chamadas a runFrame() */
    this.frameCount = 0;
    const p = this.ppu;
    this.video = {
      lcdc: 0, scx: 0, scy: 0, wx: 0, wy: 0,
      vram0: p.vram.subarray(0, 0x2000), vram1: p.vram.subarray(0x2000, 0x4000),
      oam: p.oam, bgPal: p.bgPal, objPal: p.objPal, lineRegs: p.lineRegs,
    };
  }

  /** RGBA 160x144 do ultimo quadro completo (mesmo array durante toda a vida do objeto) */
  get frameBuffer() {
    return this.ppu.frameBuffer;
  }

  get sampleRate() {
    return this.apu.sampleRate;
  }

  /** muda quando a SRAM/RTC sao alterados (util para o save automatico) */
  get ramVersion() {
    return this.cart.ramVersion;
  }

  /** avanca ate o proximo VBlank (ou 70224 dots com o LCD desligado) */
  runFrame() {
    const bus = this.bus;
    const cpu = this.cpu;
    bus.frameDone = false;
    while (!bus.frameDone) cpu.step();
    this.apu.run(bus.cycles);
    if (bus.cycles > REBASE_AT) bus.rebase(REBASE_AT);
    this.frameCount++;
  }

  /** @param {number} mask A=1 B=2 Select=4 Start=8 Direita=16 Esquerda=32 Cima=64 Baixo=128 */
  setButtons(mask) {
    this.bus.setButtons(mask);
  }

  readAudio() {
    return this.apu.take();
  }

  /** Quantas vezes mais rapido que o normal o jogo esta rodando (so afeta o audio). */
  setAudioPace(pace) {
    pace = pace > 0 ? pace : 1;
    if (pace === this.apu.pace) return;
    this.apu.run(this.bus.cycles);
    this.apu.pace = pace;
  }

  /**
   * Estado de video do ultimo quadro. Os arrays sao referencias vivas (sem copia): use antes do proximo runFrame().
   * lcdc/scx/scy/wx/wy sao os valores da linha 0; `lineRegs` traz os cinco por linha.
   */
  getVideoState() {
    const p = this.ppu;
    const v = this.video;
    if (p.lcdc & 0x80) {
      const r = p.lineRegs;
      v.lcdc = r[0]; v.scx = r[1]; v.scy = r[2]; v.wx = r[3]; v.wy = r[4];
    } else {
      v.lcdc = p.lcdc; v.scx = p.scx; v.scy = p.scy; v.wx = p.wx; v.wy = p.wy;
    }
    return v;
  }

  /**
   * Le um byte sem efeitos colaterais. `bank` e opcional (padrao: banco mapeado agora) e vale para
   * ROM ($4000-$7FFF), VRAM, SRAM e WRAM ($D000-$DFFF).
   */
  read(addr, bank) {
    addr &= 0xFFFF;
    const bus = this.bus;
    if (addr < 0x4000) return this.cart.rom[addr];
    if (addr < 0x8000) {
      const b = (bank ?? this.cart.romBank) & (this.cart.romBanks - 1);
      return this.cart.rom[b * 0x4000 + (addr - 0x4000)];
    }
    if (addr < 0xA000) return this.ppu.vram[((bank ?? bus.vbk) & 1) * 0x2000 + (addr - 0x8000)];
    if (addr < 0xC000) {
      if (bank !== undefined) return this.cart.sram[(bank & 3) * 0x2000 + (addr - 0xA000)];
      return this.cart.readRam(addr);
    }
    if (addr >= 0xD000 && addr < 0xE000 && bank !== undefined) return bus.wram[(bank & 7) * 0x1000 + (addr - 0xD000)];
    if (addr >= 0xFF10 && addr < 0xFF40) return this.apu.read(addr);
    if (addr === 0xFF05) {
      // calcula sem sincronizar (sem efeitos colaterais)
      const save = [bus.tima, bus.timLast, bus.iflag];
      bus.syncTimer();
      const v = bus.tima;
      [bus.tima, bus.timLast, bus.iflag] = save;
      return v;
    }
    return bus.peek(addr);
  }

  /**
   * Chama fn(regs) antes de executar a instrucao em banco:endereco. Nao altera a ROM.
   * `regs` e um objeto reutilizado (somente leitura). Retorna uma funcao que remove o hook.
   * Se o hook estiver na entrada de uma rotina e fn devolver 'ret', a rotina e pulada.
   */
  addExecHook(bank, addr, fn) {
    addr &= 0xFFFF;
    const cpu = this.cpu;
    let list = cpu.hooks.get(addr);
    list = list ? list.slice() : [];
    list.push({ bank: addr < 0x4000 ? 0 : bank, fn });
    cpu.hooks.set(addr, list);
    cpu.hookMap[addr] = 1;
    return () => this.removeExecHook(bank, addr, fn);
  }

  removeExecHook(bank, addr, fn) {
    addr &= 0xFFFF;
    if (addr < 0x4000) bank = 0;
    const cpu = this.cpu;
    const list = cpu.hooks.get(addr);
    if (!list) return;
    const rest = list.filter((h) => !(h.bank === bank && h.fn === fn));
    if (rest.length) cpu.hooks.set(addr, rest);
    else { cpu.hooks.delete(addr); cpu.hookMap[addr] = 0; }
  }

  /** @returns {Uint8Array} 32 KB de SRAM + 48 bytes de RTC (formato VBA-M/BGB) */
  saveRam() {
    return this.cart.saveRam();
  }

  loadRam(u8) {
    this.cart.loadRam(u8);
  }

  /** objeto clonavel (structuredClone/IndexedDB) com todo o estado da maquina */
  saveState() {
    this.apu.run(this.bus.cycles);
    const c = this.cpu;
    return {
      version: STATE_VERSION,
      checksum: this.checksum,
      frameCount: this.frameCount,
      cpu: [c.a, c.f, c.b, c.c, c.d, c.e, c.h, c.l, c.sp, c.pc, c.ime, c.eiDelay,
        c.halted ? 1 : 0, c.haltBug ? 1 : 0, c.locked ? 1 : 0],
      bus: this.bus.save(),
      cart: this.cart.save(),
      ppu: this.ppu.save(),
      apu: this.apu.save(),
    };
  }

  /** Lanca Error sem alterar nada se o estado for de outra versao/ROM ou estiver danificado. */
  loadState(s) {
    if (!s || s.version !== STATE_VERSION || s.checksum !== this.checksum) {
      throw new Error('savestate incompativel');
    }
    const ref = this.saveState(); // modelo de forma; salvar nao muda a execucao
    // estados antigos nao guardavam os botoes (22o campo do barramento)
    if (s.bus?.v?.length === 21) ref.bus.v.length = 21;
    if (!sameShape(s, ref) || !saneState(s, this.cart.romBanks)) throw new Error('savestate danificado');
    const c = this.cpu;
    let h, hb, lk;
    [c.a, c.f, c.b, c.c, c.d, c.e, c.h, c.l, c.sp, c.pc, c.ime, c.eiDelay, h, hb, lk] = s.cpu;
    c.halted = !!h; c.haltBug = !!hb; c.locked = !!lk;
    this.cart.load(s.cart);
    this.bus.load(s.bus);
    this.ppu.load(s.ppu);
    this.apu.load(s.apu);
    this.frameCount = s.frameCount;
    this.bus.remap();
    this.bus.reschedule();
  }
}

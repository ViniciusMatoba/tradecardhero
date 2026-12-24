// Cartucho MBC3 + RTC + SRAM.

const SRAM_SIZE = 0x8000; // 4 bancos de 8 KB
const RTC_FOOTER = 48;    // formato VBA-M/BGB: 5 u32 vivos, 5 u32 travados, u64 timestamp (s)

export class Cart {
  /**
   * @param {Uint8Array} rom
   * @param {() => number} now relogio em milissegundos (Date.now por padrao)
   */
  constructor(rom, now) {
    if (!(rom instanceof Uint8Array) || rom.length < 0x8000) throw new Error('ROM invalida');
    let banks = 2;
    while (banks * 0x4000 < rom.length) banks *= 2;
    this.rom = new Uint8Array(banks * 0x4000);
    this.rom.set(rom);
    this.romBanks = banks;
    this.sram = new Uint8Array(SRAM_SIZE);
    this.now = now || Date.now;
    /** incrementa a cada escrita que muda a SRAM ou o RTC (para save automatico) */
    this.ramVersion = 0;

    this.ramEnabled = false;
    this.romBank = 1;
    this.ramBank = 0; // 0..3 SRAM, 8..C registradores do RTC
    this.latchPrev = 0xFF;

    // registradores vivos: s, m, h, dl, dh(bit0 dia 8, bit6 halt, bit7 carry)
    this.rtc = new Uint8Array(5);
    this.latched = new Uint8Array(5);
    this.rtcBase = this.now(); // instante (ms) correspondente ao valor atual dos registradores
  }

  /** avanca os registradores vivos ate o instante atual */
  updateRtc() {
    const t = this.now();
    const r = this.rtc;
    if (r[4] & 0x40) { this.rtcBase = t; return; }
    let elapsed = Math.floor((t - this.rtcBase) / 1000);
    if (elapsed <= 0) { if (elapsed < 0) this.rtcBase = t; return; }
    this.rtcBase += elapsed * 1000;
    let total = r[0] + elapsed;
    r[0] = total % 60;
    total = r[1] + Math.floor(total / 60);
    r[1] = total % 60;
    total = r[2] + Math.floor(total / 60);
    r[2] = total % 24;
    let day = r[3] + ((r[4] & 1) << 8) + Math.floor(total / 24);
    let dh = r[4] & 0xC0;
    if (day > 511) { dh |= 0x80; day %= 512; }
    r[3] = day & 0xFF;
    r[4] = dh | (day >> 8);
  }

  /** escrita em $0000-$7FFF. Retorna true se o mapeamento de banco mudou. */
  writeControl(addr, v) {
    switch (addr >> 13) {
      case 0:
        this.ramEnabled = (v & 0x0F) === 0x0A;
        return true;
      case 1: {
        let b = v & 0x7F;
        if (b === 0) b = 1;
        this.romBank = b & (this.romBanks - 1);
        return true;
      }
      case 2:
        this.ramBank = v & 0x0F;
        return true;
      default:
        if (this.latchPrev === 0 && v === 1) {
          this.updateRtc();
          this.latched.set(this.rtc);
        }
        this.latchPrev = v;
        return false;
    }
  }

  /** leitura de $A000-$BFFF quando nao ha pagina direta (RAM desligada ou registrador do RTC) */
  readRam(addr) {
    if (!this.ramEnabled) return 0xFF;
    if (this.ramBank < 4) return this.sram[this.ramBank * 0x2000 + (addr & 0x1FFF)];
    if (this.ramBank >= 8 && this.ramBank <= 0x0C) return this.latched[this.ramBank - 8];
    return 0xFF;
  }

  writeRam(addr, v) {
    if (!this.ramEnabled) return;
    if (this.ramBank < 4) {
      const i = this.ramBank * 0x2000 + (addr & 0x1FFF);
      if (this.sram[i] !== v) { this.sram[i] = v; this.ramVersion++; }
    } else if (this.ramBank >= 8 && this.ramBank <= 0x0C) {
      this.updateRtc();
      const k = this.ramBank - 8;
      const mask = [0x3F, 0x3F, 0x1F, 0xFF, 0xC1][k];
      this.rtc[k] = v & mask;
      this.latched[k] = v & mask;
      if (k === 0) this.rtcBase = this.now(); // escrever os segundos zera a fracao
      this.ramVersion++;
    }
  }

  /** SRAM (32 KB) seguida de 48 bytes de RTC */
  saveRam() {
    this.updateRtc();
    const out = new Uint8Array(SRAM_SIZE + RTC_FOOTER);
    out.set(this.sram);
    const dv = new DataView(out.buffer, SRAM_SIZE);
    for (let i = 0; i < 5; i++) {
      dv.setUint32(i * 4, this.rtc[i], true);
      dv.setUint32(20 + i * 4, this.latched[i], true);
    }
    const secs = Math.floor(this.rtcBase / 1000);
    dv.setUint32(40, secs >>> 0, true);
    dv.setUint32(44, Math.floor(secs / 4294967296), true);
    return out;
  }

  /** aceita 32 KB puros (.sav/.ram) ou com rodape de RTC de 44/48 bytes */
  loadRam(u8) {
    if (!u8 || u8.length < SRAM_SIZE) throw new Error('save menor que 32 KB');
    this.sram.set(u8.subarray(0, SRAM_SIZE));
    const extra = u8.length - SRAM_SIZE;
    if (extra >= 44) {
      const dv = new DataView(u8.buffer, u8.byteOffset + SRAM_SIZE, extra);
      for (let i = 0; i < 5; i++) {
        this.rtc[i] = dv.getUint32(i * 4, true) & 0xFF;
        this.latched[i] = dv.getUint32(20 + i * 4, true) & 0xFF;
      }
      let secs = dv.getUint32(40, true);
      if (extra >= 48) secs += dv.getUint32(44, true) * 4294967296;
      this.rtcBase = secs * 1000;
      this.updateRtc();
    }
    this.ramVersion++;
  }

  save() {
    this.updateRtc();
    return {
      sram: this.sram.slice(), ramEnabled: this.ramEnabled, romBank: this.romBank, ramBank: this.ramBank,
      latchPrev: this.latchPrev, rtc: this.rtc.slice(), latched: this.latched.slice(), rtcBase: this.rtcBase,
    };
  }

  load(s) {
    this.sram.set(s.sram);
    this.ramEnabled = s.ramEnabled; this.romBank = s.romBank; this.ramBank = s.ramBank;
    this.latchPrev = s.latchPrev;
    this.rtc.set(s.rtc); this.latched.set(s.latched);
    this.rtcBase = s.rtcBase; // o relogio continua andando com o tempo real
    this.ramVersion++;
  }
}

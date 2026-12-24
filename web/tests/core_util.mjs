// Utilidades dos testes que comparam com o PyBoy.

/** Imita o estado deixado pelo boot ROM do PyBoy (registradores, DIV e posicao da PPU). */
export function alignWithPyBoy(gb) {
  const { cpu, bus, ppu } = gb;
  cpu.d = 0; cpu.e = 0x08; cpu.h = 0; cpu.l = 0x7C;
  bus.divBase = -(199 << 8);
  bus.timLast = 199 << 8;
  ppu.line = 145; ppu.ly = 145; ppu.mode = 1; ppu.phase = 3; ppu.next = 456;
  bus.reschedule();
}

/** O tick() do PyBoy termina no inicio da linha 0; runFrame() termina no inicio do VBlank. */
export function tickLikePyBoy(gb) {
  const p = gb.ppu;
  const b = gb.bus;
  b.frameDone = false;
  let vblank = false;
  for (;;) {
    gb.cpu.step();
    if (!(p.lcdc & 0x80)) { if (b.frameDone) break; continue; }
    if (p.line >= 144) vblank = true;
    else if (vblank) break;
  }
  gb.apu.run(b.cycles);
}

/** Relogio do RTC igual ao do PyBoy nos testes: anda com o tempo emulado (inclui ~64 quadros de boot). */
export const FRAME_MS = (70224 / 4194304) * 1000;

/** Continua do estado exportado por tools/core_ref.py --state (maquina do PyBoy na entrada de 00:05B8). */
export function transplant(gb, dump) {
  const { cpu, bus, ppu, cart, apu } = gb;
  const hex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
  const mem = Object.fromEntries(Object.entries(dump.mem).map(([k, v]) => [k, hex(v)]));
  const io = (r) => dump.io[r];
  bus.wram.set(mem.wram); ppu.vram.set(mem.vram); cart.sram.set(mem.sram); ppu.oam.set(mem.oam);
  bus.hram.set(mem.hram); ppu.bgPal.set(mem.bgpal); ppu.objPal.set(mem.objpal); ppu.rebuildColors();
  for (const r of ['26', '24', '25', '10', '11', '12', '16', '17', '1A', '1C', '21', '22']) apu.write(0xFF00 + parseInt(r, 16), io(r));
  mem.wave.forEach((v, i) => apu.write(0xFF30 + i, v));
  Object.assign(cpu, dump.regs, { ime: 1, eiDelay: 0, halted: false, haltBug: false });
  cart.romBank = dump.romBank; cart.ramBank = dump.sramBank; cart.ramEnabled = false;
  bus.svbk = (io('70') & 7) || 1; bus.io[0x70] = io('70') & 7; bus.vbk = io('4F') & 1;
  bus.ie = io('FF'); bus.iflag = io('0F');
  bus.divBase = bus.cycles - (io('04') << 8); bus.timLast = io('04') << 8;
  bus.tima = io('05'); bus.tma = io('06'); bus.tac = 0xF8 | (io('07') & 7);
  Object.assign(ppu, { lcdc: io('40'), stat: io('41') & 0x78, scy: io('42'), scx: io('43'), lyc: io('45'),
    bgp: io('47'), obp0: io('48'), obp1: io('49'), wy: io('4A'), wx: io('4B') });
  const ly = io('44');
  ppu.lineStart = bus.cycles; ppu.wyHit = ly >= ppu.wy;
  if (!(ppu.lcdc & 0x80)) { ppu.line = 0; ppu.ly = 0; ppu.mode = 0; ppu.phase = 6; ppu.next = bus.cycles + 70224; } // LCD desligado
  else if (ly >= 144) { ppu.line = ly; ppu.ly = ly; ppu.mode = 1; ppu.phase = 3; ppu.next = bus.cycles + 456; }
  else { ppu.line = ly; ppu.startLine(); }
  bus.remap(); bus.scheduleTimer();
}

// Leitura do formato de tools/render_fixtures.py (usado pelo Node e pelo navegador).
export function parseFixture(u8) {
  let o = 7;
  const take = (n) => u8.subarray(o, (o += n));
  return {
    lcdc: u8[0], scx: u8[1], scy: u8[2], wx: u8[3], wy: u8[4],
    vram0: take(0x2000), vram1: take(0x2000), oam: take(160), bgPal: take(64), objPal: take(64),
    real: take(160 * 144 * 3),
  };
}

/** Pixels que diferem da referência, comparando 5 bits por canal (o PyBoy usa v<<3). */
export function diffCount(rgba, real) {
  let bad = 0;
  for (let p = 0; p < 160 * 144; p++) {
    for (let c = 0; c < 3; c++) {
      if ((rgba[p * 4 + c] >> 3) !== (real[p * 3 + c] >> 3)) { bad++; break; }
    }
  }
  return bad;
}

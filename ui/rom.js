/** Validação da ROM escolhida pelo usuário (só o cabeçalho do cartucho). */

export const ROM_TITLE = 'CARD HERO';

/** Título em 0x134..0x142 (0x143 é a flag CGB). @param {Uint8Array} rom */
export function readTitle(rom) {
  let s = '';
  for (let i = 0x134; i < 0x143 && rom[i]; i++) s += String.fromCharCode(rom[i]);
  return s;
}

/** Checksum do cabeçalho (o mesmo que o boot ROM confere). @param {Uint8Array} rom */
export function headerChecksumOk(rom) {
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - rom[i] - 1) & 0xff;
  return x === rom[0x14d];
}

/** FNV-1a 32 bits em hexadecimal. @param {Uint8Array} data */
export function fnv1a(data) {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * @param {Uint8Array} rom
 * @returns {{ok: boolean, error?: string, warning?: string, title?: string}}
 */
export function validateRom(rom) {
  if (rom.length >= 2 && rom[0] === 0x50 && rom[1] === 0x4b) {
    return { ok: false, error: 'Esse arquivo é um .zip. Extraia o .gbc antes e escolha o arquivo extraído.' };
  }
  if (rom.length < 0x8000 || rom.length > 8 * 1024 * 1024) {
    return { ok: false, error: 'O arquivo não parece ser uma ROM de Game Boy (tamanho inesperado).' };
  }
  const title = readTitle(rom);
  if (!title.startsWith(ROM_TITLE)) {
    const shown = title.replace(/[^\x20-\x7e]/g, '').trim();
    return { ok: false, title, error: `Essa não é a ROM do Card Hero${shown ? ` (o cabeçalho diz “${shown}”)` : ''}.` };
  }
  const expected = 0x8000 << rom[0x148];
  if (rom.length < expected) {
    return { ok: false, title, error: 'A ROM está incompleta (menor que o tamanho indicado no cabeçalho).' };
  }
  const warning = headerChecksumOk(rom) ? undefined : 'O checksum do cabeçalho não confere; a ROM pode estar modificada.';
  return { ok: true, title, warning };
}

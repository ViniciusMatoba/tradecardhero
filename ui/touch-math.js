/** Geometria dos controles de toque (funções puras, testáveis no Node). */

export const BTN = Object.freeze({ a: 1, b: 2, select: 4, start: 8, right: 16, left: 32, up: 64, down: 128 });

/**
 * Direções do direcional a partir do deslocamento em relação ao centro.
 * Cardeais ocupam 60°, diagonais 30°, para evitar diagonais acidentais.
 * @param {number} dx @param {number} dy (para baixo é positivo) @param {number} radius
 * @returns {number} máscara de botões
 */
export function dpadMask(dx, dy, radius) {
  if (Math.hypot(dx, dy) < radius * 0.16) return 0;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = direita, 90 = baixo
  let mask = 0;
  if (Math.abs(deg) < 60) mask |= BTN.right;
  if (Math.abs(deg) > 120) mask |= BTN.left;
  if (deg > 30 && deg < 150) mask |= BTN.down;
  if (deg < -30 && deg > -150) mask |= BTN.up;
  return mask;
}

/**
 * Botões A/B sob um dedo. Entre os dois, aperta ambos; dá para deslizar de um para o outro.
 * @param {number} x @param {number} y
 * @param {{x:number,y:number,r:number}} a centro e raio do A
 * @param {{x:number,y:number,r:number}} b idem do B
 */
export function abMask(x, y, a, b) {
  const da = Math.hypot(x - a.x, y - a.y) / a.r;
  const db = Math.hypot(x - b.x, y - b.y) / b.r;
  if (da < 1.55 && db < 1.55 && Math.abs(da - db) < 0.35) return BTN.a | BTN.b;
  if (Math.min(da, db) > 1.9) return 0;
  return da <= db ? BTN.a : BTN.b;
}

/** Cima+baixo ou esquerda+direita ao mesmo tempo não existem no direcional real. */
export function cleanMask(mask) {
  if ((mask & (BTN.up | BTN.down)) === (BTN.up | BTN.down)) mask &= ~(BTN.up | BTN.down);
  if ((mask & (BTN.left | BTN.right)) === (BTN.left | BTN.right)) mask &= ~(BTN.left | BTN.right);
  return mask;
}

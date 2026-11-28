// Deterministic math for the simulation. ECMAScript leaves Math.sin, cos, atan2, log, exp, pow and hypot
// "implementation-approximated": Node 22 and Chromium 158 already disagree in the last bit for about 1 call in 10,
// enough to make the same game drift apart. These versions use only +, -, *, / and Math.sqrt (exactly rounded
// everywhere), so a game resolves bit for bit the same in every engine. Accuracy: within a few ulp over the
// ranges the game uses (angles, probabilities, distances). src/sim must use these, never the Math versions.

const PIO2_1 = 1.57079632673412561417, PIO2_2 = 6.07710050650619224932e-11, PIO2_3 = 2.02226624879595063154e-21;
const INV_PIO2 = 0.63661977236758134308;
export const PI = 3.141592653589793;
// round half away from zero to an integer, without Math.round's half-up quirk mattering here
const nearest = x => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5));
// sin and cos on |r| <= pi/4: Taylor polynomials (Horner), error far below 1 ulp
function sinK(r) { const z = r * r; return r + r * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800 + z * (-1 / 1307674368000 + z * (1 / 355687428096000)))))))); }
function cosK(r) { const z = r * r; return 1 + z * (-0.5 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600 + z * (-1 / 87178291200 + z * (1 / 20922789888000)))))))); }
// x = n * pi/2 + r (three-part pi/2, exact for the game's |x| < 1e6)
function reduce(x) { const n = nearest(x * INV_PIO2); const r = ((x - n * PIO2_1) - n * PIO2_2) - n * PIO2_3; return [n & 3, r]; }
export function sin(x) {
  if (!Number.isFinite(x)) return NaN;
  const [q, r] = reduce(x);
  return q === 0 ? sinK(r) : q === 1 ? cosK(r) : q === 2 ? -sinK(r) : -cosK(r);
}
export function cos(x) {
  if (!Number.isFinite(x)) return NaN;
  const [q, r] = reduce(x);
  return q === 0 ? cosK(r) : q === 1 ? -sinK(r) : q === 2 ? -cosK(r) : sinK(r);
}
// atan on |x| <= 7/16: odd Taylor series
function atanK(x) { const z = x * x; let s = 0; for (let k = 49; k >= 3; k -= 2) s = (k % 4 === 1 ? 1 : -1) / k + z * s; return x + x * z * s; }
// reference points (atan(0.5), atan(1), atan(1.5), atan(inf)) as hi + lo pairs, as in fdlibm
const AT_HI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00];
const AT_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
export function atan(x) {
  if (x !== x) return NaN;
  const neg = x < 0, a = neg ? -x : x; let r;
  if (a < 0.4375) r = atanK(a);
  else if (a < 0.6875) r = AT_HI[0] + (atanK((2 * a - 1) / (2 + a)) + AT_LO[0]);
  else if (a < 1.1875) r = AT_HI[1] + (atanK((a - 1) / (a + 1)) + AT_LO[1]);
  else if (a < 2.4375) r = AT_HI[2] + (atanK((a - 1.5) / (1 + 1.5 * a)) + AT_LO[2]);
  else r = AT_HI[3] + (atanK(-1 / a) + AT_LO[3]);
  return neg ? -r : r;
}
export function atan2(y, x) {
  if (x !== x || y !== y) return NaN;
  if (x === 0 && y === 0) return (1 / x < 0) ? (1 / y < 0 ? -PI : PI) : y;
  if (x === 0) return y > 0 ? PI / 2 : -PI / 2;
  if (y === 0) return x > 0 ? y : (1 / y < 0 ? -PI : PI);
  const ay = y < 0 ? -y : y, ax = x < 0 ? -x : x;
  let r = ay > ax ? PI / 2 - atan(ax / ay) : atan(ay / ax);
  if (x < 0) r = PI - r;
  return y < 0 ? -r : r;
}
const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10, SQRT2 = 1.4142135623730951;
// natural log: x = 2^k * m (m in [sqrt(1/2), sqrt(2))), log m = 2 atanh(s), s = (m - 1) / (m + 1)
export function log(x) {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  let k = 0, m = x;
  while (m >= SQRT2) { m /= 2; k++; } // exact: halving and doubling a double never rounds (no subnormals here)
  while (m < SQRT2 / 2) { m *= 2; k--; }
  const s = (m - 1) / (m + 1), z = s * s;
  let t = 0; for (let j = 25; j >= 3; j -= 2) t = 1 / j + z * t;
  return k * LN2_HI + (2 * s + 2 * s * z * t + k * LN2_LO);
}
// e^x: x = k ln2 + r (|r| <= ln2 / 2), Taylor polynomial for e^r, then scale by 2^k
export function exp(x) {
  if (x !== x) return NaN;
  if (x > 709) return Infinity;
  if (x < -745) return 0;
  const k = nearest(x / (LN2_HI + LN2_LO)), r = (x - k * LN2_HI) - k * LN2_LO;
  let p = 1; for (let j = 17; j >= 1; j--) p = 1 + p * r / j;
  let s = p; if (k > 0) for (let i = 0; i < k; i++) s *= 2; else for (let i = 0; i < -k; i++) s /= 2;
  return s;
}
// x^y for x >= 0 (the game's only use: hit chance falling off with range)
export function pow(x, y) {
  if (y === 0) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x === 1) return 1;
  if (x < 0) return NaN;
  return exp(y * log(x));
}
// sqrt(x^2 + y^2) (Math.sqrt is exactly rounded in every engine; Math.hypot is not specified to the bit)
export const hypot = (x, y) => Math.sqrt(x * x + y * y);

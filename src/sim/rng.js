// Seeded RNG owned by the game state (S.rng holds mulberry32's 32-bit state), so a game can be serialized mid-match
// and resumed, and the same seed + the same orders give the same result in the browser and in Node.
// All gameplay randomness goes through rand(S). Never use Math.random in src/sim.
import * as dm from './dmath.js';
export function rand(S) {
  let a = S.rng | 0; a = a + 0x6D2B79F5 | 0; S.rng = a;
  let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
// standard normal (Box-Muller)
export const gauss = S => Math.sqrt(-2 * dm.log(Math.max(1e-9, rand(S)))) * dm.cos(2 * Math.PI * rand(S));

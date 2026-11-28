const M = 1000, GS = 4, G = M / GS, RANGE = 350, WOODS = 60, TURN = 60, SIMX = 6, PX = 2;
const SPEED = { careful: 0.8, normal: 1.6, rush: 3.0 };
const WPN = {
  M4:   { r: 300, rate: 0.5, b: 0.12, s: 1.5 },
  M249: { r: 500, rate: 1.5, b: 0.075, s: 2.5 },
  AK:   { r: 300, rate: 0.5, b: 0.1, s: 1.5 },
  RPK:  { r: 450, rate: 1.2, b: 0.075, s: 2.5 },
  PKM:  { r: 600, rate: 3.0, b: 0.07, s: 3.5 }
};
// All gameplay randomness goes through rand() so tests can seed it (window.__pc.seed).
let rand = Math.random;
const mulberry32 = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const RATE = { sustained: { r: 1, h: 1, s: 1 }, rapid: { r: 2.2, h: 0.75, s: 1.2 }, aimed: { r: 0.5, h: 1.8, s: 0.8 } };
const ROUNDS = { M4: 1, M249: 3 }, LOAD = { M4: 210, M249: 600 };
const MV_TXT = { move: 'Move', contact: 'To contact', assault: 'Assault' };
// Orders: five presets the player picks per route leg. Each bundles pace, movement mode, fire posture and rate.
// rate 'auto' lets the squad choose (see rateFor in 05-combat.js). Hold is not a leg: it clears the route.
const ORDERS = {
  advance: { name: 'Advance', pace: 'normal', mv: 'contact', roe: 'free', rate: 'auto' },
  sneak:   { name: 'Sneak',   pace: 'careful', mv: 'contact', roe: 'hold', rate: 'auto' },
  rush:    { name: 'Rush',    pace: 'rush', mv: 'move', roe: 'ret', rate: 'auto' },
  assault: { name: 'Assault', pace: 'rush', mv: 'assault', roe: 'free', rate: 'rapid' },
  hold:    { name: 'Hold',    pace: 'normal', mv: 'move', roe: 'free', rate: 'aimed' }
};
const LEG_KEYS = ['pace', 'mv', 'roe', 'rate'];
// Automatic fire control (game rules, not doctrine numbers): aimed fire past 60% of a weapon's maximum range,
// and every squad drops to aimed fire to conserve ammo below 25% of its basic load.
const AIMED_FRAC = 0.6, CONSERVE = 0.25;
// Automatic smoke: at most one grenade per squad every 30 s, thrown only while taking fire in the last 2 s.
const AUTO_SMOKE_GAP = 30, UNDER_FIRE = 2;
// Hand grenades (M67): ~5 m fatality radius, ~15 m casualty radius, thrown ~40 m (FM 3-23.30, Grenades and
// Pyrotechnic Signals). Modelled simply: an assaulting element throws at an enemy within 30 m that has heavy cover
// from it; effect within 10 m, ignoring cover. Count per element is data (ELEMENT_TYPES.grenades).
const NADE = { range: 30, radius: 10, p: 0.5, sup: 30, gap: 4, fuse: 1.5 };
const ROE_TXT = { free: 'Fire at will', ret: 'Return fire', hold: 'Hold fire' }, RATE_TXT = { auto: 'Auto', sustained: 'Sustained', rapid: 'Rapid', aimed: 'Aimed' };
let lastGesture = null, lastTapTeam = null;
let smokes = [], blasts = [], nades = [], tool = null, details = false, holdTimer = null, sectorPrev = null;
const smokeR = k => 20 * Math.min(1, (clock - k.t0) / 6), smokeFade = k => Math.max(0, Math.min(1, (k.t0 + k.dur - clock) / 15));
const smokeAt = (x, y) => { for (const k of smokes) if (clock >= k.t0 && smokeFade(k) > 0.3 && smokeR(k) > 6 && Math.hypot(x - k.x, y - k.y) < smokeR(k)) return true; return false; };

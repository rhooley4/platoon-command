const M = 1000, GS = 4, G = M / GS, RANGE = 350, WOODS = 60, TURN = 60, SIMX = 6, PX = 2;
const SPEED = { careful: 0.8, normal: 1.6, rush: 3.0 };
const WPN = {
  M4:   { r: 300, rate: 0.5, b: 0.12, s: 1.5 },
  M249: { r: 500, rate: 1.5, b: 0.075, s: 2.5 },
  AK:   { r: 300, rate: 0.5, b: 0.1, s: 1.5 },
  RPK:  { r: 450, rate: 1.2, b: 0.075, s: 2.5 },
  PKM:  { r: 600, rate: 3.0, b: 0.07, s: 3.5 },
  // M240B medium machine gun (FM 3-22.68): maximum effective range 600 m point / 800 m area on the bipod, 800 m point
  // on the tripod; sustained 100 rpm, rapid 200 rpm. Game rate: 1.2 two-round bursts a second at "sustained" (a
  // little above doctrine, like the M249 here), with much stronger suppression per burst than a rifle.
  M240: { r: 800, rate: 1.2, b: 0.08, s: 11 }
};
// All gameplay randomness goes through rand() so tests can seed it (window.__pc.seed).
let rand = Math.random;
const mulberry32 = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const RATE = { sustained: { r: 1, h: 1, s: 1 }, rapid: { r: 2.2, h: 0.75, s: 1.2 }, aimed: { r: 0.5, h: 1.8, s: 0.8 } };
// Basic loads: M4 210 rounds (7 magazines), M249 600 (ATP 3-21.8). M240B: 900 rounds per gun team, a common
// dismounted gun-team load split between gunner and assistant gunner (the exact load is unit SOP).
const ROUNDS = { M4: 1, M249: 3, M240: 2 }, LOAD = { M4: 210, M249: 600, M240: 900 };
// Machine gun teams: about 5 s to set the gun up after stopping (and none while moving); once up, a gun fires only
// inside its arc: the squad's sector of fire if set, else 90 degrees around the direction it last moved. Laying the
// guns onto a new arc (tapping a target outside it) takes another setup. Game numbers, after the setup drills in
// FM 3-22.68.
const MG = { setup: 5, arc: Math.PI / 2 };
// Javelin (FM 3-22.37): command launch unit + missile ~49 lb; minimum range 65 m (direct attack), maximum effective
// range 2,000 m; fire and forget. Average speed ~140 m/s (about 14 s to 2,000 m). Game rules: a team needs 4 s
// stationary to acquire and lock, reloads in 20 s, hits 90% of the time; the tandem HEAT warhead wounds or kills
// within 8 m of the burst (90% at the burst, 30% at 8 m) regardless of cover and suppresses anyone within 25 m.
// Rounds per team (2) is data: ELEMENT_TYPES.weaponsSquad.javelins.
const JAV = { min: 65, max: 2000, speed: 140, lock: 4, gap: 20, hit: 0.9, radius: 8, p: 0.9, edge: 1 / 3, sup: 60, supR: 25 };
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
let lastGesture = null, lastTapTeam = null, supTool = null, supLine = null, supOpen = false;
let smokes = [], blasts = [], nades = [], missiles = [], trails = [], tool = null, details = false, holdTimer = null, sectorPrev = null;
const smokeR = k => 20 * Math.min(1, (clock - k.t0) / 6), smokeFade = k => Math.max(0, Math.min(1, (k.t0 + k.dur - clock) / 15));
const smokeAt = (x, y) => { for (const k of smokes) if (clock >= k.t0 && smokeFade(k) > 0.3 && smokeR(k) > 6 && Math.hypot(x - k.x, y - k.y) < smokeR(k)) return true; return false; };
// ---------- command points and support (docs/design.md: "stretched but not crazy": delayed, limited, counterable) ----------
// Points: start with CP_START; at the end of every turn earn CP_BASE, +CP_OBJ per objective held, +CP_PL while the
// platoon leader is alive. Game rules (no doctrine source).
const CP_START = 2, CP_BASE = 2, CP_OBJ = 1, CP_PL = 1;
// Support menu, by tier. cost in CP; limit = missions per match; delay = game seconds from the end of planning until
// it arrives (a turn is 60 s: 20 = a third into the coming turn, 80 = a third into the turn after, 59.5 = the end of the
// coming turn); target: 'point' (tap the map), 'squad' (tap a squad near the HQ or the RP), 'line' (two taps).
// Mortars: the IBCT rifle company has a 60mm section (M224) and the battalion a 120mm platoon (M120/M121)
// (ATP 3-21.10, ATP 3-21.90 / FM 3-22.90). Commonly published casualty radii: 60mm HE (M720) ~27 m, 120mm HE (M934)
// ~75 m; first rounds fired without adjustment land with tens of metres of dispersion. Game numbers below are tuned
// for the 1 km map: casualty chance r.p at the burst falling to 0 at r.radius, scatter = s.d. of each round's offset (m).
// Overhead fire partly ignores directional cover (heavy x0.6, light x0.85); a garrison takes x0.35.
// Raven (RQ-11B): hand-launched SUAS of the battalion, ~10 km range (public Army fact sheet): one pass reveals enemies
// within 250 m of the aim point for a turn. AH-64 Apache (brigade aviation, M230 30mm): one gun run per match along a
// line you draw (at most 400 m).
const SUPPORT = {
  mortar60: { tier: 'Company', name: '60mm HE', cost: 3, limit: 4, delay: 20, target: 'point', rounds: 6, gap: 2, scatter: 22, radius: 20, p: 0.35, sup: 45, supR: 40 },
  smoke60:  { tier: 'Company', name: '60mm smoke', cost: 2, limit: 3, delay: 20, target: 'point', rounds: 4, gap: 1.5, scatter: 18 },
  resupply: { tier: 'Company', name: 'Resupply', cost: 2, limit: 3, delay: 59.5, target: 'squad', near: 50 },
  casevac:  { tier: 'Company', name: 'Casevac', cost: 1, limit: 3, delay: 59.5, target: 'squad', near: 50, mor: 15 },
  mortar120: { tier: 'Battalion', name: '120mm HE', cost: 5, limit: 2, delay: 80, target: 'point', rounds: 4, gap: 3, scatter: 28, radius: 40, p: 0.6, sup: 70, supR: 75 },
  raven:    { tier: 'Battalion', name: 'Raven pass', cost: 3, limit: 2, delay: 59.5, target: 'point', reveal: 250, dur: 61 },
  apache:   { tier: 'Brigade', name: 'AH-64 gun run', cost: 8, limit: 1, delay: 140, target: 'line', maxLen: 400, bursts: 8, gap: 0.5, radius: 12, p: 0.45, sup: 80, supR: 25 }
};
const SUP_COVER = { heavy: 0.6, light: 0.85, none: 1 }, SUP_GARRISON = 0.35;
// Objectives: held by the side with more unbroken soldiers within OBJ_R metres (a tie, including nobody, holds nothing).
const OBJ_R = 50;

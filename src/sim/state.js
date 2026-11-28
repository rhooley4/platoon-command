// The game state: ONE plain, JSON-serializable object per game. A server can hold many games side by side,
// store them, and resume them. Nothing in src/sim keeps game state anywhere else.
//
// S = {
//   v, seed, rng,                    format version, the starting seed, the RNG state (rng.js)
//   turn, phase, simT, clock, exec,  turn number; 'plan' | 'exec' | 'over'; seconds into this turn's execution;
//                                    game clock (s, only ever advanced by ticks); the running turn's tick counter
//   over, result,                    game over, and the result (checkEnd in turn.js)
//   sides: { blue: {...}, red: {...} }  per side: cp (command points), used (support missions used, by kind),
//                                    elements (the side's squads and teams: full element objects)
//   smokes, nades, missiles, shells, missions, dead,   things in the world (smoke clouds, grenades and missiles in
//                                    flight, support rounds due, support missions, casualty markers)
//   tracerDraws,                     see shot() in combat.js
//   events                           events emitted since the last drain (not part of the game's identity)
// }
//
// Element and mission cross-references are ids (element id, soldier index), never object references.
import { CP_START } from './config.js';
import { ELEMENT_TYPES, PLATOON, enemyDefs, mkEl, legOf } from './units.js';
import { buildingAt, garrisonSlots } from './terrain.js';

export const SIDES = ['blue', 'red'];
export const other = side => side === 'blue' ? 'red' : 'blue';
export const els = (S, side) => S.sides[side].elements;
export const allEls = S => [...S.sides.blue.elements, ...S.sides.red.elements];
export const foesOf = (S, el) => S.sides[other(el.side)].elements;
export const elById = (S, id) => S.sides.blue.elements.find(e => e.id === id) || S.sides.red.elements.find(e => e.id === id);

// ---------- events ----------
// emit(S, type, payload, vis): record an event for the client (radio log, tracers, effects, sound) and the server
// (per-side views). vis = which sides may see it: { blue: bool, red: bool } (default: both). Emitting never changes
// the game: no randomness, no state other than the event buffer. Event names are listed in docs/design.md.
const listeners = new WeakMap(); // per-state subscribers; not part of the state (not serialized)
export const ALL = { blue: true, red: true };
export function emit(S, type, payload = {}, vis = ALL) {
  const ev = { t: S.clock, type, ...payload, vis };
  S.events.push(ev);
  const ls = listeners.get(S); if (ls) for (const f of ls) f(ev);
  return ev;
}
// subscribe to a state's events as they happen; returns an unsubscribe function
export function on(S, f) { if (!listeners.has(S)) listeners.set(S, []); listeners.get(S).push(f); return () => listeners.set(S, listeners.get(S).filter(g => g !== f)); }
// which sides may see something an element did: its own side always, the other side when it can see the element now
export const visOf = el => ({ [el.side]: true, [other(el.side)]: !!el.seen });
// a radio-log line for one side (the player's own reports)
export const say = (S, text, kind, to = 'blue') => emit(S, 'radio', { text, kind: kind || '', to }, { [to]: true, [other(to)]: false });

// S.emit(type, payload) and S.on(fn): the same, as non-enumerable methods (JSON skips them)
function attach(S) {
  Object.defineProperty(S, 'emit', { value: (type, payload, vis) => emit(S, type, payload, vis), enumerable: false, configurable: true });
  Object.defineProperty(S, 'on', { value: f => on(S, f), enumerable: false, configurable: true });
  return S;
}

// ---------- a new game ----------
// opts.seed: the match seed. opts.rng: continue an existing RNG state instead (the test hook reset() does this).
export function newGame(opts = {}) {
  const seed = (opts.seed ?? 1) >>> 0;
  const S = attach({
    v: 1, seed, rng: opts.rng ?? seed,
    turn: 1, phase: 'plan', simT: 0, clock: 0, exec: null, over: false, result: null,
    sides: { blue: { cp: CP_START, used: {}, elements: [] }, red: { cp: CP_START, used: {}, elements: [] } },
    smokes: [], nades: [], missiles: [], shells: [], missions: [], dead: [], holders: {}, tracerDraws: 0,
    events: []
  });
  S.sides.blue.elements = PLATOON.map(d => {
    const ty = ELEMENT_TYPES[d.type], el = mkEl(S, { side: 'blue', ...d, kind: ty.kind, smokes: ty.smokes, grenades: ty.grenades, order: 'advance', ...legOf('advance'), autoSmokeT: -99, nadeT: -99 }, ty.wpns, ty.form);
    el.soldiers.forEach((s, i) => { s.role = ty.roles[i]; s.team = ty.teams[i]; });
    if (ty.javelins) el.jav = Object.entries(ty.javelins).map(([team, n]) => ({ team, left: n, t: -99 }));
    Object.assign(el, { seen: false, spotted: false, last: 0 }); // what the other side knows of it (sight.js)
    return el;
  });
  S.sides.red.elements = enemyDefs.map(d => {
    const e = { ...mkEl(S, { side: 'red', ...d, garrison: null }, d.wpns, d.form), seen: false, spotted: false, last: 0, engaged: false };
    if (d.garrison) { e.garrison = buildingAt(...d.garrison); garrisonSlots(e.garrison, e.soldiers.length).forEach((p, i) => Object.assign(e.soldiers[i], p)); }
    return e;
  });
  return S;
}

// ---------- serialization ----------
// toJSON: the state as a string (events dropped). fromJSON: back to a live state. clone: a deep copy.
export const toJSON = S => JSON.stringify({ ...S, events: [] });
export const fromJSON = str => attach(JSON.parse(str));
export const cloneState = S => fromJSON(toJSON(S));
// A hash of the whole game state (canonical JSON: keys sorted, events dropped). Equal hashes = identical games.
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}
export function hashState(S) {
  const s = canonical({ ...S, events: undefined });
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57; // cyrb53
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

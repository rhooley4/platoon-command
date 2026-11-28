// The computer opponent (issue #6): aiOrders(S, side) plans one side's turn as a standard order set (the same format
// a player's client sends: routes with order presets, suppress targets, smoke; see orders.js), so the turn resolver,
// validation and replays treat it like any player.
//
// No cheating: the AI decides only from what the side may know: viewFor(S, side) (its own elements in full; enemies it
// sees now, or their last-seen position) plus its own memory of earlier views, kept in S.sides[side].ai. It never reads
// the other side's elements. Deterministic: chance and noise come only from the game's RNG, rand(S); time only from
// S.clock. Calling it twice in the same planning phase gives the same orders (they are kept in its memory).
//
// Doctrine (a defence, after ATP 3-21.8 ch. 7 "the defense": primary, alternate and supplementary positions; mutual
// support between positions; withdrawal under pressure; local counterattack to restore a position), turn by turn:
//   withdraw   an element that has lost half its men or most of its nerve falls back to a rear position
//   counter    a counterattack under way presses on for a turn, then returns to its position
//   reposition an element suppressed for a sustained time, or flanked (a known enemy sees it where it has no cover),
//              shifts to its best alternate position, under smoke when it is under fire
//   counter    a fresh element near an attacker that is broken, pinned or badly hurt close to an objective assaults it
//   support    an element under attack gets suppressive fire on its attacker from a neighbour that can see it
//   garrison   a reserve occupies a key building in the village once the enemy closes on it
// Difficulty (AI_LEVELS) sets how long pressure must last before it reacts, how often it repositions, supports and
// counterattacks, and how well it uses what it knows (noise on known positions, how long it remembers a contact).
import { M, WPN, OBJ_R } from './config.js';
import { cell, coverFrom, buildings, bCentre, OBJECTIVES } from './terrain.js';
import { routeFrom, doorOf, astar, snapOpen } from './path.js';
import { legOf, dist, alive, usable, garrisoned, enemyDefs } from './units.js';
import { los } from './sight.js';
import { els, say, other } from './state.js';
import { viewFor } from './view.js';
import { rand, gauss } from './rng.js';
import * as dm from './dmath.js';

// Difficulty. react: consecutive turns of pressure before an element repositions (0 = at once); reposition, flank,
// support, counter, garrison: the chance it acts when the rule applies; noise: s.d. (m) of its error on known enemy
// positions; memory: how long (s) it acts on a contact it no longer sees; minGain: how much better (exposure) a new
// position must be. Easy is close to the static defence of earlier versions.
export const AI_LEVELS = {
  easy:   { name: 'Easy',   react: 2, reposition: 0.3, flank: 0.25, support: 0.35, counter: 0,   garrison: 0,   withdraw: 0.5, noise: 25, memory: 0,   minGain: 0.8 },
  normal: { name: 'Normal', react: 1, reposition: 0.8, flank: 0.75, support: 0.8,  counter: 0.7, garrison: 0.7, withdraw: 0.9, noise: 8,  memory: 60,  minGain: 0.5 },
  hard:   { name: 'Hard',   react: 0, reposition: 1,   flank: 1,    support: 1,    counter: 1,   garrison: 1,   withdraw: 1,   noise: 0,  memory: 120, minGain: 0.35 }
};
export const AI_DEFAULT = 'normal';

// The defensive plan for the Kalden scenario (data, per element id): alternate positions (alts) near the primary one,
// with cover toward the southwest approach and the open west flank; a rear position to fall back to; role 'reserve'
// for an element held back to garrison a key building (key) or counterattack. b = building index (garrison).
// name: how the radio describes it to a player who sees the move.
export const DEFENCE = {
  E1: { alts: [{ b: 3, name: 'the house behind the wall' }, { x: 572, y: 478, name: 'cover behind the southwest house' }, { b: 8, name: 'the southwest house' }],
        rear: [{ b: 4, name: 'the village centre' }, { b: 0, name: 'the north houses' }, { x: 590, y: 394, name: 'the village centre' }] },
  E2: { alts: [{ x: 770, y: 610, name: 'deeper into the treeline' }, { x: 702, y: 562, name: 'the west edge of the treeline' }, { x: 762, y: 542, name: 'the north edge of the treeline' }, { b: 10, name: 'the east house' }],
        rear: [{ x: 822, y: 622, name: 'the back of the treeline' }] },
  E3: { role: 'reserve', key: [{ b: 0, name: 'the north houses' }, { b: 3, name: 'the house behind the wall' }],
        alts: [{ x: 470, y: 234, name: 'the east edge of the north woods' }, { x: 402, y: 242, name: 'the south edge of the north woods' }, { b: 11, name: 'the north house' }],
        rear: [{ x: 450, y: 150, name: 'the back of the north woods' }] },
  E4: { alts: [{ x: 690, y: 505, name: 'the field wall' }, { b: 7, name: 'the east houses' }, { x: 572, y: 478, name: 'cover behind the southwest house' }],
        rear: [{ b: 5, name: 'the east houses' }, { b: 7, name: 'the east houses' }] },
  E5: { alts: [{ b: 7, name: 'the east houses' }, { b: 8, name: 'the southwest house' }, { b: 3, name: 'the house behind the wall' }],
        rear: [{ b: 4, name: 'the village centre' }, { b: 5, name: 'the east houses' }] }
};

const posOf = q => q.b != null ? { ...bCentre(q.b), b: q.b, name: q.name } : { x: q.x, y: q.y, name: q.name };
const ORDER_KEYS = ['order', 'pace', 'mv', 'roe', 'rate'];
const ptOf = q => { const o = { x: q.x, y: q.y }; for (const k of ['leg', 'enter', ...ORDER_KEYS]) if (q[k] !== undefined) o[k] = q[k]; return o; };
const pathLen = (a, path) => { let n = 0, p = a; for (const q of path) { n += dist(p, q); p = q; } return n; };
const range = el => Math.min(450, Math.max(...alive(el).map(s => (WPN[s.w] || WPN.AK).r)));
const chance = (S, p) => p >= 1 || (p > 0 && rand(S) < p);

export const aiLevel = (S, side) => (S.sides[side].ai && AI_LEVELS[S.sides[side].ai.level]) ? S.sides[side].ai.level : AI_DEFAULT;
// set the computer side's difficulty ('easy' | 'normal' | 'hard'); part of the game state
export function setDifficulty(S, side, level) {
  if (!AI_LEVELS[level]) return false;
  const m = mem(S, side); m.level = level; m.at = null; return true;
}
function mem(S, side) {
  const s = S.sides[side];
  if (!s.ai) s.ai = { level: AI_DEFAULT, at: null, orders: null, contacts: {}, els: {}, said: {} };
  return s.ai;
}

// ---------- what the side knows of the enemy (from its view only) ----------
// contacts: enemy elements it sees now, or saw recently enough (level.memory), at the position it knows (with the
// level's noise). Never anything about an enemy it has not seen.
function updateContacts(S, side, view, L, m) {
  const out = [];
  for (const v of view.enemy) {
    const prev = m.contacts[v.id];
    if (v.seen) {
      // its stress from what is observed (broken; suppression), not view.state: stateOf also reads the other side's
      // planned route and Retreat, which may already be drafted on the state while that side plans
      const state = v.state === 'broken' ? 'broken' : v.sup > 75 ? 'pin' : v.sup > 40 ? 'supp' : v.sup > 20 ? 'worried' : 'steady';
      const n0 = v.soldiers.length, n = v.soldiers.filter(s => s.st !== 'k').length;
      m.contacts[v.id] = { x: v.x, y: v.y, t: S.clock, moved: prev ? dm.hypot(v.x - prev.x, v.y - prev.y) : null, state, n, n0, g: v.garrison ?? null };
    } else if (!prev || prev.x !== v.x || prev.y !== v.y) {
      // seen during the last turn but not now: its last-seen position, from about half a turn ago
      m.contacts[v.id] = { ...(prev || { n: null, n0: null, state: null }), x: v.x, y: v.y, t: S.clock - 30, moved: null, g: v.garrison ?? null };
    }
  }
  for (const v of view.enemy) {
    const c = m.contacts[v.id], seen = !!v.seen;
    if (!seen && S.clock - c.t > L.memory) continue;
    if (seen && v.dead) continue;
    const nx = L.noise ? gauss(S) * L.noise : 0, ny = L.noise ? gauss(S) * L.noise : 0;
    out.push({ id: v.id, name: v.name, seen, x: Math.max(0, Math.min(M, c.x + nx)), y: Math.max(0, Math.min(M, c.y + ny)), tx: c.x, ty: c.y, state: seen ? c.state : null, n: c.n, n0: c.n0, moved: seen ? c.moved : null, g: c.g });
  }
  return out;
}

// ---------- geometry from the side's point of view ----------
// can a known enemy at k see (and shoot) the point p? (terrain and smoke only: public knowledge)
const exposedTo = (S, k, p, gar) => {
  if (dist(k, p) > 420) return false;
  if (gar != null) { const [bx, by, bw, bh] = buildings[gar], cx = bx + bw / 2, cy = by + bh / 2, L = dist(k, { x: cx, y: cy }) || 1, s = Math.max(bw, bh) / 2 + 3; return los(S, k, { x: cx + (k.x - cx) / L * s, y: cy + (k.y - cy) / L * s }, 0, 0); }
  return los(S, k, p, 14, 0);
};
const MUL = { heavy: 0.3, light: 0.6, none: 1 };
// exposure of a position (points: soldiers' or a candidate's spread) to the known enemies: the hit multiplier each
// visible enemy gets, weighted up for the near ones. Lower is better. A garrison has heavy cover all round.
// blind: a position that sees none of them scores BLIND (it is safe, but it no longer defends anything).
const BLIND = 0.6;
function exposure(S, pts, gar, known) {
  let e = 0, sees = false;
  for (const k of known) {
    const c = pts[0], d = dist(k, c); if (d > 420) continue;
    if (!exposedTo(S, k, c, gar)) continue;
    sees = true;
    const w = d < 150 ? 2 : d < 300 ? 1.4 : 1;
    if (gar != null) { e += 0.3 * w; continue; }
    let s = 0; for (const p of pts) s += MUL[coverFrom(p, k)]; e += s / pts.length * w;
  }
  return sees || !known.length ? e : BLIND;
}
// a candidate's spread: its centre and 12 m to either side, across the line to the nearest known enemy
function spread(p, known) {
  let k = null, bd = 1e9; for (const q of known) { const d = dist(p, q); if (d < bd) { bd = d; k = q; } }
  if (!k) return [p];
  const L = bd || 1, ux = (k.x - p.x) / L, uy = (k.y - p.y) / L;
  return [p, { x: p.x - uy * 12, y: p.y + ux * 12 }, { x: p.x + uy * 12, y: p.y - ux * 12 }];
}
// is an element flanked: a known enemy sees it while at least half its soldiers have no cover from that enemy
function flankedBy(S, el, known) {
  if (garrisoned(el)) return null;
  const ss = alive(el);
  for (const k of known) {
    if (!k.seen || dist(k, el) > 350 || !exposedTo(S, k, el, null)) continue;
    const open = ss.filter(s => coverFrom(s, k) === 'none').length;
    if (open * 2 >= ss.length) return k;
  }
  return null;
}
// the cost of getting there: length (400 m = 1), plus the share of the way in the open in sight of a known enemy
// within 300 m; null (never) when the route passes within 50 m of a known enemy, or closes on one within 120 m
function routeCost(S, el, r, known) {
  let len = 0, open = 0, n = 0, a = el;
  for (const q of r) {
    const L = dist(a, q);
    for (let d = 0; d < L; d += 15) {
      const p = { x: a.x + (q.x - a.x) * d / L, y: a.y + (q.y - a.y) * d / L }; n++;
      for (const k of known) { const kd = dist(k, p); if (kd < 50 || (kd < 120 && kd < dist(k, el) - 10)) return null; if (kd < 300 && coverFrom(p, k) === 'none' && los(S, k, p, 0, 0)) { open++; break; } }
    }
    len += L; a = q;
  }
  return len / 400 + (n ? open / n : 0);
}
const nearest = (p, list) => { let b = null, bd = 1e9; for (const q of list) { const d = dist(p, q); if (d < bd) { bd = d; b = q; } } return b; };

// ---------- routes (validated by applyOrders like any player's) ----------
// to a position: around obstacles; into a building by its door. face: a last short step toward the enemy so the
// firing line ends up facing it.
function routeTo(el, p, face) {
  if (p.b != null) {
    if (el.garrison === p.b) return [];
    const d = doorOf(p.b), r = dist(el, d) < 1 ? [] : routeFrom(el, d); if (!r) return null;
    return [...r, { ...bCentre(p.b), enter: p.b }];
  }
  const q = snapOpen(p); if (!q) return null;
  if (dist(el, q) < 4 && !garrisoned(el)) return [];
  const r = routeFrom(el, q); if (!r) return null;
  if (face) { const L = dist(q, face) || 1, f = { x: q.x + (face.x - q.x) / L * 3, y: q.y + (face.y - q.y) / L * 3 }; if (cell(f.x, f.y) !== 2 && cell(f.x, f.y) !== 4) r.push(f); }
  return r;
}
const stamp = (route, o) => route.map((q, i) => ({ ...ptOf(q), leg: 0, ...legOf(o) }));

// ---------- the plan ----------
export function aiOrders(S, side) {
  const m = mem(S, side);
  if (m.at === S.clock && m.orders && m.orders.turn === S.turn) return JSON.parse(JSON.stringify(m.orders));
  const level = aiLevel(S, side), L = AI_LEVELS[level];
  const view = viewFor(S, side);
  const known = updateContacts(S, side, view, L, m);
  const seenNow = known.filter(k => k.seen);
  const own = els(S, side).filter(usable);
  const out = { v: 1, side, turn: S.turn, elements: {}, support: [] };
  const claimed = new Set(); // positions (building index or "x,y") taken this plan or held
  const keyOf = p => p.b != null ? 'b' + p.b : Math.round(p.x) + ',' + Math.round(p.y);
  for (const el of own) if (el.garrison != null) claimed.add('b' + el.garrison);
  // buildings a known enemy holds are off limits
  for (const k of known) if (k.g != null) claimed.add('b' + k.g);
  const busy = new Set(); // elements already given a task this plan
  let told = 0;
  const tell = (el, key, text) => {
    // intent on the radio for the other side, only when it can see the element now; at most once per element and kind every 3 turns
    // and at most two such lines a turn (occasional, not a running commentary)
    if (!el.seen || told >= 2) return;
    const s = m.said[el.id + key]; if (s != null && S.clock - s < 180) return;
    m.said[el.id + key] = S.clock; told++; say(S, text, 'red', other(side));
  };
  const nm = el => el.name ? el.name[0].toUpperCase() + el.name.slice(1) : el.id;

  // per-element memory: pressure (consecutive turns under fire), strength last turn, home, tasks
  const info = {};
  for (const el of own) {
    const e = m.els[el.id] || (m.els[el.id] = { home: homeOf(el), p: 0, n: alive(el).length, task: null });
    const n = alive(el).length, lost = e.n - n;
    const pressured = S.clock - el.lastIn < 12 || lost > 0;
    e.p = pressured ? e.p + 1 : 0; e.n = n;
    info[el.id] = { e, lost, pressured, heavy: el.sup >= 40 || lost >= 2, fresh: n >= 0.75 * el.soldiers.length && el.mor >= 60 && el.sup < 20 && !pressured };
  }
  const order = (el, o) => { out.elements[el.id] = { suppress: null, sector: null, smoke: null, retreat: false, ...o }; busy.add(el.id); };
  const move = (el, p, o, extra = {}) => {
    const face = nearest(p, known);
    const r = routeTo(el, p, face); if (!r) return false;
    if (r.length && pathLen(el, r) > Math.max(260, 2.5 * dist(el, p))) return false;
    order(el, { ...legOf(o), route: stamp(r, o), ...extra });
    claimed.add(keyOf(p));
    return true;
  };
  const smokeToward = (el, k) => el.smokes > 0 && k ? { x: el.x + (k.x - el.x) / (dist(el, k) || 1) * 25, y: el.y + (k.y - el.y) / (dist(el, k) || 1) * 25 } : null;
  const keepGoing = el => { if (!el.path.length) return false; order(el, { order: el.order || 'advance', pace: el.pace, mv: el.mv, roe: el.roe, rate: el.rate, route: el.path.map(ptOf) }); return true; };
  const free = p => !claimed.has(keyOf(p));

  // 1. withdraw: half the men gone, or nerve nearly gone: fall back to a rear position (once)
  for (const el of own) {
    const { e } = info[el.id], D = DEFENCE[el.id] || {};
    if (e.task === 'rear') { if (keepGoing(el)) continue; e.task = 'held'; }
    if (e.task === 'held' || e.task === 'counter') continue;
    if (alive(el).length * 2 > el.soldiers.length && el.mor >= 35) continue;
    const dest = (D.rear || []).map(posOf).find(p => free(p) && dist(p, el) > 20);
    if (!dest || !chance(S, L.withdraw)) continue;
    const k = nearest(el, seenNow);
    if (move(el, dest, info[el.id].pressured ? 'rush' : 'advance', { smoke: info[el.id].pressured ? smokeToward(el, k) : null })) {
      e.task = 'rear'; e.home = dest;
      tell(el, 'rear', `${nm(el)} is pulling back${dest.name ? ' toward ' + dest.name : ''}`);
    }
  }
  // 2. a counterattack under way: one more turn at the target while it is still weak and in sight, then back home
  for (const el of own) {
    const { e } = info[el.id]; if (e.task !== 'counter' || busy.has(el.id)) continue;
    const k = seenNow.find(q => q.id === e.tgt), weak = k && isWeak(k);
    e.turns = (e.turns || 0) + 1;
    if (weak && e.turns < 2 && alive(el).length >= 0.5 * el.soldiers.length) { if (move(el, assaultPoint(el, k), 'assault')) continue; }
    e.task = null; e.tgt = null; e.turns = 0;
    if (move(el, e.home, 'advance')) tell(el, 'back', `${nm(el)} returning to its position`);
  }
  // 3. reposition: sustained suppression, or flanked
  for (const el of own) {
    if (busy.has(el.id)) continue;
    const I = info[el.id], D = DEFENCE[el.id]; if (!D || I.e.task === 'rear') continue;
    if (el.path.length && keepGoing(el)) continue; // still on the way to its new position
    const sustained = L.react === 0 ? I.pressured : L.react === 1 ? I.e.p >= 2 || (I.pressured && I.heavy) : I.e.p >= 2 && I.heavy;
    const fl = flankedBy(S, el, known);
    if (!(sustained && chance(S, L.reposition)) && !(fl && chance(S, L.flank))) continue;
    const here = exposure(S, alive(el), el.garrison, known);
    let best = null, bs = here - L.minGain;
    for (const q of D.alts.map(posOf)) {
      if (!free(q) || (q.b == null && dist(q, el) < 15)) continue;
      if (known.some(k => dist(k, q) < 60)) continue; // never toward the enemy
      const r = routeTo(el, q, null); if (!r) continue;
      const rc = routeCost(S, el, r, known); if (rc == null) continue;
      const sc = exposure(S, spread(q, known), q.b ?? null, known) + rc;
      if (sc < bs) { bs = sc; best = q; }
    }
    if (!best) continue;
    const k = fl || nearest(el, seenNow);
    const rushIt = I.pressured || !!fl;
    if (move(el, best, rushIt ? 'rush' : 'advance', { smoke: I.pressured && L.reposition >= 0.5 ? smokeToward(el, k) : null })) {
      I.e.task = null; if (DEFENCE[el.id]) I.e.home = best;
      tell(el, 'move', `${nm(el)} shifting to ${best.name || 'new positions'}`);
    }
  }
  // 4. counterattack: a fresh element near a broken, pinned or badly hurt attacker close to an objective (or to us)
  if (L.counter > 0) for (const k of seenNow) {
    if (!isWeak(k)) continue;
    const nearObj = OBJECTIVES.some(o => dist(o, k) <= 150) || own.some(el => dist(el, k) <= 120);
    if (!nearObj) continue;
    // its friends nearby that are still steady would cut the counterattack down
    if (seenNow.some(q => q !== k && dist(q, k) < 80 && !isWeak(q) && q.state !== 'supp')) continue;
    let best = null, bd = 300;
    for (const el of own) {
      if (busy.has(el.id) || !info[el.id].fresh || info[el.id].e.task) continue;
      const d = dist(el, k); if (d < bd) { bd = d; best = el; }
    }
    if (!best || !chance(S, L.counter)) continue;
    const I = info[best.id];
    if (move(best, assaultPoint(best, k), 'assault')) {
      I.e.task = 'counter'; I.e.tgt = k.id; I.e.turns = 0;
      tell(best, 'counter', `${nm(best)} counterattacking!`);
    }
  }
  // 5. mutual support: an element under attack gets suppressive fire on its attacker from a neighbour that sees it
  const support = {};
  for (const el of own) {
    if (!info[el.id].pressured) continue;
    // the attacker: the nearest enemy in sight now that can see this element
    let a = null, bd = 1e9;
    for (const k of seenNow) { const d = dist(k, el); if (d < bd && d < 450 && exposedTo(S, k, el, el.garrison)) { bd = d; a = k; } }
    if (!a) continue;
    // area fire needs the target to stay put: one that has not moved much since last turn, is pinned, or is in a building
    if (!(a.moved != null && a.moved < 25) && a.state !== 'pin' && a.state !== 'supp' && a.g == null) continue;
    for (const n of own) {
      if (n === el || busy.has(n.id) || n.path.length || (support[a.id] || 0) >= 2) continue;
      if (n.sup >= 40 || dist(n, a) > Math.min(350, range(n))) continue;
      if (!los(S, n, a, 14, 0) && !(n.garrison != null && exposedTo(S, a, n, n.garrison))) continue;
      // a neighbour fighting its own close fight keeps at it
      if (seenNow.some(q => q !== a && dist(q, n) < 150 && exposedTo(S, q, n, n.garrison))) continue;
      if (!chance(S, L.support)) continue;
      order(n, { ...legOf('hold'), route: [], suppress: { x: a.x, y: a.y, target: a.id } });
      support[a.id] = (support[a.id] || 0) + 1;
      tell(n, 'sup' + a.id, `${nm(n)} shifts its fire to support the ${el.name}`);
    }
  }
  // 6. garrison: a reserve occupies a key building once the enemy closes on the village
  if (L.garrison > 0) for (const el of own) {
    const D = DEFENCE[el.id]; if (!D || D.role !== 'reserve' || busy.has(el.id) || info[el.id].e.task || info[el.id].pressured) continue;
    if (el.garrison != null && (D.key || []).some(q => q.b === el.garrison)) continue;
    const near = known.some(k => OBJECTIVES.some(o => dist(o, k) <= 250));
    if (!near) continue;
    const dest = (D.key || []).map(posOf).find(p => free(p));
    if (!dest || !chance(S, L.garrison)) continue;
    if (move(el, dest, 'advance')) { info[el.id].e.home = dest; tell(el, 'key', `${nm(el)} moving into ${dest.name}`); }
  }
  // everyone else holds where it is (finishing any move it started)
  for (const el of own) {
    if (busy.has(el.id)) continue;
    if (keepGoing(el)) continue;
    order(el, { ...legOf('hold'), route: [] });
  }
  // the kept copy answers a second call in the same planning phase
  m.at = S.clock; m.orders = JSON.parse(JSON.stringify(out));
  return out;
}

// an attacker the AI may counterattack: broken or pinned, or down to half its men
function isWeak(k) { return k.state === 'broken' || k.state === 'pin' || (k.n != null && k.n0 && k.n * 2 <= k.n0); }
// where a counterattack goes: onto the target, stopping 12 m short on the attacker's side
function assaultPoint(el, k) { const L = dist(el, k) || 1; return { x: k.x + (el.x - k.x) / L * 12, y: k.y + (el.y - k.y) / L * 12, name: 'the attack' }; }
// an element's home position: where the scenario put it (or where it stands)
function homeOf(el) {
  const d = enemyDefs.find(q => q.id === el.id && q.side !== 'blue');
  if (el.garrison != null) return { ...bCentre(el.garrison), b: el.garrison };
  return d ? { x: d.x, y: d.y } : { x: el.x, y: el.y };
}
export const _ai = { exposure, flankedBy, updateContacts, routeTo };

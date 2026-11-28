// Turn replays (issue #8): record what ONE side saw during a resolved turn, compactly enough to send over the network,
// and decode it again on a client that does not have the game state. Playback (src/client/replay.js) interpolates
// between the recorded keyframes; it never re-runs the simulation.
//
//   resolveTurnRecorded(S, orders, sides?)  -> { events, replay: { blue, red } }   resolveTurn plus the replays
//   startTurnRecorded(S, orders, sides?)    -> rec | null; then rec.tick(S) after every tickTurn(S), and
//   rec.finish(S)                           -> { blue, red }                         (the local client's real-time loop)
//   decodeReplay(replay)                    -> frames and the full event list (decoded once per replay)
//   sampleReplay(decoded, t)                -> what the side saw t seconds into the turn (interpolated)
//
// Recording only reads the state (no randomness, no writes; it subscribes to events with on()), so a recorded turn
// ends with the same state hash as an unrecorded one. What a side's replay holds matches viewFor (view.js): its own
// elements in full; enemy elements only at the keyframes where it saw them, otherwise their last-seen position; never
// an enemy it has not spotted; the events filterEvents lets it see; smoke (public); casualties it saw; objective holders.
//
// Format (v 1), one per side and turn; plain JSON:
//   { v, side, turn, t0 (game clock at the start), ticks (0.1 s ticks run), key (ticks between keyframes: 5 = 0.5 s),
//     q (position scale: 10 = 0.1 m),
//     els:   [{ id, side, own, tag | label, name, w: [weapon per soldier] }]     elements in the replay
//     p:     per element, presence runs (varint string): frames unseen, frames seen, unseen, ...
//     d:     per element, its keyframe values (varint string), delta-encoded from the previous frame it was seen in:
//            own   [x, y, (sx, sy, st) per soldier, state, sup, mor, ammo %, garrison + 1, smokes, javelins]
//            enemy [x, y, (sx, sy, st) per soldier, state, sup, garrison + 1]
//     ls:    per element, last-seen records while unseen: [[frame, lx, ly, garrison + 1, last turn, dead]]
//     dead:  casualty markers it saw (varint): frame, x, y, side (0 blue, 1 red), ... (frame 0 = before this turn)
//     smokes:[[x, y, t0 (ticks from the start), dur (s), seed (x100)]]   holders: objective holders at the start
//     shots: every shot event (varint stream; see encShots), ev: every other event, with k (tick) and n (shots before it)
//   }
// Positions are quantized to 0.1 m and event times to the 0.1 s tick. A varint string packs each integer as zigzag
// base-32 digits in URL-safe characters (one character for -16..15) and a run of zeros as '.' + its length, so a busy turn stays well under 60 KB a side.
import { WPN } from './config.js';
import { SIDES, els, other, on, elById } from './state.js';
import { stateOf, teamAmmo } from './units.js';
import { filterEvents } from './view.js';
import { startTurn, tickTurn } from './turn.js';

export const REPLAY_V = 1, KEY_TICKS = 5, REPLAY_Q = 10;
export const REPLAY_STATES = ['steady', 'worried', 'supp', 'pin', 'retreat', 'broken', 'dead'];
const ST = { ok: 0, w: 1, k: 2 }, STS = ['ok', 'w', 'k'];
const WEAPONS = Object.keys(WPN), SIDE_N = { blue: 0, red: 1 };
const q = v => Math.round(v * REPLAY_Q);
// event fields that are points (quantized to 0.1 m) or times (absolute game clock, 0.01 s)
const PT_KEYS = ['x', 'y', 'tx', 'ty', 'x0', 'y0', 'x2', 'y2'], T_KEYS = ['t0', 't1'];

// ---------- varint strings ----------
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', IDX = {};
for (let i = 0; i < 64; i++) IDX[ABC[i]] = i;
const digits = z => { let s = ''; while (z >= 32) { s += ABC[32 + z % 32]; z = Math.floor(z / 32); } return s + ABC[z]; };
export function encInts(a) {
  let s = '';
  for (let i = 0; i < a.length;) {
    if (a[i] === 0) { let n = 0; while (i < a.length && a[i] === 0) { n++; i++; } s += n >= 3 ? '.' + digits(n) : 'A'.repeat(n); continue; } // a run of zeros: '.' + its length
    const v = a[i++]; s += digits(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  return s;
}
export function decInts(s) {
  const out = []; let z = 0, m = 1, run = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '.') { run = true; continue; }
    const c = IDX[s[i]]; if (c >= 32) { z += (c - 32) * m; m *= 32; continue; }
    z += c * m;
    if (run) { for (let k = 0; k < z; k++) out.push(0); run = false; } else out.push(z % 2 ? -(z + 1) / 2 : z / 2);
    z = 0; m = 1;
  }
  return out;
}

// ---------- recording ----------
const javLeft = e => (e.jav || []).reduce((n, j) => n + j.left, 0);
function values(e, own) {
  const v = [q(e.x), q(e.y)];
  for (const s of e.soldiers) v.push(q(s.x), q(s.y), ST[s.st] ?? 0);
  v.push(REPLAY_STATES.indexOf(stateOf(e)), Math.round(e.sup));
  if (own) { const am = teamAmmo(e); v.push(Math.round(e.mor), Number.isFinite(am) ? Math.round(am * 100) : 100, (e.garrison ?? -1) + 1, e.smokes || 0, javLeft(e)); }
  else v.push((e.garrison ?? -1) + 1);
  return v;
}
// A recorder for the coming turn. Create it BEFORE startTurn (it subscribes to the turn's events, including those
// applyOrders emits), call begin(S) once the turn has started, tick(S) after every tickTurn(S), finish(S) at the end.
export function recorder(S, sides = SIDES) {
  // events already emitted while planning (e.g. the AI's radio intent lines from aiOrders) belong to this turn too:
  // resolveTurn returns them with the turn's events, so the replay starts with them
  const rec = { sides, t0: S.clock, turn: S.turn, holders: { ...(S.holders || {}) }, ticks: 0, evs: [...S.events], shooter: new Map(), smokes: [], seenSmoke: new Set(), per: {} };
  rec.off = on(S, ev => {
    rec.evs.push(ev);
    if (ev.type === 'shot') { const el = elById(S, ev.id); rec.shooter.set(ev, el ? Math.max(0, el.soldiers.findIndex(s => s.x === ev.x && s.y === ev.y)) : 0); }
  });
  rec.begin = S => { rec.t0 = S.clock; rec.turn = S.turn; for (const side of sides) rec.per[side] = { n: 0, tracks: new Map(), dead: [], deadN: 0 }; frame(rec, S); return rec; };
  rec.tick = S => { if (!rec.per[sides[0]] || rec.done) return; rec.ticks++; if (rec.ticks % KEY_TICKS === 0 || S.phase !== 'exec') frame(rec, S); if (S.phase !== 'exec') rec.done = true; };
  rec.finish = S => finish(rec, S);
  return rec;
}
function track(P, e, own, f) {
  let T = P.tracks.get(e.id);
  if (!T) {
    if (!own && !e.spotted) return;
    T = { e, own, runs: f ? [f] : [], vis: false, prev: null, vals: [], ls: [], lsKey: '' };
    if (!f) T.runs.push(0);
    P.tracks.set(e.id, T);
  }
  const seen = own || !!e.seen;
  if (seen !== T.vis || !T.runs.length) { T.runs.push(1); T.vis = seen; } else T.runs[T.runs.length - 1]++;
  if (seen) {
    const v = values(e, own);
    T.vals.push(...(T.prev ? v.map((x, i) => x - T.prev[i]) : v)); T.prev = v;
  } else {
    // seen before, not now: where it was last seen (as viewFor gives it), recorded when that changes
    const r = [f, q(e.lx ?? e.x), q(e.ly ?? e.y), (e.lg ?? -1) + 1, e.last || 0, e.dead ? 1 : 0], key = r.slice(1).join();
    if (key !== T.lsKey) { T.ls.push(r); T.lsKey = key; }
  }
}
function frame(rec, S) {
  for (const k of S.smokes) if (!rec.seenSmoke.has(k)) { rec.seenSmoke.add(k); rec.smokes.push(k); }
  for (const side of rec.sides) {
    const P = rec.per[side], f = P.n++;
    for (const e of els(S, side)) track(P, e, true, f);
    for (const e of els(S, other(side))) track(P, e, false, f);
    for (; P.deadN < S.dead.length; P.deadN++) { const d = S.dead[P.deadN]; if (d.seen[side]) P.dead.push(f, q(d.x), q(d.y), SIDE_N[d.side]); }
  }
}
// The shots, one varint stream. Per shot: tick delta from the previous shot, then the element's index in els (or -1
// for a shot by an enemy the side could not see: side, weapon only), the soldier's index, his position as a delta
// from that soldier's previous shot, the aim as a delta from the element's previous aim, and tracer (0/1).
function encShots(shots, idx) {
  const out = [], pos = {}, aim = {}; let k0 = 0;
  for (const { ev, k, i } of shots) {
    out.push(k - k0); k0 = k;
    if (ev.hidden) { out.push(-1, SIDE_N[ev.side], WEAPONS.indexOf(ev.weapon)); continue; }
    const j = idx.get(ev.id), ps = pos[j + ':' + i] || [0, 0], am = aim[j] || [0, 0], x = q(ev.x), y = q(ev.y), tx = q(ev.tx), ty = q(ev.ty);
    out.push(j, i, x - ps[0], y - ps[1], tx - am[0], ty - am[1], ev.tracer ? 1 : 0);
    pos[j + ':' + i] = [x, y]; aim[j] = [tx, ty];
  }
  return encInts(out);
}
const r2 = v => Math.round(v * 100) / 100;
function finish(rec, S) {
  rec.off();
  const out = {};
  for (const side of rec.sides) {
    const P = rec.per[side]; if (!P) continue;
    // every enemy element the side spotted during the turn is in the replay (shots name it)
    for (const e of els(S, other(side))) if (e.spotted && !P.tracks.has(e.id)) P.tracks.set(e.id, { e, own: false, runs: [P.n], vals: [], ls: [[0, q(e.lx ?? e.x), q(e.ly ?? e.y), (e.lg ?? -1) + 1, e.last || 0, e.dead ? 1 : 0]] });
    const tracks = [...P.tracks.values()], idx = new Map(tracks.map((T, j) => [T.e.id, j]));
    const shots = [], ev = [];
    // the events the side may see, as filterEvents (view.js) gives them: a shot by an unseen enemy keeps only its sound
    for (const orig of rec.evs) {
      const k = Math.round((orig.t - rec.t0) * 10);
      const e = filterEvents([orig], side)[0]; if (!e) continue;
      if (e.type === 'shot') { shots.push({ ev: e, k, i: rec.shooter.get(orig) ?? 0 }); continue; }
      const c = { k, n: shots.length };
      for (const [key, v] of Object.entries(e)) {
        if (key === 't') continue;
        c[key] = typeof v === 'number' ? (PT_KEYS.includes(key) ? Math.round(v * 10) / 10 : T_KEYS.includes(key) ? r2(v) : v) : v;
      }
      ev.push(c);
    }
    out[side] = {
      v: REPLAY_V, side, turn: rec.turn, t0: r2(rec.t0), ticks: rec.ticks, key: KEY_TICKS, q: REPLAY_Q,
      els: tracks.map(({ e, own }) => own
        ? { id: e.id, side: e.side, own: 1, tag: e.tag, name: e.name, w: e.soldiers.map(s => s.w) }
        : { id: e.id, side: e.side, own: 0, label: e.label, name: e.name, w: e.soldiers.map(s => s.w) }),
      p: tracks.map(T => encInts(T.runs)), d: tracks.map(T => encInts(T.vals)), ls: tracks.map(T => T.ls),
      dead: encInts(P.dead),
      smokes: rec.smokes.map(k => [Math.round(k.x * 10) / 10, Math.round(k.y * 10) / 10, Math.round((k.t0 - rec.t0) * 10), k.dur, Math.round(k.seed * 100)]),
      holders: { ...rec.holders },
      shots: encShots(shots, idx), ev
    };
  }
  return out;
}
// Resolve a turn like resolveTurn (turn.js), recording a replay for each of `sides`. Same result, bit for bit.
export function startTurnRecorded(S, ordersBySide = {}, sides = SIDES) {
  const rec = recorder(S, sides);
  if (!startTurn(S, ordersBySide)) { rec.off(); return null; }
  return rec.begin(S);
}
export function resolveTurnRecorded(S, ordersBySide = {}, sides = SIDES) {
  const rec = startTurnRecorded(S, ordersBySide, sides);
  if (!rec) return { events: S.events.splice(0), replay: null };
  for (let more = true; more;) { more = tickTurn(S); rec.tick(S); }
  return { events: S.events.splice(0), replay: rec.finish(S) };
}

// ---------- decoding and sampling (also runs on a client without the game state) ----------
export function decodeReplay(rp) {
  const nF = Math.ceil(rp.ticks / rp.key) + 1, Qi = 1 / rp.q;
  const tracks = rp.els.map((meta, j) => {
    const runs = decInts(rp.p[j]), vals = decInts(rp.d[j]), n = meta.w.length, W = 2 + 3 * n + (meta.own ? 7 : 3);
    const frames = new Array(nF).fill(null); let f = 0, vis = false, prev = null, o = 0;
    for (const r of runs) { for (let c = 0; c < r && f < nF; c++, f++) if (vis) { const v = vals.slice(o, o + W); o += W; prev = prev ? v.map((d, i) => d + prev[i]) : v; frames[f] = prev; } vis = !vis; }
    return { meta, frames, ls: rp.ls[j] || [] };
  });
  // the full event list: shots and other events merged back in their original order
  const sv = decInts(rp.shots), shots = [], pos = {}, aim = {}; let k = 0;
  for (let i = 0; i < sv.length;) {
    k += sv[i++]; const j = sv[i++];
    if (j < 0) { shots.push({ k, type: 'shot', side: SIDES[sv[i++]], weapon: WEAPONS[sv[i++]], hidden: true }); continue; }
    const s = sv[i++], ps = pos[j + ':' + s] || [0, 0], am = aim[j] || [0, 0];
    const x = ps[0] + sv[i++], y = ps[1] + sv[i++], tx = am[0] + sv[i++], ty = am[1] + sv[i++], tracer = !!sv[i++];
    pos[j + ':' + s] = [x, y]; aim[j] = [tx, ty];
    const m = rp.els[j];
    shots.push({ k, type: 'shot', x: x * Qi, y: y * Qi, side: m.side, weapon: m.w[s], id: m.id, tx: tx * Qi, ty: ty * Qi, tracer });
  }
  const events = []; let si = 0;
  for (const e of rp.ev) { while (si < e.n) events.push(shots[si++]); const { n, ...rest } = e; events.push(rest); }
  while (si < shots.length) events.push(shots[si++]);
  for (const e of events) e.t = r2(rp.t0 + e.k / 10);
  const dv = decInts(rp.dead), dead = [];
  for (let i = 0; i + 3 < dv.length; i += 4) dead.push({ f: dv[i], x: dv[i + 1] * Qi, y: dv[i + 2] * Qi, side: SIDES[dv[i + 3]] });
  return { rp, nF, tracks, events, dead, smokes: rp.smokes.map(([x, y, k0, dur, seed]) => ({ x, y, t0: r2(rp.t0 + k0 / 10), dur, seed: seed / 100 })), dur: rp.ticks / 10 };
}
const lerp = (a, b, f) => a + (b - a) * f;
// What the side saw at t seconds into the turn: element positions interpolated between keyframes, everything else
// from the keyframe at or before t. Returns { t, clock, own, enemy, smokes, dead, holders }.
export function sampleReplay(D, t) {
  const rp = D.rp, Qi = 1 / rp.q, tk = Math.max(0, Math.min(rp.ticks, t * 10));
  const i0 = Math.min(D.nF - 1, Math.floor(tk / rp.key)), i1 = Math.min(D.nF - 1, i0 + 1);
  const k0 = Math.min(i0 * rp.key, rp.ticks), k1 = Math.min(i1 * rp.key, rp.ticks), f = k1 > k0 ? (tk - k0) / (k1 - k0) : 0;
  const own = [], enemy = [];
  for (const { meta, frames, ls } of D.tracks) {
    const a = frames[i0], b = frames[i1] || a, n = meta.w.length;
    if (a) {
      const P = i => lerp(a[i], b ? b[i] : a[i], f) * Qi, base = 2 + 3 * n, el = { id: meta.id, side: meta.side, x: P(0), y: P(1), soldiers: [] };
      for (let s = 0; s < n; s++) el.soldiers.push({ x: P(2 + 3 * s), y: P(3 + 3 * s), st: STS[a[4 + 3 * s]], w: meta.w[s] });
      el.state = REPLAY_STATES[a[base]]; el.sup = a[base + 1];
      if (meta.own) Object.assign(el, { tag: meta.tag, name: meta.name, mor: a[base + 2], ammo: a[base + 3] / 100, garrison: a[base + 4] - 1, smokes: a[base + 5], jav: a[base + 6] });
      else Object.assign(el, { label: meta.label, name: meta.name, seen: true, garrison: a[base + 2] - 1 });
      if (el.garrison < 0) el.garrison = null;
      (meta.own ? own : enemy).push(el);
    } else if (!meta.own) {
      let r = null; for (const x of ls) if (x[0] <= i0) r = x; // the last-seen record in force
      if (r) enemy.push({ id: meta.id, side: meta.side, label: meta.label, name: meta.name, seen: false, x: r[1] * Qi, y: r[2] * Qi, garrison: r[3] ? r[3] - 1 : null, last: r[4], dead: !!r[5] });
    }
  }
  const clock = rp.t0 + tk / 10, holders = { ...rp.holders };
  for (const e of D.events) if (e.type === 'objective' && e.k <= tk) holders[e.id] = e.holder;
  return { t: tk / 10, clock, turn: rp.turn, own, enemy, smokes: D.smokes, dead: D.dead.filter(d => d.f <= i0), holders };
}
export const replayBytes = rp => JSON.stringify(rp).length;

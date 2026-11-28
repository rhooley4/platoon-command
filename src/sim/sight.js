// Sight: smoke, visibility polygons, line of sight, who sees whom, and spotting (fog of war).
import { RANGE, WOODS, SUPPORT } from './config.js';
import { cell, coverAt, buildings, buildingAt } from './terrain.js';
import { moving, fired, garrisoned, dist, cap } from './units.js';
import { els, emit, say, other } from './state.js';
import * as dm from './dmath.js';

// smoke clouds: build up over 6 s, fade over the last 15 s; block sight once dense enough
export const smokeR = (S, k) => 20 * Math.min(1, (S.clock - k.t0) / 6), smokeFade = (S, k) => Math.max(0, Math.min(1, (k.t0 + k.dur - S.clock) / 15));
export const smokeAt = (S, x, y) => { for (const k of S.smokes) if (S.clock >= k.t0 && smokeFade(S, k) > 0.3 && smokeR(S, k) > 6 && dm.hypot(x - k.x, y - k.y) < smokeR(S, k)) return true; return false; };

export function visPoly(S, o) {
  const pts = [], N = 240, own = o.garrison ?? -1; // a garrison looks out through its own building's windows
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, dx = dm.cos(a), dy = dm.sin(a); let d = 0, wr = 0, inside = own >= 0;
    while (d < RANGE) { const nd = d + 2, c = cell(o.x + dx * nd, o.y + dy * nd);
      if (inside) { if (c === 2 && buildingAt(o.x + dx * nd, o.y + dy * nd) === own) { d = nd; continue; } inside = false; }
      if (c < 0 || c === 2) break; if (c === 1 && (wr += 2) > WOODS) break; if (S.smokes.length && smokeAt(S, o.x + dx * nd, o.y + dy * nd)) break; d = nd; }
    pts.push(o.x + dx * d, o.y + dy * d);
  }
  return pts;
}
export function los(S, a, b, skip, skipStart) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dm.hypot(dx, dy); let wr = 0;
  for (let d = 2 + (skipStart || 0); d < L - skip; d += 2) { const x = a.x + dx * d / L, y = a.y + dy * d / L, c = cell(x, y); if (c === 2 || c < 0) return false; if (c === 1 && (wr += 2) > WOODS) return false; if (S.smokes.length && smokeAt(S, x, y)) return false; }
  return true;
}
// Garrisons see and shoot from, and are seen at, the wall of their building that faces the other side
// (2.5 m out from the wall, at the windows). Everyone else uses their own position.
export function face(el, other) {
  if (!garrisoned(el)) return el;
  const [bx, by, bw, bh] = buildings[el.garrison], cx = bx + bw / 2, cy = by + bh / 2, dx = other.x - cx, dy = other.y - cy, L = dm.hypot(dx, dy) || 1;
  const k = Math.min(dx ? bw / 2 / Math.abs(dx) : Infinity, dy ? bh / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * k + dx / L * 2.5, y: cy + dy * k + dy / L * 2.5 };
}
// line of sight between elements (or points), honouring garrisons; skip/skipStart as in los()
export const losEl = (S, a, b, skip, skipStart) => los(S, face(a, b), face(b, a), garrisoned(b) ? 0 : skip, garrisoned(a) ? 0 : skipStart);
// can observer element a see target element b?
export function sees(S, a, b) {
  if (a.dead || b.dead) return false;
  const d = dm.hypot(a.x - b.x, a.y - b.y), cov = coverAt(b.x, b.y);
  // garrisoned squads are hard to spot: 150 m (owner decision), shorter than a squad lying still in the open (200 m)
  let maxR = garrisoned(b) ? 150 : cov === 'woods' ? 110 : cov === 'building' ? 220 : !moving(b) ? 200 : b.pace === 'careful' ? 220 : b.pace === 'rush' ? RANGE : 300;
  if (fired(S, b)) maxR = RANGE;
  const skip = cov === 'woods' ? 10 : cov === 'building' ? 14 : 0;
  return d <= maxR && losEl(S, a, b, skip, coverAt(a.x, a.y) === 'building' ? 10 : 0);
}
// Raven: enemies within S.reveal of the aim point are seen while the pass lasts (from its arrival through the next turn)
export const revealed = (S, e) => S.missions.some(m => m.key === 'raven' && m.side !== e.side && m.done && S.clock < m.due + SUPPORT.raven.dur && dist(e, m) <= SUPPORT.raven.reveal);

// Spotting, every 0.5 s of game time and at the end of each turn. For every element: seen (the other side sees it
// now), spotted (ever seen), last (turn last seen) and lx, ly, lg (where it was last seen, and its building).
// Blue elements are spotted by the red side the same way (for red's view); the AI does not use it.
export function spot(S) {
  for (const side of ['red', 'blue']) {
    const obs = els(S, other(side));
    for (const e of els(S, side)) {
      const was = e.seen;
      if (e.dead) { e.seen = false; continue; }
      e.seen = obs.some(t => sees(S, t, e)) || revealed(S, e); // a Raven pass marks enemies in its area
      if (e.seen) {
        e.last = S.turn; e.lx = e.x; e.ly = e.y; e.lg = e.garrison;
        const to = { [other(side)]: true, [side]: false }; // only the side that saw it hears about it
        if (!e.spotted) {
          e.spotted = true;
          emit(S, 'contact', { side, name: e.name, id: e.id, x: e.x, y: e.y }, to); // first sighting
          if (side === 'red') say(S, `Contact! ${cap(e.name)}, ${e.where}`, 'red');
          else say(S, `Contact! ${e.name}`, 'red', 'red');
        } else if (!was) emit(S, 'sighted', { side, id: e.id, x: e.x, y: e.y }, to); // back in view
      } else if (was) emit(S, 'lost_contact', { side, id: e.id }, { [other(side)]: true, [side]: false });
    }
  }
}

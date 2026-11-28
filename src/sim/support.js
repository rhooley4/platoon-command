// Command points, objectives and support (docs/design.md: "stretched but not crazy": delayed, limited, counterable).
import { M, TURN, SUPPORT, SUP_COVER, SUP_GARRISON, OBJ_R, CP_BASE, CP_OBJ, CP_PL, LOAD, UNLIMITED } from './config.js';
import { OBJECTIVES, RALLY, coverFrom } from './terrain.js';
import { ELEMENT_TYPES, alive, dist, garrisoned } from './units.js';
import { els, allEls, elById, emit, say, other, ALL } from './state.js';
import { rand, gauss } from './rng.js';
import { wound, incoming } from './combat.js';
import * as dm from './dmath.js';

export const plAlive = (S, side = 'blue') => els(S, side).some(t => !t.dead && t.soldiers.some(s => s.role === 'PL' && s.st !== 'k'));
// an objective is held by the side with more unbroken soldiers within OBJ_R; a tie (including nobody) holds nothing
export function objCount(S, o, side) { return els(S, side).reduce((n, el) => n + (el.dead || el.broken || el.retreat ? 0 : alive(el).filter(s => dm.hypot(s.x - o.x, s.y - o.y) <= OBJ_R).length), 0); }
export function objHolder(S, o) { const b = objCount(S, o, 'blue'), r = objCount(S, o, 'red'); return b > r ? 'blue' : r > b ? 'red' : null; }
export function cpIncome(S, side = 'blue') { const obj = OBJECTIVES.filter(o => objHolder(S, o) === side).length * CP_OBJ, pl = plAlive(S, side) ? CP_PL : 0; return { base: CP_BASE, obj, pl, total: CP_BASE + obj + pl }; }
// End of turn: each side earns its points (the AI side earns them too but does not spend them yet).
export function awardCp(S) {
  for (const side of ['blue', 'red']) {
    const i = cpIncome(S, side); S.sides[side].cp += i.total;
    say(S, `+${i.total} CP${i.obj ? `, ${i.obj / CP_OBJ} objective${i.obj > CP_OBJ ? 's' : ''} held` : ''}${i.pl ? '' : ', no platoon leader'}`, 'acc', side);
  }
}
// resupply and casualty evacuation reach a squad within S.near metres of the RP or of an element with the PSG (the
// platoon sergeant runs both, ATP 3-21.8)
export const nearSupply = (S, t, r) => [...(t.side === 'blue' ? [RALLY] : []), ...els(S, t.side).filter(h => !h.dead && h.soldiers.some(s => s.role === 'PSG' && s.st !== 'k'))].some(p => dist(t, p) <= r);
export const supUsed = (S, k, side = 'blue') => S.sides[side].used[k] || 0;
export const supWhy = (S, k, side = 'blue') => { const D = SUPPORT[k]; return S.phase !== 'plan' ? 'Only while planning.' : supUsed(S, k, side) >= D.limit ? 'None left this match.' : S.sides[side].cp < D.cost ? `Needs ${D.cost} CP.` : null; };
// Plan a support mission. a: a point, or the squad (element) for 'squad' missions; b: the end of an Apache run.
// Returns the mission, or a reason it was refused (a string). opts.quiet: no radio message.
export function planSupport(S, key, a, b, opts = {}) {
  const D = SUPPORT[key]; if (!D) return 'Unknown support.';
  const side = opts.side || (a && a.side) || 'blue', why = supWhy(S, key, side); if (why) return why;
  const m = { key, side, t0: S.clock, due: S.clock + D.delay };
  if (D.target === 'squad') {
    if (!a || !a.soldiers || a.side !== side || a.dead) return 'Tap one of your squads.';
    if (!nearSupply(S, a, D.near)) return `${a.name} must be within ${D.near} m of the HQ or the RP.`;
    if (S.missions.some(q => q.key === key && q.team === a.id && !q.done)) return 'Already on its way.';
    if (key === 'casevac' && !a.soldiers.some(s => s.st === 'w')) return `${a.name} has no wounded.`;
    Object.assign(m, { team: a.id, x: a.x, y: a.y, req: { team: a.id } });
  } else {
    if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return 'Tap the map.';
    const cl = v => Math.max(0, Math.min(M, v));
    Object.assign(m, { x: cl(a.x), y: cl(a.y), req: { x: a.x, y: a.y } });
    if (D.target === 'line') {
      if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return 'Tap the end of the run.';
      let dx = cl(b.x) - m.x, dy = cl(b.y) - m.y; const L = dm.hypot(dx, dy);
      if (L < 30) return 'Make the run at least 30 m long.';
      if (L > D.maxLen) { dx *= D.maxLen / L; dy *= D.maxLen / L; }
      Object.assign(m, { x2: m.x + dx, y2: m.y + dy }); m.req.x2 = b.x; m.req.y2 = b.y;
    }
  }
  S.sides[side].cp -= D.cost; S.sides[side].used[key] = supUsed(S, key, side) + 1; S.missions.push(m);
  if (!opts.quiet) say(S, `${D.name} requested, ${etaTxt(S, m)}`, 'acc', side);
  return m;
}
// missions planned this planning phase can be called off for a refund
export function cancelSupport(S, m) {
  if (!m || S.phase !== 'plan' || m.t0 !== S.clock || m.done) return false;
  const D = SUPPORT[m.key]; S.sides[m.side].cp += D.cost; S.sides[m.side].used[m.key]--; S.missions = S.missions.filter(q => q !== m); return true;
}
export const arrivalTurn = m => Math.floor(m.due / TURN) + 1;
export function etaTxt(S, m) { const at = arrivalTurn(m), s = Math.round(m.due - (at - 1) * TURN); return m.done ? 'now' : at === S.turn ? `ETA ${s} s` : `ETA T${at}, ${s} s in`; }
// high explosive from above (mortar round or 30mm burst): casualty chance D.p at the burst falling to 0 at D.radius;
// directional cover only partly helps (SUP_COVER) and a garrison takes SUP_GARRISON; suppression within D.supR.
// Friendly troops are hit as readily as the enemy.
export function heBurst(S, x, y, D, type = 'mortar_impact', extra = {}) {
  emit(S, type, { x, y, ...extra, r: D.radius }, ALL);
  for (const el of allEls(S)) {
    if (el.dead) continue; let near = false;
    for (const s of el.soldiers) {
      if (s.st === 'k') continue; const d = dm.hypot(s.x - x, s.y - y);
      if (d <= D.supR) near = true;
      if (d > D.radius) continue;
      const c = garrisoned(el) ? SUP_GARRISON : SUP_COVER[coverFrom(s, { x, y })];
      if (rand(S) < D.p * (1 - d / D.radius) * c) wound(S, el, s);
      if (el.dead) break;
    }
    if (near && !el.dead) incoming(S, el, D.sup);
  }
}
function arrive(S, m) {
  const D = SUPPORT[m.key], t = m.team != null ? elById(S, m.team) : null; m.done = true;
  emit(S, 'support_arrive', { key: m.key, side: m.side, x: m.x, y: m.y }, { [m.side]: true, [other(m.side)]: false });
  if (m.key === 'mortar60' || m.key === 'mortar120') { for (let i = 0; i < D.rounds; i++) S.shells.push({ t: S.clock + i * D.gap, x: m.x + gauss(S) * D.scatter, y: m.y + gauss(S) * D.scatter, key: m.key, side: m.side }); say(S, `${D.name}: shot, over`, 'acc', m.side); }
  else if (m.key === 'smoke60') {
    for (let i = 0; i < D.rounds; i++) { const k = { x: m.x + gauss(S) * D.scatter, y: m.y + gauss(S) * D.scatter, t0: S.clock + i * D.gap, dur: 90, seed: rand(S) * 6 }; S.smokes.push(k); emit(S, 'smoke', { x: k.x, y: k.y, t0: k.t0, kind: 'mortar', side: m.side }, ALL); }
    say(S, '60mm smoke on the way', 'acc', m.side);
  }
  else if (m.key === 'raven') say(S, 'Raven overhead: enemy positions marked', 'acc', m.side);
  else if (m.key === 'apache') {
    for (let i = 0; i < D.bursts; i++) { const f = i / (D.bursts - 1); S.shells.push({ t: S.clock + i * D.gap, x: m.x + (m.x2 - m.x) * f + gauss(S) * 4, y: m.y + (m.y2 - m.y) * f + gauss(S) * 4, key: m.key, side: m.side }); }
    m.runT = S.clock; say(S, 'AH-64 inbound, gun run', 'acc', m.side);
  } else if (m.key === 'resupply' || m.key === 'casevac') {
    if (t.dead || !nearSupply(S, t, D.near)) { say(S, `${D.name} could not reach ${t.name}`, 'org', m.side); return; }
    if (m.key === 'resupply') {
      const ty = ELEMENT_TYPES[t.type]; for (const s of t.soldiers) if (s.st !== 'k') s.ammo = LOAD[s.w] || UNLIMITED;
      t.smokes = Math.max(t.smokes, ty.smokes); t.lowAmmo = t.noAmmo = false; say(S, `${t.name} resupplied: ammo and smoke`, 'blue', m.side);
    } else {
      const w = t.soldiers.filter(s => s.st === 'w'); for (const s of w) { s.st = 'k'; s.evac = true; }
      t.mor = Math.min(100, t.mor + D.mor); say(S, `${t.name}: ${w.length} wounded evacuated`, 'blue', m.side);
      if (!alive(t).length) t.dead = true;
    }
  }
}
export const CALIBER = { mortar60: 60, mortar120: 120, apache: 30 }; // mm, for the event payloads (sound)
export function supportStep(S) {
  for (const m of S.missions) if (!m.done && S.clock >= m.due) arrive(S, m);
  for (const sh of S.shells.filter(sh => S.clock >= sh.t)) heBurst(S, sh.x, sh.y, SUPPORT[sh.key], sh.key === 'apache' ? 'gun_burst' : 'mortar_impact', { caliber: CALIBER[sh.key], side: sh.side });
  S.shells = S.shells.filter(sh => S.clock < sh.t);
  S.missions = S.missions.filter(m => !m.done || (m.key === 'raven' && S.clock < m.due + SUPPORT.raven.dur) || (m.key === 'apache' && S.clock < m.runT + 6));
}

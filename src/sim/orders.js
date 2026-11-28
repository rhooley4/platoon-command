// Orders as data. The client plans with the helpers below (they edit the side's own elements, as a draft),
// extractOrders() turns the draft into a serializable order set, and applyOrders() applies an order set to a game
// (validating it: a server never trusts a client). The local game goes through the same path every turn.
//
// Order set (one per side per turn; plain JSON):
// {
//   v: 1, side: 'blue', turn: 3,
//   elements: {                          by element id; an element left out keeps its current orders
//     '1': {
//       order, pace, mv, roe, rate,      standing orders: the preset, and the Details sheet's settings
//       route: [{ x, y, leg, order, pace, mv, roe, rate, enter }],
//                                        waypoints; each carries the settings of the leg leading to it (leg = leg
//                                        number; enter = building index, on the point inside the building)
//       suppress: { x, y, target } | null,   area to suppress; target = enemy element id (Javelin priority)
//       sector: { a, w } | null,         sector of fire (radians: centre, width)
//       smoke: { x, y } | null,          a smoke grenade to throw early in the turn (within 40 m)
//       retreat: false                   sprint to the rally point (the route is worked out by the simulation)
//     }
//   },
//   support: [{ key, x, y, x2, y2, team }]   support requested this turn (SUPPORT keys; team = element id)
// }
import { M, ORDERS, LEG_KEYS, MG, SPEED, SUPPORT } from './config.js';
import { cell, buildings, buildingAt, bCentre, BUILDING_CAP, RALLY } from './terrain.js';
import { blocked, astar, snapOpen, doorOf, routeFrom } from './path.js';
import { legOf, usable, garrisoned, hasGuns } from './units.js';
import { losEl } from './sight.js';
import { inArc, gunArc, angOff, relayGuns } from './combat.js';
import { planSupport, cancelSupport } from './support.js';
import { els, allEls, foesOf, other } from './state.js';
import * as dm from './dmath.js';

const ENUM = { order: Object.keys(ORDERS), pace: Object.keys(SPEED), mv: ['move', 'contact', 'assault'], roe: ['free', 'ret', 'hold'], rate: ['auto', 'sustained', 'rapid', 'aimed'] };
const SETTINGS = ['order', ...LEG_KEYS];
const MAX_ROUTE = 1000;

// ---------- planning helpers (the client's order-building actions) ----------
// Each returns true when it changed the plan, false when it did nothing, or a message (string) when it refused.
// settings new route points get: the element's current order, or Advance when it was holding
export const legFields = t => t.order === 'hold' || !ORDERS[t.order] ? legOf('advance') : { order: t.order, pace: t.pace, mv: t.mv, roe: t.roe, rate: t.rate };
export const lastLeg = t => t.path.length && !t.retreat ? t.path[t.path.length - 1].leg : null;
export const onLastLeg = (t, f) => { const lg = lastLeg(t); if (lg !== null) for (const q of t.path) if (q.leg === lg) f(q); };
export const stopSupp = t => { t.mode = 'move'; t.supp = null; t.suppId = null; };
// an order preset for the last leg (or Hold: clear the route)
export function setOrder(t, o) {
  t.retreat = false; stopSupp(t);
  if (o === 'hold') { t.path = []; Object.assign(t, legOf('hold')); return true; }
  const L = legOf(o); Object.assign(t, L); onLastLeg(t, q => Object.assign(q, L)); return true;
}
// expert sheet: change one setting on the last leg (or the element, when it has no route)
export function setDetail(t, k, v) { t[k] = v; onLastLeg(t, q => { q[k] = v; }); return true; }
// tap a spotted enemy: the squad suppresses it (and drops its route); tap it again to stop.
// Returns { on, msg }: on = now suppressing; msg = a note for the player, if any.
export function suppressEnemy(S, t, e) {
  if (t.mode === 'suppress' && t.suppId === e.id) { stopSupp(t); return { on: false }; }
  t.retreat = false; t.path = []; t.mode = 'suppress'; t.supp = { x: e.x, y: e.y }; t.suppId = e.id;
  if (t.order === 'hold') Object.assign(t, legOf('advance')); // suppressing is not holding: fire rapid, automatically
  if (!losEl(S, t, t.supp, 14)) return { on: true, msg: `${t.name} can't see it from here. It fires once it can.` };
  if (hasGuns(t) && !inArc(t, e)) { relayGuns(S, t, dm.atan2(e.y - t.y, e.x - t.x)); return { on: true, msg: `${t.name} re-lays its guns: ${MG.setup} s to set up.` }; }
  return { on: true };
}
const stampOf = (t, leg) => { const L = legFields(t); return q => ({ x: q.x, y: q.y, ...L, leg: leg || 0 }); };
// append a leg from the route's end (or the element) to p, around obstacles. A garrison, or a route that went into a
// building, steps out of that building's door first. leg: the leg number for the new points.
export function routeAdd(t, p, leg) {
  if (t.order === 'hold') Object.assign(t, legOf('advance')); // a holding squad given a route advances
  const stamp = stampOf(t, leg);
  if (!t.path.length && garrisoned(t)) t.path.push(stamp(doorOf(t.garrison)));
  let last = t.path.length ? t.path[t.path.length - 1] : t;
  if (last.enter != null) { last = doorOf(last.enter); t.path.push(stamp(last)); }
  if (!blocked(last, p)) { t.path.push(stamp(p)); return true; }
  const r = astar(last, p);
  if (r) { t.path.push(...r.map(stamp)); return true; }
  return 'No way through there. Try another route.';
}
// Who holds, or is already ordered into, building bi (besides t): friendly squads and known enemies.
export const claims = (S, bi, t, side = t ? t.side : 'blue') => [...els(S, side), ...els(S, other(side)).filter(e => e.spotted)].filter(o => o !== t && !o.dead && (o.garrison === bi || (o.side === side && o.path.length && o.path[o.path.length - 1].enter === bi)));
// route t into building bi: to its door, then inside. Refused when the building is full (one squad per building).
export function enterPoint(S, t, bi, leg) {
  if (bi < 0) return false;
  const last = t.path.length ? t.path[t.path.length - 1] : t;
  if (last.enter === bi || (!t.path.length && t.garrison === bi)) return false;
  const c = claims(S, bi, t);
  if (c.length >= BUILDING_CAP) return c[0].side === t.side ? `Room for one squad: ${c[0].name} has that building.` : 'The enemy holds that building.';
  const r = routeAdd(t, doorOf(bi), leg); if (r !== true) return r;
  t.path.push({ ...stampOf(t, leg)(bCentre(bi)), enter: bi });
  return true;
}
// a waypoint at (x, y): a point on a building means "enter it"; while dragging, points over buildings and walls
// are skipped (the drag's end decides: see the client's input)
export function addPoint(S, t, x, y, { drag = false, leg = 0 } = {}) {
  if (cell(x, y) === 2) return drag ? false : enterPoint(S, t, buildingAt(x, y), leg);
  const last = t.path.length ? t.path[t.path.length - 1] : t; let p = { x, y };
  if (cell(p.x, p.y) === 4) { if (drag) return false; p = snapOpen(p); if (!p) return false; }
  if (dm.hypot(p.x - last.x, p.y - last.y) < 8) return false;
  return routeAdd(t, p, leg);
}
export function toggleRetreat(t) { t.retreat = !t.retreat; stopSupp(t); t.path = t.retreat ? (routeFrom(t, RALLY) || [RALLY]) : []; return true; }
export function clearRoute(t) { t.path = []; stopSupp(t); t.retreat = false; return true; }
// sector of fire (a = centre angle; null = all-round). A weapons squad with no route re-lays its guns onto a new arc.
export function setSector(S, t, a) {
  if (a == null) { t.sector = null; return `${t.name}: all-round security`; }
  const was = hasGuns(t) && !t.path.length && angOff(a, gunArc(t).a) > 0.17;
  t.sector = { a, w: Math.PI / 2 };
  if (was) { relayGuns(S, t, a); return `${t.name} re-lays its guns: ${MG.setup} s to set up.`; }
  return true;
}
// manual smoke: a spot within 40 m (null cancels)
export function planSmoke(t, p) {
  if (!p) { t.smokePlan = null; return true; }
  if (dm.hypot(p.x - t.x, p.y - t.y) > 40) return 'Too far to throw. Pick a spot within 40 m.';
  if (t.smokes <= 0) return `${t.name} has no smoke left.`;
  t.smokePlan = { x: p.x, y: p.y }; return true;
}

// ---------- orders as data ----------
const pt = q => { const o = {}; for (const k of Object.keys(q)) if (k === 'x' || k === 'y' || k === 'leg' || k === 'enter' || SETTINGS.includes(k)) o[k] = q[k]; return o; };
// the order set a side's current plan amounts to
export function extractOrders(S, side) {
  const elements = {};
  for (const el of els(S, side)) {
    if (!usable(el)) continue;
    elements[el.id] = {
      order: el.order, pace: el.pace, mv: el.mv, roe: el.roe, rate: el.rate,
      route: el.path.map(pt),
      suppress: el.mode === 'suppress' && el.supp ? { x: el.supp.x, y: el.supp.y, target: el.suppId ?? null } : null,
      sector: el.sector ? { a: el.sector.a, w: el.sector.w } : null,
      smoke: el.smokePlan ? { x: el.smokePlan.x, y: el.smokePlan.y } : null,
      retreat: !!el.retreat
    };
  }
  const support = S.missions.filter(m => m.side === side && m.t0 === S.clock && !m.done).map(m => ({ key: m.key, ...m.req }));
  return { v: 1, side, turn: S.turn, elements, support };
}
// the other side's orders when the computer plays it: the defenders hold and fight by their built-in rules
// (open fire inside ambush range or when shot at, break and fall back, withdraw; see combat.js)
export const aiOrders = (S, side) => ({ v: 1, side, turn: S.turn, elements: {}, support: [] });

const num = v => typeof v === 'number' && Number.isFinite(v);
const inMap = q => num(q.x) && num(q.y) && q.x >= 0 && q.y >= 0 && q.x <= M && q.y <= M;
const near = (a, b) => !!b && dm.hypot(a.x - b.x, a.y - b.y) < 1;
const samePt = (a, b) => a.x === b.x && a.y === b.y && a.enter === b.enter;
// A route from the client: waypoints inside the map, legal settings, every new leg clear of buildings and walls
// (except stepping into a building from its door, or out of one to its door). Cut at the first bad waypoint.
// Waypoints the element is already walking (the unwalked rest of its route) are trusted as they are.
function validRoute(el, route) {
  if (!Array.isArray(route)) return [];
  const out = []; let a = el, trusted = true;
  for (let i = 0; i < Math.min(route.length, MAX_ROUTE); i++) {
    const q = route[i]; if (!q || typeof q !== 'object' || !inMap(q)) break;
    const p = pt(q);
    for (const k of SETTINGS) if (k in p && !ENUM[k].includes(p[k])) delete p[k];
    if ('leg' in p && !(Number.isInteger(p.leg) && p.leg >= 0)) delete p.leg;
    if ('enter' in p) { if (Number.isInteger(p.enter) && buildings[p.enter]) Object.assign(p, bCentre(p.enter)); else delete p.enter; }
    trusted = trusted && !!el.path[i] && samePt(el.path[i], p);
    const ok = trusted || !blocked(a, p) || (p.enter != null && near(a, doorOf(p.enter))) || (a.enter != null && near(p, doorOf(a.enter))) || (a === el && garrisoned(el) && near(p, doorOf(el.garrison)));
    if (!ok) break;
    out.push(p); a = p;
  }
  return out;
}
const sameSector = (a, b) => (!a && !b) || (!!a && !!b && a.a === b.a && a.w === b.w);
function applyElementOrder(S, el, o) {
  if (!o || typeof o !== 'object' || !usable(el)) return;
  for (const k of SETTINGS) if (ENUM[k].includes(o[k])) el[k] = o[k];
  if (o.retreat) {
    // already falling back: keep the route the simulation is walking
    if (!el.retreat) { el.retreat = true; stopSupp(el); el.path = routeFrom(el, RALLY) || [RALLY]; }
  } else {
    el.retreat = false;
    el.path = validRoute(el, o.route);
    const sec = o.sector && num(o.sector.a) && num(o.sector.w) ? { a: o.sector.a, w: Math.min(Math.max(o.sector.w, 0.1), 2 * Math.PI) } : null;
    if (!sameSector(sec, el.sector)) {
      // same rule as setSector: a weapons squad with no route lays its guns onto a new arc (a fresh setup)
      const relay = !!sec && hasGuns(el) && !el.path.length && angOff(sec.a, gunArc(el).a) > 0.17;
      el.sector = sec; if (relay) relayGuns(S, el, sec.a);
    }
    const sp = o.suppress && inMap(o.suppress) ? o.suppress : null;
    if (sp) {
      // the target must be an enemy element this side has spotted; otherwise it is area fire on the point
      // (an element keeps a target it already had, so re-applying a plan changes nothing)
      const tgt = foesOf(S, el).find(e => e.id === sp.target && e.spotted && !e.dead) || null;
      const id = tgt || (sp.target != null && el.suppId === sp.target) ? sp.target : null;
      const same = el.mode === 'suppress' && el.supp && el.supp.x === sp.x && el.supp.y === sp.y && (el.suppId ?? null) === id;
      if (!same) {
        el.mode = 'suppress'; el.supp = { x: sp.x, y: sp.y }; el.suppId = id;
        if (tgt && losEl(S, el, el.supp, 14) && hasGuns(el) && !inArc(el, tgt)) relayGuns(S, el, dm.atan2(tgt.y - el.y, tgt.x - el.x));
      }
    } else if (el.mode === 'suppress') stopSupp(el);
  }
  el.smokePlan = o.smoke && num(o.smoke.x) && num(o.smoke.y) && el.smokes > 0 ? { x: o.smoke.x, y: o.smoke.y } : null;
}
// Apply a side's order set at the start of a turn (S.phase must be 'plan'). Invalid parts are dropped.
export function applyOrders(S, side, orders) {
  if (!orders || typeof orders !== 'object' || S.phase !== 'plan') return;
  const E = orders.elements && typeof orders.elements === 'object' ? orders.elements : {};
  for (const el of els(S, side)) if (Object.prototype.hasOwnProperty.call(E, el.id)) applyElementOrder(S, el, E[el.id]);
  if (Array.isArray(orders.support)) {
    // this turn's requests are replaced by the order set's (refunding any planned earlier this planning phase)
    for (const m of S.missions.filter(m => m.side === side && m.t0 === S.clock && !m.done)) cancelSupport(S, m);
    for (const r of orders.support.slice(0, 20)) {
      if (!r || !SUPPORT[r.key]) continue;
      const D = SUPPORT[r.key];
      const a = D.target === 'squad' ? els(S, side).find(t => t.id === r.team) : { x: r.x, y: r.y };
      planSupport(S, r.key, a, D.target === 'line' ? { x: r.x2, y: r.y2 } : undefined, { side, quiet: true });
    }
  }
}

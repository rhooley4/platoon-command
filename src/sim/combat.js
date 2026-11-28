// Combat: hits, wounds, suppression, morale, fire, movement, garrisons, smoke, grenades, Javelins, and the
// simulation step. Everything takes the game state S first; randomness only through rand(S).
import { WPN, RATE, ROUNDS, MG, JAV, SPEED, LEG_KEYS, AIMED_FRAC, CONSERVE, AUTO_SMOKE_GAP, UNDER_FIRE, NADE, M } from './config.js';
import { cell, coverAt, coverFrom, COVER_MUL, BUILDING_CAP, bCentre, garrisonSlots } from './terrain.js';
import { snapOpen, routeFrom, doorOf } from './path.js';
import { FORMS, formPos, alive, dist, stateOf, moving, fired, garrisoned, hasGuns, teamAmmo, cap } from './units.js';
import { losEl, sees } from './sight.js';
import { els, allEls, foesOf, elById, emit, say, visOf, ALL } from './state.js';
import { rand } from './rng.js';
import { supportStep } from './support.js';
import * as dm from './dmath.js';

export function hitChance(S, firer, s, el, target, d) {
  const w = WPN[s.w]; if (d > w.r) return 0;
  let p = w.b * dm.pow(1 - d / w.r, 1.2);
  p *= firer.sup > 75 ? 0.2 : firer.sup > 40 ? 0.5 : 1;
  if (s.st === 'w') p *= 0.7;
  if (firer.side === 'blue' && moving(firer)) p *= firer.mv === 'assault' ? 0.8 : 0.5;
  p *= COVER_MUL[garrisoned(el) ? 'heavy' : coverFrom(target, s)]; // a garrison has heavy cover on every side
  if (el.retreat) p *= 0.5;
  p *= moving(el) ? (el.pace === 'rush' ? 1.2 : el.pace === 'careful' ? 0.85 : 1) : 0.55;
  return p;
}
// soldier s of element el is hit: wounded, or killed if already wounded (or 35% of the time)
export function wound(S, el, s) {
  // morale loss per casualty is scaled by element size: a 4-man team loses 12 (wounded) / 22 (killed),
  // a 9-man squad 4/9 of that, so one casualty hurts a squad less than a fire team
  const per = 4 / el.soldiers.length;
  if (s.st === 'ok' && rand(S) > 0.35) { s.st = 'w'; el.mor -= 12 * per; }
  else { s.st = 'k'; el.mor -= 22 * per; S.dead.push({ x: s.x, y: s.y, side: el.side, seen: { blue: el.side === 'blue' || !!el.seen, red: el.side === 'red' || !!el.seen } }); }
  el.sup = Math.min(100, el.sup + 20 * per);
  emit(S, s.st === 'k' ? 'kill' : 'hit', { id: el.id, side: el.side, i: el.soldiers.indexOf(s), x: s.x, y: s.y }, visOf(el));
  if (el.side === 'blue') say(S, `${el.name}: ${s.st === 'k' ? 'man down, KIA' : 'man wounded'}`, 'red');
  else if (el.seen) say(S, `Hit on the ${el.name}${s.st === 'k' ? ', one down' : ''}`, 'blue');
  if (!alive(el).length) { el.dead = true; el.path = []; emit(S, 'destroyed', { id: el.id, side: el.side }, visOf(el)); say(S, el.side === 'blue' ? `${el.name} has been destroyed` : `${cap(el.name)} destroyed`, el.side === 'blue' ? 'red' : 'acc'); }
}
// incoming fire: suppression (and the "taking fire" report)
export function incoming(S, el, amt) {
  if (el.side === 'blue' && S.clock - el.lastIn > 10) say(S, `${el.name} taking fire!`, 'org');
  // suppression per round is scaled by element size like morale: fire that pins a 4-man team keeps a
  // 9-man squad, spread over a wider frontage, only worried
  const st0 = stateOf(el);
  el.lastIn = S.clock; el.sup = Math.min(100, el.sup + amt * 4 / el.soldiers.length);
  const st1 = stateOf(el); if (st1 !== st0) emit(S, 'suppression', { id: el.id, side: el.side, state: st1 }, visOf(el));
}
// A shot: the 'shot' event (the client draws it as a tracer and plays it). About half the rounds are tracers.
// tracerDraws: the first 80 tracers of a game each take two more numbers from the RNG. This is a leftover of the
// pre-#9 game (where those numbers jittered the drawn tracer) kept so seeded results stay identical; drop it when the
// balance seeds are next re-baselined.
function shot(S, el, s, aim) {
  const tracer = rand(S) < 0.5;
  if (tracer && S.tracerDraws < 80) { S.tracerDraws++; rand(S); rand(S); }
  emit(S, 'shot', { x: s.x, y: s.y, side: el.side, weapon: s.w, id: el.id, tx: aim.x, ty: aim.y, tracer }, visOf(el));
}

export function inSector(el, f) { if (!el.sector) return true; let d = dm.atan2(f.y - el.y, f.x - el.x) - el.sector.a; d = dm.atan2(dm.sin(d), dm.cos(d)); return Math.abs(d) <= el.sector.w / 2; }
// ---- machine guns (weapons squad): setup time and a fixed arc ----
export const gunArc = el => el.sector || { a: el.gunH, w: MG.arc };
export const angOff = (a, b) => Math.abs(dm.atan2(dm.sin(a - b), dm.cos(a - b)));
export const inArc = (el, p) => angOff(dm.atan2(p.y - el.y, p.x - el.x), gunArc(el).a) <= gunArc(el).w / 2;
// guns are up once the squad has stood still for MG.setup seconds and no re-lay is under way; never while moving
export const gunReady = (S, el) => !moving(el) && !el.retreat && el.stillT >= MG.setup && S.clock - (el.relayT ?? -99) >= MG.setup;
export const settingUp = (S, el) => hasGuns(el) && !el.dead && !el.broken && !el.retreat && !el.path.length && !gunReady(S, el);
// lay the guns onto a new direction: they need a fresh setup before they fire
export function relayGuns(S, el, a) { el.gunH = a; if (el.sector) el.sector = { a, w: el.sector.w }; el.relayT = S.clock; }
export function pickTarget(S, el, only) {
  const foes = foesOf(S, el);
  let best = null, bd = 1e9;
  for (const f of foes) {
    if (f.dead || (only && !only(f))) continue;
    const ok = el.side === 'blue' ? f.seen && inSector(el, f) && losEl(S, el, f, coverAt(f.x, f.y) === 'woods' ? 10 : 14) : sees(S, el, f);
    const d = dist(el, f); if (ok && d < bd) { bd = d; best = f; }
  }
  return best;
}
// Rate of fire is automatic unless the order fixes it (Assault rapid, Hold aimed) or the expert sheet set one.
// Low ammo always wins: below 25% of the basic load the squad conserves with aimed fire.
export function rateFor(el, d, w, am) {
  if (el.side !== 'blue') return 'sustained';
  if ((am ?? teamAmmo(el)) < CONSERVE) return 'aimed';
  if (el.rate && el.rate !== 'auto') return el.rate;
  if (el.mode === 'suppress' || el.mv === 'assault') return 'rapid';
  if (d > AIMED_FRAC * WPN[w].r) return 'aimed';
  return 'sustained';
}
export function fireStep(S, el, dt) {
  if (el.dead || el.broken || el.retreat) return;
  let tgt = null, area = null;
  if (el.mode === 'suppress' && el.supp && losEl(S, el, el.supp, 14)) area = el.supp; // either side (the AI orders suppression too)
  else tgt = pickTarget(S, el);
  if (el.side === 'red' && tgt && !el.engaged) {
    if (dist(el, tgt) <= el.ambush || el.sup > 5) { el.engaged = true; if (el.seen) say(S, `${cap(el.name)} opens fire`, 'red'); }
    else tgt = null;
  }
  if (el.side === 'blue' && el.mode === 'move' && el.mv === 'contact' && el.path.length && !el.broken && !el.retreat && ((tgt && !(el.startSeen || []).includes(tgt.id)) || (el.quiet && S.clock - el.lastIn < 1))) {
    el.path = []; say(S, `${el.name}: contact! Halting, returning fire`, 'org');
  }
  if (el.side === 'blue' && tgt && !(el.mv === 'assault' && el.path.length)) {
    if (el.roe === 'ret' && S.clock - el.lastIn > 10) tgt = null;
    else if (el.roe === 'hold' && dist(el, tgt) > 100) tgt = null;
  }
  if (!tgt && !area) return;
  const am = el.side === 'blue' ? teamAmmo(el) : 1;
  el.rateNow = rateFor(el, dist(el, area || tgt), 'M4', am);
  let gunTgt; // a machine gun whose squad's target is outside its arc looks for another target inside it
  for (const s of el.soldiers) {
    if (s.st === 'k') continue;
    let tgt1 = tgt;
    if (s.w === 'M240') {
      if (!gunReady(S, el)) continue;
      if (area) { if (!inArc(el, area)) continue; }
      else if (!inArc(el, tgt)) { if (gunTgt === undefined) gunTgt = pickTarget(S, el, f => inArc(el, f)); if (!gunTgt) continue; tgt1 = gunTgt; }
    }
    const aim = area || tgt1, d = dist(s, aim), RT = RATE[rateFor(el, d, s.w, am)];
    s.cd -= dt * (el.sup > 75 ? 0.5 : 1) * RT.r * (s.st === 'w' ? 0.5 : 1);
    if (s.cd > 0) continue;
    if (s.ammo <= 0) { s.cd = 1; continue; }
    const w = WPN[s.w]; s.cd = (0.7 + rand(S) * 0.6) / w.rate;
    if (d > w.r) continue;
    el.lastFire = S.clock; s.ammo -= ROUNDS[s.w] || 0;
    shot(S, el, s, aim);
    if (area) {
      for (const e of foesOf(S, el)) if (!e.dead && dist(e, area) < 35) { incoming(S, e, w.s * 0.8 * RT.s); const ts = alive(e); const v = ts[rand(S) * ts.length | 0]; if (rand(S) < hitChance(S, el, s, e, v, d) * 0.25 * RT.h) wound(S, e, v); }
    } else {
      incoming(S, tgt1, w.s * RT.s);
      const ts = alive(tgt1); if (!ts.length) continue;
      const v = ts[rand(S) * ts.length | 0];
      if (rand(S) < hitChance(S, el, s, tgt1, v, d) * RT.h) wound(S, tgt1, v);
    }
  }
  if (el.side === 'blue') {
    const am = teamAmmo(el);
    if (am < 0.25 && !el.lowAmmo) { el.lowAmmo = true; say(S, `${el.name} is low on ammo`, 'org'); }
    if (am <= 0 && !el.noAmmo) { el.noAmmo = true; say(S, `${el.name} is out of ammo`, 'red'); }
  }
}
// a broken element falls back 80 m away from the nearest known enemy
export function retreat(S, el) {
  const foes = (el.side === 'blue' ? els(S, 'red').filter(e => e.spotted) : els(S, 'blue')).filter(f => !f.dead);
  let away = { x: 0, y: el.side === 'blue' ? 1 : -1 };
  if (foes.length) { const f = foes.reduce((a, b) => dist(el, a) < dist(el, b) ? a : b), d = dist(el, f) || 1; away = { x: (el.x - f.x) / d, y: (el.y - f.y) / d }; }
  const p = snapOpen({ x: Math.max(10, Math.min(M - 10, el.x + away.x * 80)), y: Math.max(10, Math.min(M - 10, el.y + away.y * 80)) });
  el.path = p ? (routeFrom(el, p) || [p]) : []; el.pace = 'normal'; el.mode = 'move'; el.supp = null;
}
export function moraleStep(S, el, dt) {
  if (el.dead) return;
  if (S.clock - el.lastIn > 1.5) el.sup = Math.max(0, el.sup - 6 * dt);
  el.mor += el.sup > 75 ? -0.6 * dt : el.sup < 20 ? 1 * dt : 0;
  el.mor = Math.max(0, Math.min(100, el.mor));
  if (!el.broken && el.mor <= 20 && el.side === 'red') {
    el.breaks = (el.breaks || 0) + 1;
    if (el.breaks >= 2 || alive(el).length * 2 <= el.soldiers.length) { el.dead = true; el.withdrawn = true; el.path = []; emit(S, 'withdraw', { id: el.id, side: el.side }, visOf(el)); say(S, `${cap(el.name)} withdraws, out of the fight`, 'acc'); return; }
  }
  if (!el.broken && el.mor <= 20) { el.broken = true; retreat(S, el); emit(S, 'morale_break', { id: el.id, side: el.side }, visOf(el)); say(S, el.side === 'blue' ? `${el.name} is broken and falling back` : `${cap(el.name)} breaks and falls back`, el.side === 'blue' ? 'red' : 'acc'); }
  else if (el.broken && el.mor >= 45) { el.broken = false; emit(S, 'rally', { id: el.id, side: el.side }, visOf(el)); if (el.side === 'blue') say(S, `${el.name} has rallied`, 'blue'); }
}
export function moveStep(S, el, dt) {
  if (el.dead) return;
  const st = stateOf(el); let left = 0;
  // each route point carries its leg's order and settings: the element takes them on as it walks the leg
  if (el.side === 'blue' && !el.retreat && !el.broken && el.path.length && el.path[0].pace) { const p = el.path[0]; for (const k of LEG_KEYS) if (p[k]) el[k] = p[k]; if (p.order) el.order = p.order; }
  const wounded = el.soldiers.filter(s => s.st === 'w').length, wf = wounded * 4 / el.soldiers.length; // wounded, in 4-man-team equivalents
  if (el.retreat) left = SPEED.rush * dt * Math.max(0.5, 1 - 0.15 * wf);
  else if (st !== 'pin' && el.mode === 'move') {
    left = SPEED[el.pace] * dt * (st === 'supp' ? (el.mv === 'assault' ? 0.8 : 0.5) : 1) * Math.max(0.4, 1 - 0.2 * wf);
  }
  const was = left > 0 && el.path.length;
  if (was && garrisoned(el)) { const bi = el.garrison; el.garrison = null; emit(S, 'garrison_leave', { id: el.id, side: el.side, building: bi }, visOf(el)); if (el.side === 'blue') say(S, `${el.name} leaves the building`, 'blue'); }
  while (left > 0 && el.path.length) {
    const p = el.path[0], dx = p.x - el.x, dy = p.y - el.y, d = dm.hypot(dx, dy);
    if (d > 0.01) el.h = dm.atan2(dy, dx);
    if (d <= left) { el.x = p.x; el.y = p.y; left -= d; el.path.shift(); if (!el.path.length && p.enter != null) enterBuilding(S, el, p.enter); }
    else { el.x += dx / d * left; el.y += dy / d * left; left = 0; }
  }
  if (el.retreat && !el.path.length) { el.retreat = false; el.sup = 0; el.mor = Math.min(100, el.mor + 25); say(S, `${el.name} reached the rally point`, 'blue'); }
  if (el.mode === 'suppress' && el.supp) el.h = dm.atan2(el.supp.y - el.y, el.supp.x - el.x);
  el.stillT = was ? 0 : el.stillT + dt;
  if (was) el.gunH = el.h; // guns come down facing the way the squad was moving
  const k = Math.min(1, dt * 0.9);
  const solid = (x, y) => { const c = cell(x, y); return c === 2 || c === 4; };
  const gs = garrisoned(el) ? garrisonSlots(el.garrison, el.soldiers.length) : null;
  el.soldiers.forEach((s, i) => {
    if (s.st === 'k') return;
    if (gs) { s.x += (gs[i].x - s.x) * Math.max(k, 0.3); s.y += (gs[i].y - s.y) * Math.max(k, 0.3); return; } // at the windows
    const f = formPos(el, FORMS[el.form][i]); if (solid(f.x, f.y)) { f.x = el.x; f.y = el.y; }
    let nx = s.x + (f.x - s.x) * k, ny = s.y + (f.y - s.y) * k;
    // never step into a building or onto a wall while closing on the slot: fall in on the element's centre instead
    if (solid(nx, ny)) { nx = s.x + (el.x - s.x) * Math.max(k, 0.5); ny = s.y + (el.y - s.y) * Math.max(k, 0.5); if (solid(nx, ny)) { nx = el.x; ny = el.y; } }
    s.x = nx; s.y = ny;
  });
}
// ---- garrisons ----
export const occupants = (S, bi) => allEls(S).filter(e => !e.dead && e.garrison === bi);
// An element whose route ends on a building enters it, if there is room (BUILDING_CAP); otherwise it waits at the door.
export function enterBuilding(S, el, bi) {
  if (occupants(S, bi).length >= BUILDING_CAP) { const d = doorOf(bi); el.x = d.x; el.y = d.y; if (el.side === 'blue') say(S, `${el.name}: that building is occupied`, 'org'); return false; }
  const c = bCentre(bi); el.garrison = bi; el.x = c.x; el.y = c.y;
  emit(S, 'garrison_enter', { id: el.id, side: el.side, building: bi }, visOf(el));
  if (el.side === 'blue') say(S, `${el.name} occupies the building`, 'blue');
  return true;
}
// throw a smoke grenade toward (x, y), at most 40 m; the cloud builds 2 s later and lasts ~90 s
export function throwSmoke(S, t, x, y, why) {
  const d = dm.hypot(x - t.x, y - t.y);
  if (d > 40) { x = t.x + (x - t.x) * 40 / d; y = t.y + (y - t.y) * 40 / d; }
  S.smokes.push({ x, y, t0: S.clock + 2, dur: 90, seed: rand(S) * 6 }); t.smokes--;
  emit(S, 'smoke', { x, y, t0: S.clock + 2, kind: 'grenade', id: t.id, side: t.side }, ALL);
  say(S, `${t.name} pops smoke${why || ''}`, 'blue', t.side); // the thrower's own radio (the cloud itself is public)
}
// the enemy a squad would screen itself from: the nearest known enemy that fired recently, else the nearest known one
export function knownShooter(S, t) {
  let best = null, bd = 1e9;
  for (const e of foesOf(S, t)) { if (e.dead || !e.spotted) continue; const d = dist(t, e) - (fired(S, e) ? 1e4 : 0); if (d < bd) { bd = d; best = e; } }
  return best;
}
// Automatic smoke: a squad on a Rush or Advance leg, caught in the open (no cover from the shooter) while taking fire,
// screens itself once, toward the shooter, if it has smoke left; then not again for 30 s.
export function autoSmoke(S, t) {
  if (t.dead || t.broken || t.retreat || t.smokes <= 0 || !t.path.length || t.mode !== 'move') return false;
  if (t.order !== 'rush' && t.order !== 'advance') return false;
  if (S.clock - t.lastIn > UNDER_FIRE || S.clock - t.autoSmokeT < AUTO_SMOKE_GAP) return false;
  const e = knownShooter(S, t); if (!e || coverFrom(t, e) !== 'none') return false;
  t.autoSmokeT = S.clock; throwSmoke(S, t, e.x, e.y, ' to cover the move'); return true;
}
// Hand grenades: an assaulting element throws at an enemy element within 30 m that has heavy cover from it.
// One grenade every 4 s per element, until its grenades run out. The burst lands near a random enemy soldier
// (up to 4 m off) after a short fuse and hits everyone within 10 m regardless of cover.
export function grenadeStep(S, t) {
  if (t.dead || t.broken || t.retreat || t.mv !== 'assault' || !(t.grenades > 0) || S.clock - t.nadeT < NADE.gap || stateOf(t) === 'pin') return;
  let tgt = null, bd = NADE.range;
  for (const e of foesOf(S, t)) { if (e.dead || !e.spotted) continue; const d = dist(t, e); if (d <= bd && coverFrom(e, t) === 'heavy') { bd = d; tgt = e; } }
  if (!tgt) return;
  const vs = alive(tgt), v = vs[rand(S) * vs.length | 0], a = rand(S) * Math.PI * 2, off = rand(S) * 4;
  t.grenades--; t.nadeT = S.clock;
  const n = { x: v.x + dm.cos(a) * off, y: v.y + dm.sin(a) * off, t0: S.clock + NADE.fuse, by: t.id };
  S.nades.push(n);
  emit(S, 'grenade_throw', { id: t.id, side: t.side, x: n.x, y: n.y, t0: n.t0 }, visOf(t));
  say(S, `${t.name}: frag out!`, 'blue');
}
// A burst at n: chance R.p to wound or kill at the centre, falling to R.p * R.edge at R.radius, ignoring cover;
// suppression R.sup on every element with a soldier within R.supR (default: the casualty radius).
// type: the event it emits ('grenade' or 'javelin_impact'); extra: more event payload.
export function burst(S, n, R = NADE, type = 'grenade', extra = {}) {
  emit(S, type, { x: n.x, y: n.y, r: R.supR ? R.radius * 1.6 : R.radius, ...extra }, ALL);
  for (const el of [...els(S, 'red'), ...els(S, 'blue')]) {
    if (el.dead) continue; let near = false;
    for (const s of el.soldiers) {
      if (s.st === 'k') continue; const d = dm.hypot(s.x - n.x, s.y - n.y);
      if (d <= (R.supR || R.radius)) near = true;
      if (d > R.radius) continue;
      if (rand(S) < R.p * (1 - (1 - (R.edge || 0)) * d / R.radius)) wound(S, el, s);
      if (el.dead) break;
    }
    if (near && !el.dead) incoming(S, el, R.sup);
  }
}
// ---- Javelin teams (weapons squad) ----
// range check from a launcher to a point: 'min' inside 65 m, 'max' beyond 2,000 m, else 'ok'
export const javelinCheck = (a, b) => { const d = dist(a, b); return d < JAV.min ? 'min' : d > JAV.max ? 'max' : 'ok'; };
// Rule (owner decision: Javelins are command-operated only): a Javelin team fires ONLY at the enemy the player
// tapped for this squad (its suppress target), never on its own. Any surviving team member takes the launcher. It
// fires once the squad has stood still for 4 s and is not pinned, whatever the fire posture (the tap is the order).
// One missile in the air per target; 20 s to reload.
export function javelinStep(S, t) {
  if (!t.jav || t.dead || t.broken || t.retreat || moving(t) || stateOf(t) === 'pin' || t.stillT < JAV.lock) return;
  const prio = t.mode === 'suppress' && t.suppId ? foesOf(S, t).find(e => e.id === t.suppId && !e.dead) : null;
  for (const j of t.jav) {
    if (j.left <= 0 || S.clock - j.t < JAV.gap) continue;
    const s = t.soldiers.find(q => q.team === j.team && q.st !== 'k'); if (!s) continue;
    const ok = e => e && !e.dead && e.seen && javelinCheck(s, e) === 'ok' && losEl(S, garrisoned(t) ? t : s, e, coverAt(e.x, e.y) === 'woods' ? 10 : 14) && !S.missiles.some(m => m.tgt === e.id);
    const tgt = ok(prio) ? prio : null;
    if (!tgt) continue;
    const vs = alive(tgt), v = vs[rand(S) * vs.length | 0];
    j.left--; j.t = S.clock; t.lastFire = S.clock;
    const m = { x0: s.x, y0: s.y, vi: tgt.soldiers.indexOf(v), tgt: tgt.id, t0: S.clock, t1: S.clock + dist(s, v) / JAV.speed, by: t.id, miss: rand(S) > JAV.hit };
    S.missiles.push(m);
    emit(S, 'javelin_launch', { x: s.x, y: s.y, side: t.side, id: t.id, tgt: tgt.id, tx: v.x, ty: v.y, t1: m.t1 }, visOf(t));
    say(S, `${t.name}: Javelin away!`, 'blue');
  }
}
// where a missile is headed now: its target soldier (who may have moved)
export const missileAim = (S, m) => elById(S, m.tgt).soldiers[m.vi];
function missileImpact(S, m) {
  const tgt = elById(S, m.tgt), v = tgt.soldiers[m.vi];
  let x = v.x, y = v.y;
  if (m.miss) { const a = rand(S) * Math.PI * 2, off = 10 + rand(S) * 10; x += dm.cos(a) * off; y += dm.sin(a) * off; }
  if (tgt.seen) say(S, m.miss ? `Javelin misses the ${tgt.name}` : `Javelin hit on the ${tgt.name}`, m.miss ? 'org' : 'blue');
  burst(S, { x, y }, JAV, 'javelin_impact', { x0: m.x0, y0: m.y0, miss: m.miss, tgt: m.tgt, by: m.by });
}
// One simulation step of dt seconds (the turn resolver always uses TICK = 0.1 s).
export function step(S, dt) {
  S.clock += dt;
  supportStep(S);
  const teams = els(S, 'blue'), enemies = els(S, 'red');
  for (const t of [...teams, ...enemies]) if (t.smokePlan && !t.dead && S.simT >= 2) { throwSmoke(S, t, t.smokePlan.x, t.smokePlan.y); t.smokePlan = null; } // planned smoke, either side
  for (const t of teams) { autoSmoke(S, t); grenadeStep(S, t); javelinStep(S, t); }
  for (const n of S.nades.filter(n => S.clock >= n.t0)) burst(S, n);
  S.nades = S.nades.filter(n => S.clock < n.t0);
  for (const m of S.missiles.filter(m => S.clock >= m.t1)) missileImpact(S, m);
  S.missiles = S.missiles.filter(m => S.clock < m.t1);
  S.smokes = S.smokes.filter(k => S.clock < k.t0 + k.dur);
  const all = [...teams, ...enemies];
  for (const el of all) moveStep(S, el, dt);
  for (const el of all) fireStep(S, el, dt);
  for (const el of all) moraleStep(S, el, dt);
}

// ---------- combat ----------
const alive = el => el.soldiers.filter(s => s.st !== 'k');
const stateOf = el => el.dead ? 'dead' : el.broken ? 'broken' : el.retreat ? 'retreat' : el.sup > (el.mv === 'assault' && el.path.length ? 92 : 75) ? 'pin' : el.sup > 40 ? 'supp' : el.sup > 20 ? 'worried' : 'steady';
const STATE_TXT = { dead: 'Destroyed', broken: 'Broken', retreat: 'Retreating', pin: 'Pinned', supp: 'Suppressed', worried: 'Worried', steady: 'Calm' };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function hitChance(firer, s, el, target, d) {
  const w = WPN[s.w]; if (d > w.r) return 0;
  let p = w.b * Math.pow(1 - d / w.r, 1.2);
  p *= firer.sup > 75 ? 0.2 : firer.sup > 40 ? 0.5 : 1;
  if (s.st === 'w') p *= 0.7;
  if (firer.side === 'blue' && moving(firer)) p *= firer.mv === 'assault' ? 0.8 : 0.5;
  p *= COVER_MUL[garrisoned(el) ? 'heavy' : coverFrom(target, s)]; // a garrison has heavy cover on every side
  if (el.retreat) p *= 0.5;
  p *= moving(el) ? (el.pace === 'rush' ? 1.2 : el.pace === 'careful' ? 0.85 : 1) : 0.55;
  return p;
}
function wound(el, s) {
  // morale loss per casualty is scaled by element size: a 4-man team loses 12 (wounded) / 22 (killed),
  // a 9-man squad 4/9 of that, so one casualty hurts a squad less than a fire team
  const per = 4 / el.soldiers.length;
  if (s.st === 'ok' && rand() > 0.35) { s.st = 'w'; el.mor -= 12 * per; }
  else { s.st = 'k'; el.mor -= 22 * per; dead.push({ x: s.x, y: s.y, side: el.side, seenBy: el.side === 'blue' || el.seen }); }
  el.sup = Math.min(100, el.sup + 20 * per);
  if (el.side === 'blue') log(`${el.name}: ${s.st === 'k' ? 'man down, KIA' : 'man wounded'}`, 'red');
  else if (el.seen) log(`Hit on the ${el.name}${s.st === 'k' ? ', one down' : ''}`, 'blue');
  if (!alive(el).length) { el.dead = true; el.path = []; log(el.side === 'blue' ? `${el.name} has been destroyed` : `${cap(el.name)} destroyed`, el.side === 'blue' ? 'red' : 'acc'); }
}
function incoming(el, amt) {
  if (el.side === 'blue' && clock - el.lastIn > 10) log(`${el.name} taking fire!`, 'org');
  // suppression per round is scaled by element size like morale: fire that pins a 4-man team keeps a
  // 9-man squad, spread over a wider frontage, only worried
  el.lastIn = clock; el.sup = Math.min(100, el.sup + amt * 4 / el.soldiers.length);
}
function addTracer(a, b, col) { if (tracers.length < 80) tracers.push({ x1: a.x, y1: a.y, x2: b.x + (rand() - .5) * 10, y2: b.y + (rand() - .5) * 10, t: performance.now(), col }); }

function inSector(el, f) { if (!el.sector) return true; let d = Math.atan2(f.y - el.y, f.x - el.x) - el.sector.a; d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d) <= el.sector.w / 2; }
// ---- machine guns (weapons squad): setup time and a fixed arc ----
const hasGuns = el => el.soldiers.some(s => s.w === 'M240');
const gunArc = el => el.sector || { a: el.gunH, w: MG.arc };
const angOff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const inArc = (el, p) => angOff(Math.atan2(p.y - el.y, p.x - el.x), gunArc(el).a) <= gunArc(el).w / 2;
// guns are up once the squad has stood still for MG.setup seconds and no re-lay is under way; never while moving
const gunReady = el => !moving(el) && !el.retreat && el.stillT >= MG.setup && clock - (el.relayT ?? -99) >= MG.setup;
const settingUp = el => hasGuns(el) && !el.dead && !el.broken && !el.retreat && !el.path.length && !gunReady(el);
// lay the guns onto a new direction: they need a fresh setup before they fire
function relayGuns(el, a) { el.gunH = a; if (el.sector) el.sector = { a, w: el.sector.w }; el.relayT = clock; }
const teamAmmo = t => { const a = alive(t); const tot = a.reduce((n, s) => n + LOAD[s.w], 0); return tot ? a.reduce((n, s) => n + Math.max(0, s.ammo), 0) / tot : 0; };
function pickTarget(el, only) {
  const foes = el.side === 'blue' ? enemies : teams;
  let best = null, bd = 1e9;
  for (const f of foes) {
    if (f.dead || (only && !only(f))) continue;
    const ok = el.side === 'blue' ? f.seen && inSector(el, f) && losEl(el, f, coverAt(f.x, f.y) === 'woods' ? 10 : 14) : sees(el, f);
    const d = dist(el, f); if (ok && d < bd) { bd = d; best = f; }
  }
  return best;
}
// Rate of fire is automatic unless the order fixes it (Assault rapid, Hold aimed) or the expert sheet set one.
// Low ammo always wins: below 25% of the basic load the squad conserves with aimed fire.
function rateFor(el, d, w, am) {
  if (el.side !== 'blue') return 'sustained';
  if ((am ?? teamAmmo(el)) < CONSERVE) return 'aimed';
  if (el.rate && el.rate !== 'auto') return el.rate;
  if (el.mode === 'suppress' || el.mv === 'assault') return 'rapid';
  if (d > AIMED_FRAC * WPN[w].r) return 'aimed';
  return 'sustained';
}
function fireStep(el, dt) {
  if (el.dead || el.broken || el.retreat) return;
  let tgt = null, area = null;
  if (el.side === 'blue' && el.mode === 'suppress' && el.supp && losEl(el, el.supp, 14)) area = el.supp;
  else tgt = pickTarget(el);
  if (el.side === 'red' && tgt && !el.engaged) {
    if (dist(el, tgt) <= el.ambush || el.sup > 5) { el.engaged = true; if (el.seen) log(`${cap(el.name)} opens fire`, 'red'); }
    else tgt = null;
  }
  if (el.side === 'blue' && el.mode === 'move' && el.mv === 'contact' && el.path.length && !el.broken && !el.retreat && ((tgt && !(el.startSeen || new Set()).has(tgt.id)) || (el.quiet && clock - el.lastIn < 1))) {
    el.path = []; log(`${el.name}: contact! Halting, returning fire`, 'org');
  }
  if (el.side === 'blue' && tgt && !(el.mv === 'assault' && el.path.length)) {
    if (el.roe === 'ret' && clock - el.lastIn > 10) tgt = null;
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
      if (!gunReady(el)) continue;
      if (area) { if (!inArc(el, area)) continue; }
      else if (!inArc(el, tgt)) { if (gunTgt === undefined) gunTgt = pickTarget(el, f => inArc(el, f)); if (!gunTgt) continue; tgt1 = gunTgt; }
    }
    const aim = area || tgt1, d = dist(s, aim), RT = RATE[rateFor(el, d, s.w, am)];
    s.cd -= dt * (el.sup > 75 ? 0.5 : 1) * RT.r * (s.st === 'w' ? 0.5 : 1);
    if (s.cd > 0) continue;
    if (s.ammo <= 0) { s.cd = 1; continue; }
    const w = WPN[s.w]; s.cd = (0.7 + rand() * 0.6) / w.rate;
    if (d > w.r) continue;
    el.lastFire = clock; s.ammo -= ROUNDS[s.w] || 0;
    if (rand() < 0.5) addTracer(s, aim, el.side === 'blue' ? '#ffe27a' : '#ff6a4d');
    if (area) {
      for (const e of enemies) if (!e.dead && dist(e, area) < 35) { incoming(e, w.s * 0.8 * RT.s); const ts = alive(e); const v = ts[rand() * ts.length | 0]; if (rand() < hitChance(el, s, e, v, d) * 0.25 * RT.h) wound(e, v); }
    } else {
      incoming(tgt1, w.s * RT.s);
      const ts = alive(tgt1); if (!ts.length) continue;
      const v = ts[rand() * ts.length | 0];
      if (rand() < hitChance(el, s, tgt1, v, d) * RT.h) wound(tgt1, v);
    }
  }
  if (el.side === 'blue') {
    const am = teamAmmo(el);
    if (am < 0.25 && !el.lowAmmo) { el.lowAmmo = true; log(`${el.name} is low on ammo`, 'org'); }
    if (am <= 0 && !el.noAmmo) { el.noAmmo = true; log(`${el.name} is out of ammo`, 'red'); }
  }
}
function retreat(el) {
  const foes = (el.side === 'blue' ? enemies.filter(e => e.spotted) : teams).filter(f => !f.dead);
  let away = { x: 0, y: el.side === 'blue' ? 1 : -1 };
  if (foes.length) { const f = foes.reduce((a, b) => dist(el, a) < dist(el, b) ? a : b), d = dist(el, f) || 1; away = { x: (el.x - f.x) / d, y: (el.y - f.y) / d }; }
  const p = snapOpen({ x: Math.max(10, Math.min(M - 10, el.x + away.x * 80)), y: Math.max(10, Math.min(M - 10, el.y + away.y * 80)) });
  el.path = p ? (routeFrom(el, p) || [p]) : []; el.pace = 'normal'; el.mode = 'move'; el.supp = null;
}
function moraleStep(el, dt) {
  if (el.dead) return;
  if (clock - el.lastIn > 1.5) el.sup = Math.max(0, el.sup - 6 * dt);
  el.mor += el.sup > 75 ? -0.6 * dt : el.sup < 20 ? 1 * dt : 0;
  el.mor = Math.max(0, Math.min(100, el.mor));
  if (!el.broken && el.mor <= 20 && el.side === 'red') {
    el.breaks = (el.breaks || 0) + 1;
    if (el.breaks >= 2 || alive(el).length * 2 <= el.soldiers.length) { el.dead = true; el.withdrawn = true; el.path = []; log(`${cap(el.name)} withdraws, out of the fight`, 'acc'); return; }
  }
  if (!el.broken && el.mor <= 20) { el.broken = true; retreat(el); log(el.side === 'blue' ? `${el.name} is broken and falling back` : `${cap(el.name)} breaks and falls back`, el.side === 'blue' ? 'red' : 'acc'); }
  else if (el.broken && el.mor >= 45) { el.broken = false; if (el.side === 'blue') log(`${el.name} has rallied`, 'blue'); }
}
function moveStep(el, dt) {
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
  if (was && garrisoned(el)) { el.garrison = null; if (el.side === 'blue') log(`${el.name} leaves the building`, 'blue'); }
  while (left > 0 && el.path.length) {
    const p = el.path[0], dx = p.x - el.x, dy = p.y - el.y, d = Math.hypot(dx, dy);
    if (d > 0.01) el.h = Math.atan2(dy, dx);
    if (d <= left) { el.x = p.x; el.y = p.y; left -= d; el.path.shift(); if (!el.path.length && p.enter != null) enterBuilding(el, p.enter); }
    else { el.x += dx / d * left; el.y += dy / d * left; left = 0; }
  }
  if (el.retreat && !el.path.length) { el.retreat = false; el.sup = 0; el.mor = Math.min(100, el.mor + 25); log(`${el.name} reached the rally point`, 'blue'); }
  if (el.mode === 'suppress' && el.supp) el.h = Math.atan2(el.supp.y - el.y, el.supp.x - el.x);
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
const occupants = bi => [...teams, ...enemies].filter(e => !e.dead && e.garrison === bi);
// An element whose route ends on a building enters it, if there is room (BUILDING_CAP); otherwise it waits at the door.
function enterBuilding(el, bi) {
  if (occupants(bi).length >= BUILDING_CAP) { const d = doorOf(bi); el.x = d.x; el.y = d.y; if (el.side === 'blue') log(`${el.name}: that building is occupied`, 'org'); return false; }
  const c = bCentre(bi); el.garrison = bi; el.x = c.x; el.y = c.y;
  if (el.side === 'blue') log(`${el.name} occupies the building`, 'blue');
  return true;
}
// throw a smoke grenade toward (x, y), at most 40 m; the cloud builds 2 s later and lasts ~90 s
function throwSmoke(t, x, y, why) {
  const d = Math.hypot(x - t.x, y - t.y);
  if (d > 40) { x = t.x + (x - t.x) * 40 / d; y = t.y + (y - t.y) * 40 / d; }
  smokes.push({ x, y, t0: clock + 2, dur: 90, seed: rand() * 6 }); t.smokes--; log(`${t.name} pops smoke${why || ''}`, 'blue');
}
// the enemy a squad would screen itself from: the nearest known enemy that fired recently, else the nearest known one
function knownShooter(t) {
  let best = null, bd = 1e9;
  for (const e of enemies) { if (e.dead || !e.spotted) continue; const d = dist(t, e) - (fired(e) ? 1e4 : 0); if (d < bd) { bd = d; best = e; } }
  return best;
}
// Automatic smoke: a squad on a Rush or Advance leg, caught in the open (no cover from the shooter) while taking fire,
// screens itself once, toward the shooter, if it has smoke left; then not again for 30 s.
function autoSmoke(t) {
  if (t.dead || t.broken || t.retreat || t.smokes <= 0 || !t.path.length || t.mode !== 'move') return false;
  if (t.order !== 'rush' && t.order !== 'advance') return false;
  if (clock - t.lastIn > UNDER_FIRE || clock - t.autoSmokeT < AUTO_SMOKE_GAP) return false;
  const e = knownShooter(t); if (!e || coverFrom(t, e) !== 'none') return false;
  t.autoSmokeT = clock; throwSmoke(t, e.x, e.y, ' to cover the move'); return true;
}
// Hand grenades: an assaulting element throws at an enemy element within 30 m that has heavy cover from it.
// One grenade every 4 s per element, until its grenades run out. The burst lands near a random enemy soldier
// (up to 4 m off) after a short fuse and hits everyone within 10 m regardless of cover.
function grenadeStep(t) {
  if (t.dead || t.broken || t.retreat || t.mv !== 'assault' || !(t.grenades > 0) || clock - t.nadeT < NADE.gap || stateOf(t) === 'pin') return;
  let tgt = null, bd = NADE.range;
  for (const e of enemies) { if (e.dead || !e.spotted) continue; const d = dist(t, e); if (d <= bd && coverFrom(e, t) === 'heavy') { bd = d; tgt = e; } }
  if (!tgt) return;
  const vs = alive(tgt), v = vs[rand() * vs.length | 0], a = rand() * Math.PI * 2, off = rand() * 4;
  t.grenades--; t.nadeT = clock;
  nades.push({ x: v.x + Math.cos(a) * off, y: v.y + Math.sin(a) * off, t0: clock + NADE.fuse, by: t });
  log(`${t.name}: frag out!`, 'blue');
}
// A burst at n: chance R.p to wound or kill at the centre, falling to R.p * R.edge at R.radius, ignoring cover;
// suppression R.sup on every element with a soldier within R.supR (default: the casualty radius).
function burst(n, R = NADE) {
  blasts.push({ x: n.x, y: n.y, t: performance.now(), r: R.supR ? R.radius * 1.6 : R.radius });
  for (const el of [...enemies, ...teams]) {
    if (el.dead) continue; let near = false;
    for (const s of el.soldiers) {
      if (s.st === 'k') continue; const d = Math.hypot(s.x - n.x, s.y - n.y);
      if (d <= (R.supR || R.radius)) near = true;
      if (d > R.radius) continue;
      if (rand() < R.p * (1 - (1 - (R.edge || 0)) * d / R.radius)) wound(el, s);
      if (el.dead) break;
    }
    if (near && !el.dead) incoming(el, R.sup);
  }
}
// ---- Javelin teams (weapons squad) ----
// range check from a launcher to a point: 'min' inside 65 m, 'max' beyond 2,000 m, else 'ok'
const javelinCheck = (a, b) => { const d = dist(a, b); return d < JAV.min ? 'min' : d > JAV.max ? 'max' : 'ok'; };
// targets worth a missile when the gunners choose for themselves: enemies in heavy cover from the squad
const javWorthy = (e, t) => coverFrom(e, t) === 'heavy';
// Rule: each Javelin team (any surviving member takes the launcher) fires on its own once its squad has stood still
// for 4 s, is not pinned and may fire (not on Sneak / hold fire; return fire only when shot at), at a seen enemy in
// range that has heavy cover from the squad. The enemy the player tapped to suppress is the priority target and is
// engaged whatever its cover or the fire posture. One missile in the air per target; 20 s to reload.
function javelinStep(t) {
  if (!t.jav || t.dead || t.broken || t.retreat || moving(t) || stateOf(t) === 'pin' || t.stillT < JAV.lock) return;
  const prio = t.mode === 'suppress' && t.suppId ? enemies.find(e => e.id === t.suppId && !e.dead) : null;
  const free = t.roe === 'free' || (t.roe === 'ret' && clock - t.lastIn <= 10);
  for (const j of t.jav) {
    if (j.left <= 0 || clock - j.t < JAV.gap) continue;
    const s = t.soldiers.find(q => q.team === j.team && q.st !== 'k'); if (!s) continue;
    const ok = e => e && !e.dead && e.seen && javelinCheck(s, e) === 'ok' && losEl(garrisoned(t) ? t : s, e, coverAt(e.x, e.y) === 'woods' ? 10 : 14) && !missiles.some(m => m.tgt === e);
    let tgt = ok(prio) ? prio : null;
    if (!tgt && free) { let bd = 1e9; for (const e of enemies) if (ok(e) && javWorthy(e, t) && dist(s, e) < bd) { bd = dist(s, e); tgt = e; } }
    if (!tgt) continue;
    const vs = alive(tgt), v = vs[rand() * vs.length | 0];
    j.left--; j.t = clock; t.lastFire = clock;
    missiles.push({ x0: s.x, y0: s.y, v, tgt, t0: clock, t1: clock + dist(s, v) / JAV.speed, by: t, miss: rand() > JAV.hit });
    log(`${t.name}: Javelin away!`, 'blue');
  }
}
function missileImpact(m) {
  let x = m.v.x, y = m.v.y;
  if (m.miss) { const a = rand() * Math.PI * 2, off = 10 + rand() * 10; x += Math.cos(a) * off; y += Math.sin(a) * off; }
  trails.push({ x0: m.x0, y0: m.y0, x1: x, y1: y, t: performance.now() });
  if (m.tgt.seen) log(m.miss ? `Javelin misses the ${m.tgt.name}` : `Javelin hit on the ${m.tgt.name}`, m.miss ? 'org' : 'blue');
  burst({ x, y }, JAV);
}
function step(dt) {
  clock += dt;
  supportStep();
  for (const t of teams) if (t.smokePlan && !t.dead && simT >= 2) { throwSmoke(t, t.smokePlan.x, t.smokePlan.y); t.smokePlan = null; }
  for (const t of teams) { autoSmoke(t); grenadeStep(t); javelinStep(t); }
  for (const n of nades.filter(n => clock >= n.t0)) burst(n);
  nades = nades.filter(n => clock < n.t0);
  for (const m of missiles.filter(m => clock >= m.t1)) missileImpact(m);
  missiles = missiles.filter(m => clock < m.t1);
  smokes = smokes.filter(k => clock < k.t0 + k.dur);
  const all = [...teams, ...enemies];
  for (const el of all) moveStep(el, dt);
  for (const el of all) fireStep(el, dt);
  for (const el of all) moraleStep(el, dt);
}
function checkEnd() {
  const won = enemies.every(e => e.dead), lost = teams.every(t => t.dead || t.broken);
  if (!won && !lost) return false;
  over = true; phase = 'over';
  const kia = teams.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k' && !s.evac).length, 0), wia = teams.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'w' || s.evac).length, 0);
  const ek = enemies.reduce((n, e) => n + e.soldiers.filter(s => s.st === 'k').length, 0);
  const $ = id => document.getElementById(id);
  const lostEl = teams.filter(t => t.dead).length, men = teams.reduce((n, t) => n + t.soldiers.length, 0);
  $('endTitle').textContent = won ? 'Objective clear' : 'Platoon combat ineffective';
  $('endSub').textContent = won ? `Kalden taken on turn ${turn}` : `Your platoon could not continue the attack, turn ${turn}`;
  $('endStats').innerHTML = [['Friendly KIA', `${kia}/${men}`], ['Friendly wounded', wia], ['Friendly elements destroyed', `${lostEl}/${teams.length}`], ['Enemy KIA', ek], ['Enemy elements destroyed or withdrawn', `${enemies.filter(e => e.dead).length}/${enemies.length}`]].map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
  $('end').hidden = false; ui(); return true;
}
// ---------- command points, objectives and support ----------
const plAlive = () => teams.some(t => !t.dead && t.soldiers.some(s => s.role === 'PL' && s.st !== 'k'));
// an objective is held by the side with more unbroken soldiers within OBJ_R; a tie (including nobody) holds nothing
function objCount(o, side) { return (side === 'blue' ? teams : enemies).reduce((n, el) => n + (el.dead || el.broken || el.retreat ? 0 : alive(el).filter(s => Math.hypot(s.x - o.x, s.y - o.y) <= OBJ_R).length), 0); }
function objHolder(o) { const b = objCount(o, 'blue'), r = objCount(o, 'red'); return b > r ? 'blue' : r > b ? 'red' : null; }
function cpIncome() { const obj = OBJECTIVES.filter(o => objHolder(o) === 'blue').length * CP_OBJ, pl = plAlive() ? CP_PL : 0; return { base: CP_BASE, obj, pl, total: CP_BASE + obj + pl }; }
function awardCp() {
  const i = cpIncome(); cp += i.total;
  log(`+${i.total} CP${i.obj ? `, ${i.obj / CP_OBJ} objective${i.obj > CP_OBJ ? 's' : ''} held` : ''}${i.pl ? '' : ', no platoon leader'}`, 'acc');
  return i.total;
}
// resupply and casualty evacuation reach a squad within S.near metres of the RP or of an element with the PSG (the
// platoon sergeant runs both, ATP 3-21.8)
const nearSupply = (t, r) => [RALLY, ...teams.filter(h => !h.dead && h.soldiers.some(s => s.role === 'PSG' && s.st !== 'k'))].some(p => dist(t, p) <= r);
const supUsed = k => used[k] || 0;
const supWhy = k => { const S = SUPPORT[k]; return phase !== 'plan' ? 'Only while planning.' : supUsed(k) >= S.limit ? 'None left this match.' : cp < S.cost ? `Needs ${S.cost} CP.` : null; };
// Plan a support mission. a: a point, or the squad for 'squad' missions; b: the end of an Apache run. Returns the
// mission, or a reason it was refused.
function planSupport(key, a, b) {
  const S = SUPPORT[key], why = supWhy(key); if (why) return why;
  const m = { key, t0: clock, due: clock + S.delay };
  if (S.target === 'squad') {
    if (!a || a.side !== 'blue' || a.dead) return 'Tap one of your squads.';
    if (!nearSupply(a, S.near)) return `${a.name} must be within ${S.near} m of the HQ or the RP.`;
    if (missions.some(q => q.key === key && q.team === a && !q.done)) return 'Already on its way.';
    if (key === 'casevac' && !a.soldiers.some(s => s.st === 'w')) return `${a.name} has no wounded.`;
    Object.assign(m, { team: a, x: a.x, y: a.y });
  } else {
    const cl = v => Math.max(0, Math.min(M, v));
    Object.assign(m, { x: cl(a.x), y: cl(a.y) });
    if (S.target === 'line') {
      let dx = cl(b.x) - m.x, dy = cl(b.y) - m.y; const L = Math.hypot(dx, dy);
      if (L < 30) return 'Make the run at least 30 m long.';
      if (L > S.maxLen) { dx *= S.maxLen / L; dy *= S.maxLen / L; }
      Object.assign(m, { x2: m.x + dx, y2: m.y + dy });
    }
  }
  cp -= S.cost; used[key] = supUsed(key) + 1; missions.push(m);
  log(`${S.name} requested, ${etaTxt(m)}`, 'acc');
  return m;
}
// missions planned this planning phase can be called off for a refund
function cancelSupport(m) {
  if (phase !== 'plan' || m.t0 !== clock || m.done) return false;
  const S = SUPPORT[m.key]; cp += S.cost; used[m.key]--; missions = missions.filter(q => q !== m); return true;
}
const arrivalTurn = m => Math.floor(m.due / TURN) + 1;
function etaTxt(m) { const at = arrivalTurn(m), s = Math.round(m.due - (at - 1) * TURN); return m.done ? 'now' : at === turn ? `ETA ${s} s` : `ETA T${at}, ${s} s in`; }
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rand()))) * Math.cos(2 * Math.PI * rand());
// Raven: enemies within S.reveal of the aim point are seen while the pass lasts (from its arrival through the next turn)
const revealed = e => missions.some(m => m.key === 'raven' && m.done && clock < m.due + SUPPORT.raven.dur && dist(e, m) <= SUPPORT.raven.reveal);
// high explosive from above (mortar round or 30mm burst): casualty chance S.p at the burst falling to 0 at S.radius;
// directional cover only partly helps (SUP_COVER) and a garrison takes SUP_GARRISON; suppression within S.supR.
// Friendly troops are hit as readily as the enemy.
function heBurst(x, y, S) {
  blasts.push({ x, y, t: performance.now(), r: S.radius });
  for (const el of [...teams, ...enemies]) {
    if (el.dead) continue; let near = false;
    for (const s of el.soldiers) {
      if (s.st === 'k') continue; const d = Math.hypot(s.x - x, s.y - y);
      if (d <= S.supR) near = true;
      if (d > S.radius) continue;
      const c = garrisoned(el) ? SUP_GARRISON : SUP_COVER[coverFrom(s, { x, y })];
      if (rand() < S.p * (1 - d / S.radius) * c) wound(el, s);
      if (el.dead) break;
    }
    if (near && !el.dead) incoming(el, S.sup);
  }
}
function arrive(m) {
  const S = SUPPORT[m.key], t = m.team; m.done = true;
  if (m.key === 'mortar60' || m.key === 'mortar120') { for (let i = 0; i < S.rounds; i++) shells.push({ t: clock + i * S.gap, x: m.x + gauss() * S.scatter, y: m.y + gauss() * S.scatter, S }); log(`${S.name}: shot, over`, 'acc'); }
  else if (m.key === 'smoke60') { for (let i = 0; i < S.rounds; i++) smokes.push({ x: m.x + gauss() * S.scatter, y: m.y + gauss() * S.scatter, t0: clock + i * S.gap, dur: 90, seed: rand() * 6 }); log('60mm smoke on the way', 'acc'); }
  else if (m.key === 'raven') { log('Raven overhead: enemy positions marked', 'acc'); fogDirty = true; }
  else if (m.key === 'apache') {
    for (let i = 0; i < S.bursts; i++) { const f = i / (S.bursts - 1); shells.push({ t: clock + i * S.gap, x: m.x + (m.x2 - m.x) * f + gauss() * 4, y: m.y + (m.y2 - m.y) * f + gauss() * 4, S, gun: m }); }
    m.runT = clock; log('AH-64 inbound, gun run', 'acc');
  } else if (m.key === 'resupply' || m.key === 'casevac') {
    if (t.dead || !nearSupply(t, S.near)) { log(`${S.name} could not reach ${t.name}`, 'org'); return; }
    if (m.key === 'resupply') {
      const ty = ELEMENT_TYPES[t.type]; for (const s of t.soldiers) if (s.st !== 'k') s.ammo = LOAD[s.w] || Infinity;
      t.smokes = Math.max(t.smokes, ty.smokes); t.lowAmmo = t.noAmmo = false; log(`${t.name} resupplied: ammo and smoke`, 'blue');
    } else {
      const w = t.soldiers.filter(s => s.st === 'w'); for (const s of w) { s.st = 'k'; s.evac = true; }
      t.mor = Math.min(100, t.mor + S.mor); log(`${t.name}: ${w.length} wounded evacuated`, 'blue');
      if (!alive(t).length) t.dead = true;
    }
  }
}
function supportStep() {
  for (const m of missions) if (!m.done && clock >= m.due) arrive(m);
  for (const sh of shells.filter(sh => clock >= sh.t)) heBurst(sh.x, sh.y, sh.S);
  shells = shells.filter(sh => clock < sh.t);
  missions = missions.filter(m => !m.done || (m.key === 'raven' && clock < m.due + SUPPORT.raven.dur) || (m.key === 'apache' && clock < m.runT + 6));
}

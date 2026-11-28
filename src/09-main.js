// ---------- loop ----------
// end of a turn's execution: back to planning, earn command points, drop suppression the squad can no longer see
function nextTurn() {
  phase = 'plan'; turn++; awardCp();
  for (const t of teams) if (t.mode === 'suppress' && (!t.supp || !losEl(t, t.supp, 14) || (enemies.find(e => e.id === t.suppId) || {}).dead)) stopSupp(t);
  if (sel && !usable(sel)) sel = null;
  fogDirty = true; ui();
}
let lastT = 0, uiTick = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastT) / 1000 || 0); lastT = ts;
  if (phase === 'exec') {
    let sdt = Math.min(dt * SIMX, TURN - simT);
    simT += sdt;
    while (sdt > 0) { const h = Math.min(0.1, sdt); step(h); sdt -= h; }
    fogDirty = true;
    if ((uiTick += dt) > 0.25) { uiTick = 0; ui(); }
    if (!checkEnd() && simT >= TURN - 1e-6) { nextTurn(); toast(`Turn ${turn}. Plan your moves.`); }
  }
  if (fogDirty) updateFog();
  draw(); requestAnimationFrame(frame);
}
window.addEventListener('resize', () => { resize(); clampCam(); });
resize(); paintTerrain(); reset();
document.fonts && document.fonts.ready.then(paintTerrain);
requestAnimationFrame(frame);
// Test hooks: used by tests/*.spec.mjs. Keep these stable; add new ones rather than renaming.
window.__pc = {
  teams: () => teams, enemies: () => enemies, phase: () => phase, clock: () => clock,
  toS, toW, step, updateFog, astar, reset, los, coverFrom, sees, blocked, cell, turnReach, legsOf, beginExec,
  seed: n => { rand = mulberry32(n); },
  platoon: () => PLATOON, elementTypes: () => ELEMENT_TYPES, enemyDefs: () => enemyDefs,
  sel: () => sel, select: id => selectEl(id, true), teamAt,
  // screen positions of friendly markers after decluttering (what the player sees and taps)
  markers: () => layoutMarkers().map(m => ({ id: m.t.id, x: m.x, y: m.y, ax: m.ax, ay: m.ay })),
  setZoom: s => { cam.s = s; clampCam(); }, view: (x, y, s) => { if (s) cam.s = s; cam.x = x; cam.y = y; clampCam(); }, minZoom: () => minS, checkEnd, wound, incoming,
  // orders: presets per leg (Hold clears the route), the expert sheet, tap-to-suppress, automatic rate/smoke, grenades
  orders: () => ORDERS, legOf, order: (id, o) => { setOrder(teams.find(t => t.id === id), o); ui(); },
  setDetail: (id, k, v) => { setDetail(teams.find(t => t.id === id), k, v); ui(); },
  suppress: (id, eid) => { suppressEnemy(teams.find(t => t.id === id), enemies.find(e => e.id === eid)); ui(); },
  enemyMarker: id => { const m = enemyMark(enemies.find(e => e.id === id)); return { x: m.x, y: m.y }; },
  rateFor: (id, d, w) => rateFor(teams.find(t => t.id === id), d, w || 'M4'), autoSmoke: id => autoSmoke(teams.find(t => t.id === id)),
  smokes: () => smokes, grenadeRules: () => NADE, deselect: () => { sel = null; ui(); },
  // weapons squad: machine-gun setup and arc, Javelin range check, rules and missiles in flight
  gunReady: id => gunReady(teams.find(t => t.id === id)), gunArc: id => gunArc(teams.find(t => t.id === id)),
  javelinCheck: (a, b) => javelinCheck(a, b), javRules: () => JAV, mgRules: () => MG, missiles: () => missiles,
  // garrisons: buildings, a tapped route point (a point on a building = enter it), who holds a building
  buildings: () => buildings, buildingAt, buildingCap: () => BUILDING_CAP, occupants: bi => occupants(bi).map(e => e.id),
  tapRoute: (id, x, y) => { addPoint(teams.find(t => t.id === id), x, y); ui(); }, doorOf, face, visPoly,
  // command points and support: points, income, objectives, planning (a: {x, y} or a squad id; b: line end), missions
  cp: () => cp, setCp: n => { cp = n; ui(); }, cpIncome, nextTurn, turn: () => turn, objectives: () => OBJECTIVES.map(o => ({ ...o, holder: objHolder(o) })),
  supportRules: () => SUPPORT, missions: () => missions, shells: () => shells, used: () => used, revealed: id => revealed(enemies.find(e => e.id === id)),
  planSupport: (key, a, b) => { const r = planSupport(key, typeof a === 'string' ? teams.find(t => t.id === a) : a, b); ui(); return typeof r === 'string' ? r : { key: r.key, due: r.due, x: r.x, y: r.y }; },
  cancelSupport: i => { const r = cancelSupport(missions[i]); ui(); return r; }, heBurst: (x, y, key) => heBurst(x, y, SUPPORT[key]),
  // run the simulation headlessly for `secs` seconds of game time (fog/spotting updated every 0.5 s)
  sim: (secs, stopWhen) => { phase = 'exec'; for (let t = 0; t < secs; t += 0.1) { simT = Math.min(TURN, simT + 0.1); step(0.1); if (Math.round(t * 10) % 5 === 0) updateFog(); if (stopWhen && stopWhen()) break; } phase = 'plan'; simT = 0; updateFog(); }
};

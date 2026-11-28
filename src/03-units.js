// ---------- units ----------
// Formations: per-soldier [right, back] offsets in metres from the element's position, relative to its heading.
// A slot that lands in a building or wall collapses onto the element's centre (mkEl, moveStep).
const FORMS = {
  // rifle squad: SL centred just behind two fire-team wedges side by side (ATP 3-21.8, squad formations)
  squad: [[0, 6], [-12, 0], [-18, 6], [-6, 6], [-24, 12], [12, 0], [18, 6], [6, 6], [24, 12]],
  hq: [[0, 0], [-5, 4], [5, 4], [0, 8]],
  // weapons squad: squad leader centred, gun teams (gunner, AG) on the flanks, Javelin teams (gunner, ammo bearer) behind
  ws: [[0, 4], [-16, 0], [-19, 4], [16, 0], [19, 4], [-7, 11], [-10, 15], [7, 11], [10, 15]],
  team: [[0, 0], [-6, 4], [6, 4], [0, 9]],
  // dug-in defenders: a firing line along the element's front (lateral spread, little depth)
  line: [[0, 0], [-5, 1], [5, 1], [-10, 0], [10, 0], [-15, 1], [15, 1], [-20, 0], [20, 0]]
};
function formPos(t, [r, b]) { const fx = Math.cos(t.h), fy = Math.sin(t.h); return { x: t.x + (-fy) * r - fx * b, y: t.y + fx * r - fy * b }; }
function mkEl(o, wpns, form) { // form: a FORMS key
  const el = { path: [], pace: 'normal', mode: 'move', supp: null, mv: 'move', roe: 'free', rate: 'sustained', sector: null, garrison: null, smokes: 2, smokePlan: null, sup: 0, mor: 100, broken: false, dead: false, stillT: 10, lastFire: -99, lastIn: -99, h: o.h ?? -Math.PI / 2, soldiers: [], ...o };
  // same rule as moveStep: a formation slot inside a building or wall collapses onto the element's centre
  el.form = form;
  const slot = i => { const f = formPos(el, FORMS[form][i]), c = cell(f.x, f.y); return c === 2 || c === 4 ? { x: el.x, y: el.y } : f; };
  el.gunH = el.h; // direction the machine guns are laid (weapons squad)
  el.soldiers = wpns.map((w, i) => ({ ...slot(i), w, st: 'ok', cd: rand(), ammo: LOAD[w] || Infinity }));
  return el;
}
// MTOE-style element types for the IBCT rifle platoon (ATP 3-21.8, ch. 1, rifle platoon organization).
// One entry per soldier: role and weapon. The grenadier's M320 is not modelled yet, so he fights with his M4.
// Design decision: the smallest element the player commands is the squad (docs/design.md).
const ELEMENT_TYPES = {
  // 9-man rifle squad: squad leader + Alpha team (TL, GRN, AR, RFL) + Bravo team (TL, GRN, AR, RFL)
  // grenades: hand grenades the element throws on its own when assaulting (one each for the two team leaders and
  // two grenadiers; a game abstraction of the squad's basic load)
  rifleSquad: { kind: 'Rifle squad', form: 'squad', smokes: 4, grenades: 4,
    roles: ['SL', 'TL', 'GRN', 'AR', 'RFL', 'TL', 'GRN', 'AR', 'RFL'],
    teams: ['', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B'],
    wpns: ['M4', 'M4', 'M4', 'M249', 'M4', 'M4', 'M4', 'M249', 'M4'] },
  // platoon headquarters: PL, RTO, PSG and the combat medic attached from the company
  platoonHq: { kind: 'Platoon HQ', form: 'hq', smokes: 2, grenades: 2,
    roles: ['PL', 'RTO', 'PSG', 'MED'], teams: ['', '', '', ''],
    wpns: ['M4', 'M4', 'M4', 'M4'] },
  // 9-man weapons squad (ATP 3-21.8): weapons squad leader + two M240B gun teams (gunner, assistant gunner) + two
  // Javelin close combat missile teams (gunner, ammo bearer). Ordered as one squad; its teams fight by their own rules
  // (setup and arcs for the guns, MG in 00-config.js; missiles for the Javelins, JAV). The Javelin gunners and ammo
  // bearers carry M4s for close defence. javelins: missiles per team for this scenario (a dismounted team man-packs
  // the CLU and one or two rounds, FM 3-22.37).
  weaponsSquad: { kind: 'Weapons squad', form: 'ws', smokes: 2, grenades: 2,
    roles: ['WSL', 'MG', 'AG', 'MG', 'AG', 'JAV', 'AB', 'JAV', 'AB'],
    teams: ['', 'G1', 'G1', 'G2', 'G2', 'J1', 'J1', 'J2', 'J2'],
    wpns: ['M4', 'M240', 'M4', 'M240', 'M4', 'M4', 'M4', 'M4', 'M4'],
    javelins: { J1: 2, J2: 2 } }
};
// The player's platoon, in tray order. Start: southwest assembly area, squads abreast facing the village (NE),
// weapons squad and HQ trailing.
const PLATOON = [
  { id: '1', tag: '1st', name: '1st Squad', type: 'rifleSquad', x: 125, y: 835, h: -0.8 },
  { id: '2', tag: '2nd', name: '2nd Squad', type: 'rifleSquad', x: 205, y: 815, h: -0.8 },
  { id: '3', tag: '3rd', name: '3rd Squad', type: 'rifleSquad', x: 290, y: 850, h: -0.8 },
  { id: 'WS', tag: 'Wpn', name: 'Weapons Squad', type: 'weaponsSquad', x: 275, y: 922, h: -0.8 },
  { id: 'HQ', tag: 'HQ', name: 'Platoon HQ', type: 'platoonHq', x: 200, y: 905, h: -0.8 }
];
// Enemy elements: hidden defenders around Kalden, dug in. ambush = range (m) at which they open fire unprovoked.
// Riflemen in a firing line along walls (h = facing), so most of each squad has the wall between it and the southwest.
const enemyDefs = [
  { id: 'E1', x: 522, y: 445, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'village, southwest wall', ambush: 220, wpns: ['AK','AK','RPK','AK','AK','AK','RPK','AK'] },
  { id: 'E2', x: 740, y: 560, h: Math.PI, form: 'team', label: 'MG', name: 'enemy machine gun team', where: 'east treeline', ambush: 320, wpns: ['PKM','AK','AK'] },
  { id: 'E3', x: 430, y: 210, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'north woods', ambush: 220, wpns: ['AK','RPK','AK','AK','AK','RPK','AK'] },
  { id: 'E4', x: 624, y: 517, h: Math.PI / 2, form: 'line', label: 'OP', name: 'enemy outpost', where: 'village, south wall', ambush: 200, wpns: ['AK','RPK','AK'] },
  // E5 garrisons the house on the village's south edge, behind the outpost (garrison: a point inside the building; see
  // garrisons in 05-combat.js). It held the field wall at the east houses before garrisons existed; houses farther back
  // see less of the approach, and this one keeps a frontal rush as costly as before (PR notes).
  { id: 'E5', x: 617, y: 492, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'village, south house', ambush: 250, garrison: [617, 492], wpns: ['AK','RPK','AK','AK','AK','RPK','AK'] }
];
// the leg settings an order stamps on route points: { order, pace, mv, roe, rate }
const legOf = o => { const O = ORDERS[o]; return { order: o, pace: O.pace, mv: O.mv, roe: O.roe, rate: O.rate }; };
let teams, enemies, turn, phase, simT, clock, sel, tracers, dead, over;
let cp = 0, missions = [], used = {}, shells = []; // command points, planned/active support missions, missions used per kind, rounds in the air

const cv = document.getElementById('map'), ctx = cv.getContext('2d');
const terrain = document.createElement('canvas'); terrain.width = terrain.height = M * PX;
const fog = document.createElement('canvas'); fog.width = fog.height = M / 2;
const explored = document.createElement('canvas'); explored.width = explored.height = M / 2;
let W = 0, H = 0, dpr = 1, fogDirty = true, minS = 0.3;
const cam = { x: 330, y: 700, s: 1 };

function reset() {
  teams = PLATOON.map(d => { const ty = ELEMENT_TYPES[d.type], el = mkEl({ side: 'blue', ...d, kind: ty.kind, smokes: ty.smokes, grenades: ty.grenades, order: 'advance', ...legOf('advance'), autoSmokeT: -99, nadeT: -99 }, ty.wpns, ty.form); el.soldiers.forEach((s, i) => { s.role = ty.roles[i]; s.team = ty.teams[i]; });
    if (ty.javelins) el.jav = Object.entries(ty.javelins).map(([team, n]) => ({ team, left: n, t: -99 }));
    return el; });
  enemies = enemyDefs.map(d => {
    const e = { ...mkEl({ side: 'red', ...d, garrison: null }, d.wpns, d.form), seen: false, spotted: false, last: 0, engaged: false };
    if (d.garrison) { e.garrison = buildingAt(...d.garrison); garrisonSlots(e.garrison, e.soldiers.length).forEach((p, i) => Object.assign(e.soldiers[i], p)); }
    return e;
  });
  turn = 1; phase = 'plan'; simT = 0; clock = 0; sel = null; tracers = []; dead = []; over = false; smokes = []; blasts = []; nades = []; missiles = []; trails = []; tool = null; details = false;
  cp = CP_START; missions = []; used = {}; shells = []; supTool = null; supLine = null; supOpen = false;
  explored.getContext('2d').clearRect(0, 0, explored.width, explored.height);
  document.getElementById('feed').innerHTML = '';
  fit(); cam.x = 210; cam.y = 860 + 90 / cam.s; fogDirty = true; ui();
}
function resize() { dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; minS = Math.min(W, H) / M * 0.9; }
function fit() { cam.s = Math.max(minS, Math.min(W, H) / 420); }

function paintTerrain() {
  const c = terrain.getContext('2d'), rnd = (s => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)(7);
  c.setTransform(PX, 0, 0, PX, 0, 0);
  c.fillStyle = '#d6cfae'; c.fillRect(0, 0, M, M);
  for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(120,110,70,${0.02 + rnd() * 0.03})`; c.beginPath(); c.arc(rnd() * M, rnd() * M, 4 + rnd() * 14, 0, 7); c.fill(); }
  c.strokeStyle = 'rgba(80,70,40,.18)'; c.lineWidth = 0.6;
  for (let g = 100; g < M; g += 100) { c.beginPath(); c.moveTo(g, 0); c.lineTo(g, M); c.moveTo(0, g); c.lineTo(M, g); c.stroke(); }
  c.lineCap = c.lineJoin = 'round';
  for (const [w, col] of [[10, '#a99c74'], [7, '#ece4c6']]) for (const r of roads) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); r.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); }
  for (const w of woods) {
    c.beginPath(); w.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
    c.fillStyle = '#6e8a52'; c.fill(); c.strokeStyle = '#4b6537'; c.lineWidth = 1.5; c.stroke();
    const xs = w.map(p => p[0]), ys = w.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    for (let i = 0; i < (x1 - x0) * (y1 - y0) / 60; i++) { const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0); if (!inPoly(x, y, w)) continue; c.fillStyle = rnd() < .5 ? '#5d7843' : '#81a062'; c.beginPath(); c.arc(x, y, 1.5 + rnd() * 2.5, 0, 7); c.fill(); }
  }
  c.lineCap = 'round';
  for (const [a, b] of walls) { c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 3.4; c.beginPath(); c.moveTo(a[0] + 1, a[1] + 1); c.lineTo(b[0] + 1, b[1] + 1); c.stroke(); c.strokeStyle = '#7a7062'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.strokeStyle = '#a39888'; c.lineWidth = 0.8; c.setLineDash([2, 1.5]); c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.setLineDash([]); }
  for (const [x, y, w, h] of buildings) {
    c.fillStyle = 'rgba(0,0,0,.22)'; c.fillRect(x + 2, y + 2, w, h);
    c.fillStyle = '#8b8174'; c.fillRect(x, y, w, h); c.strokeStyle = '#5a5248'; c.lineWidth = 1; c.strokeRect(x, y, w, h);
    c.beginPath(); if (w > h) { c.moveTo(x + 2, y + h / 2); c.lineTo(x + w - 2, y + h / 2); } else { c.moveTo(x + w / 2, y + 2); c.lineTo(x + w / 2, y + h - 2); } c.stroke();
  }
  c.fillStyle = 'rgba(50,45,30,.55)'; c.font = 'italic 600 15px Barlow, sans-serif'; c.fillText('Kalden', 560, 340);
  c.font = 'italic 500 11px Barlow, sans-serif'; c.fillText('North Woods', 380, 120); c.fillText('East Treeline', 760, 492);
}

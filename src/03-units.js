// ---------- units ----------
const FORM = [[0,0],[-7,7],[7,7],[-14,14]];
const EFORM = [[0,0],[-6,4],[6,4],[0,9]];
function formPos(t, [r, b]) { const fx = Math.cos(t.h), fy = Math.sin(t.h); return { x: t.x + (-fy) * r - fx * b, y: t.y + fx * r - fy * b }; }
function mkEl(o, wpns, form) {
  const el = { path: [], pace: 'normal', mode: 'move', supp: null, mv: 'move', roe: 'free', rate: 'sustained', sector: null, smokes: 2, smokePlan: null, sup: 0, mor: 100, broken: false, dead: false, stillT: 10, lastFire: -99, lastIn: -99, h: o.h ?? -Math.PI / 2, soldiers: [], ...o };
  // same rule as moveStep: a formation slot inside a building or wall collapses onto the element's centre
  const slot = i => { const f = formPos(el, form[i]), c = cell(f.x, f.y); return c === 2 || c === 4 ? { x: el.x, y: el.y } : f; };
  el.soldiers = wpns.map((w, i) => ({ ...slot(i), w, st: 'ok', cd: rand(), ammo: LOAD[w] || Infinity }));
  return el;
}
// MTOE-style element types for the IBCT rifle platoon (ATP 3-21.8, ch. 1, rifle platoon organization).
// One entry per soldier: role and weapon. The grenadier's M320 is not modelled yet, so he fights with his M4.
const ELEMENT_TYPES = {
  fireTeam: { kind: 'Fire team', roles: ['TL', 'GRN', 'AR', 'RFL'], wpns: ['M4', 'M4', 'M249', 'M4'] },
  plHq:     { kind: 'Platoon leader', roles: ['PL', 'RTO'], wpns: ['M4', 'M4'] },
  psgHq:    { kind: 'Platoon sergeant', roles: ['PSG', 'MED'], wpns: ['M4', 'M4'] } // combat medic attached from the company
};
// The player's platoon, in tray order. Squad leaders are not modelled as separate soldiers yet:
// each squad fights as its Alpha and Bravo fire teams (4 + 4 of the 9-man rifle squad).
// Start positions: the southwest assembly area, squads abreast (1st west, 3rd east), HQ trailing.
const PLATOON = [
  { id: '1A', tag: '1/A', squad: '1st', name: '1st Alpha', full: '1st Squad · Alpha', type: 'fireTeam', x: 110, y: 815 },
  { id: '1B', tag: '1/B', squad: '1st', name: '1st Bravo', full: '1st Squad · Bravo', type: 'fireTeam', x: 145, y: 850 },
  { id: '2A', tag: '2/A', squad: '2nd', name: '2nd Alpha', full: '2nd Squad · Alpha', type: 'fireTeam', x: 195, y: 800 },
  { id: '2B', tag: '2/B', squad: '2nd', name: '2nd Bravo', full: '2nd Squad · Bravo', type: 'fireTeam', x: 235, y: 845 },
  { id: '3A', tag: '3/A', squad: '3rd', name: '3rd Alpha', full: '3rd Squad · Alpha', type: 'fireTeam', x: 285, y: 820 },
  { id: '3B', tag: '3/B', squad: '3rd', name: '3rd Bravo', full: '3rd Squad · Bravo', type: 'fireTeam', x: 305, y: 875 },
  { id: 'PL', tag: 'PL', squad: 'HQ', name: 'PL', full: 'Platoon HQ · PL', type: 'plHq', x: 210, y: 910 },
  { id: 'PSG', tag: 'PSG', squad: 'HQ', name: 'PSG', full: 'Platoon HQ · PSG', type: 'psgHq', x: 120, y: 922 }
];
// Enemy elements: hidden defenders around Kalden. ambush = range (m) at which they open fire unprovoked.
const enemyDefs = [
  { id: 'E1', x: 522, y: 442, h: 2.4, label: 'RIFLE', name: 'enemy rifle team', where: 'village, southwest corner', ambush: 220, wpns: ['AK','AK','RPK','AK'] },
  { id: 'E2', x: 740, y: 560, h: Math.PI, label: 'MG', name: 'enemy machine gun team', where: 'east treeline', ambush: 320, wpns: ['PKM','AK','AK'] },
  { id: 'E3', x: 430, y: 210, h: Math.PI / 2, label: 'RIFLE', name: 'enemy rifle team', where: 'north woods', ambush: 220, wpns: ['AK','RPK','AK','AK'] },
  { id: 'E4', x: 624, y: 515, h: Math.PI / 2, label: 'RIFLE', name: 'enemy rifle team', where: 'village, south wall', ambush: 220, wpns: ['AK','AK','RPK','AK'] },
  { id: 'E5', x: 706, y: 508, h: 2.2, label: 'RIFLE', name: 'enemy rifle team', where: 'east houses', ambush: 250, wpns: ['AK','RPK','AK','AK'] },
  { id: 'E6', x: 362, y: 476, h: 2.3, label: 'OP', name: 'enemy outpost', where: 'west wall', ambush: 180, wpns: ['AK','RPK','AK'] }
];
let teams, enemies, turn, phase, simT, clock, sel, tracers, dead, over;

const cv = document.getElementById('map'), ctx = cv.getContext('2d');
const terrain = document.createElement('canvas'); terrain.width = terrain.height = M * PX;
const fog = document.createElement('canvas'); fog.width = fog.height = M / 2;
const explored = document.createElement('canvas'); explored.width = explored.height = M / 2;
let W = 0, H = 0, dpr = 1, fogDirty = true, minS = 0.3;
const cam = { x: 330, y: 700, s: 1 };

function reset() {
  teams = PLATOON.map(d => { const ty = ELEMENT_TYPES[d.type], el = mkEl({ side: 'blue', ...d, kind: ty.kind }, ty.wpns, FORM); el.soldiers.forEach((s, i) => { s.role = ty.roles[i]; }); return el; });
  enemies = enemyDefs.map(d => ({ ...mkEl({ side: 'red', ...d }, d.wpns, EFORM), seen: false, spotted: false, last: 0, engaged: false }));
  turn = 1; phase = 'plan'; simT = 0; clock = 0; sel = teams[0]; tracers = []; dead = []; over = false; smokes = []; tool = null;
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

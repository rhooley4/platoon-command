// Client entry point (bundled by build.mjs into dist/index.html): startup, the local game loop, sim event wiring,
// and the window.__pc test hooks.
//
// Local single player goes through the same path as a server would: at END TURN the player's draft becomes an order
// set (extractOrders, sent through JSON), the enemy's comes from aiOrders, and startTurn applies both. The client then
// runs the turn's ticks (tickTurn) paced in real time, SIMX times faster than game time.
import * as sim from '../sim/index.js';
import {
  TURN, TICK, ORDERS, NADE, JAV, MG, SUPPORT, BUILDING_CAP, OBJECTIVES, PLATOON, ELEMENT_TYPES, enemyDefs,
  newGame, on, hashState, toJSON, fromJSON, extractOrders, aiOrders, startTurn, tickTurn, resolveTurn, viewFor,
  step, spot, astar, los, coverFrom, sees, blocked, cell, beginExec, checkEnd, nextTurn, advance, wound, incoming,
  legOf, setOrder, setDetail, suppressEnemy, rateFor, autoSmoke, gunReady, gunArc, javelinCheck, buildings, buildingAt,
  occupants, addPoint, doorOf, face, visPoly, cpIncome, objHolder, revealed, planSupport, cancelSupport, heBurst, usable, CALIBER,
  applyOrders, setDifficulty, aiLevel, AI_LEVELS
} from '../sim/index.js';
import { app, V, cam, T, E, $ } from './app.js';
import { resize, fit, clampCam, paintTerrain, paintFog, clearExplored, effect, draw, toS, toW, layoutMarkers, enemyMark, turnReach, legsOf } from './render.js';
import { ui, toast, log, clearLog, resetTray, selectEl, showEnd } from './ui.js';
import { teamAt, plan } from './input.js';
import { initAudio, audioEvent, audioHooks } from './audio.js';

const SIMX = 6; // game seconds per real second while a turn plays out

// show a sim state: subscribe to its events (radio log, effects, end of game) and reset the view
function show(S) {
  app.S = S;
  on(S, ev => {
    if (ev.type === 'radio') { if (ev.to === app.side) log(ev.text, ev.kind); }
    else if (ev.type === 'end') showEnd(ev);
    else effect(ev);
  });
  on(S, audioEvent); // sound (client only)
  app.sel = null; app.tool = null; app.details = false; app.supTool = null; app.supLine = null; app.supOpen = false;
  app.tracers = []; app.blasts = []; app.trails = []; app.legIds = {}; app.acc = 0;
  clearExplored(); clearLog(); resetTray();
  fit(); cam.x = 210; cam.y = 860 + 90 / cam.s; app.fogDirty = true; ui();
}
// a new game; it continues the current RNG stream (so window.__pc.seed(n) then reset() is reproducible)
// (the enemy plays at the difficulty picked on the help card)
const reset = () => { const S = newGame({ rng: app.S ? app.S.rng : (Math.random() * 4294967296) >>> 0 }); setDifficulty(S, 'red', app.difficulty); show(S); };
// the help card's Easy / Normal / Hard: applies to the game in progress and to new games
const DIFF_NOTE = {
  easy: 'Easy: the enemy mostly holds its positions and is slow to react.',
  normal: 'Normal: the enemy shifts positions, supports its neighbours and counterattacks.',
  hard: 'Hard: the enemy reacts at once, uses every contact precisely and always counterattacks.'
};
function pickDifficulty(d) {
  if (!AI_LEVELS[d]) return;
  app.difficulty = d; setDifficulty(app.S, 'red', d);
  for (const b of document.querySelectorAll('#diff [data-d]')) { b.classList.toggle('on', b.dataset.d === d); b.setAttribute('aria-pressed', String(b.dataset.d === d)); }
  $('diffNote').textContent = DIFF_NOTE[d];
}
$('diff').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) pickDifficulty(b.dataset.d); });

function endTurn() {
  const S = app.S; if (S.phase !== 'plan') return;
  app.tool = null; app.details = false;
  const orders = JSON.parse(JSON.stringify({ blue: extractOrders(S, 'blue'), red: aiOrders(S, 'red') }));
  startTurn(S, orders); app.acc = 0; ui();
}
// after the client's hooks or the loop ended a turn: tidy the selection, repaint
function turnDone() { if (app.sel && !usable(app.sel)) app.sel = null; app.fogDirty = true; ui(); }

let lastT = 0, uiTick = 0;
function frame(ts) {
  const S = app.S, dt = Math.min(0.05, (ts - lastT) / 1000 || 0); lastT = ts;
  if (S.phase === 'exec') {
    app.acc += dt * SIMX;
    while (app.acc >= TICK - 1e-9) {
      app.acc -= TICK;
      if (!tickTurn(S)) { app.acc = 0; turnDone(); if (S.phase === 'plan') toast(`Turn ${S.turn}. Plan your moves.`); break; }
    }
    app.fogDirty = true;
    if ((uiTick += dt) > 0.25) { uiTick = 0; ui(); }
  }
  if (app.fogDirty) paintFog();
  S.events.length = 0; // consumed by the listeners as they happened
  draw(); requestAnimationFrame(frame);
}

$('go').addEventListener('click', endTurn);
window.addEventListener('keydown', e => { if (e.key === 'Enter' && $('help').hidden) endTurn(); });
$('restart').addEventListener('click', () => { reset(); $('help').hidden = true; $('end').hidden = true; toast('New game. Turn 1.'); });
$('again').addEventListener('click', () => { reset(); $('end').hidden = true; toast('New game. Turn 1.'); });
window.addEventListener('resize', () => { resize(); clampCam(); });
resize(); paintTerrain(); reset();
document.fonts && document.fonts.ready.then(paintTerrain);
requestAnimationFrame(frame);
initAudio();

// Test hooks: used by tests/*.spec.mjs. Keep these stable; add new ones rather than renaming.
const S = () => app.S, el = id => T().find(t => t.id === id), foe = id => E().find(e => e.id === id);
window.__pc = {
  teams: () => T(), enemies: () => E(), phase: () => S().phase, clock: () => S().clock,
  toS, toW, step: dt => step(S(), dt), updateFog: () => { spot(S()); paintFog(); }, astar, reset,
  los: (a, b, skip, skipStart) => los(S(), a, b, skip, skipStart), coverFrom, sees: (a, b) => sees(S(), a, b), blocked, cell, turnReach, legsOf,
  beginExec: () => beginExec(S()),
  seed: n => { S().rng = n | 0; },
  platoon: () => PLATOON, elementTypes: () => ELEMENT_TYPES, enemyDefs: () => enemyDefs,
  sel: () => app.sel, select: id => selectEl(id, true), teamAt,
  // screen positions of friendly markers after decluttering (what the player sees and taps)
  markers: () => layoutMarkers().map(m => ({ id: m.t.id, x: m.x, y: m.y, ax: m.ax, ay: m.ay })),
  setZoom: s => { cam.s = s; clampCam(); }, view: (x, y, s) => { if (s) cam.s = s; cam.x = x; cam.y = y; clampCam(); }, minZoom: () => V.minS,
  checkEnd: () => checkEnd(S()), wound: (e, s) => wound(S(), e, s), incoming: (e, amt) => incoming(S(), e, amt),
  // orders: presets per leg (Hold clears the route), the expert sheet, tap-to-suppress, automatic rate/smoke, grenades
  orders: () => ORDERS, legOf, order: (id, o) => { setOrder(el(id), o); ui(); },
  setDetail: (id, k, v) => { setDetail(el(id), k, v); ui(); },
  suppress: (id, eid) => { const r = suppressEnemy(S(), el(id), foe(eid)); if (r.msg) toast(r.msg); ui(); },
  enemyMarker: id => { const m = enemyMark(foe(id)); return { x: m.x, y: m.y }; },
  rateFor: (id, d, w) => rateFor(el(id), d, w || 'M4'), autoSmoke: id => autoSmoke(S(), el(id)),
  smokes: () => S().smokes, grenadeRules: () => NADE, deselect: () => { app.sel = null; ui(); },
  // weapons squad: machine-gun setup and arc, Javelin range check, rules and missiles in flight
  gunReady: id => gunReady(S(), el(id)), gunArc: id => gunArc(el(id)),
  javelinCheck: (a, b) => javelinCheck(a, b), javRules: () => JAV, mgRules: () => MG, missiles: () => S().missiles,
  // garrisons: buildings, a tapped route point (a point on a building = enter it), who holds a building
  buildings: () => buildings, buildingAt, buildingCap: () => BUILDING_CAP, occupants: bi => occupants(S(), bi).map(e => e.id),
  tapRoute: (id, x, y) => { plan(addPoint(S(), el(id), x, y, { leg: app.legIds[id] || 0 })); ui(); }, doorOf, face, visPoly: o => visPoly(S(), o),
  // command points and support: points, income, objectives, planning (a: {x, y} or a squad id; b: line end), missions
  cp: () => S().sides.blue.cp, setCp: n => { S().sides.blue.cp = n; ui(); }, cpIncome: () => cpIncome(S()),
  nextTurn: () => { nextTurn(S()); turnDone(); }, turn: () => S().turn, objectives: () => OBJECTIVES.map(o => ({ ...o, holder: objHolder(S(), o) })),
  supportRules: () => SUPPORT, missions: () => S().missions, shells: () => S().shells, used: () => S().sides.blue.used, revealed: id => revealed(S(), foe(id)),
  planSupport: (key, a, b) => { const r = planSupport(S(), key, typeof a === 'string' ? el(a) : a, b); ui(); return typeof r === 'string' ? r : { key: r.key, due: r.due, x: r.x, y: r.y }; },
  cancelSupport: i => { const r = cancelSupport(S(), S().missions[i]); ui(); return r; }, heBurst: (x, y, key) => heBurst(S(), x, y, SUPPORT[key], key === 'apache' ? 'gun_burst' : 'mortar_impact', { caliber: CALIBER[key] }),
  // run the simulation headlessly for `secs` seconds of game time (spotting every 0.5 s, as in a turn)
  sim: (secs, stopWhen) => { advance(S(), secs, stopWhen); app.fogDirty = true; },
  // server-ready simulation (issue #9): the sim API itself, the live state, its hash, orders as data, per-side views
  api: sim, state: () => S(), hash: () => hashState(S()), toJSON: () => toJSON(S()), load: str => show(fromJSON(str)),
  newGame: seed => show(newGame({ seed })), extractOrders: side => extractOrders(S(), side || 'blue'),
  resolveTurn: orders => { const r = resolveTurn(S(), orders || { blue: extractOrders(S(), 'blue'), red: aiOrders(S(), 'red') }); turnDone(); return r; },
  sideView: side => viewFor(S(), side || 'blue'),
  // sound (src/client/audio.js): subscribe to the shown game's events; audio state, play an event, tick, mute
  onEmit: f => on(S(), f), ...audioHooks,
  // the computer opponent (issue #6): its order set for this turn, applied as at END TURN; its difficulty
  aiOrders: () => aiOrders(S(), 'red'),
  aiPlan: () => { const o = JSON.parse(JSON.stringify(aiOrders(S(), 'red'))); applyOrders(S(), 'red', o); return o; },
  difficulty: d => { if (d) pickDifficulty(d); return aiLevel(S(), 'red'); }
};

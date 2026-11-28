// UI: command tray, order bar, Details and Support sheets, radio log, toasts, hints, end card.
// Planning buttons call the sim's planning helpers (src/sim/orders.js), which edit the player's draft orders.
import {
  TURN, SUPPORT, RALLY, alive, dist, stateOf, garrisoned, usable, teamAmmo, elById,
  gunReady, setOrder, setDetail, stopSupp, toggleRetreat, clearRoute, planSmoke,
  planSupport, cancelSupport, supWhy, supUsed, etaTxt, cpIncome
} from '../sim/index.js';
import { app, cam, T, E, $ } from './app.js';
import { updateButton } from './replay.js';
import { STATE_TXT, RATE_TXT, toW, clampCam, routeLen, legsOf, legName, legOrder, turnReach, layoutMarkers } from './render.js';

let toastTimer;
export function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2000); }
// the radio log: the four latest messages for this side (sim 'radio' events)
export function log(msg, kind) {
  const f = $('feed'), d = document.createElement('div'); d.textContent = msg; d.className = kind || '';
  f.appendChild(d); while (f.children.length > 4) f.firstChild.remove();
  setTimeout(() => d.classList.add('old'), 4500); setTimeout(() => d.remove(), 5000);
}
export const clearLog = () => { $('feed').innerHTML = ''; };
const javLeft = t => (t.jav || []).reduce((n, j) => n + j.left, 0);
// ---- command tray: one compact card per element (5 across a phone), selected one highlighted ----
const orderTxt = t => { const L = routeLen(t); return t.dead ? '' : t.broken ? 'falling back' : t.retreat ? 'to the RP' : t.mode === 'suppress' ? (t.supp ? 'suppressing' : 'holding') : garrisoned(t) && !L ? 'in a building' : L > 1 ? `${Math.round(L)} m · ${legsOf(t).map(legName).join(' → ')}` : t.order === 'hold' ? 'holding' : 'no orders'; };
function cardHtml(t) {
  const st = stateOf(t), n = alive(t).length, w = t.soldiers.filter(s => s.st === 'w').length, am = teamAmmo(t), ord = !t.dead && (t.path.length || (t.mode === 'suppress' && t.supp));
  return `<button class="team c-${st}${t === app.sel ? ' on' : ''}${ord ? ' ord' : ''}" data-t="${t.id}" aria-pressed="${t === app.sel}" aria-label="${t.name}: ${n} of ${t.soldiers.length}, ${STATE_TXT[st]}, ${orderTxt(t)}, ammo ${Math.round(am * 100)}%, morale ${Math.round(t.mor)}%">`
    + `<span class="n"><b>${t.tag}</b><small>${t.dead ? 'KIA' : `${n}/${t.soldiers.length}`}</small></span>`
    + `<span class="s"><i class="st-${st}">${STATE_TXT[st]}</i>${w && !t.dead ? `<small class="wia">${w}W</small>` : ''}</span>`
    + `<span class="bars"><span class="ammo${am < .25 ? ' low' : ''}" title="Ammo"><i style="width:${Math.round(am * 100)}%"></i></span><span class="ammo mor${t.mor < 35 ? ' low' : ''}" title="Morale"><i style="width:${Math.round(t.dead ? 0 : t.mor)}%"></i></span></span></button>`;
}
let trayCache = '';
export const resetTray = () => { trayCache = ''; };
function renderTray() { const h = T().map(cardHtml).join(''); if (h !== trayCache) { trayCache = h; $('teams').innerHTML = h; $('teams').style.gridTemplateColumns = `repeat(${T().length},minmax(0,1fr))`; } }
// ---- orders: presets per route leg; Hold clears the route ----
const curOrder = t => t.path.length && !t.retreat ? legOrder(t, t.path[t.path.length - 1]) : t.order === 'hold' && t.mode !== 'suppress' ? 'hold' : null;
const curSetting = (t, k) => t.path.length && !t.retreat ? (t.path[t.path.length - 1][k] || t[k]) : t[k];
const SHEET = { pace: ['careful', 'normal', 'rush'], mv: ['move', 'contact', 'assault'], roe: ['free', 'ret', 'hold'], rate: ['auto', 'sustained', 'rapid', 'aimed'] };
const SHEET_TXT = { careful: 'Careful', normal: 'Normal', rush: 'Rush', move: 'Move', contact: 'Contact', assault: 'Assault', free: 'At will', ret: 'Return', hold: 'Hold', ...RATE_TXT };
$('sheetRows').innerHTML = Object.entries(SHEET).map(([k, vs]) => `<div class="sh-row"><small>${{ pace: 'Pace', mv: 'Movement', roe: 'Fire', rate: 'Rate' }[k]}</small><div class="seg" style="grid-template-columns:repeat(${vs.length},minmax(0,1fr))" data-k="${k}">${vs.map(v => `<button data-v="${v}">${SHEET_TXT[v]}</button>`).join('')}</div></div>`).join('');
export function ui() {
  const S = app.S, sel = app.sel;
  if (S.replay) { $('turn').innerHTML = `Turn <b>${S.turn}</b> · Replay`; return; } // replay mode (replay.js) has its own bar
  const clockTxt = S.phase === 'exec' ? ` 0:${String(Math.max(0, Math.ceil(TURN - S.simT))).padStart(2, '0')}` : '';
  $('turn').innerHTML = `Turn <b>${S.turn}</b> · ${S.phase === 'exec' ? 'Executing' + clockTxt : S.phase === 'over' ? 'Ended' : 'Planning'}`;
  $('contacts').textContent = `Contacts ${E().filter(e => e.spotted).length}/${E().length}`;
  renderTray();
  const can = S.phase === 'plan' && usable(sel), route = can && sel.path.length > 0 && !sel.retreat;
  if (!can) { app.details = false; if (app.tool) app.tool = null; }
  $('tray').classList.toggle('sel', can); $('tray').classList.toggle('route', route && !app.routeDrag);
  $('orders').hidden = !route || app.routeDrag; $('acts').hidden = !can;
  if (can) {
    const cur = curOrder(sel);
    $('orders').querySelectorAll('[data-o]').forEach(b => { const on = b.dataset.o === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('hold').hidden = route; $('clear').hidden = !route;
    $('hold').classList.toggle('on', cur === 'hold');
    $('retreat').classList.toggle('on', !!sel.retreat); $('retreat').textContent = sel.retreat ? 'Cancel' : 'Retreat';
    $('smoke').innerHTML = `Smoke<small>${app.tool === 'smoke' ? 'tap map' : sel.smokePlan ? 'planned' : `${sel.smokes} left`}</small>`;
    $('smoke').classList.toggle('on', !!sel.smokePlan || app.tool === 'smoke'); $('smoke').disabled = sel.smokes <= 0 && !sel.smokePlan;
    $('more').classList.toggle('on', app.details);
  }
  $('sheet').hidden = !(can && app.details);
  if (can && app.details) {
    $('shTitle').textContent = `${sel.name} · ${route ? 'last leg' : 'standing orders'}`;
    $('sheetRows').querySelectorAll('[data-k]').forEach(g => { const v = curSetting(sel, g.dataset.k); g.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); });
  }
  // support: button in the default tray (hidden while a squad is selected), sheet, and the aiming tool
  if (S.phase !== 'plan') { app.supOpen = false; app.supTool = null; app.supLine = null; }
  $('supBtn').hidden = can; $('supBtn').disabled = S.phase !== 'plan';
  $('supBtn').classList.toggle('on', app.supOpen || !!app.supTool);
  $('supBtn').firstChild.textContent = app.supTool ? 'Cancel' : 'Support'; $('cpTxt').textContent = `CP ${S.sides.blue.cp}`;
  $('supSheet').hidden = !app.supOpen;
  if (app.supOpen) renderSupport();
  $('go').disabled = S.phase !== 'plan';
  updateButton();
  $('go').textContent = S.phase === 'exec' ? 'RUNNING' : S.phase === 'over' ? 'GAME OVER' : 'END TURN';
  const se = sel && sel.mode === 'suppress' && E().find(e => e.id === sel.suppId);
  const SS = app.supTool && SUPPORT[app.supTool];
  $('hint').textContent = S.phase === 'exec' ? 'Orders locked. Watch the fight.' :
    SS ? (SS.target === 'squad' ? `${SS.name}: tap a squad near the HQ or RP.` : SS.target === 'line' ? `Gun run: tap the ${app.supLine ? 'end' : 'start'}.` : `${SS.name}: tap the map to aim.`) :
    app.sectorPrev ? 'Drag to aim the sector. Release on the point to clear it.' :
    app.losPrev ? 'Drag to move the check. Release to close.' :
    !sel ? 'Tap a squad, then drag from it to plot a route.' :
    sel.dead ? 'Select a squad.' :
    sel.broken ? `${sel.name} is broken until it rallies.` :
    sel.retreat ? `${sel.name} will sprint to the rally point.` :
    app.tool === 'smoke' ? `Tap within 40 m of ${sel.name} to throw smoke.` :
    se ? `${sel.name} suppresses the ${se.name}${sel.jav ? ' (Javelin priority)' : ''}. Tap it again to stop.` :
    garrisoned(sel) && !sel.path.length ? `${sel.name} holds the building: heavy cover all round. Any new route leaves it.` :
    sel.jav && !sel.path.length ? `${sel.name}: guns ${gunReady(S, sel) ? 'up' : 'setting up'}, ${javLeft(sel)} Javelins. Drag for a route, tap an enemy to fire on it.` :
    sel.path.length ? `${sel.name}: ${orderTxt(sel)}${sel.path[sel.path.length - 1].enter != null ? ', then into the building' : ''}. Covers ${Math.round(turnReach(sel))} m this turn.` :
    `${sel.name}: drag for a route, tap an enemy to suppress.`;
}
// ---- support sheet: assets by tier (cost, arrival, uses left), then this turn's requests with Cancel ----
function renderSupport() {
  const S = app.S;
  $('supTitle').textContent = `Support · CP ${S.sides.blue.cp}`;
  const delayTxt = D => D.delay >= 59 && D.delay < 60 ? 'end of turn' : D.delay < TURN ? `${D.delay} s` : D.delay < 2 * TURN ? 'next turn' : `in ${Math.floor(D.delay / TURN)} turns`;
  const tiers = [...new Set(Object.values(SUPPORT).map(D => D.tier))];
  const h = tiers.map(tr => `<div class="sup-tier">${tr}</div><div class="sup-grid">${Object.entries(SUPPORT).filter(([, D]) => D.tier === tr).map(([k, D]) => `<button data-s="${k}"${supWhy(S, k) ? ' disabled' : ''}><b>${D.name}</b><small>${D.cost} CP · ${delayTxt(D)} · ${D.limit - supUsed(S, k)} left</small></button>`).join('')}</div>`).join('')
    + S.missions.filter(m => !m.done && m.side === app.side).map(m => `<div class="planned"><span>${SUPPORT[m.key].name}${m.team != null ? ` · ${elById(S, m.team).tag}` : ''} · ${etaTxt(S, m)}</span>${m.t0 === S.clock ? `<button data-c="${S.missions.indexOf(m)}">Cancel</button>` : ''}</div>`).join('');
  if ($('supRows').dataset.h !== h) { $('supRows').dataset.h = h; $('supRows').innerHTML = h; }
  const inc = cpIncome(S);
  $('supNote').textContent = `Next turn +${inc.total} CP: ${inc.base} base, ${inc.obj} for objectives held (A Kalden, B Treeline), ${inc.pl} for the platoon leader.`;
}
$('supBtn').addEventListener('click', () => { if (app.S.phase !== 'plan') return; if (app.supTool) { app.supTool = null; app.supLine = null; } else app.supOpen = !app.supOpen; ui(); });
$('supDone').addEventListener('click', () => { app.supOpen = false; ui(); });
$('supRows').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || app.S.phase !== 'plan') return;
  if (b.dataset.c) { cancelSupport(app.S, app.S.missions[+b.dataset.c]); ui(); return; }
  if (b.dataset.s && !supWhy(app.S, b.dataset.s)) { app.supTool = b.dataset.s; app.supLine = null; app.supOpen = false; app.sel = null; ui(); }
});
// a tap on the map while aiming support (sx, sy: screen point); teamAt: the input's marker hit test
export function supportTap(sx, sy, teamAt) {
  const S = app.S, D = SUPPORT[app.supTool], [wx, wy] = toW(sx, sy); let r;
  if (D.target === 'squad') r = planSupport(S, app.supTool, teamAt(sx, sy));
  else if (D.target === 'line' && !app.supLine) { app.supLine = { x: wx, y: wy }; return; }
  else r = planSupport(S, app.supTool, D.target === 'line' ? app.supLine : { x: wx, y: wy }, { x: wx, y: wy });
  if (typeof r === 'string') { toast(r); if (D.target === 'line') app.supLine = null; return; }
  const danger = D.radius && T().some(t => !t.dead && alive(t).some(s => dist(s, r) < D.radius + 2 * (D.scatter || 0)));
  toast(`${D.name}: ${etaTxt(S, r)}${danger ? '. Danger close!' : ''}`);
  app.supTool = null; app.supLine = null;
}
export function selectEl(id, center) { const t = T().find(t => t.id === id); if (!t) return; if (t !== app.sel) { app.tool = null; app.details = false; } app.supTool = null; app.supLine = null; app.supOpen = false; app.sel = t; if (center && !app.sel.dead) { cam.x = app.sel.x; cam.y = app.sel.y; clampCam(); } ui(); }
const planning = () => app.S.phase === 'plan' && usable(app.sel);
$('teams').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; if (app.sel && app.sel.id === b.dataset.t) { app.sel = null; app.tool = null; app.details = false; ui(); } else selectEl(b.dataset.t, true); });
$('orders').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (!b || !planning()) return; setOrder(app.sel, b.dataset.o); ui(); });
$('hold').addEventListener('click', () => { if (planning()) { setOrder(app.sel, 'hold'); ui(); } });
$('smoke').addEventListener('click', () => { if (!planning()) return; if (app.sel.smokePlan || app.tool === 'smoke') { planSmoke(app.sel, null); app.tool = null; } else if (app.sel.smokes > 0) app.tool = 'smoke'; ui(); });
$('more').addEventListener('click', () => { if (planning()) { app.details = !app.details; ui(); } });
$('shDone').addEventListener('click', () => { app.details = false; ui(); });
$('sheetRows').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b || !planning()) return; setDetail(app.sel, b.closest('[data-k]').dataset.k, b.dataset.v); ui(); });
$('retreat').addEventListener('click', () => { if (planning()) { toggleRetreat(app.sel); ui(); } });
$('clear').addEventListener('click', () => { if (planning()) { clearRoute(app.sel); ui(); } });
$('helpBtn').addEventListener('click', () => { $('help').hidden = false; });
$('start').addEventListener('click', () => { $('help').hidden = true; });
$('endLook').addEventListener('click', () => { $('end').hidden = true; });
// the end card, from the sim's result (checkEnd in src/sim/turn.js)
export function showEnd(r) {
  const won = r.winner === app.side;
  $('endTitle').textContent = won ? 'Objective clear' : 'Platoon combat ineffective';
  $('endSub').textContent = won ? `Kalden taken on turn ${r.turn}` : `Your platoon could not continue the attack, turn ${r.turn}`;
  $('endStats').innerHTML = [['Friendly KIA', `${r.kia}/${r.men}`], ['Friendly wounded', r.wia], ['Friendly elements destroyed', `${r.lostEls}/${r.els}`], ['Enemy KIA', r.enemyKia], ['Enemy elements destroyed or withdrawn', `${r.enemyGone}/${r.enemyEls}`]].map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
  $('end').hidden = false; ui();
}

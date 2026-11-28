// ---------- UI ----------
const $ = id => document.getElementById(id);
let toastTimer;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2000); }
function log(msg, kind) {
  const f = $('feed'), d = document.createElement('div'); d.textContent = msg; d.className = kind || '';
  f.appendChild(d); while (f.children.length > 4) f.firstChild.remove();
  setTimeout(() => d.classList.add('old'), 4500); setTimeout(() => d.remove(), 5000);
}
const usable = t => t && !t.dead && !t.broken;
const javLeft = t => (t.jav || []).reduce((n, j) => n + j.left, 0);
// ---- command tray: one compact card per element (5 across a phone), selected one highlighted ----
const orderTxt = t => { const L = routeLen(t); return t.dead ? '' : t.broken ? 'falling back' : t.retreat ? 'to the RP' : t.mode === 'suppress' ? (t.supp ? 'suppressing' : 'holding') : garrisoned(t) && !L ? 'in a building' : L > 1 ? `${Math.round(L)} m · ${legsOf(t).map(legName).join(' → ')}` : t.order === 'hold' ? 'holding' : 'no orders'; };
function cardHtml(t) {
  const st = stateOf(t), n = alive(t).length, w = t.soldiers.filter(s => s.st === 'w').length, am = teamAmmo(t), ord = !t.dead && (t.path.length || (t.mode === 'suppress' && t.supp));
  return `<button class="team c-${st}${t === sel ? ' on' : ''}${ord ? ' ord' : ''}" data-t="${t.id}" aria-pressed="${t === sel}" aria-label="${t.name}: ${n} of ${t.soldiers.length}, ${STATE_TXT[st]}, ${orderTxt(t)}, ammo ${Math.round(am * 100)}%, morale ${Math.round(t.mor)}%">`
    + `<span class="n"><b>${t.tag}</b><small>${t.dead ? 'KIA' : `${n}/${t.soldiers.length}`}</small></span>`
    + `<span class="s"><i class="st-${st}">${STATE_TXT[st]}</i>${w && !t.dead ? `<small class="wia">${w}W</small>` : ''}</span>`
    + `<span class="bars"><span class="ammo${am < .25 ? ' low' : ''}" title="Ammo"><i style="width:${Math.round(am * 100)}%"></i></span><span class="ammo mor${t.mor < 35 ? ' low' : ''}" title="Morale"><i style="width:${Math.round(t.dead ? 0 : t.mor)}%"></i></span></span></button>`;
}
let trayCache = '', routeDrag = false;
function renderTray() { const h = teams.map(cardHtml).join(''); if (h !== trayCache) { trayCache = h; $('teams').innerHTML = h; $('teams').style.gridTemplateColumns = `repeat(${teams.length},minmax(0,1fr))`; } }
// ---- orders: presets per route leg; Hold clears the route ----
const lastLeg = t => t.path.length && !t.retreat ? t.path[t.path.length - 1].leg : null;
const onLastLeg = (t, f) => { const lg = lastLeg(t); if (lg !== null) for (const q of t.path) if (q.leg === lg) f(q); };
// settings new route points get: the element's current order, or Advance when it was holding
const legFields = t => t.order === 'hold' || !ORDERS[t.order] ? legOf('advance') : { order: t.order, pace: t.pace, mv: t.mv, roe: t.roe, rate: t.rate };
const stopSupp = t => { t.mode = 'move'; t.supp = null; t.suppId = null; };
function setOrder(t, o) {
  t.retreat = false; stopSupp(t);
  if (o === 'hold') { t.path = []; Object.assign(t, legOf('hold')); return; }
  const L = legOf(o); Object.assign(t, L); onLastLeg(t, q => Object.assign(q, L));
}
// expert sheet: change one setting on the last leg (or the element, when it has no route)
function setDetail(t, k, v) { t[k] = v; onLastLeg(t, q => { q[k] = v; }); }
const curOrder = t => t.path.length && !t.retreat ? legOrder(t, t.path[t.path.length - 1]) : t.order === 'hold' && t.mode !== 'suppress' ? 'hold' : null;
const curSetting = (t, k) => t.path.length && !t.retreat ? (t.path[t.path.length - 1][k] || t[k]) : t[k];
// tap a spotted enemy: the selected squad suppresses it (and drops its route); tap it again to stop
function suppressEnemy(t, e) {
  if (t.mode === 'suppress' && t.suppId === e.id) { stopSupp(t); return false; }
  t.retreat = false; t.path = []; t.mode = 'suppress'; t.supp = { x: e.x, y: e.y }; t.suppId = e.id;
  if (t.order === 'hold') Object.assign(t, legOf('advance')); // suppressing is not holding: fire rapid, automatically
  if (!losEl(t, t.supp, 14)) toast(`${t.name} can't see it from here. It fires once it can.`);
  else if (hasGuns(t) && !inArc(t, e)) { relayGuns(t, Math.atan2(e.y - t.y, e.x - t.x)); toast(`${t.name} re-lays its guns: ${MG.setup} s to set up.`); }
  return true;
}
const SHEET = { pace: ['careful', 'normal', 'rush'], mv: ['move', 'contact', 'assault'], roe: ['free', 'ret', 'hold'], rate: ['auto', 'sustained', 'rapid', 'aimed'] };
const SHEET_TXT = { careful: 'Careful', normal: 'Normal', rush: 'Rush', move: 'Move', contact: 'Contact', assault: 'Assault', free: 'At will', ret: 'Return', hold: 'Hold', ...RATE_TXT };
$('sheetRows').innerHTML = Object.entries(SHEET).map(([k, vs]) => `<div class="sh-row"><small>${{ pace: 'Pace', mv: 'Movement', roe: 'Fire', rate: 'Rate' }[k]}</small><div class="seg" style="grid-template-columns:repeat(${vs.length},minmax(0,1fr))" data-k="${k}">${vs.map(v => `<button data-v="${v}">${SHEET_TXT[v]}</button>`).join('')}</div></div>`).join('');
function ui() {
  const clockTxt = phase === 'exec' ? ` 0:${String(Math.max(0, Math.ceil(TURN - simT))).padStart(2, '0')}` : '';
  $('turn').innerHTML = `Turn <b>${turn}</b> · ${phase === 'exec' ? 'Executing' + clockTxt : phase === 'over' ? 'Ended' : 'Planning'}`;
  $('contacts').textContent = `Contacts ${enemies.filter(e => e.spotted).length}/${enemies.length}`;
  renderTray();
  const can = phase === 'plan' && usable(sel), route = can && sel.path.length > 0 && !sel.retreat;
  if (!can) { details = false; if (tool) tool = null; }
  $('tray').classList.toggle('sel', can); $('tray').classList.toggle('route', route && !routeDrag);
  $('orders').hidden = !route || routeDrag; $('acts').hidden = !can;
  if (can) {
    const cur = curOrder(sel);
    $('orders').querySelectorAll('[data-o]').forEach(b => { const on = b.dataset.o === cur; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('hold').hidden = route; $('clear').hidden = !route;
    $('hold').classList.toggle('on', cur === 'hold');
    $('retreat').classList.toggle('on', !!sel.retreat); $('retreat').textContent = sel.retreat ? 'Cancel' : 'Retreat';
    $('smoke').innerHTML = `Smoke<small>${tool === 'smoke' ? 'tap map' : sel.smokePlan ? 'planned' : `${sel.smokes} left`}</small>`;
    $('smoke').classList.toggle('on', !!sel.smokePlan || tool === 'smoke'); $('smoke').disabled = sel.smokes <= 0 && !sel.smokePlan;
    $('more').classList.toggle('on', details);
  }
  $('sheet').hidden = !(can && details);
  if (can && details) {
    $('shTitle').textContent = `${sel.name} · ${route ? 'last leg' : 'standing orders'}`;
    $('sheetRows').querySelectorAll('[data-k]').forEach(g => { const v = curSetting(sel, g.dataset.k); g.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); });
  }
  // support: button in the default tray (hidden while a squad is selected), sheet, and the aiming tool
  if (phase !== 'plan') { supOpen = false; supTool = null; supLine = null; }
  $('supBtn').hidden = can; $('supBtn').disabled = phase !== 'plan';
  $('supBtn').classList.toggle('on', supOpen || !!supTool);
  $('supBtn').firstChild.textContent = supTool ? 'Cancel' : 'Support'; $('cpTxt').textContent = `CP ${cp}`;
  $('supSheet').hidden = !supOpen;
  if (supOpen) renderSupport();
  $('go').disabled = phase !== 'plan';
  $('go').textContent = phase === 'exec' ? 'RUNNING' : phase === 'over' ? 'GAME OVER' : 'END TURN';
  const se = sel && sel.mode === 'suppress' && enemies.find(e => e.id === sel.suppId);
  const SS = supTool && SUPPORT[supTool];
  $('hint').textContent = phase === 'exec' ? 'Orders locked. Watch the fight.' :
    SS ? (SS.target === 'squad' ? `${SS.name}: tap a squad near the HQ or RP.` : SS.target === 'line' ? `Gun run: tap the ${supLine ? 'end' : 'start'}.` : `${SS.name}: tap the map to aim.`) :
    sectorPrev ? 'Drag to aim the sector. Release on the point to clear it.' :
    losPrev ? 'Drag to move the check. Release to close.' :
    !sel ? 'Tap a squad, then drag from it to plot a route.' :
    sel.dead ? 'Select a squad.' :
    sel.broken ? `${sel.name} is broken until it rallies.` :
    sel.retreat ? `${sel.name} will sprint to the rally point.` :
    tool === 'smoke' ? `Tap within 40 m of ${sel.name} to throw smoke.` :
    se ? `${sel.name} suppresses the ${se.name}${sel.jav ? ' (Javelin priority)' : ''}. Tap it again to stop.` :
    garrisoned(sel) && !sel.path.length ? `${sel.name} holds the building: heavy cover all round. Any new route leaves it.` :
    sel.jav && !sel.path.length ? `${sel.name}: guns ${gunReady(sel) ? 'up' : 'setting up'}, ${javLeft(sel)} Javelins. Drag for a route, tap an enemy to fire on it.` :
    sel.path.length ? `${sel.name}: ${orderTxt(sel)}${sel.path[sel.path.length - 1].enter != null ? ', then into the building' : ''}. Covers ${Math.round(turnReach(sel))} m this turn.` :
    `${sel.name}: drag for a route, tap an enemy to suppress.`;
}
// ---- support sheet: assets by tier (cost, arrival, uses left), then this turn's requests with Cancel ----
function renderSupport() {
  $('supTitle').textContent = `Support · CP ${cp}`;
  const delayTxt = S => S.delay >= 59 && S.delay < 60 ? 'end of turn' : S.delay < TURN ? `${S.delay} s` : S.delay < 2 * TURN ? 'next turn' : `in ${Math.floor(S.delay / TURN)} turns`;
  const tiers = [...new Set(Object.values(SUPPORT).map(S => S.tier))];
  const h = tiers.map(tr => `<div class="sup-tier">${tr}</div><div class="sup-grid">${Object.entries(SUPPORT).filter(([, S]) => S.tier === tr).map(([k, S]) => `<button data-s="${k}"${supWhy(k) ? ' disabled' : ''}><b>${S.name}</b><small>${S.cost} CP · ${delayTxt(S)} · ${S.limit - supUsed(k)} left</small></button>`).join('')}</div>`).join('')
    + missions.filter(m => !m.done).map((m, i) => `<div class="planned"><span>${SUPPORT[m.key].name}${m.team ? ` · ${m.team.tag}` : ''} · ${etaTxt(m)}</span>${m.t0 === clock ? `<button data-c="${missions.indexOf(m)}">Cancel</button>` : ''}</div>`).join('');
  if ($('supRows').dataset.h !== h) { $('supRows').dataset.h = h; $('supRows').innerHTML = h; }
  const inc = cpIncome();
  $('supNote').textContent = `Next turn +${inc.total} CP: ${inc.base} base, ${inc.obj} for objectives held (A Kalden, B Treeline), ${inc.pl} for the platoon leader.`;
}
$('supBtn').addEventListener('click', () => { if (phase !== 'plan') return; if (supTool) { supTool = null; supLine = null; } else supOpen = !supOpen; ui(); });
$('supDone').addEventListener('click', () => { supOpen = false; ui(); });
$('supRows').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || phase !== 'plan') return;
  if (b.dataset.c) { cancelSupport(missions[+b.dataset.c]); ui(); return; }
  if (b.dataset.s && !supWhy(b.dataset.s)) { supTool = b.dataset.s; supLine = null; supOpen = false; sel = null; ui(); }
});
// a tap on the map while aiming support (sx, sy: screen point)
function supportTap(sx, sy) {
  const S = SUPPORT[supTool], [wx, wy] = toW(sx, sy); let r;
  if (S.target === 'squad') r = planSupport(supTool, teamAt(sx, sy));
  else if (S.target === 'line' && !supLine) { supLine = { x: wx, y: wy }; return; }
  else r = planSupport(supTool, S.target === 'line' ? supLine : { x: wx, y: wy }, { x: wx, y: wy });
  if (typeof r === 'string') { toast(r); if (S.target === 'line') supLine = null; return; }
  const danger = S.radius && teams.some(t => !t.dead && alive(t).some(s => dist(s, r) < S.radius + 2 * (S.scatter || 0)));
  toast(`${S.name}: ${etaTxt(r)}${danger ? '. Danger close!' : ''}`);
  supTool = null; supLine = null;
}
function selectEl(id, center) { const t = teams.find(t => t.id === id); if (!t) return; if (t !== sel) { tool = null; details = false; } supTool = null; supLine = null; supOpen = false; sel = t; if (center && !sel.dead) { cam.x = sel.x; cam.y = sel.y; clampCam(); } ui(); }
$('teams').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; if (sel && sel.id === b.dataset.t) { sel = null; tool = null; details = false; ui(); } else selectEl(b.dataset.t, true); });
$('orders').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (!b || phase !== 'plan' || !usable(sel)) return; setOrder(sel, b.dataset.o); ui(); });
$('hold').addEventListener('click', () => { if (phase === 'plan' && usable(sel)) { setOrder(sel, 'hold'); ui(); } });
$('smoke').addEventListener('click', () => { if (phase !== 'plan' || !usable(sel)) return; if (sel.smokePlan || tool === 'smoke') { sel.smokePlan = null; tool = null; } else if (sel.smokes > 0) tool = 'smoke'; ui(); });
$('more').addEventListener('click', () => { if (phase === 'plan' && usable(sel)) { details = !details; ui(); } });
$('shDone').addEventListener('click', () => { details = false; ui(); });
$('sheetRows').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b || phase !== 'plan' || !usable(sel)) return; setDetail(sel, b.closest('[data-k]').dataset.k, b.dataset.v); ui(); });
$('retreat').addEventListener('click', () => {
  if (phase !== 'plan' || !usable(sel)) return;
  sel.retreat = !sel.retreat; stopSupp(sel);
  sel.path = sel.retreat ? (routeFrom(sel, RALLY) || [RALLY]) : [];
  ui();
});
$('clear').addEventListener('click', () => { if (phase === 'plan' && usable(sel)) { sel.path = []; stopSupp(sel); sel.retreat = false; ui(); } });
const beginExec = () => { for (const t of teams) { t.startSeen = new Set(enemies.filter(e => e.seen).map(e => e.id)); t.quiet = clock - t.lastIn > 5; } };
$('go').addEventListener('click', () => { if (phase === 'plan') { tool = null; details = false; beginExec(); phase = 'exec'; simT = 0; ui(); } });
$('helpBtn').addEventListener('click', () => { $('help').hidden = false; });
$('start').addEventListener('click', () => { $('help').hidden = true; });
$('restart').addEventListener('click', () => { reset(); $('help').hidden = true; $('end').hidden = true; toast('New game. Turn 1.'); });
$('again').addEventListener('click', () => { reset(); $('end').hidden = true; toast('New game. Turn 1.'); });
$('endLook').addEventListener('click', () => { $('end').hidden = true; });

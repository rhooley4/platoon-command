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
// ---- command tray: one compact card per element (4 across a phone), selected one highlighted ----
const orderTxt = t => { const L = routeLen(t); return t.dead ? '' : t.broken ? 'falling back' : t.retreat ? 'to the RP' : t.mode === 'suppress' ? (t.supp ? 'suppressing' : 'pick target') : L > 1 ? `${Math.round(L)} m · ${legsOf(t).map(g => g.pace + (g.mv !== 'move' ? ' ' + MV_TXT[g.mv].toLowerCase() : '')).join(' → ')}` : 'holding'; };
function cardHtml(t) {
  const st = stateOf(t), n = alive(t).length, w = t.soldiers.filter(s => s.st === 'w').length, am = teamAmmo(t), ord = !t.dead && (t.path.length || (t.mode === 'suppress' && t.supp));
  return `<button class="team c-${st}${t === sel ? ' on' : ''}${ord ? ' ord' : ''}" data-t="${t.id}" aria-pressed="${t === sel}" aria-label="${t.name}: ${n} of ${t.soldiers.length}, ${STATE_TXT[st]}, ${orderTxt(t)}, ammo ${Math.round(am * 100)}%, morale ${Math.round(t.mor)}%">`
    + `<span class="n"><b>${t.tag}</b><small>${t.dead ? 'KIA' : `${n}/${t.soldiers.length}`}</small></span>`
    + `<span class="s"><i class="st-${st}">${STATE_TXT[st]}</i>${w && !t.dead ? `<small class="wia">${w}W</small>` : ''}</span>`
    + `<span class="bars"><span class="ammo${am < .25 ? ' low' : ''}" title="Ammo"><i style="width:${Math.round(am * 100)}%"></i></span><span class="ammo mor${t.mor < 35 ? ' low' : ''}" title="Morale"><i style="width:${Math.round(t.dead ? 0 : t.mor)}%"></i></span></span></button>`;
}
let trayCache = '';
function renderTray() { const h = teams.map(cardHtml).join(''); if (h !== trayCache) { trayCache = h; $('teams').innerHTML = h; } }
function ui() {
  const clockTxt = phase === 'exec' ? ` 0:${String(Math.max(0, Math.ceil(TURN - simT))).padStart(2, '0')}` : '';
  $('turn').innerHTML = `Turn <b>${turn}</b> · ${phase === 'exec' ? 'Executing' + clockTxt : phase === 'over' ? 'Ended' : 'Planning'}`;
  $('contacts').textContent = `Contacts ${enemies.filter(e => e.spotted).length}/${enemies.length}`;
  renderTray();
  const can = phase === 'plan' && usable(sel);
  document.querySelectorAll('#pace button').forEach(b => { b.classList.toggle('on', !!sel && (b.dataset.p === 'suppress' ? sel.mode === 'suppress' : sel.mode === 'move' && b.dataset.p === (sel.path.length ? legPace(sel, sel.path[sel.path.length - 1]) : sel.pace))); b.disabled = !can; });
  $('clear').disabled = !can; $('go').disabled = phase !== 'plan';
  $('retreat').disabled = !can; $('retreat').classList.toggle('on', !!sel && !!sel.retreat); $('retreat').textContent = sel && sel.retreat ? 'CANCEL' : 'RETREAT';
  const fb = k => $('fire').querySelector(`[data-f=${k}]`);
  if (sel) {
    fb('roe').querySelector('span').textContent = ROE_TXT[sel.roe];
    fb('rate').querySelector('span').textContent = RATE_TXT[sel.rate];
    const curMv = sel.path.length ? legMv(sel, sel.path[sel.path.length - 1]) : sel.mv;
    fb('mv').querySelector('span').textContent = { move: 'Move', contact: 'Contact', assault: 'Assault' }[curMv];
    fb('smoke').querySelector('span').textContent = tool === 'smoke' ? 'Tap map' : sel.smokePlan ? 'Planned' : `${sel.smokes} left`;
    fb('roe').classList.toggle('on', sel.roe !== 'free'); fb('rate').classList.toggle('on', sel.rate !== 'sustained');
    fb('mv').classList.toggle('on', curMv !== 'move'); fb('smoke').classList.toggle('on', !!sel.smokePlan || tool === 'smoke');
  }
  $('fire').querySelectorAll('button').forEach(b => b.disabled = !can || (b.dataset.f === 'smoke' && sel.smokes <= 0 && !sel.smokePlan));
  $('go').textContent = phase === 'exec' ? 'EXECUTING…' : phase === 'over' ? 'GAME OVER' : 'END TURN';
  $('hint').textContent = phase === 'exec' ? 'Orders locked. Watch the fight.' :
    sectorPrev ? 'Drag to aim the sector, release to set. Release on the point to clear it.' :
    losPrev ? 'Drag to move the check. Release to close.' :
    sel && sel.retreat ? `${sel.name} will sprint to the rally point. Tap Cancel to stay.` :
    tool === 'smoke' && sel ? `Tap a spot within 40 m of ${sel.name} to throw smoke.` :
    !sel || sel.dead ? 'Select a squad.' :
    sel.broken ? `${sel.name} is broken and won't take orders until it rallies.` :
    sel.mode === 'suppress' ? (sel.supp ? `${sel.name} stays put and fires on the target area all turn.` : `Tap the map to set ${sel.name}'s target area.`) :
    sel.path.length ? `${sel.name}: ${orderTxt(sel)}. Covers ${Math.round(turnReach(sel))} m this turn. Drag from the route's end to add a leg.` : `Drag from ${sel.name} for a route. Hold it for a sector.`;
}
function selectEl(id, center) { const t = teams.find(t => t.id === id); if (!t) return; if (t !== sel) tool = null; sel = t; if (center && !sel.dead) { cam.x = sel.x; cam.y = sel.y; clampCam(); } ui(); }
$('teams').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) selectEl(b.dataset.t, true); });
$('pace').addEventListener('click', e => {
  const b = e.target.closest('[data-p]'); if (!b || phase !== 'plan' || !usable(sel)) return;
  sel.retreat = false;
  if (b.dataset.p === 'suppress') { sel.mode = 'suppress'; sel.path = []; }
  else { sel.mode = 'move'; sel.supp = null; sel.pace = b.dataset.p; const lg = sel.path.length ? sel.path[sel.path.length - 1].leg : null; for (const q of sel.path) if (q.leg === lg) q.pace = sel.pace; }
  ui();
});
$('fire').addEventListener('click', e => {
  const b = e.target.closest('[data-f]'); if (!b || phase !== 'plan' || !usable(sel)) return;
  const k = b.dataset.f, cyc = (arr, v) => arr[(arr.indexOf(v) + 1) % arr.length];
  if (k === 'roe') sel.roe = cyc(['free', 'ret', 'hold'], sel.roe);
  else if (k === 'rate') sel.rate = cyc(['sustained', 'rapid', 'aimed'], sel.rate);
  else if (k === 'mv') { const lg = sel.path.length ? sel.path[sel.path.length - 1].leg : null, cur = sel.path.length ? legMv(sel, sel.path[sel.path.length - 1]) : sel.mv; sel.mv = cyc(['move', 'contact', 'assault'], cur); for (const q of sel.path) if (q.leg === lg) q.mv = sel.mv; }
  else if (k === 'smoke') { if (sel.smokePlan || tool === 'smoke') { sel.smokePlan = null; tool = null; } else if (sel.smokes > 0) tool = 'smoke'; }
  ui();
});
$('retreat').addEventListener('click', () => {
  if (phase !== 'plan' || !usable(sel)) return;
  sel.retreat = !sel.retreat; sel.mode = 'move'; sel.supp = null;
  sel.path = sel.retreat ? (astar(sel, RALLY) || [RALLY]) : [];
  ui();
});
$('clear').addEventListener('click', () => { if (phase === 'plan' && usable(sel)) { sel.path = []; sel.supp = null; sel.retreat = false; ui(); } });
const beginExec = () => { for (const t of teams) { t.startSeen = new Set(enemies.filter(e => e.seen).map(e => e.id)); t.quiet = clock - t.lastIn > 5; } };
$('go').addEventListener('click', () => { if (phase === 'plan') { tool = null; beginExec(); phase = 'exec'; simT = 0; ui(); } });
$('helpBtn').addEventListener('click', () => { $('help').hidden = false; });
$('start').addEventListener('click', () => { $('help').hidden = true; });
$('restart').addEventListener('click', () => { reset(); $('help').hidden = true; $('end').hidden = true; toast('New game. Turn 1.'); });
$('again').addEventListener('click', () => { reset(); $('end').hidden = true; toast('New game. Turn 1.'); });
$('endLook').addEventListener('click', () => { $('end').hidden = true; });

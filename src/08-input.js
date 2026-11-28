// ---------- input ----------
const ptrs = new Map(); let mode = null, start = null, moved = false, pinch = null, routeTeam = null, warned = 0;
// the element whose marker is nearest the touch (within 34 px); a touch on the soldiers themselves also counts,
// but a drawn marker wins over another element's soldiers. Uses the decluttered marker layout the player sees.
function teamAt(sx, sy) { let best = null, bd = 34; for (const m of layoutMarkers()) { const d = Math.min(Math.hypot(sx - m.x, sy - m.y), Math.hypot(sx - m.ax, sy - (m.ay + 22)) + 16); if (d < bd) { bd = d; best = m.t; } } return best; }
// the spotted enemy whose marker (or soldiers) is nearest the touch, within 30 px
function enemyAt(sx, sy) { let best = null, bd = 30; for (const e of enemies) { if (e.dead || !e.spotted) continue; const m = enemyMark(e), d = Math.min(Math.hypot(sx - m.x, sy - m.y), Math.hypot(sx - m.ax, sy - m.ay) + 6); if (d < bd) { bd = d; best = e; } } return best; }
function addPoint(t, wx, wy, drag) {
  // a route that ends on a building means "enter it"; while dragging, points over buildings are skipped (see up())
  if (cell(wx, wy) === 2) { if (!drag) enterPoint(t, buildingAt(wx, wy)); return; }
  const last = t.path.length ? t.path[t.path.length - 1] : t; let p = { x: wx, y: wy };
  if (cell(p.x, p.y) === 4) { if (drag) return; p = snapOpen(p); if (!p) return; }
  if (Math.hypot(p.x - last.x, p.y - last.y) < 8) return;
  routeAdd(t, p);
}
const stampOf = t => { const L = legFields(t); return q => ({ x: q.x, y: q.y, ...L, leg: t.legId || 0 }); };
// append a leg from the route's end (or the element) to p, around obstacles. A garrison, or a route that went into a
// building, steps out of that building's door first.
function routeAdd(t, p) {
  if (t.order === 'hold') Object.assign(t, legOf('advance')); // a holding squad given a route advances
  const stamp = stampOf(t);
  if (!t.path.length && garrisoned(t)) t.path.push(stamp(doorOf(t.garrison)));
  let last = t.path.length ? t.path[t.path.length - 1] : t;
  if (last.enter != null) { last = doorOf(last.enter); t.path.push(stamp(last)); }
  if (!blocked(last, p)) { t.path.push(stamp(p)); return true; }
  const r = astar(last, p);
  if (r) { t.path.push(...r.map(stamp)); return true; }
  if (Date.now() - warned > 1500) { toast('No way through there. Try another route.'); warned = Date.now(); }
  return false;
}
// Who holds, or is already ordered into, building bi (besides t): friendly squads and known enemies.
const claims = (bi, t) => [...teams, ...enemies.filter(e => e.spotted)].filter(o => o !== t && !o.dead && (o.garrison === bi || (o.side === 'blue' && o.path.length && o.path[o.path.length - 1].enter === bi)));
// route t into building bi: to its door, then inside. Refused when the building is full (one squad per building).
function enterPoint(t, bi) {
  if (bi < 0) return false;
  const last = t.path.length ? t.path[t.path.length - 1] : t;
  if (last.enter === bi || (!t.path.length && t.garrison === bi)) return false;
  const c = claims(bi, t);
  if (c.length >= BUILDING_CAP) { toast(c[0].side === 'blue' ? `Room for one squad: ${c[0].name} has that building.` : 'The enemy holds that building.'); return false; }
  if (!routeAdd(t, doorOf(bi))) return false;
  t.path.push({ ...stampOf(t)(bCentre(bi)), enter: bi });
  return true;
}
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (details || supOpen) { details = false; supOpen = false; ui(); }
  if (ptrs.size === 1) {
    start = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y }; moved = false; clearTimeout(holdTimer);
    const t = phase === 'plan' && !tool && !supTool ? teamAt(e.clientX, e.clientY) : null; let dest = null;
    if (!t && phase === 'plan' && !tool && usable(sel) && sel.path.length) { const end = sel.path[sel.path.length - 1], [ex, ey] = toS(end.x, end.y); if (Math.hypot(e.clientX - ex, e.clientY - ey) < 28) dest = sel; }
    if (t) { if (t !== sel) tool = null; sel = t; ui(); mode = usable(t) ? 'route' : 'pan'; routeTeam = t; }
    else if (dest) { mode = 'extend'; routeTeam = dest; }
    else mode = 'pan';
    if (!t && !dest && phase === 'plan' && !tool && !supTool) holdTimer = setTimeout(() => {
      if (moved || ptrs.size !== 1) return;
      mode = 'los'; const [wx, wy] = toW(start.x, start.y); losPrev = { x: wx, y: wy };
      try { navigator.vibrate && navigator.vibrate(12); } catch (_) {}
      ui();
    }, 380);
    const holder = t && usable(t) ? t : dest;
    if (holder) holdTimer = setTimeout(() => {
      if (moved || ptrs.size !== 1) return;
      mode = 'sector'; routeTeam = holder; sectorPrev = { a: holder.sector ? holder.sector.a : holder.h, w: Math.PI / 2, clear: false };
      try { navigator.vibrate && navigator.vibrate(12); } catch (_) {}
      ui();
    }, 380);
  } else if (ptrs.size === 2) {
    clearTimeout(holdTimer); sectorPrev = null; losPrev = null;
    const [a, b] = [...ptrs.values()], mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: cam.s, w: toW(...mid) }; mode = 'pinch';
  }
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (mode === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    cam.s = pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d; clampCam();
    cam.x = pinch.w[0] - (mid[0] - W / 2) / cam.s; cam.y = pinch.w[1] - (mid[1] - H / 2) / cam.s; clampCam(); return;
  }
  if (!start) return;
  if (mode === 'los' && losPrev) { const [wx, wy] = toW(e.clientX, e.clientY); losPrev = { x: Math.max(1, Math.min(M - 1, wx)), y: Math.max(1, Math.min(M - 1, wy)) }; return; }
  if (mode === 'sector' && sectorPrev) {
    const an = anchorOf(routeTeam), [ax, ay] = toS(an.x, an.y), d = Math.hypot(e.clientX - ax, e.clientY - ay);
    sectorPrev.clear = d < 22; if (!sectorPrev.clear) sectorPrev.a = Math.atan2(e.clientY - ay, e.clientX - ax);
    return;
  }
  const dx = e.clientX - start.x, dy = e.clientY - start.y;
  if (!moved && Math.hypot(dx, dy) > 8) { moved = true; clearTimeout(holdTimer); if (mode === 'route') { routeTeam.path = []; routeTeam.legId = 0; stopSupp(routeTeam); routeTeam.retreat = false; lastGesture = 'drag'; routeDrag = true; } else if (mode === 'extend') { routeTeam.legId = (routeTeam.legId || 0) + 1; lastGesture = 'drag'; routeDrag = true; } }
  if (!moved) return;
  if (mode === 'pan') { cam.x = start.cx - dx / cam.s; cam.y = start.cy - dy / cam.s; clampCam(); }
  else if (mode === 'route' || mode === 'extend') { addPoint(routeTeam, ...toW(e.clientX, e.clientY), true); ui(); }
});
const up = e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); clearTimeout(holdTimer);
  if (mode === 'los') { losPrev = null; mode = ptrs.size ? 'none' : null; ui(); return; }
  if (mode === 'sector' && sectorPrev) {
    if (sectorPrev.clear) { routeTeam.sector = null; toast(`${routeTeam.name}: all-round security`); }
    else {
      const was = hasGuns(routeTeam) && !routeTeam.path.length && angOff(sectorPrev.a, gunArc(routeTeam).a) > 0.17;
      routeTeam.sector = { a: sectorPrev.a, w: Math.PI / 2 };
      if (was) { relayGuns(routeTeam, sectorPrev.a); toast(`${routeTeam.name} re-lays its guns: ${MG.setup} s to set up.`); }
    }
    sectorPrev = null; mode = ptrs.size ? 'none' : null; ui(); return;
  }
  if (routeDrag && (mode === 'route' || mode === 'extend')) {
    const [wx, wy] = toW(e.clientX, e.clientY); if (cell(wx, wy) === 2) enterPoint(routeTeam, buildingAt(wx, wy)); // drag ends on a building: enter it
    routeDrag = false; ui(); revealRouteEnd(routeTeam);
  }
  if (mode === 'pan' && !moved && phase === 'plan' && supTool) { supportTap(e.clientX, e.clientY); ui(); }
  else if (mode === 'pan' && !moved && phase === 'plan' && usable(sel)) {
    const [wx, wy] = toW(e.clientX, e.clientY), foe = tool ? null : enemyAt(e.clientX, e.clientY);
    if (foe) { suppressEnemy(sel, foe); ui(); }
    else if (wx >= 0 && wy >= 0 && wx <= M && wy <= M) {
      if (tool === 'smoke') { if (Math.hypot(wx - sel.x, wy - sel.y) > 40) toast('Too far to throw. Pick a spot within 40 m.'); else { sel.smokePlan = { x: wx, y: wy }; tool = null; } }
      else {
        if (sel.mode === 'suppress') { stopSupp(sel); sel.path = []; }
        if (lastGesture !== 'tap' || lastTapTeam !== sel || !sel.path.length) sel.legId = sel.path.length ? (sel.legId || 0) + 1 : 0;
        lastGesture = 'tap'; lastTapTeam = sel; addPoint(sel, wx, wy);
        if (sel.path.length) revealRouteEnd(sel);
      }
      ui();
    }
  }
  routeDrag = false; mode = ptrs.size ? 'none' : null;
};
// after a route is drawn the tray grows (order bar): pan the map so the route's end stays clear of it
function revealRouteEnd(t) {
  if (!t || !t.path.length) return;
  const end = t.path[t.path.length - 1], [, ey] = toS(end.x, end.y), lim = H - $('tray').offsetHeight - 8 - 48;
  if (ey > lim) { cam.y += (ey - lim) / cam.s; clampCam(); }
}
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); const w = toW(e.clientX, e.clientY); cam.s *= Math.exp(-e.deltaY * 0.0015); clampCam(); cam.x = w[0] - (e.clientX - W / 2) / cam.s; cam.y = w[1] - (e.clientY - H / 2) / cam.s; clampCam(); }, { passive: false });
window.addEventListener('keydown', e => { if (e.key === 'Enter' && $('help').hidden && phase === 'plan') { beginExec(); phase = 'exec'; simT = 0; ui(); } });

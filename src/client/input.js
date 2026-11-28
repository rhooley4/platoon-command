// Input: pointer, touch and gesture handling on the map. Planning gestures call the sim's planning helpers.
import { M, cell, buildingAt, usable, addPoint, enterPoint, suppressEnemy, setSector, planSmoke, clearRoute, stopSupp } from '../sim/index.js';
import { app, V, cam, E, $ } from './app.js';
import { cv, toS, toW, clampCam, layoutMarkers, enemyMark, anchorOf } from './render.js';
import { ui, toast, supportTap } from './ui.js';

const ptrs = new Map(); let mode = null, start = null, moved = false, pinch = null, warned = 0;
// show a planning helper's refusal (a string) as a toast; "no way through" at most every 1.5 s while dragging
export function plan(r) {
  if (typeof r === 'string') { const noWay = r.startsWith('No way'); if (!noWay || Date.now() - warned > 1500) { toast(r); if (noWay) warned = Date.now(); } }
  return r;
}
// the element whose marker is nearest the touch (within 34 px); a touch on the soldiers themselves also counts,
// but a drawn marker wins over another element's soldiers. Uses the decluttered marker layout the player sees.
export function teamAt(sx, sy) { let best = null, bd = 34; for (const m of layoutMarkers()) { const d = Math.min(Math.hypot(sx - m.x, sy - m.y), Math.hypot(sx - m.ax, sy - (m.ay + 22)) + 16); if (d < bd) { bd = d; best = m.t; } } return best; }
// the spotted enemy whose marker (or soldiers) is nearest the touch, within 30 px
export function enemyAt(sx, sy) { let best = null, bd = 30; for (const e of E()) { if (e.dead || !e.spotted) continue; const m = enemyMark(e), d = Math.min(Math.hypot(sx - m.x, sy - m.y), Math.hypot(sx - m.ax, sy - m.ay) + 6); if (d < bd) { bd = d; best = e; } } return best; }
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (app.details || app.supOpen) { app.details = false; app.supOpen = false; ui(); }
  if (ptrs.size === 1) {
    start = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y }; moved = false; clearTimeout(app.holdTimer);
    const t = app.S.phase === 'plan' && !app.tool && !app.supTool ? teamAt(e.clientX, e.clientY) : null; let dest = null;
    if (!t && app.S.phase === 'plan' && !app.tool && usable(app.sel) && app.sel.path.length) { const end = app.sel.path[app.sel.path.length - 1], [ex, ey] = toS(end.x, end.y); if (Math.hypot(e.clientX - ex, e.clientY - ey) < 28) dest = app.sel; }
    if (t) { if (t !== app.sel) app.tool = null; app.sel = t; ui(); mode = usable(t) ? 'route' : 'pan'; app.routeTeam = t; }
    else if (dest) { mode = 'extend'; app.routeTeam = dest; }
    else mode = 'pan';
    if (!t && !dest && app.S.phase === 'plan' && !app.tool && !app.supTool) app.holdTimer = setTimeout(() => {
      if (moved || ptrs.size !== 1) return;
      mode = 'los'; const [wx, wy] = toW(start.x, start.y); app.losPrev = { x: wx, y: wy };
      try { navigator.vibrate && navigator.vibrate(12); } catch (_) {}
      ui();
    }, 380);
    const holder = t && usable(t) ? t : dest;
    if (holder) app.holdTimer = setTimeout(() => {
      if (moved || ptrs.size !== 1) return;
      mode = 'sector'; app.routeTeam = holder; app.sectorPrev = { a: holder.sector ? holder.sector.a : holder.h, w: Math.PI / 2, clear: false };
      try { navigator.vibrate && navigator.vibrate(12); } catch (_) {}
      ui();
    }, 380);
  } else if (ptrs.size === 2) {
    clearTimeout(app.holdTimer); app.sectorPrev = null; app.losPrev = null;
    const [a, b] = [...ptrs.values()], mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: cam.s, w: toW(...mid) }; mode = 'pinch';
  }
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (mode === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    cam.s = pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d; clampCam();
    cam.x = pinch.w[0] - (mid[0] - V.W / 2) / cam.s; cam.y = pinch.w[1] - (mid[1] - V.H / 2) / cam.s; clampCam(); return;
  }
  if (!start) return;
  if (mode === 'los' && app.losPrev) { const [wx, wy] = toW(e.clientX, e.clientY); app.losPrev = { x: Math.max(1, Math.min(M - 1, wx)), y: Math.max(1, Math.min(M - 1, wy)) }; return; }
  if (mode === 'sector' && app.sectorPrev) {
    const an = anchorOf(app.routeTeam), [ax, ay] = toS(an.x, an.y), d = Math.hypot(e.clientX - ax, e.clientY - ay);
    app.sectorPrev.clear = d < 22; if (!app.sectorPrev.clear) app.sectorPrev.a = Math.atan2(e.clientY - ay, e.clientX - ax);
    return;
  }
  const dx = e.clientX - start.x, dy = e.clientY - start.y;
  if (!moved && Math.hypot(dx, dy) > 8) { moved = true; clearTimeout(app.holdTimer); if (mode === 'route') { clearRoute(app.routeTeam); app.legIds[app.routeTeam.id] = 0; app.lastGesture = 'drag'; app.routeDrag = true; } else if (mode === 'extend') { app.legIds[app.routeTeam.id] = (app.legIds[app.routeTeam.id] || 0) + 1; app.lastGesture = 'drag'; app.routeDrag = true; } }
  if (!moved) return;
  if (mode === 'pan') { cam.x = start.cx - dx / cam.s; cam.y = start.cy - dy / cam.s; clampCam(); }
  else if (mode === 'route' || mode === 'extend') { plan(addPoint(app.S, app.routeTeam, ...toW(e.clientX, e.clientY), { drag: true, leg: app.legIds[app.routeTeam.id] })); ui(); }
});
const up = e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); clearTimeout(app.holdTimer);
  if (mode === 'los') { app.losPrev = null; mode = ptrs.size ? 'none' : null; ui(); return; }
  if (mode === 'sector' && app.sectorPrev) {
    plan(setSector(app.S, app.routeTeam, app.sectorPrev.clear ? null : app.sectorPrev.a));
    app.sectorPrev = null; mode = ptrs.size ? 'none' : null; ui(); return;
  }
  if (app.routeDrag && (mode === 'route' || mode === 'extend')) {
    const [wx, wy] = toW(e.clientX, e.clientY); if (cell(wx, wy) === 2) plan(enterPoint(app.S, app.routeTeam, buildingAt(wx, wy), app.legIds[app.routeTeam.id])); // drag ends on a building: enter it
    app.routeDrag = false; ui(); revealRouteEnd(app.routeTeam);
  }
  if (mode === 'pan' && !moved && app.S.phase === 'plan' && app.supTool) { supportTap(e.clientX, e.clientY, teamAt); ui(); }
  else if (mode === 'pan' && !moved && app.S.phase === 'plan' && usable(app.sel)) {
    const [wx, wy] = toW(e.clientX, e.clientY), foe = app.tool ? null : enemyAt(e.clientX, e.clientY);
    if (foe) { const r = suppressEnemy(app.S, app.sel, foe); if (r.msg) toast(r.msg); ui(); }
    else if (wx >= 0 && wy >= 0 && wx <= M && wy <= M) {
      if (app.tool === 'smoke') { if (plan(planSmoke(app.sel, { x: wx, y: wy })) === true) app.tool = null; }
      else {
        if (app.sel.mode === 'suppress') { stopSupp(app.sel); app.sel.path = []; }
        if (app.lastGesture !== 'tap' || app.lastTapTeam !== app.sel || !app.sel.path.length) app.legIds[app.sel.id] = app.sel.path.length ? (app.legIds[app.sel.id] || 0) + 1 : 0;
        app.lastGesture = 'tap'; app.lastTapTeam = app.sel; plan(addPoint(app.S, app.sel, wx, wy, { leg: app.legIds[app.sel.id] }));
        if (app.sel.path.length) revealRouteEnd(app.sel);
      }
      ui();
    }
  }
  app.routeDrag = false; mode = ptrs.size ? 'none' : null;
};
// after a route is drawn the tray grows (order bar): pan the map so the route's end stays clear of it
export function revealRouteEnd(t) {
  if (!t || !t.path.length) return;
  const end = t.path[t.path.length - 1], [, ey] = toS(end.x, end.y), lim = V.H - $('tray').offsetHeight - 8 - 48;
  if (ey > lim) { cam.y += (ey - lim) / cam.s; clampCam(); }
}
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); const w = toW(e.clientX, e.clientY); cam.s *= Math.exp(-e.deltaY * 0.0015); clampCam(); cam.x = w[0] - (e.clientX - V.W / 2) / cam.s; cam.y = w[1] - (e.clientY - V.H / 2) / cam.s; clampCam(); }, { passive: false });

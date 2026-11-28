// ---------- camera & drawing ----------
const toS = (x, y) => [(x - cam.x) * cam.s + W / 2, (y - cam.y) * cam.s + H / 2];
const toW = (sx, sy) => [(sx - W / 2) / cam.s + cam.x, (sy - H / 2) / cam.s + cam.y];
const clampCam = () => { cam.s = Math.max(minS, Math.min(8, cam.s)); cam.x = Math.max(-100, Math.min(M + 100, cam.x)); cam.y = Math.max(-100, Math.min(M + 200, cam.y)); };
const routeLen = t => { let L = 0, px = t.x, py = t.y; for (const p of t.path) { L += Math.hypot(p.x - px, p.y - py); px = p.x; py = p.y; } return L; };

// per-leg pace and movement mode: each route point carries the settings of the leg that leads to it
const legPace = (t, p) => p.pace || t.pace, legMv = (t, p) => p.mv || t.mv;
function turnReach(t) { // metres covered in the time left this turn, honouring each leg's pace
  let time = phase === 'exec' ? Math.max(0, TURN - simT) : TURN, m = 0, px = t.x, py = t.y;
  for (const p of t.path) { const L = Math.hypot(p.x - px, p.y - py), v = t.retreat ? SPEED.rush : SPEED[legPace(t, p)]; if (L / v <= time) { time -= L / v; m += L; } else { m += time * v; break; } px = p.x; py = p.y; }
  return m;
}
const legOrder = (t, p) => p.order || (t.order === 'hold' ? 'advance' : t.order) || 'advance';
const legKey = (t, p) => `${legOrder(t, p)}|${legPace(t, p)}|${legMv(t, p)}|${p.roe || t.roe}|${p.rate || t.rate}`;
// a leg is "custom" when the expert sheet changed a setting away from its order's preset
function legsOf(t) {
  const out = [];
  for (const p of t.path) {
    const k = legKey(t, p), o = legOrder(t, p), O = ORDERS[o];
    if (!out.length || out[out.length - 1].k !== k || out[out.length - 1].leg !== p.leg) out.push({ k, leg: p.leg, order: o, name: O.name, pace: legPace(t, p), mv: legMv(t, p), roe: p.roe || t.roe, rate: p.rate || t.rate, custom: LEG_KEYS.some(q => (p[q] || t[q]) !== O[q]), first: p });
  }
  return out;
}
const legName = g => g.name + (g.custom ? '*' : '');
function drawRoute(t, on) {
  if (!t.path.length || t.dead) return;
  const pts = [[t.x, t.y], ...t.path.map(p => [p.x, p.y])].map(([x, y]) => toS(x, y));
  const col = t.broken || t.retreat ? '#ff8a7e' : on ? '#e8c547' : '#3d7be0';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = col; ctx.globalAlpha = .7; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
  ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
  let time = phase === 'exec' ? Math.max(0, TURN - simT) : TURN, end = null;
  for (let i = 1; i < pts.length && time > 0; i++) {
    const p = t.path[i - 1], pace = t.retreat ? 'rush' : legPace(t, p), v = SPEED[pace];
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], Lw = Math.hypot(p.x - (i > 1 ? t.path[i - 2].x : t.x), p.y - (i > 1 ? t.path[i - 2].y : t.y));
    let fx = bx, fy = by;
    if (Lw / v <= time) time -= Lw / v; else { const f = time * v / Lw; fx = ax + (bx - ax) * f; fy = ay + (by - ay) * f; time = 0; }
    ctx.lineWidth = pace === 'rush' ? (on ? 5 : 4) : pace === 'careful' ? (on ? 3 : 2.5) : (on ? 4 : 3);
    ctx.setLineDash(pace === 'careful' ? [2, 5] : []);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(fx, fy); ctx.stroke(); ctx.setLineDash([]);
    end = time === 0 ? [fx, fy] : null;
  }
  if (end) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(...end, 5, 0, 7); ctx.fill(); }
  const [lx, ly] = pts[pts.length - 1]; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(lx, ly, on ? 10 : 7, 0, 7); ctx.stroke();
  if (!t.broken && !t.retreat) {
    const legs = legsOf(t);
    if (legs.length > 1 || (on && phase === 'plan')) for (const g of legs) {
      const pts2 = t.path.filter(q => q.leg === g.leg && legKey(t, q) === g.k), i0 = t.path.indexOf(pts2[0]), seq = [i0 ? t.path[i0 - 1] : t, ...pts2];
      let tot = 0; for (let j = 1; j < seq.length; j++) tot += dist(seq[j - 1], seq[j]);
      let acc = 0, mp = seq[0]; for (let j = 1; j < seq.length; j++) { const d = dist(seq[j - 1], seq[j]); if (acc + d >= tot * 0.6) { const f = (tot * 0.6 - acc) / (d || 1); mp = { x: seq[j - 1].x + (seq[j].x - seq[j - 1].x) * f, y: seq[j - 1].y + (seq[j].y - seq[j - 1].y) * f }; break; } acc += d; }
      const [mx, my] = toS(mp.x, mp.y);
      label(legName(g).toUpperCase(), mx + 6, my - 8, col, 13);
    }
  }
  const e = t.path[t.path.length - 1];
  if (e.enter != null && !t.retreat) label('ENTER', lx, ly - (on ? 16 : 13), col, 12);
  else if (phase === 'plan' && !t.retreat) shield(lx + 16, ly - 14, coverRating(e));
}
function drawSupp(t, on) {
  if (t.mode !== 'suppress' || !t.supp || t.dead) return;
  const [x, y] = toS(t.supp.x, t.supp.y), [ax, ay] = toS(t.x, t.y), r = Math.max(12, 35 * cam.s);
  ctx.strokeStyle = on ? '#f0923a' : 'rgba(240,146,58,.6)'; ctx.lineWidth = 2;
  ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - r - 6, y); ctx.lineTo(x - r + 8, y); ctx.moveTo(x + r - 8, y); ctx.lineTo(x + r + 6, y); ctx.moveTo(x, y - r - 6); ctx.lineTo(x, y - r + 8); ctx.moveTo(x, y + r - 8); ctx.lineTo(x, y + r + 6); ctx.stroke();
}
const RING = { M4: [232,197,71], M249: [240,146,58], M240: [255,128,96] };
const COV_COL = { heavy: '#7cc576', light: '#e8c547', none: '#ff6a5a' };
function nearestThreat(p) { let b = null, bd = 1e9; for (const e of enemies) { if (e.dead || !e.spotted) continue; const d = dist(p, e); if (d < bd) { bd = d; b = e; } } return b; }
function coverRating(p) { const e = nearestThreat(p); if (e) return coverFrom(p, e); const c = coverAt(p.x, p.y); return c === 'woods' ? 'light' : c === 'building' ? 'near' : null; }
function shield(x, y, r) {
  if (!r) return;
  ctx.beginPath(); ctx.moveTo(x - 6, y - 7); ctx.lineTo(x + 6, y - 7); ctx.lineTo(x + 6, y - 1); ctx.quadraticCurveTo(x + 6, y + 5, x, y + 8); ctx.quadraticCurveTo(x - 6, y + 5, x - 6, y - 1); ctx.closePath();
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(15,18,14,.9)';
  if (r === 'near') { ctx.fillStyle = 'rgba(200,200,190,.9)'; ctx.fill(); ctx.stroke(); return; }
  if (r === 'none') { ctx.fillStyle = 'rgba(15,18,14,.6)'; ctx.fill(); ctx.strokeStyle = COV_COL.none; ctx.lineWidth = 2; ctx.stroke(); ctx.beginPath(); ctx.moveTo(x - 4, y + 4); ctx.lineTo(x + 4, y - 5); ctx.stroke(); return; }
  ctx.fillStyle = COV_COL[r]; ctx.fill(); ctx.stroke();
  if (r === 'heavy') { ctx.fillStyle = 'rgba(15,18,14,.75)'; ctx.fillRect(x - 3, y - 4, 6, 2); ctx.fillRect(x - 3, y, 6, 2); }
}
function stressBar(x, y, sup) {
  const w = 32; ctx.fillStyle = 'rgba(15,18,14,.85)'; ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 6);
  ctx.fillStyle = sup > 75 ? '#d8473a' : sup > 40 ? '#f0923a' : sup > 20 ? '#e8c547' : '#7cc576'; ctx.fillRect(x - w / 2, y, Math.max(2, w * sup / 100), 4);
}
let losPrev = null;
function drawLos() {
  const p = losPrev, poly = visPoly(p);
  ctx.beginPath(); for (let i = 0; i < poly.length; i += 2) { const [x, y] = toS(poly[i], poly[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath();
  ctx.fillStyle = 'rgba(255,244,200,.22)'; ctx.fill(); ctx.strokeStyle = 'rgba(232,197,71,.9)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
  const [px, py] = toS(p.x, p.y); let n = 0;
  for (const e of enemies) {
    if (e.dead || !e.spotted) continue;
    const ok = dist(p, e) <= RANGE && los(p, e, coverAt(e.x, e.y) === 'woods' ? 10 : 14), [ex, ey] = toS(e.x, e.y);
    if (ok) n++;
    ctx.strokeStyle = ok ? '#ff6a5a' : 'rgba(200,200,190,.6)'; ctx.lineWidth = ok ? 2 : 1.5; ctx.setLineDash(ok ? [] : [3, 5]);
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.strokeStyle = '#e8c547'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, 9, 0, 7); ctx.moveTo(px - 15, py); ctx.lineTo(px + 15, py); ctx.moveTo(px, py - 15); ctx.lineTo(px, py + 15); ctx.stroke();
  label('LINE OF SIGHT', px, py - 22, '#e8c547', 13);
  const known = enemies.filter(e => !e.dead && e.spotted).length;
  if (known) label(n ? `${n} known enem${n > 1 ? 'ies' : 'y'} can see here` : 'Hidden from known enemies', px, py + 32, n ? '#ff8a7e' : '#9fd49a', 13);
  shield(px + 20, py - 10, coverRating(p));
}
// screen position of a spotted enemy's marker (diamond above its soldiers); enemyAt() hit-tests these
const enemyMark = e => { const [x, y] = toS(e.x, e.y - 3 / Math.max(cam.s, .5)); return { x, y: y - 22, ax: x, ay: y }; };
const anchorOf = t => t.path.length ? t.path[t.path.length - 1] : t;
function drawSector(t, on, sec) {
  sec = sec || t.sector; const an = anchorOf(t), [x, y] = toS(an.x, an.y), r = Math.max(...alive(t).map(s => WPN[s.w].r)) * cam.s, { a, w } = sec;
  ctx.fillStyle = on ? 'rgba(232,197,71,.10)' : 'rgba(61,123,224,.07)'; ctx.strokeStyle = on ? 'rgba(232,197,71,.9)' : 'rgba(61,123,224,.6)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, a - w / 2, a + w / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
}
// the weapons squad's machine-gun arc when it has no sector of fire: 90 degrees around the way it last moved
function drawGunArc(t, on) {
  const [x, y] = toS(t.x, t.y), r = Math.min(WPN.M240.r, RANGE) * cam.s, { a, w } = gunArc(t);
  ctx.fillStyle = on ? 'rgba(255,128,96,.10)' : 'rgba(255,128,96,.05)'; ctx.strokeStyle = on ? 'rgba(255,128,96,.85)' : 'rgba(255,128,96,.45)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, a - w / 2, a + w / 2); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
}
// Garrisons: the building outlined in its side's colour with a house badge on its corner. Enemy garrisons only once spotted.
function drawGarrisons() {
  for (const el of [...teams, ...enemies]) {
    if (!garrisoned(el) || el.dead || (el.side === 'red' && !el.spotted)) continue;
    const [bx, by, bw, bh] = buildings[el.garrison], [x, y] = toS(bx, by), col = el.side === 'blue' ? '#3d7be0' : '#d8473a';
    ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.strokeRect(x, y, bw * cam.s, bh * cam.s);
    ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); // house badge
    ctx.moveTo(x - 8, y + 2); ctx.lineTo(x, y - 7); ctx.lineTo(x + 8, y + 2); ctx.lineTo(x + 8, y + 9); ctx.lineTo(x - 8, y + 9); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}
// While a squad is selected in planning: each building's capacity (squads in or ordered in / room), green with room, red full.
function drawCapacity() {
  for (let i = 0; i < buildings.length; i++) {
    const [bx, by, bw] = buildings[i], [x, y] = toS(bx + bw, by);
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
    const n = claims(i, null).length; label(`${n}/${BUILDING_CAP}`, x - 2, y + 4, n >= BUILDING_CAP ? '#ff8a7e' : '#9fd49a', 12);
  }
}
// Objectives: a 50 m ring and a flag, coloured by who holds it (blue, red, or grey for nobody)
function drawObjectives() {
  for (const o of OBJECTIVES) {
    const h = objHolder(o), col = h === 'blue' ? '#6fa0ff' : h === 'red' ? '#ff6a5a' : '#dcd6c0', [x, y] = toS(o.x, o.y), r = OBJ_R * cam.s;
    ctx.strokeStyle = col; ctx.globalAlpha = 0.8; ctx.lineWidth = 2; ctx.setLineDash([10, 6]); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y + 8); ctx.lineTo(x, y - 14); ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y - 14); ctx.lineTo(x + 12, y - 10); ctx.lineTo(x, y - 6); ctx.closePath(); ctx.fill();
    label(`${o.id} ${o.name.toUpperCase()}`, x, y + 22, col, 12);
  }
}
// Support: planned strikes (crosshair, spread ring, name and ETA), squads awaiting resupply or casevac, an active Raven
// pass (its area), and the Apache on its gun run.
function drawSupport() {
  const now = performance.now();
  for (const m of missions) {
    const S = SUPPORT[m.key], [x, y] = toS(m.x, m.y), col = '#ffd36b';
    if (m.key === 'raven' && m.done) {
      const r = S.reveal * cam.s, a = now / 900;
      ctx.fillStyle = 'rgba(140,200,255,.06)'; ctx.strokeStyle = 'rgba(140,200,255,.8)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 6]); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      const dx = x + Math.cos(a) * r * 0.6, dy = y + Math.sin(a) * r * 0.6; ctx.strokeStyle = '#cfe6ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(dx - 9, dy); ctx.lineTo(dx + 9, dy); ctx.moveTo(dx, dy - 3); ctx.lineTo(dx, dy + 6); ctx.stroke();
      label('RAVEN', x, y - r - 6 > 70 ? y - r - 6 : y, '#cfe6ff', 12); continue;
    }
    if (m.key === 'apache' && m.done) {
      const f = Math.max(0, Math.min(1, (clock - m.runT) / ((S.bursts - 1) * S.gap))), [ax, ay] = toS(m.x, m.y), [bx, by] = toS(m.x2, m.y2), hx = ax + (bx - ax) * f, hy = ay + (by - ay) * f;
      ctx.fillStyle = '#2b2f2a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(hx, hy, 7, 4, Math.atan2(by - ay, bx - ax), 0, 7); ctx.fill(); ctx.stroke();
      const ra = now / 40; ctx.beginPath(); ctx.moveTo(hx - Math.cos(ra) * 13, hy - Math.sin(ra) * 13); ctx.lineTo(hx + Math.cos(ra) * 13, hy + Math.sin(ra) * 13); ctx.stroke();
      label('AH-64', hx, hy - 14, '#f2f2f2', 12); continue;
    }
    if (m.done) continue;
    if (m.team) { if (!m.team.dead) { const [tx, ty] = toS(m.team.x, m.team.y); label(`${S.name.toUpperCase()} · ${etaTxt(m)}`, tx, ty + 50, col, 12); } continue; }
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    if (S.target === 'line') {
      const [bx, by] = toS(m.x2, m.y2), a = Math.atan2(by - y, bx - x);
      ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - 12 * Math.cos(a - 0.4), by - 12 * Math.sin(a - 0.4)); ctx.moveTo(bx, by); ctx.lineTo(bx - 12 * Math.cos(a + 0.4), by - 12 * Math.sin(a + 0.4)); ctx.stroke();
      label(`AH-64 · ${etaTxt(m)}`, (x + bx) / 2, (y + by) / 2 - 10, col, 12); continue;
    }
    const r = Math.max(14, ((S.radius || 0) + (S.scatter || 0) + (S.reveal || 0)) * cam.s);
    ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9); ctx.stroke();
    label(`${S.name.toUpperCase()} · ${etaTxt(m)}`, x, y - Math.min(r, 60) - 8, col, 12);
  }
  if (supLine) { const [x, y] = toS(supLine.x, supLine.y); ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.stroke(); label('RUN START', x, y - 14, '#ffd36b', 12); }
}
function drawRanges(t) {
  const [x, y] = toS(t.x, t.y), types = [...new Set(alive(t).map(s => s.w))].sort((p, q) => WPN[q].r - WPN[p].r);
  for (const w of types) {
    const r = WPN[w].r * cam.s, [cr, cg, cb] = RING[w] || [220, 220, 220];
    ctx.strokeStyle = `rgba(${cr},${cg},${cb},.9)`; ctx.lineWidth = 1.5; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    const bottom = H - document.querySelector('.tray').offsetHeight - 24;
    const degs = []; for (let k = 0; k <= 180; k += 5) degs.push(-90 + k, -90 - k);
    for (const deg of degs) {
      const a = deg * Math.PI / 180, lx = x + Math.cos(a) * r, ly = y + Math.sin(a) * r;
      if (lx > 8 && lx < W - 8 && ly > 120 && ly < bottom) { const txt = `${w} · ${WPN[w].r} m`; ctx.font = '700 13px "Barlow Condensed", sans-serif'; const hw = ctx.measureText(txt).width / 2 + 6; label(txt, Math.max(hw, Math.min(W - hw, lx)), ly + 4, `rgb(${cr},${cg},${cb})`, 13); break; }
    }
  }
}
function symbol(x, y, w, h, fill, stroke, diamond) {
  ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.fillStyle = fill; ctx.beginPath();
  if (diamond) { ctx.moveTo(x, y - h); ctx.lineTo(x + h, y); ctx.lineTo(x, y + h); ctx.lineTo(x - h, y); ctx.closePath(); }
  else ctx.rect(x - w / 2, y - h / 2, w, h);
  if (fill) ctx.fill(); ctx.stroke();
  const k = diamond ? h / 2 : 1; ctx.beginPath();
  if (diamond) { ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k); ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k); }
  else { ctx.moveTo(x - w / 2, y - h / 2); ctx.lineTo(x + w / 2, y + h / 2); ctx.moveTo(x + w / 2, y - h / 2); ctx.lineTo(x - w / 2, y + h / 2); }
  ctx.stroke();
}
function label(text, x, y, col, size) { ctx.font = `700 ${size || 13}px "Barlow Condensed", sans-serif`; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(15,18,14,.85)'; ctx.strokeText(text, x, y); ctx.fillStyle = col; ctx.fillText(text, x, y); }
const ST_COL = { supp: '#f0923a', pin: '#ff8a7e', broken: '#ff8a7e', retreat: '#e8c547' };
function soldierDot(s, side) {
  const [x, y] = toS(s.x, s.y), r = Math.max(1.6, Math.min(3.6, cam.s * 1.2));
  ctx.fillStyle = side === 'blue' ? '#1d4fa8' : '#b3261e'; ctx.strokeStyle = s.st === 'w' ? '#ff5a4a' : '#fff'; ctx.lineWidth = s.st === 'w' ? 2 : 1;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
}
function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#1b1f1a'; ctx.fillRect(0, 0, W, H);
  const [ox, oy] = toS(0, 0), sz = M * cam.s;
  ctx.imageSmoothingEnabled = true; ctx.drawImage(terrain, ox, oy, sz, sz);
  ctx.drawImage(fog, ox, oy, sz, sz);
  { const [rx, ry] = toS(RALLY.x, RALLY.y); ctx.strokeStyle = '#dce8ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(rx, ry + 10); ctx.lineTo(rx, ry - 14); ctx.stroke(); ctx.fillStyle = '#3d7be0'; ctx.beginPath(); ctx.moveTo(rx, ry - 14); ctx.lineTo(rx + 14, ry - 9); ctx.lineTo(rx, ry - 4); ctx.closePath(); ctx.fill(); label('RP', rx - 12, ry + 4, '#dce8ff', 12); }
  for (const d of dead) { if (!d.seenBy) continue; const [x, y] = toS(d.x, d.y), k = Math.max(3, cam.s * 2.5); ctx.strokeStyle = d.side === 'blue' ? '#26407a' : '#7a2a22'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k); ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k); ctx.stroke(); }
  if (losPrev) drawLos();
  for (const t of teams) if (t.sector && !t.dead && !(sectorPrev && t === routeTeam)) drawSector(t, t === sel);
  for (const t of teams) if (hasGuns(t) && !t.dead && !t.sector && !t.path.length && !(sectorPrev && t === routeTeam)) drawGunArc(t, t === sel);
  if (sectorPrev && routeTeam) {
    const an = anchorOf(routeTeam), [x, y] = toS(an.x, an.y);
    if (sectorPrev.clear) { ctx.strokeStyle = '#e8c547'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(x, y, 60, 0, 7); ctx.stroke(); ctx.setLineDash([]); label('ALL ROUND', x, y - 68, '#e8c547', 13); }
    else { drawSector(routeTeam, true, sectorPrev); label('RELEASE TO SET', x, y + 30, '#e8c547', 13); }
  }
  if (sel && !sel.dead) drawRanges(sel);
  drawGarrisons();
  if (phase === 'plan' && usable(sel)) drawCapacity();
  drawObjectives(); drawSupport();
  for (const t of teams) if (t.smokePlan && !t.dead) { const [x, y] = toS(t.smokePlan.x, t.smokePlan.y), r = Math.max(12, 20 * cam.s); ctx.strokeStyle = 'rgba(240,240,240,.95)'; ctx.lineWidth = 2; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.setLineDash([]); label('SMOKE', x, y + r + 14, '#f2f2f2', 12); }
  for (const t of teams) { drawRoute(t, t === sel); drawSupp(t, t === sel); }
  const now = performance.now();
  tracers = tracers.filter(tr => now - tr.t < 140);
  ctx.lineWidth = 1.5;
  for (const tr of tracers) { const a = toS(tr.x1, tr.y1), b = toS(tr.x2, tr.y2), f = (now - tr.t) / 140; ctx.strokeStyle = tr.col; ctx.globalAlpha = 1 - f; ctx.beginPath(); ctx.moveTo(a[0] + (b[0] - a[0]) * f * .6, a[1] + (b[1] - a[1]) * f * .6); ctx.lineTo(b[0] - (b[0] - a[0]) * (1 - f) * .4, b[1] - (b[1] - a[1]) * (1 - f) * .4); ctx.stroke(); }
  ctx.globalAlpha = 1;
  for (const k of smokes) {
    if (clock < k.t0) continue;
    const r = Math.max(10, smokeR(k) * cam.s), f = smokeFade(k);
    for (let i = 0; i < 6; i++) {
      const a = k.seed + i * 1.05, ox = Math.cos(a) * r * 0.4, oy = Math.sin(a) * r * 0.4, [x, y] = toS(k.x, k.y);
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r * 0.8);
      g.addColorStop(0, `rgba(240,240,236,${0.8 * f})`); g.addColorStop(0.6, `rgba(230,230,225,${0.45 * f})`); g.addColorStop(1, 'rgba(235,235,230,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x + ox, y + oy, r * 0.8, 0, 7); ctx.fill();
    }
  }
  // Javelins in flight: a smoke trail from the launcher to the missile; trails linger briefly after impact
  for (const m of missiles) {
    const f = Math.min(1, (clock - m.t0) / (m.t1 - m.t0)), [ax, ay] = toS(m.x0, m.y0), [bx, by] = toS(m.v.x, m.v.y), hx = ax + (bx - ax) * f, hy = ay + (by - ay) * f;
    ctx.strokeStyle = 'rgba(235,235,230,.85)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = '#ffb04a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(hx, hy, 4, 0, 7); ctx.fill(); ctx.stroke();
  }
  trails = trails.filter(tr => now - tr.t < 1500);
  for (const tr of trails) { const [ax, ay] = toS(tr.x0, tr.y0), [bx, by] = toS(tr.x1, tr.y1); ctx.globalAlpha = 0.8 * (1 - (now - tr.t) / 1500); ctx.strokeStyle = '#ebebe6'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.globalAlpha = 1; }
  blasts = blasts.filter(b => now - b.t < 500);
  for (const b of blasts) { const [x, y] = toS(b.x, b.y), f = (now - b.t) / 500, r = Math.max(8, (b.r || NADE.radius) * cam.s) * (0.4 + f); ctx.globalAlpha = 1 - f; ctx.fillStyle = 'rgba(255,190,90,.55)'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1; }
  for (const t of teams) for (const s of t.soldiers) if (s.st !== 'k') soldierDot(s, 'blue');
  for (const e of enemies) {
    if (!e.spotted || e.dead) continue;
    if (e.seen) for (const s of e.soldiers) if (s.st !== 'k') soldierDot(s, 'red');
    const { x, y: my } = enemyMark(e), st = stateOf(e);
    if (sel && sel.mode === 'suppress' && sel.suppId === e.id && phase === 'plan') { ctx.strokeStyle = '#f0923a'; ctx.lineWidth = 3; ctx.strokeRect(x - 20, my - 20, 40, 40); }
    if (e.seen) symbol(x, my, 0, 13, 'rgba(216,71,58,.88)', '#fff', true);
    else { ctx.setLineDash([3, 3]); symbol(x, my, 0, 13, null, '#d8473a', true); ctx.setLineDash([]); }
    label(e.label, x, my - 18, e.seen ? '#ffd9d4' : '#e9a59c');
    if (!e.seen) label(`last seen T${e.last}`, x, my + 27, '#c9c2a8', 12);
    else { stressBar(x, my + 17, e.sup); if (ST_COL[st]) label(STATE_TXT[st].toUpperCase(), x, my + 35, ST_COL[st], 12); }
  }
  const marks = layoutMarkers();
  marks.sort((a, b) => (a.t === sel) - (b.t === sel)); // selected marker on top
  for (const { t, x, y: my, ax, ay } of marks) {
    const st = stateOf(t);
    if (Math.hypot(x - ax, my - ay) > 6) { // pushed aside to stay readable: leader line back to the element
      ctx.strokeStyle = 'rgba(220,232,255,.75)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(ax, ay + 22); ctx.lineTo(x, my + 10); ctx.stroke();
      ctx.fillStyle = '#dce8ff'; ctx.beginPath(); ctx.arc(ax, ay + 22, 2.5, 0, 7); ctx.fill();
    }
    if (t === sel) { ctx.strokeStyle = '#e8c547'; ctx.lineWidth = 3; ctx.strokeRect(x - 19, my - 14, 38, 28); }
    symbol(x, my, 30, 20, 'rgba(61,123,224,.92)', '#fff', false);
    label(t.tag, x, my - 16, '#dce8ff');
    stressBar(x, my + 14, t.sup);
    if (phase === 'plan') shield(x + 26, my, coverRating(t));
    const note = markNote(t); if (note) label(note[0], x, my + 32, note[1], 12);
  }
}
// Screen positions of friendly markers. Markers that would overlap (zoomed out, or elements bunched up)
// are pushed apart so every tag stays readable; teamAt() hit-tests these same positions.
// Each marker's box (px, around the symbol centre): tag above, stress bar below, plus the state label when shown.
// standing posture under the marker (only when the element is not on a route: a route's legs carry their own orders)
const postureTag = t => t.roe !== 'free' && !t.path.length;
// the line under a marker: its state when stressed, else the weapons squad's guns setting up, else its standing posture
const markNote = t => { const st = stateOf(t); return ST_COL[st] ? [STATE_TXT[st].toUpperCase(), ST_COL[st]] : settingUp(t) ? ['SETTING UP', '#ffb08f'] : postureTag(t) ? [ROE_TXT[t.roe].toUpperCase(), '#c9d2c0'] : null; };
const markBox = t => { const tall = !!markNote(t); return { hw: tall ? 36 : 22, t: 28, b: tall ? 38 : 20 }; };
function layoutMarkers() {
  const m = teams.filter(t => !t.dead).map(t => { const [x, y] = toS(t.x, t.y - 4 / Math.max(cam.s, .5)); return { t, ax: x, ay: y - 22, x, y: y - 22, box: markBox(t) }; });
  for (let k = 0; k < 16; k++) {
    let moved = false;
    for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
      const a = m[i], b = m[j], dx = b.x - a.x, dy = b.y - a.y;
      const ox = a.box.hw + b.box.hw - Math.abs(dx), oy = dy >= 0 ? a.box.b + b.box.t - dy : b.box.b + a.box.t + dy;
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (ox < oy) { const s = (dx >= 0 ? 1 : -1) * (ox / 2 + 0.5); a.x -= s; b.x += s; }
      else { const s = (dy >= 0 ? 1 : -1) * (oy / 2 + 0.5); a.y -= s; b.y += s; }
    }
    if (!moved) break;
  }
  return m;
}

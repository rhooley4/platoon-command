// ---------- sight ----------
function visPoly(o) {
  const pts = [], N = 240, own = o.garrison ?? -1; // a garrison looks out through its own building's windows
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a); let d = 0, wr = 0, inside = own >= 0;
    while (d < RANGE) { const nd = d + 2, c = cell(o.x + dx * nd, o.y + dy * nd);
      if (inside) { if (c === 2 && buildingAt(o.x + dx * nd, o.y + dy * nd) === own) { d = nd; continue; } inside = false; }
      if (c < 0 || c === 2) break; if (c === 1 && (wr += 2) > WOODS) break; if (smokes.length && smokeAt(o.x + dx * nd, o.y + dy * nd)) break; d = nd; }
    pts.push(o.x + dx * d, o.y + dy * d);
  }
  return pts;
}
function los(a, b, skip, skipStart) {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy); let wr = 0;
  for (let d = 2 + (skipStart || 0); d < L - skip; d += 2) { const x = a.x + dx * d / L, y = a.y + dy * d / L, c = cell(x, y); if (c === 2 || c < 0) return false; if (c === 1 && (wr += 2) > WOODS) return false; if (smokes.length && smokeAt(x, y)) return false; }
  return true;
}
// Garrisons see and shoot from, and are seen at, the wall of their building that faces the other side
// (2.5 m out from the wall, at the windows). Everyone else uses their own position.
const garrisoned = el => !!el && el.garrison != null;
function face(el, other) {
  if (!garrisoned(el)) return el;
  const [bx, by, bw, bh] = buildings[el.garrison], cx = bx + bw / 2, cy = by + bh / 2, dx = other.x - cx, dy = other.y - cy, L = Math.hypot(dx, dy) || 1;
  const k = Math.min(dx ? bw / 2 / Math.abs(dx) : Infinity, dy ? bh / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * k + dx / L * 2.5, y: cy + dy * k + dy / L * 2.5 };
}
// line of sight between elements (or points), honouring garrisons; skip/skipStart as in los()
const losEl = (a, b, skip, skipStart) => los(face(a, b), face(b, a), garrisoned(b) ? 0 : skip, garrisoned(a) ? 0 : skipStart);
const moving = el => el.path.length > 0 && !el.dead && (el.retreat || (stateOf(el) !== 'pin' && el.mode === 'move'));
const fired = el => clock - el.lastFire < 6;
// can observer element a see target element b?
function sees(a, b) {
  if (a.dead || b.dead) return false;
  const d = Math.hypot(a.x - b.x, a.y - b.y), cov = coverAt(b.x, b.y);
  // garrisoned squads are hard to spot: 150 m (owner decision), shorter than a squad lying still in the open (200 m)
  let maxR = garrisoned(b) ? 150 : cov === 'woods' ? 110 : cov === 'building' ? 220 : !moving(b) ? 200 : b.pace === 'careful' ? 220 : b.pace === 'rush' ? RANGE : 300;
  if (fired(b)) maxR = RANGE;
  const skip = cov === 'woods' ? 10 : cov === 'building' ? 14 : 0;
  return d <= maxR && losEl(a, b, skip, coverAt(a.x, a.y) === 'building' ? 10 : 0);
}

let polys = [];
function updateFog() {
  polys = teams.filter(t => !t.dead).map(visPoly);
  const ec = explored.getContext('2d'), fc = fog.getContext('2d');
  const tracePoly = (c, p) => { c.beginPath(); for (let i = 0; i < p.length; i += 2) i ? c.lineTo(p[i] / 2, p[i + 1] / 2) : c.moveTo(p[0] / 2, p[1] / 2); c.closePath(); };
  ec.fillStyle = '#fff'; for (const p of polys) { tracePoly(ec, p); ec.fill(); }
  fc.globalCompositeOperation = 'source-over'; fc.clearRect(0, 0, fog.width, fog.height);
  fc.fillStyle = 'rgba(12,16,13,.93)'; fc.fillRect(0, 0, fog.width, fog.height);
  fc.globalCompositeOperation = 'destination-out'; fc.globalAlpha = 0.55; fc.drawImage(explored, 0, 0); fc.globalAlpha = 1;
  fc.fillStyle = '#fff'; for (const p of polys) { tracePoly(fc, p); fc.fill(); }
  fc.globalCompositeOperation = 'source-over';
  for (const e of enemies) {
    if (e.dead) { e.seen = false; continue; }
    e.seen = teams.some(t => sees(t, e)) || revealed(e); // a Raven pass marks enemies in its area
    if (e.seen) { e.last = turn; if (!e.spotted) { e.spotted = true; log(`Contact! ${cap(e.name)}, ${e.where}`, 'red'); } }
  }
  fogDirty = false;
}
const cap = s => s[0].toUpperCase() + s.slice(1);

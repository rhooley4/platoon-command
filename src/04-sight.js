// ---------- sight ----------
function visPoly(o) {
  const pts = [], N = 240;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a); let d = 0, wr = 0;
    while (d < RANGE) { const nd = d + 2, c = cell(o.x + dx * nd, o.y + dy * nd); if (c < 0 || c === 2) break; if (c === 1 && (wr += 2) > WOODS) break; if (smokes.length && smokeAt(o.x + dx * nd, o.y + dy * nd)) break; d = nd; }
    pts.push(o.x + dx * d, o.y + dy * d);
  }
  return pts;
}
function los(a, b, skip, skipStart) {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy); let wr = 0;
  for (let d = 2 + (skipStart || 0); d < L - skip; d += 2) { const x = a.x + dx * d / L, y = a.y + dy * d / L, c = cell(x, y); if (c === 2 || c < 0) return false; if (c === 1 && (wr += 2) > WOODS) return false; if (smokes.length && smokeAt(x, y)) return false; }
  return true;
}
const moving = el => el.path.length > 0 && !el.dead && (el.retreat || (stateOf(el) !== 'pin' && el.mode === 'move'));
const fired = el => clock - el.lastFire < 6;
// can observer element a see target element b?
function sees(a, b) {
  if (a.dead || b.dead) return false;
  const d = Math.hypot(a.x - b.x, a.y - b.y), cov = coverAt(b.x, b.y);
  let maxR = cov === 'woods' ? 110 : cov === 'building' ? 220 : !moving(b) ? 200 : b.pace === 'careful' ? 220 : b.pace === 'rush' ? RANGE : 300;
  if (fired(b)) maxR = RANGE;
  const skip = cov === 'woods' ? 10 : cov === 'building' ? 14 : 0;
  return d <= maxR && los(a, b, skip, coverAt(a.x, a.y) === 'building' ? 10 : 0);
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
    e.seen = teams.some(t => sees(t, e));
    if (e.seen) { e.last = turn; if (!e.spotted) { e.spotted = true; log(`Contact! ${cap(e.name)}, ${e.where}`, 'red'); } }
  }
  fogDirty = false;
}
const cap = s => s[0].toUpperCase() + s.slice(1);

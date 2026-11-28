// Pathfinding: straight-line blocking, A* on the 4 m terrain grid, nearest open ground, building doors.
import { G, GS } from './config.js';
import { cell, walk, gc, nearWall, bCentre } from './terrain.js';
import * as dm from './dmath.js';
export function blocked(a, b) { const dx = b.x - a.x, dy = b.y - a.y, L = dm.hypot(dx, dy); for (let d = 0; d <= L; d += 2) { const c = cell(a.x + dx * d / L, a.y + dy * d / L); if (c === 2 || c === 4 || c < 0) return true; } return false; }
export function lineClear(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dm.hypot(dx, dy);
  for (let d = 4; d <= L - 4; d += 2) { const x = a.x + dx * d / L, y = a.y + dy * d / L; if (cell(x, y) < 0 || nearWall(x, y)) return false; }
  return !blocked(a, b);
}
export function snapOpen(p) {
  const cx = gc(p.x), cy = gc(p.y);
  for (let r = 0; r < 20; r++) { let best = null, bd = 1e9;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= G || y >= G || walk[y * G + x]) continue;
      const wx = x * GS + 2, wy = y * GS + 2, d = dm.hypot(wx - p.x, wy - p.y); if (d < bd) { bd = d; best = { x: wx, y: wy }; } }
    if (best) return best; }
  return null;
}
export function astar(a, b) {
  const s = gc(a.y) * G + gc(a.x), goal = gc(b.y) * G + gc(b.x), gx = goal % G, gy = goal / G | 0;
  const gS = new Float32Array(G * G).fill(Infinity), from = new Int32Array(G * G).fill(-1), done = new Uint8Array(G * G);
  const heap = [], push = (n, f) => { heap.push([f, n]); let i = heap.length - 1; while (i > 0) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top[1]; };
  const hh = n => { const dx = Math.abs(n % G - gx), dy = Math.abs((n / G | 0) - gy); return dx + dy - 0.586 * Math.min(dx, dy); };
  const free = n => n === s || n === goal || !walk[n];
  gS[s] = 0; push(s, hh(s)); let iter = 0;
  while (heap.length && iter++ < 40000) {
    const n = pop(); if (done[n]) continue; done[n] = 1; if (n === goal) break;
    const x = n % G, y = n / G | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= G || Y >= G) continue;
      const m = Y * G + X; if (!free(m) || done[m]) continue;
      if (dx && dy && (!free(y * G + X) || !free(Y * G + x))) continue;
      const ng = gS[n] + (dx && dy ? 1.414 : 1); if (ng < gS[m]) { gS[m] = ng; from[m] = n; push(m, ng + hh(m)); }
    }
  }
  if (!done[goal]) return null;
  const cells = []; for (let n = goal; n !== -1; n = from[n]) cells.push({ x: n % G * GS + 2, y: (n / G | 0) * GS + 2 });
  cells.reverse(); cells[0] = { x: a.x, y: a.y }; cells[cells.length - 1] = { x: b.x, y: b.y };
  const out = []; let i = 0;
  while (i < cells.length - 1) { let j = cells.length - 1; while (j > i + 1 && !lineClear(cells[i], cells[j])) j--; out.push(cells[j]); i = j; }
  return out;
}
// The way into and out of a building: the nearest open ground to its centre.
// door cache: a pure function of the map, so sharing it between games is safe
const doors = [];
export const doorOf = i => doors[i] || (doors[i] = snapOpen(bCentre(i)));
// A route for an element to p: a garrison first steps out of its building's door.
export function routeFrom(el, p) {
  if (el.garrison == null) return astar(el, p);
  const d = doorOf(el.garrison), r = astar(d, p);
  return r ? [d, ...r] : null;
}

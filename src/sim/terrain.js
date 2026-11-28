// Terrain: map data (buildings, woods, walls, roads), the terrain grid, cover, and buildings for garrisons.
// Pure functions of the map; the grid is built once at module load (deterministic, no randomness).
import { M, GS, G } from './config.js';
import * as dm from './dmath.js';

export const buildings = [[520,360,30,22],[562,352,24,30],[600,370,34,24],[530,410,22,28],[575,420,30,22],[618,412,26,30],[660,380,28,24],[650,440,30,26],[540,470,28,22],[600,480,34,24],[700,470,24,28],[470,300,26,20],[380,620,30,24],[420,646,22,22],[820,250,30,30],[250,560,26,22]];
export const woods = [
  [[120,300],[260,260],[330,330],[300,460],[180,500],[90,420]],
  [[700,520],[820,500],[900,580],[860,700],[740,690],[690,610]],
  [[340,140],[480,120],[520,200],[460,260],[360,240]],
  [[260,720],[330,700],[350,770],[290,800],[240,770]],
  [[400,540],[640,540],[640,556],[400,556]]
];
export const walls = [[[498,452],[546,452]], [[330,604],[372,604]], [[600,522],[648,522]], [[340,470],[372,492]], [[684,513],[730,513]]]; // last: field wall at the east houses
export const RALLY = { x: 170, y: 860 };
// Objectives for command points (OBJ_R, 00-config.js): the village centre and the east treeline.
export const OBJECTIVES = [{ id: 'A', name: 'Kalden', x: 595, y: 415 }, { id: 'B', name: 'Treeline', x: 760, y: 590 }];
export const roads = [[[0,820],[300,760],[520,600],[580,450],[640,300],[700,0]],[[580,450],[1000,420]]];
export const inPoly = (x, y, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
export const segDist = (x, y, [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); return dm.hypot(x - ax - t * dx, y - ay - t * dy); };
export const grid = new Uint8Array(G * G); // 0 open, 1 woods, 2 building, 3 road
for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
  const x = gx * GS + 2, y = gy * GS + 2; let c = 0;
  for (const r of roads) for (let i = 0; i < r.length - 1; i++) if (segDist(x, y, r[i], r[i + 1]) < 5) c = 3;
  for (const w of woods) if (inPoly(x, y, w)) c = 1;
  for (const w of walls) if (segDist(x, y, w[0], w[1]) < 2.2) c = 4;
  for (const [bx, by, bw, bh] of buildings) if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) c = 2;
  grid[gy * G + gx] = c;
}
export const cell = (x, y) => (x < 0 || y < 0 || x >= M || y >= M) ? -1 : grid[(y / GS | 0) * G + (x / GS | 0)];
export const walk = new Uint8Array(G * G); // 1 = within 4 m of a wall
for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
  let b = 0; for (let dy = -1; dy <= 1 && !b; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < G && Y < G && (grid[Y * G + X] === 2 || grid[Y * G + X] === 4)) { b = 1; break; } }
  walk[y * G + x] = b;
}
export const gc = v => Math.max(0, Math.min(G - 1, v / GS | 0));
export const nearWall = (x, y) => walk[gc(y) * G + gc(x)] === 1;
// cover within 8 m of a wall (wider than the walking clearance)
export const coverAt = (x, y) => { const c = cell(x, y); if (c === 1) return 'woods'; for (let dy = -8; dy <= 8; dy += 4) for (let dx = -8; dx <= 8; dx += 4) { const k = cell(x + dx, y + dy); if (k === 2 || k === 4) return 'building'; } return 'open'; };
// directional cover of a point t against fire coming from f
export function coverFrom(t, f) {
  const dx = f.x - t.x, dy = f.y - t.y, L = dm.hypot(dx, dy) || 1; let light = cell(t.x, t.y) === 1;
  for (let d = 2; d <= 10; d += 2) { const c = cell(t.x + dx * d / L, t.y + dy * d / L); if (c === 2 || c === 4) return 'heavy'; if (c === 1) light = true; }
  return light ? 'light' : 'none';
}
export const COVER_MUL = { heavy: 0.3, light: 0.6, none: 1 };
// ---------- buildings (garrisons) ----------
// Index of the building containing (x, y), or -1.
export const buildingAt = (x, y) => buildings.findIndex(([bx, by, bw, bh]) => x >= bx && x <= bx + bw && y >= by && y <= by + bh);
export const bCentre = i => { const [bx, by, bw, bh] = buildings[i]; return { x: bx + bw / 2, y: by + bh / 2 }; };
// Capacity: one squad per building. Every house in Kalden is small (at most ~34 x 30 m footprint, a one- or
// two-storey farmhouse); a squad of nine fills the rooms and windows of one. Game rule, not doctrine.
export const BUILDING_CAP = 1;
// Soldier positions inside a building: spread along the outer walls (2.5 m in), where the windows are.
export function garrisonSlots(i, n) {
  const [bx, by, bw, bh] = buildings[i], x0 = bx + 2.5, y0 = by + 2.5, w = bw - 5, h = bh - 5, per = 2 * (w + h), out = [];
  for (let k = 0; k < n; k++) {
    let d = per * (k + 0.5) / n;
    if (d < w) out.push({ x: x0 + d, y: y0 }); else if ((d -= w) < h) out.push({ x: x0 + w, y: y0 + d });
    else if ((d -= h) < w) out.push({ x: x0 + w - d, y: y0 + h }); else out.push({ x: x0, y: y0 + h - (d - w) });
  }
  return out;
}

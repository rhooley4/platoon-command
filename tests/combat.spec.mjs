import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

test('cover is directional: a wall protects from the front, not the flank', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, pos = { x: 522, y: 446 }; // behind the low wall at y = 452, village SW corner
    return { south: P.coverFrom(pos, { x: 522, y: 650 }), west: P.coverFrom(pos, { x: 300, y: 446 }) };
  });
  expect(r.south).toBe('heavy');
  expect(r.west).toBe('none');
  g.check();
});

test('move to contact halts at the first new contact', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1A', 300, 720);
  const r = await page.evaluate(() => {
    const P = window.__pc, A = P.teams()[0];
    A.path = (P.astar(A, { x: 470, y: 580 }) || []).map(p => ({ ...p, pace: 'rush', mv: 'contact', leg: 0 }));
    A.mv = 'contact'; P.beginExec(); P.sim(60);
    return { left: A.path.length, x: A.x, y: A.y, spotted: P.enemies().some(e => e.spotted) };
  });
  expect(r.spotted).toBe(true);
  expect(r.left).toBe(0);
  expect(Math.hypot(r.x - 470, r.y - 580)).toBeGreaterThan(30); // stopped short of the destination
  g.check();
});

test('smoke blocks line of sight', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1A', 420, 600);
  const r = await page.evaluate(() => {
    const P = window.__pc, A = P.teams()[0], E1 = P.enemies()[0];
    const before = P.los(A, E1, 14);
    A.roe = 'hold'; A.smokePlan = { x: 440, y: 570 }; P.sim(10);
    return { before, after: P.los(A, E1, 14), left: A.smokes };
  });
  expect(r.before).toBe(true);
  expect(r.after).toBe(false);
  expect(r.left).toBe(1);
  g.check();
});

// Balance guard: charging a defended position across open ground should fail.
// Seeded, so the result is deterministic; if a change flips it, that change altered balance.
// The full platoon's six rifle fire teams rush the village south edge abreast; PL and PSG stay back.
// A platoon attack "fails" when Kalden is not cleared and the rifle squads lose at least a quarter
// of their 24 men killed. (The one-squad version counted a failure only when every team was
// combat ineffective; with three squads a few teams usually survive the charge, but it never wins.)
test('frontal rush on the village fails', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc; let fails = 0, cleared = 0;
    const goals = { '1A': [480, 480], '1B': [505, 500], '2A': [540, 500], '2B': [570, 505], '3A': [610, 560], '3B': [640, 565] };
    for (let i = 0; i < 8; i++) {
      P.seed(100 + i); P.reset();
      const rifles = P.teams().filter(t => goals[t.id]);
      for (const t of rifles) { const [x, y] = goals[t.id]; t.path = P.astar(t, { x, y }); t.pace = 'rush'; }
      P.sim(600, () => rifles.every(t => t.dead || t.broken) || P.enemies().every(e => e.dead));
      const won = P.enemies().every(e => e.dead), kia = rifles.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
      if (won) cleared++;
      if (!won && kia >= 6) fails++;
    }
    return { fails, cleared };
  });
  expect(r.cleared).toBe(0); // currently 0 of 8 with these seeds
  expect(r.fails).toBeGreaterThanOrEqual(6); // currently 7 of 8 with these seeds
  g.check();
});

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
  await place(page, 'A', 300, 720);
  const r = await page.evaluate(() => {
    const P = window.__pc, A = P.teams()[0];
    A.path = (P.astar(A, { x: 470, y: 580 }) || []).map(p => ({ ...p, pace: 'rush', mv: 'contact', leg: 0 }));
    A.mv = 'contact'; P.beginExec(); P.sim(60);
    return { left: A.path.length, x: A.x, y: A.y, spotted: P.enemies()[0].spotted };
  });
  expect(r.spotted).toBe(true);
  expect(r.left).toBe(0);
  expect(Math.hypot(r.x - 470, r.y - 580)).toBeGreaterThan(30); // stopped short of the destination
  g.check();
});

test('smoke blocks line of sight', async ({ page }) => {
  const g = await openGame(page);
  await place(page, 'A', 420, 600);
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
test('frontal rush on the village fails', async ({ page }) => {
  const g = await openGame(page);
  const fails = await page.evaluate(() => {
    const P = window.__pc; let fails = 0;
    for (let i = 0; i < 8; i++) {
      P.seed(100 + i); P.reset();
      const [A, B] = P.teams();
      A.path = P.astar(A, { x: 500, y: 470 }); A.pace = 'rush';
      B.path = P.astar(B, { x: 540, y: 500 }); B.pace = 'rush';
      P.sim(600, () => P.teams().every(t => t.dead || t.broken) || P.enemies().every(e => e.dead));
      if (P.teams().every(t => t.dead || t.broken || t.soldiers.filter(s => s.st !== 'k').length <= 2)) fails++;
    }
    return fails;
  });
  expect(fails).toBeGreaterThanOrEqual(5); // currently 6 of 8 with these seeds
  g.check();
});

import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

test('pathfinding routes around buildings and walls', async ({ page }) => {
  const g = await openGame(page);
  const ok = await page.evaluate(() => {
    const P = window.__pc, from = { x: 590, y: 525 }, to = { x: 585, y: 330 };
    const path = P.astar(from, to); if (!path) return 'no path';
    let a = from; for (const p of path) { if (P.blocked(a, p)) return `blocked ${a.x},${a.y} -> ${p.x},${p.y}`; a = p; }
    return 'ok';
  });
  expect(ok).toBe('ok');
  g.check();
});

test('dragging from a team draws a route', async ({ page }) => {
  const g = await openGame(page);
  const [x, y] = await page.evaluate(() => { const t = window.__pc.teams()[0]; return window.__pc.toS(t.x, t.y); });
  await page.mouse.move(x, y - 20); await page.mouse.down();
  await page.mouse.move(x + 60, y - 160, { steps: 10 }); await page.mouse.up();
  expect(await page.evaluate(() => window.__pc.teams()[0].path.length)).toBeGreaterThan(2);
  g.check();
});

test('press-and-hold on a route end sets a sector of fire', async ({ page }) => {
  const g = await openGame(page);
  const [x, y] = await page.evaluate(() => { const t = window.__pc.teams()[0]; return window.__pc.toS(t.x, t.y); });
  await page.mouse.move(x, y - 20); await page.mouse.down();
  await page.mouse.move(x + 60, y - 160, { steps: 10 }); await page.mouse.up();
  const [ex, ey] = await page.evaluate(() => { const t = window.__pc.teams()[0], e = t.path.at(-1); return window.__pc.toS(e.x, e.y); });
  await page.mouse.move(ex, ey); await page.mouse.down(); await page.waitForTimeout(500);
  await page.mouse.move(ex + 80, ey - 60, { steps: 5 }); await page.mouse.up();
  const sector = await page.evaluate(() => window.__pc.teams()[0].sector);
  expect(sector).not.toBeNull();
  expect(sector.a).toBeCloseTo(Math.atan2(-60, 80), 1);
  g.check();
});

test('queued legs: rush across open ground, then careful', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1A', 150, 880);
  const reach = await page.evaluate(() => {
    const t = window.__pc.teams()[0];
    t.path = [{ x: 235, y: 790, pace: 'rush', mv: 'move', leg: 0 }, { x: 300, y: 745, pace: 'careful', mv: 'contact', leg: 1 }];
    return window.__pc.turnReach(t);
  });
  const L1 = Math.hypot(235 - 150, 790 - 880);
  expect(reach).toBeCloseTo(L1 + (60 - L1 / 3) * 0.8, 0);
  await page.evaluate(() => window.__pc.sim(60));
  expect(await page.evaluate(() => window.__pc.teams()[0].pace)).toBe('careful');
  g.check();
});

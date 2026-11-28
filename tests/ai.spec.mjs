import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';

// Issue #6: the enemy's difficulty is picked on the start/help card (default Normal) and drives the AI.
test('difficulty: Easy / Normal / Hard on the help card, 44 px targets at 390 px, Normal by default', async ({ page }) => {
  const g = await openGame(page, { start: false });
  const btns = page.locator('#diff [data-d]');
  await expect(btns).toHaveCount(3);
  expect(await page.evaluate(() => window.__pc.difficulty())).toBe('normal');
  await expect(page.locator('#diff [data-d="normal"]')).toHaveClass(/on/);
  for (const b of await btns.all()) {
    await b.scrollIntoViewIfNeeded();
    const r = await b.boundingBox();
    expect(r.height).toBeGreaterThanOrEqual(44); expect(r.width).toBeGreaterThanOrEqual(44);
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(390);
  }
  await page.click('#diff [data-d="hard"]');
  await expect(page.locator('#diff [data-d="hard"]')).toHaveClass(/on/);
  await expect(page.locator('#diffNote')).toContainText('Hard');
  expect(await page.evaluate(() => window.__pc.difficulty())).toBe('hard');
  // the choice holds for new games too (Restart)
  await page.click('#restart');
  expect(await page.evaluate(() => window.__pc.difficulty())).toBe('hard');
  expect(await page.evaluate(() => window.__pc.state().sides.red.ai.level)).toBe('hard');
  g.check();
});

test('the enemy plans its turn from orders: END TURN applies the AI order set', async ({ page }) => {
  const g = await openGame(page, { seed: 5 });
  // 1st Squad in plain view of the outpost after a turn of fighting: the AI answers with orders, applied at END TURN
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0];
    t.x = 480; t.y = 620; t.soldiers.forEach(s => { s.x = 480; s.y = 620; }); P.updateFog();
    P.aiPlan(); P.beginExec(); P.sim(60);
    const o = P.aiOrders();
    return { side: o.side, n: Object.keys(o.elements).length, json: JSON.stringify(JSON.parse(JSON.stringify(o))) === JSON.stringify(o) };
  });
  expect(r.side).toBe('red'); expect(r.n).toBeGreaterThan(0); expect(r.json).toBe(true);
  await page.click('#go');
  await expect(page.locator('#turn')).toContainText('Planning', { timeout: 20_000 });
  g.check();
});

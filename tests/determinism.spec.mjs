import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';
import * as api from '../src/sim/index.js';
import { runMatch, MATCH_HASH } from './match.mjs';

// Issue #9: the same seed and the same orders give the same game, bit for bit, in the browser and in Node.
test('the seeded match gives the same state hash in the browser as in Node', async ({ page }) => {
  const g = await openGame(page);
  const node = runMatch(api);
  expect(node.hash).toBe(MATCH_HASH);
  const browser = await page.evaluate(`(${runMatch.toString()})(window.__pc.api)`);
  expect(browser).toEqual(node); // every turn's hash, event counts, casualties
  g.check();
});

test('a turn played through the real-time loop equals the same orders resolved in Node', async ({ page }) => {
  const g = await openGame(page, { seed: 77 });
  // plan by touch-level hooks, as a player would: routes, an order preset, support
  const before = await page.evaluate(() => {
    const P = window.__pc; P.reset();
    P.tapRoute('1', 230, 640); P.tapRoute('1', 300, 560); P.order('1', 'rush');
    P.tapRoute('2', 330, 700); P.setDetail('2', 'pace', 'careful');
    P.setCp(6); P.planSupport('smoke60', { x: 400, y: 600 });
    return { state: P.toJSON(), orders: P.extractOrders('blue') };
  });
  await page.click('#go');
  await expect(page.locator('#turn')).toContainText('Turn 2', { timeout: 20_000 });
  const browserHash = await page.evaluate(() => window.__pc.hash());
  const S = api.fromJSON(before.state);
  api.resolveTurn(S, { blue: before.orders, red: api.aiOrders(S, 'red') });
  expect(browserHash).toBe(api.hashState(S));
  g.check();
});

test('the side view the browser would get from a server hides enemies it has not seen', async ({ page }) => {
  const g = await openGame(page);
  const v = await page.evaluate(() => window.__pc.sideView('blue'));
  expect(v.enemy).toEqual([]);
  expect(v.own.map(t => t.id)).toEqual(['1', '2', '3', 'WS', 'HQ']);
  expect(JSON.stringify(v)).not.toContain('E5');
  g.check();
});

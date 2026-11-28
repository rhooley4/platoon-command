import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';

test('game loads with help card, the full platoon and six hidden enemies', async ({ page }) => {
  const g = await openGame(page, { start: false });
  await expect(page.locator('#help')).toBeVisible();
  await page.click('#start');
  await expect(page.locator('#help')).toBeHidden();
  expect(await page.evaluate(() => window.__pc.teams().map(t => t.tag))).toEqual(['1/A', '1/B', '2/A', '2/B', '3/A', '3/B', 'PL', 'PSG']);
  expect(await page.evaluate(() => window.__pc.enemies().length)).toBe(6);
  await expect(page.locator('#contacts')).toHaveText('Contacts 0/6');
  expect(await page.evaluate(() => window.__pc.enemies().filter(e => e.spotted).length)).toBe(0);
  await expect(page.locator('#turn')).toContainText('Turn 1');
  g.check();
});

test('ending a turn advances to turn 2', async ({ page }) => {
  const g = await openGame(page);
  await page.click('#go');
  await expect(page.locator('#turn')).toContainText('Turn 2', { timeout: 20_000 });
  g.check();
});

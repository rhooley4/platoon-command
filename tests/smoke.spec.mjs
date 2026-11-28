import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';

test('game loads with help card, the platoon and five hidden enemy elements', async ({ page }) => {
  const g = await openGame(page, { start: false });
  await expect(page.locator('#help')).toBeVisible();
  await page.click('#start');
  await expect(page.locator('#help')).toBeHidden();
  expect(await page.evaluate(() => window.__pc.teams().map(t => t.tag))).toEqual(['1st', '2nd', '3rd', 'Wpn', 'HQ']);
  expect(await page.evaluate(() => window.__pc.enemies().length)).toBe(5);
  await expect(page.locator('#contacts')).toHaveText('Contacts 0/5');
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

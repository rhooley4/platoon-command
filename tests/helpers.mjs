import { expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const GAME_URL = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));

// Load the game, fail the test on any uncaught page error, optionally dismiss the help card.
export async function openGame(page, { start = true, seed = 1 } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(GAME_URL);
  await page.waitForFunction(() => window.__pc && window.__pc.teams().length === window.__pc.platoon().length);
  await page.evaluate(n => window.__pc.seed(n), seed);
  if (start) await page.click('#start');
  return { errors, check: () => expect(errors).toEqual([]) };
}

// Teleport an element (and its soldiers) for scenario setup. ids come from PLATOON: '1A', '1B', ... 'PL', 'PSG'.
export const place = (page, id, x, y) => page.evaluate(([id, x, y]) => {
  const t = window.__pc.teams().find(t => t.id === id);
  t.x = x; t.y = y; t.soldiers.forEach(s => { s.x = x; s.y = y; });
  window.__pc.updateFog();
}, [id, x, y]);

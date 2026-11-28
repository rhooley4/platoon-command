import { defineConfig } from '@playwright/test';
// Phone-sized viewport: the game is designed phone-first.
export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  use: { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: false },
  reporter: [['list']]
});

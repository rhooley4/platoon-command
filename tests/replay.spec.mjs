import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';

// Turn replays (issue #8): after a turn the player can replay it from the recorded, fog-of-war view.
// A busy turn: three squads rush the village (seed 101), resolved headlessly through the hook (recorded like a
// played turn).
const rushTurns = (page, n = 2) => page.evaluate(n => {
  const P = window.__pc; P.seed(101); P.reset();
  for (const [id, x, y] of [['1', 490, 490], ['2', 540, 500], ['3', 600, 560]]) { P.tapRoute(id, x, y); P.order(id, 'rush'); }
  for (let i = 0; i < n; i++) P.resolveTurn();
}, n);
const state = page => page.evaluate(() => window.__pc.replayState());

test('the Replay button appears after a played turn and replays it', async ({ page }) => {
  const g = await openGame(page);
  await expect(page.locator('#replayBtn')).toBeHidden();
  await page.evaluate(() => { window.__pc.tapRoute('1', 200, 700); });
  await page.click('#go');
  await expect(page.locator('#turn')).toContainText('Turn 2', { timeout: 20_000 });
  const btn = page.locator('#replayBtn');
  await expect(btn).toBeVisible(); await expect(btn).toContainText('T1');
  const bb = await btn.boundingBox();
  expect(bb.height).toBeGreaterThanOrEqual(44); expect(bb.width).toBeGreaterThanOrEqual(44); expect(bb.x + bb.width).toBeLessThanOrEqual(390);
  const meta = await page.evaluate(() => window.__pc.replays());
  expect(meta).toHaveLength(1); expect(meta[0]).toMatchObject({ turn: 1, side: 'blue', ticks: 600 });
  await btn.click();
  await expect(page.locator('#replay')).toBeVisible(); await expect(page.locator('#tray')).toBeHidden();
  expect(await state(page)).toMatchObject({ on: true, playing: true, turn: 1, phase: 'replay' });
  await expect(page.locator('#turn')).toContainText('Replay');
  g.check();
});

test('replay controls: play/pause, speed, scrub; the end matches where the turn left the platoon; exit returns to planning', async ({ page }) => {
  const g = await openGame(page);
  await rushTurns(page, 2);
  const live = await page.evaluate(() => ({ hash: window.__pc.hash(), teams: window.__pc.teams().map(t => ({ id: t.id, x: t.x, y: t.y, s: t.soldiers.map(s => [s.x, s.y, s.st]) })) }));
  await page.click('#replayBtn');
  const s0 = await state(page); expect(s0.turn).toBe(2);
  await page.waitForTimeout(600);
  const s1 = await state(page); expect(s1.t).toBeGreaterThan(s0.t);
  // pause holds the time
  await page.click('#rpPlay'); await expect(page.locator('#rpPlay')).toHaveText('Play');
  const p0 = (await state(page)).t; await page.waitForTimeout(400); expect((await state(page)).t).toBe(p0);
  // speed
  for (const x of [1, 2, 4]) { await page.click(`#rpSpeed [data-x="${x}"]`); expect((await state(page)).speed).toBe(x); await expect(page.locator(`#rpSpeed [data-x="${x}"]`)).toHaveAttribute('aria-pressed', 'true'); }
  // scrub: the shown platoon is the recording sampled at that time (interpolated keyframes, not a re-run)
  await page.locator('#rpScrub').fill('300');
  expect((await state(page)).t).toBeCloseTo(30, 5);
  const same = await page.evaluate(() => { const P = window.__pc, s = P.sampleReplay(P.decodeReplay(P.replayData()), 30); return s.own.every(o => { const t = P.teams().find(t => t.id === o.id); return Math.abs(t.x - o.x) < 1e-9 && Math.abs(t.y - o.y) < 1e-9; }); });
  expect(same).toBe(true);
  await expect(page.locator('#rpTime')).toHaveText('T2 0:30');
  // the end of the replay: every soldier where the live game has him (0.1 m quantization)
  await page.locator('#rpScrub').fill('600');
  const shown = await page.evaluate(() => window.__pc.teams().map(t => ({ id: t.id, x: t.x, y: t.y, s: t.soldiers.map(s => [s.x, s.y, s.st]) })));
  for (const t of live.teams) {
    const r = shown.find(q => q.id === t.id);
    expect(Math.abs(r.x - t.x)).toBeLessThanOrEqual(0.05); expect(Math.abs(r.y - t.y)).toBeLessThanOrEqual(0.05);
    t.s.forEach(([x, y, st], i) => { expect(Math.abs(r.s[i][0] - x)).toBeLessThanOrEqual(0.05); expect(Math.abs(r.s[i][1] - y)).toBeLessThanOrEqual(0.05); expect(r.s[i][2]).toBe(st); });
  }
  // fog of war: the replay shows only enemies the platoon had spotted
  const foes = await page.evaluate(() => window.__pc.enemies().map(e => e.id));
  await page.click('#rpExit');
  const spotted = await page.evaluate(() => window.__pc.enemies().filter(e => e.spotted).map(e => e.id));
  expect(foes.every(id => spotted.includes(id))).toBe(true);
  // back to planning, the live game untouched
  await expect(page.locator('#replay')).toBeHidden(); await expect(page.locator('#tray')).toBeVisible(); await expect(page.locator('#replayBtn')).toBeVisible();
  expect(await page.evaluate(() => [window.__pc.phase(), window.__pc.hash()])).toEqual(['plan', live.hash]);
  await expect(page.locator('#turn')).toContainText('Turn 3 · Planning');
  g.check();
});

test('replay re-emits the recorded events (effects, radio, sound hook) and a radio-log line jumps to its moment', async ({ page }) => {
  const g = await openGame(page);
  await rushTurns(page, 2);
  await page.evaluate(() => { window.__evs = []; window.__pc.onReplayEvent(e => window.__evs.push(e)); });
  await page.evaluate(() => window.__pc.playReplay(undefined, { speed: 4 }));
  await page.locator('#rpScrub').fill('100'); // just before the fighting
  await page.click('#rpSpeed [data-x="4"]');
  await page.waitForFunction(() => window.__evs.some(e => e.type === 'shot'), null, { timeout: 15_000 });
  const evs = await page.evaluate(() => window.__evs.map(e => ({ type: e.type, replay: e.replay, k: e.k })));
  expect(evs.every(e => e.replay)).toBe(true);
  expect(evs.every((e, i) => !i || e.k >= evs[i - 1].k)).toBe(true); // in order
  // the log lists the turn's radio lines; tapping one jumps a moment before it
  await page.click('#rpLogBtn');
  await expect(page.locator('#rpLog')).toBeVisible();
  const line = page.locator('#rpLines [data-k]').nth(2);
  const k = +(await line.getAttribute('data-k'));
  const lb = await line.boundingBox(); expect(lb.height).toBeGreaterThanOrEqual(44);
  await line.click();
  const s = await state(page);
  expect(s.t).toBeGreaterThanOrEqual(Math.max(0, k / 10 - 1) - 0.001); expect(s.t).toBeLessThan(k / 10 + 1);
  expect(s.playing).toBe(true);
  await expect(page.locator('#rpLog')).toBeHidden();
  g.check();
});

test('the last three turns stay replayable; the log switches between them', async ({ page }) => {
  const g = await openGame(page);
  await rushTurns(page, 4);
  expect((await page.evaluate(() => window.__pc.replays())).map(r => r.turn)).toEqual([2, 3, 4]);
  await page.click('#replayBtn'); await page.click('#rpLogBtn');
  await expect(page.locator('#rpTurns button')).toHaveText(['Turn 2', 'Turn 3', 'Turn 4']);
  await page.click('#rpTurns button >> nth=0');
  expect(await state(page)).toMatchObject({ turn: 2, on: true, playing: false });
  await expect(page.locator('#rpTime')).toHaveText('T2 0:00');
  g.check();
});

test('replay bar: fits 390x780, 44 px targets, no text under 11 px, no taller than the tray', async ({ page }) => {
  const g = await openGame(page);
  await rushTurns(page, 1);
  const trayH = (await page.locator('#tray').boundingBox()).height;
  await page.click('#replayBtn');
  const box = await page.locator('#replay').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390); expect(box.y + box.height).toBeLessThanOrEqual(780);
  expect(box.height).toBeLessThanOrEqual(trayH + 1);
  await page.click('#rpLogBtn');
  const bad = await page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('#replay button, #replay input')) { const r = b.getBoundingClientRect(); if (r.width && (r.height < 44 || r.width < 44)) out.push(`${b.id || b.textContent}: ${r.width}x${r.height}`); if (r.right > 390) out.push(`${b.id} overflows`); }
    for (const el of document.querySelectorAll('#replay *')) { if (!el.getBoundingClientRect().width || !el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue; const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 11) out.push(`${el.tagName} ${fs}px`); }
    return out;
  });
  expect(bad).toEqual([]);
  g.check();
});

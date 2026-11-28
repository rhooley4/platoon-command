import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

// Scenarios put the weapons squad (WS) south of the village wall squad (E1, behind the wall at y = 452).
// E1 is the only enemy left and holds its fire (no ammo), so nothing but the test's own setup moves the numbers.
const onlyE1 = page => page.evaluate(() => {
  const P = window.__pc, E1 = P.enemies().find(e => e.id === 'E1');
  for (const e of P.enemies()) if (e !== E1) e.dead = true;
  for (const s of E1.soldiers) s.ammo = 0;
  P.updateFog();
  return E1.seen;
});
const gunAmmo = page => page.evaluate(() => window.__pc.teams().find(t => t.id === 'WS').soldiers.filter(s => s.w === 'M240').reduce((n, s) => n + s.ammo, 0));
const rifleAmmo = page => page.evaluate(() => window.__pc.teams().find(t => t.id === 'WS').soldiers.filter(s => s.w === 'M4').reduce((n, s) => n + s.ammo, 0));

test('weapons squad: ordered as one element, it has two M240B gun teams and two Javelin teams with missiles', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const t = window.__pc.teams().find(t => t.id === 'WS');
    return { tag: t.tag, n: t.soldiers.length, teams: t.soldiers.map(s => s.team), jav: t.jav.map(j => [j.team, j.left]), guns: t.soldiers.filter(s => s.w === 'M240').map(s => s.ammo), smokes: t.smokes };
  });
  expect(r.tag).toBe('Wpn');
  expect(r.n).toBe(9);
  expect(r.teams).toEqual(['', 'G1', 'G1', 'G2', 'G2', 'J1', 'J1', 'J2', 'J2']);
  expect(r.jav).toEqual([['J1', 2], ['J2', 2]]);
  expect(r.guns).toEqual([900, 900]);
  // the card and the marker read "Wpn"; selecting it works like any squad
  await page.locator('#teams [data-t="WS"]').click();
  expect(await page.evaluate(() => window.__pc.sel().id)).toBe('WS');
  await expect(page.locator('#hint')).toContainText('4 Javelins');
  g.check();
});

test('M240: cannot fire while moving, fires only after setup', async ({ page }) => {
  const g = await openGame(page, { seed: 3 });
  await place(page, 'WS', 522, 660);
  expect(await onlyE1(page)).toBe(true);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS');
    for (const j of t.jav) j.left = 0; // guns only
    t.path = [{ x: 522, y: 600, order: 'advance', pace: 'careful', mv: 'move', roe: 'free', rate: 'auto', leg: 0 }];
    P.sim(20);
    const moved = t.y < 650, gun = t.soldiers.filter(s => s.w === 'M240').reduce((n, s) => n + s.ammo, 0);
    t.path = []; // halt: the guns come down facing north, toward E1
    P.sim(4);
    const at4 = t.soldiers.filter(s => s.w === 'M240').reduce((n, s) => n + s.ammo, 0), ready4 = P.gunReady('WS');
    P.sim(4);
    return { moved, gun, at4, ready4, ready8: P.gunReady('WS') };
  });
  expect(r.moved).toBe(true);
  expect(r.gun).toBe(1800); // no gun fire on the move
  expect(r.at4).toBe(1800); // still setting up 4 s after stopping
  expect(r.ready4).toBe(false);
  expect(r.ready8).toBe(true);
  expect(await gunAmmo(page)).toBeLessThan(1800); // firing once set up
  expect(await rifleAmmo(page)).toBeLessThan(7 * 210); // the rest of the squad fired its M4s throughout
  g.check();
});

test('M240: ignores targets outside its arc; re-laying onto a tapped target takes a new setup', async ({ page }) => {
  const g = await openGame(page, { seed: 4 });
  await place(page, 'WS', 522, 620);
  expect(await onlyE1(page)).toBe(true);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS');
    for (const j of t.jav) j.left = 0;
    t.gunH = Math.PI; // guns laid west; E1 is due north
    const arc = P.gunArc('WS');
    P.sim(10);
    const gun10 = t.soldiers.filter(s => s.w === 'M240').reduce((n, s) => n + s.ammo, 0);
    P.suppress('WS', 'E1'); // the player taps E1: guns re-lay onto it
    P.sim(4);
    const gun14 = t.soldiers.filter(s => s.w === 'M240').reduce((n, s) => n + s.ammo, 0);
    P.sim(4);
    return { arcW: arc.w, gun10, gun14, gunH: t.gunH };
  });
  expect(r.arcW).toBeCloseTo(Math.PI / 2, 5);
  expect(r.gun10).toBe(1800);
  expect(await rifleAmmo(page)).toBeLessThan(7 * 210); // riflemen are not bound by the gun arc
  expect(r.gunH).toBeCloseTo(-Math.PI / 2, 1); // now laid north
  expect(r.gun14).toBe(1800); // re-laying: not yet
  expect(await gunAmmo(page)).toBeLessThan(1800);
  g.check();
});

test('M240: the weapons squad suppresses a target faster than a rifle squad', async ({ page }) => {
  const g = await openGame(page);
  const sup = async (id, seed) => {
    await page.evaluate(n => { window.__pc.seed(n); window.__pc.reset(); }, seed);
    await place(page, id, 522, 620);
    await onlyE1(page);
    return page.evaluate(id => {
      const P = window.__pc, t = P.teams().find(t => t.id === id), E1 = P.enemies().find(e => e.id === 'E1');
      if (t.jav) for (const j of t.jav) j.left = 0;
      for (const o of P.teams()) if (o !== t) o.dead = true; // only the element under test fires (the guns reach 800 m)
      t.gunH = -Math.PI / 2; E1.sup = 0;
      P.sim(3);
      return E1.sup;
    }, id);
  };
  // E1's suppression after 3 s of fire from the same spot, averaged over five seeds (hits add suppression too,
  // so single seeds are noisy).
  let ws = 0, rifle = 0;
  for (const seed of [11, 12, 13, 14, 15]) { ws += await sup('WS', seed); rifle += await sup('1', seed); }
  expect(ws).toBeGreaterThan(rifle * 1.5);
  g.check();
});

test('Javelin: minimum and maximum range', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, J = P.javRules(), o = { x: 0, y: 0 };
    return { J, close: P.javelinCheck(o, { x: 50, y: 0 }), near: P.javelinCheck(o, { x: 70, y: 0 }), far: P.javelinCheck(o, { x: 1999, y: 0 }), beyond: P.javelinCheck(o, { x: 2100, y: 0 }) };
  });
  expect(r.J.min).toBe(65); // FM 3-22.37
  expect(r.J.max).toBe(2000);
  expect([r.close, r.near, r.far, r.beyond]).toEqual(['min', 'ok', 'ok', 'max']);
  // in play: 45 m from E1, inside minimum range, the teams hold their missiles even when ordered onto it
  await place(page, 'WS', 522, 490);
  await onlyE1(page);
  const left = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS');
    for (const s of t.soldiers) s.ammo = 0;
    P.suppress('WS', 'E1'); P.sim(10);
    return t.jav.reduce((n, j) => n + j.left, 0);
  });
  expect(left).toBe(4);
  g.check();
});

test('Javelin: a hit on an enemy behind a wall causes casualties despite heavy cover; missiles run out', async ({ page }) => {
  const g = await openGame(page, { seed: 2 });
  await place(page, 'WS', 522, 620);
  expect(await onlyE1(page)).toBe(true);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS'), E1 = P.enemies().find(e => e.id === 'E1');
    for (const s of t.soldiers) s.ammo = 0; // no gun or rifle fire: any harm comes from Javelins
    const cover = P.coverFrom(E1, t);
    P.suppress('WS', 'E1'); // Javelins are command-operated: the player taps the target
    P.sim(0.3);
    const inFlight = P.missiles().length, left0 = t.jav.reduce((n, j) => n + j.left, 0);
    P.sim(10);
    const hurt = E1.soldiers.filter(s => s.st !== 'ok').length, sup = E1.sup;
    P.sim(80, () => E1.dead);
    return { cover, inFlight, left0, hurt, sup, left: t.jav.map(j => j.left) };
  });
  expect(r.cover).toBe('heavy');
  expect(r.inFlight).toBe(1); // one missile in the air per target
  expect(r.left0).toBe(3); // count decrements
  expect(r.hurt).toBeGreaterThan(0);
  expect(r.left.every(n => n >= 0)).toBe(true);
  g.check();
});

test('Javelin: never fires on its own (even on fire at will), only at the enemy the player taps', async ({ page }) => {
  const g = await openGame(page, { seed: 2 });
  await place(page, 'WS', 522, 620);
  await onlyE1(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS');
    for (const s of t.soldiers) s.ammo = 0;
    t.roe = 'free'; P.sim(10); // E1 is seen, in range and behind a wall, but nobody ordered a Javelin shot
    const held = t.jav.reduce((n, j) => n + j.left, 0);
    P.suppress('WS', 'E1'); P.sim(3);
    return { held, after: t.jav.reduce((n, j) => n + j.left, 0) };
  });
  expect(r.held).toBe(4);
  expect(r.after).toBeLessThan(4);
  g.check();
});

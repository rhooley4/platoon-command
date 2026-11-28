import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

// Draw a route for 1st Squad by dragging from its marker (selects it too).
async function drawRoute(page, dx = 50, dy = -150) {
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '1'));
  await page.mouse.move(m.x, m.y); await page.mouse.down();
  await page.mouse.move(m.x + dx, m.y + dy, { steps: 10 }); await page.mouse.up();
}
// Extend 1st Squad's route by dragging from its end (adds a new leg).
async function extendRoute(page, dx, dy) {
  const [ex, ey] = await page.evaluate(() => { const t = window.__pc.teams()[0], e = t.path.at(-1); return window.__pc.toS(e.x, e.y); });
  await page.mouse.move(ex, ey); await page.mouse.down();
  await page.mouse.move(ex + dx, ey + dy, { steps: 10 }); await page.mouse.up();
}
const lastLeg = page => page.evaluate(() => { const t = window.__pc.teams()[0], lg = t.path.at(-1).leg; return t.path.filter(q => q.leg === lg).map(q => ({ order: q.order, pace: q.pace, mv: q.mv, roe: q.roe, rate: q.rate })); });

test('each order preset sets pace, movement, posture and rate on the last leg', async ({ page }) => {
  const g = await openGame(page);
  await drawRoute(page);
  const presets = await page.evaluate(() => window.__pc.orders());
  // new routes start as Advance
  for (const q of await lastLeg(page)) expect(q).toEqual({ order: 'advance', pace: 'normal', mv: 'contact', roe: 'free', rate: 'auto' });
  const want = { advance: ['normal', 'contact', 'free', 'auto'], sneak: ['careful', 'contact', 'hold', 'auto'], rush: ['rush', 'move', 'ret', 'auto'], assault: ['rush', 'assault', 'free', 'rapid'] };
  for (const [o, [pace, mv, roe, rate]] of Object.entries(want)) {
    await page.click(`#orders [data-o="${o}"]`);
    await expect(page.locator(`#orders [data-o="${o}"]`)).toHaveClass(/\bon\b/);
    const leg = await lastLeg(page);
    expect(leg.length).toBeGreaterThan(0);
    for (const q of leg) expect(q).toEqual({ order: o, pace, mv, roe, rate });
    expect(presets[o]).toMatchObject({ pace, mv, roe, rate });
  }
  // Hold applies to the element: it clears the route, fires at will with aimed fire
  await page.click('#orders [data-o="hold"]');
  const h = await page.evaluate(() => { const t = window.__pc.teams()[0]; return { n: t.path.length, order: t.order, roe: t.roe, rate: t.rate }; });
  expect(h).toEqual({ n: 0, order: 'hold', roe: 'free', rate: 'aimed' });
  await expect(page.locator('#orders')).toBeHidden(); // no route: compact bar
  await expect(page.locator('#hold')).toHaveClass(/\bon\b/);
  // a holding squad given a new route advances
  await drawRoute(page);
  for (const q of await lastLeg(page)) expect(q.order).toBe('advance');
  g.check();
});

test('legs keep their own orders: Rush across the open, then Sneak into the woods', async ({ page }) => {
  const g = await openGame(page);
  await drawRoute(page);
  await page.click('#orders [data-o="rush"]');
  await extendRoute(page, 90, -60);
  // the new leg inherits Rush until changed; then Sneak applies to it alone
  expect((await lastLeg(page))[0].order).toBe('rush');
  await page.click('#orders [data-o="sneak"]');
  const r = await page.evaluate(() => { const P = window.__pc, t = P.teams()[0]; return { legs: P.legsOf(t).map(g => [g.name, g.pace, g.mv, g.roe]), hint: document.getElementById('hint').textContent }; });
  expect(r.legs).toEqual([['Rush', 'rush', 'move', 'ret'], ['Sneak', 'careful', 'contact', 'hold']]);
  expect(r.hint).toContain('Rush → Sneak');
  // walking the route, the squad takes on each leg's settings in turn
  await page.evaluate(() => { for (const e of window.__pc.enemies()) e.dead = true; window.__pc.sim(200); });
  const after = await page.evaluate(() => { const t = window.__pc.teams()[0]; return [t.order, t.pace, t.roe]; });
  expect(after).toEqual(['sneak', 'careful', 'hold']);
  g.check();
});

test('details sheet changes one setting on the last leg and marks it custom', async ({ page }) => {
  const g = await openGame(page);
  await drawRoute(page);
  await page.click('#orders [data-o="sneak"]');
  await page.click('#more');
  await expect(page.locator('#sheet')).toBeVisible();
  await expect(page.locator('#sheet [data-k="pace"] [data-v="careful"]')).toHaveClass(/\bon\b/);
  await page.click('#sheet [data-k="pace"] [data-v="normal"]');
  await page.click('#sheet [data-k="rate"] [data-v="sustained"]');
  const r = await page.evaluate(() => { const P = window.__pc, t = P.teams()[0]; return { leg: P.legsOf(t).map(g => [g.name, g.custom, g.pace, g.roe, g.rate]) }; });
  expect(r.leg).toEqual([['Sneak', true, 'normal', 'hold', 'sustained']]);
  // every sheet button is a 44 px target and the sheet fits the phone
  const b = await page.evaluate(() => [...document.querySelectorAll('#sheet button')].map(b => { const q = b.getBoundingClientRect(); return [q.width, q.height, q.right]; }));
  for (const [w, h, right] of b) { expect(w).toBeGreaterThanOrEqual(44); expect(h).toBeGreaterThanOrEqual(44); expect(right).toBeLessThanOrEqual(390); }
  await page.click('#shDone');
  await expect(page.locator('#sheet')).toBeHidden();
  g.check();
});

test('tapping a spotted enemy suppresses it and clears the route; tapping it again cancels', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '2', 420, 600); // in view of the village wall position (E1)
  await page.evaluate(() => window.__pc.select('2'));
  expect(await page.evaluate(() => window.__pc.enemies().find(e => e.id === 'E1').spotted)).toBe(true);
  // give it a route first by tapping ground
  const [gx, gy] = await page.evaluate(() => window.__pc.toS(400, 640));
  await page.mouse.click(gx, gy);
  expect(await page.evaluate(() => window.__pc.teams()[1].path.length)).toBeGreaterThan(0);
  const em = await page.evaluate(() => window.__pc.enemyMarker('E1'));
  await page.mouse.click(em.x, em.y);
  const on = await page.evaluate(() => { const t = window.__pc.teams()[1]; return { mode: t.mode, supp: t.supp, id: t.suppId, n: t.path.length }; });
  expect(on.mode).toBe('suppress');
  expect(on.id).toBe('E1');
  expect(on.n).toBe(0);
  expect(Math.hypot(on.supp.x - 522, on.supp.y - 445)).toBeLessThan(1);
  await expect(page.locator('#hint')).toContainText('suppresses the enemy rifle squad');
  // suppressing fires rapid
  expect(await page.evaluate(() => window.__pc.rateFor('2', 180))).toBe('rapid');
  await page.mouse.click(em.x, em.y);
  expect(await page.evaluate(() => { const t = window.__pc.teams()[1]; return [t.mode, t.supp]; })).toEqual(['move', null]);
  // tapping ground still plots waypoints (and ends any suppression)
  await page.mouse.click(em.x, em.y);
  await page.mouse.click(gx, gy);
  expect(await page.evaluate(() => { const t = window.__pc.teams()[1]; return [t.mode, t.path.length > 0]; })).toEqual(['move', true]);
  // there is no Suppress button any more
  expect(await page.locator('button', { hasText: /^Suppress$/ }).count()).toBe(0);
  g.check();
});

test('automatic rate of fire: rapid when assaulting, aimed at long range or low on ammo', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0], R = (d, w) => P.rateFor('1', d, w);
    const out = {};
    P.order('1', 'advance');
    out.close = R(100); out.long = R(250); out.mgMid = R(250, 'M249'); out.mgLong = R(400, 'M249');
    P.order('1', 'assault'); out.assault = R(250);
    P.setDetail('1', 'rate', 'auto'); out.assaultAuto = R(250); // auto rate still goes rapid in the assault
    P.order('1', 'hold'); out.hold = R(50);
    P.order('1', 'assault');
    for (const s of t.soldiers) s.ammo = s.w === 'M249' ? 100 : 30; // ~16% of the basic load
    out.lowAmmo = R(50);
    return out;
  });
  expect(r).toEqual({ close: 'sustained', long: 'aimed', mgMid: 'sustained', mgLong: 'aimed', assault: 'rapid', assaultAuto: 'rapid', hold: 'aimed', lowAmmo: 'aimed' });
  g.check();
});

// Scenario for automatic smoke: 1st Squad rushes north across open ground; the village wall squad (E1) is the
// only known enemy and holds its fire, so the only incoming fire is what the test applies.
async function smokeScenario(page, x, y, to) {
  await place(page, '1', x, y);
  return page.evaluate(([to]) => {
    const P = window.__pc, t = P.teams()[0], E1 = P.enemies()[0];
    for (const e of P.enemies()) if (e !== E1) e.dead = true;
    E1.spotted = true; for (const s of E1.soldiers) s.ammo = 0;
    t.path = P.astar(t, to).map(q => ({ ...q, leg: 0 })); P.order('1', 'rush');
    return P.coverFrom(t, E1);
  }, [to]);
}
const underFire = (page, secs) => page.evaluate(secs => {
  const P = window.__pc, t = P.teams()[0];
  for (let i = 0; i < secs; i++) { P.incoming(t, 2); P.sim(1); }
  return { thrown: 4 - t.smokes, clouds: P.smokes().length, left: t.smokes };
}, secs);

test('auto smoke: a squad rushing across open ground under fire throws one smoke', async ({ page }) => {
  const g = await openGame(page);
  expect(await smokeScenario(page, 360, 720, { x: 360, y: 620 })).toBe('none');
  const r = await underFire(page, 12);
  expect(r.thrown).toBe(1); // once, not every second
  expect(r.clouds).toBe(1);
  const pos = await page.evaluate(() => { const k = window.__pc.smokes()[0], t = window.__pc.teams()[0]; return { k, t: { x: t.x, y: t.y } }; });
  expect(pos.k.x).toBeGreaterThan(360); // thrown toward the shooter (northeast)
  expect(pos.k.y).toBeLessThan(720);
  g.check();
});

test('auto smoke: not when the squad has cover or is out of smoke, nor when not under fire', async ({ page }) => {
  const g = await openGame(page);
  // in the west woods: light cover from the village
  expect(await smokeScenario(page, 200, 400, { x: 220, y: 340 })).not.toBe('none');
  expect((await underFire(page, 8)).thrown).toBe(0);
  await page.evaluate(() => window.__pc.reset());
  // in the open, but no smoke left
  await smokeScenario(page, 360, 720, { x: 360, y: 620 });
  await page.evaluate(() => { window.__pc.teams()[0].smokes = 0; });
  expect((await underFire(page, 8)).clouds).toBe(0);
  await page.evaluate(() => window.__pc.reset());
  // in the open with smoke, but nobody shooting at it
  await smokeScenario(page, 360, 720, { x: 360, y: 620 });
  expect(await page.evaluate(() => { window.__pc.sim(8); return window.__pc.smokes().length; })).toBe(0);
  g.check();
});

test('grenades: an assaulting squad hurts an enemy behind a wall; it carries only four', async ({ page }) => {
  const g = await openGame(page, { seed: 5 });
  await place(page, '1', 522, 472); // 27 m south of the village wall squad, the wall between them
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0], E1 = P.enemies()[0];
    for (const e of P.enemies()) if (e !== E1) e.dead = true;
    E1.spotted = true;
    for (const s of E1.soldiers) s.ammo = 0; // E1 holds fire so the squad is not pinned
    for (const s of t.soldiers) s.ammo = 0; // no rifle fire: any harm comes from grenades
    const cover = P.coverFrom(E1, t), g0 = t.grenades;
    P.order('1', 'assault'); P.sim(40);
    const hurt = E1.soldiers.filter(s => s.st !== 'ok').length;
    return { cover, g0, left: t.grenades, hurt, sup: E1.sup };
  });
  expect(r.cover).toBe('heavy');
  expect(r.g0).toBe(4);
  expect(r.left).toBe(0); // all four thrown in 40 s, and no more
  expect(r.hurt).toBeGreaterThan(0);
  g.check();
});

test('grenades: only assaulting squads throw them, and only at enemies in heavy cover within 30 m', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 522, 472);
  const r = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0], E1 = P.enemies()[0];
    for (const e of P.enemies()) if (e !== E1) e.dead = true;
    E1.spotted = true; for (const s of E1.soldiers) s.ammo = 0; for (const s of t.soldiers) s.ammo = 0;
    P.order('1', 'hold'); P.sim(10); const holding = t.grenades;
    return { holding };
  });
  expect(r.holding).toBe(4);
  await place(page, '1', 470, 445); // west of E1: its open flank, no heavy cover from here
  const f = await page.evaluate(() => { const P = window.__pc, t = P.teams()[0]; P.order('1', 'assault'); P.sim(10); return t.grenades; });
  expect(f).toBe(4);
  g.check();
});

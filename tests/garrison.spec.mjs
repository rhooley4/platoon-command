import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

// Building 8: the house just south of the village wall squad (E1), ~48 m from it. E5 garrisons the village south house.
const HOUSE = [554, 481], E5_HOUSE = [617, 492];

test('garrisoned squad takes far fewer hits than the same squad in the open', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(([hx, hy]) => {
    const P = window.__pc;
    // 1st Squad holds fire 48 m from the village wall squad (E1), either in the house or in the open; 60 s of E1's fire
    const run = (inHouse, seed) => {
      P.seed(seed); P.reset(); const t = P.teams()[0], E1 = P.enemies()[0];
      for (const e of P.enemies()) if (e !== E1) e.dead = true;
      for (const o of P.teams()) if (o !== t) o.dead = true;
      const c = inHouse ? { x: hx, y: hy } : { x: 522, y: 500 };
      t.x = c.x; t.y = c.y; t.soldiers.forEach(s => { s.x = c.x; s.y = c.y; });
      if (inHouse) t.garrison = P.buildingAt(hx, hy);
      t.roe = 'hold'; P.updateFog(); P.sim(1); E1.sup = 0; P.sim(60);
      return t.soldiers.filter(s => s.st !== 'ok').length;
    };
    let open = 0, house = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) { open += run(false, seed); house += run(true, seed); }
    return { open, house };
  }, HOUSE);
  expect(r.open).toBeGreaterThanOrEqual(8);
  expect(r.house * 2).toBeLessThan(r.open); // currently ~1/3
  g.check();
});

test('a route ending on a building enters it; any new route leaves it', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 480, 520);
  const r = await page.evaluate(([hx, hy]) => {
    const P = window.__pc, t = P.teams()[0], bi = P.buildingAt(hx, hy);
    for (const e of P.enemies()) e.dead = true;
    P.tapRoute('1', hx, hy);
    const last = t.path.at(-1);
    P.sim(60);
    const inside = t.soldiers.every(s => P.cell(s.x, s.y) === 2 && P.buildingAt(s.x, s.y) === bi), g1 = t.garrison;
    const hint = (P.select('1'), document.getElementById('hint').textContent);
    P.tapRoute('1', 470, 560);
    const leg0 = t.path[0], door = P.doorOf(bi);
    P.sim(60);
    return { bi, enter: last.enter, g1, inside, hint, out: leg0.x === door.x && leg0.y === door.y, g2: t.garrison, cellNow: P.cell(t.x, t.y) };
  }, HOUSE);
  expect(r.enter).toBe(r.bi);
  expect(r.g1).toBe(r.bi);
  expect(r.inside).toBe(true);
  expect(r.hint).toContain('holds the building');
  expect(r.out).toBe(true); // leaves by the door
  expect(r.g2).toBeNull();
  expect(r.cellNow).not.toBe(2);
  g.check();
});

test('dragging a route onto a building plans to enter it', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 500, 560);
  await page.evaluate(() => { for (const e of window.__pc.enemies()) e.dead = true; window.__pc.setZoom(2); window.__pc.select('1'); });
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '1'));
  const [hx, hy] = await page.evaluate(([x, y]) => window.__pc.toS(x, y), HOUSE);
  await page.mouse.move(m.x, m.y); await page.mouse.down();
  await page.mouse.move(hx, hy, { steps: 12 }); await page.mouse.up();
  const r = await page.evaluate(([x, y]) => { const t = window.__pc.teams()[0]; return { enter: t.path.at(-1).enter, bi: window.__pc.buildingAt(x, y) }; }, HOUSE);
  expect(r.enter).toBe(r.bi);
  await expect(page.locator('#hint')).toContainText('then into the building');
  g.check();
});

test('capacity: one squad per building', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 480, 520);
  await place(page, '2', 600, 560);
  const r = await page.evaluate(([hx, hy, ex, ey]) => {
    const P = window.__pc, [a, b] = P.teams(), bi = P.buildingAt(hx, hy);
    for (const e of P.enemies()) if (e.id !== 'E5') e.dead = true;
    for (const s of P.enemies().find(e => e.id === 'E5').soldiers) s.ammo = 0;
    for (const t of P.teams()) { for (const s of t.soldiers) s.ammo = 0; t.grenades = 0; if (t.jav) for (const j of t.jav) j.left = 0; } // nobody fights
    P.tapRoute('1', hx, hy); P.order('1', 'rush'); // Rush: Advance would halt at first contact
    P.tapRoute('2', hx, hy); // refused while 1st Squad is ordered in
    const refusedPlanned = !b.path.length || b.path.at(-1).enter == null;
    P.sim(60);
    P.tapRoute('2', hx, hy); // refused while 1st Squad holds it
    const refusedHeld = !b.path.length || b.path.at(-1).enter == null;
    // an enemy garrison nobody has spotted: the order is accepted, but the squad stops at the door
    const E5 = P.enemies().find(e => e.id === 'E5'), ei = P.buildingAt(ex, ey);
    E5.spotted = false; b.path = []; P.tapRoute('2', ex, ey); P.order('2', 'rush');
    const planned = b.path.at(-1).enter === ei;
    P.sim(60, () => !b.path.length);
    return { cap: P.buildingCap(), occ: P.occupants(bi), refusedPlanned, refusedHeld, planned, bG: b.garrison, eOcc: P.occupants(ei), toast: document.getElementById('toast').textContent };
  }, [...HOUSE, ...E5_HOUSE]);
  expect(r.cap).toBe(1);
  expect(r.occ).toEqual(['1']);
  expect(r.refusedPlanned).toBe(true);
  expect(r.refusedHeld).toBe(true);
  expect(r.planned).toBe(true);
  expect(r.bG).toBeNull();
  expect(r.eOcc).toEqual(['E5']);
  g.check();
});

test('garrisons fire from the building at targets they can see from its walls', async ({ page }) => {
  const g = await openGame(page, { seed: 3 });
  const r = await page.evaluate(([hx, hy]) => {
    const P = window.__pc, t = P.teams()[0], E1 = P.enemies()[0];
    for (const e of P.enemies()) if (e !== E1) e.dead = true;
    t.x = hx; t.y = hy; t.garrison = P.buildingAt(hx, hy); t.soldiers.forEach(s => { s.x = hx; s.y = hy; });
    for (const s of E1.soldiers) s.ammo = 0;
    P.updateFog(); P.sim(1);
    const a0 = t.soldiers.reduce((n, s) => n + s.ammo, 0); P.sim(10);
    const poly = P.visPoly(t); let far = 0; for (let i = 0; i < poly.length; i += 2) far = Math.max(far, Math.hypot(poly[i] - hx, poly[i + 1] - hy));
    return { seen: E1.seen, fired: a0 - t.soldiers.reduce((n, s) => n + s.ammo, 0), sees: P.sees(E1, t), far };
  }, HOUSE);
  expect(r.seen).toBe(true);
  expect(r.fired).toBeGreaterThan(0);
  expect(r.sees).toBe(true); // and the enemy can see it at its windows
  expect(r.far).toBeGreaterThan(150); // its view (fog of war) reaches out through the windows
  g.check();
});

test('counters: grenades and Javelins still hurt a garrisoned enemy', async ({ page }) => {
  const g = await openGame(page, { seed: 5 });
  // reset after seeding: the page-load reset drew the soldiers' fire cooldowns from unseeded randomness, which made
  // this test fail about 1 run in 15
  await page.evaluate(() => { window.__pc.seed(5); window.__pc.reset(); window.__pc.seed(5); });
  // grenades: 1st Squad assaults from 26 m south of E5's house (between it and the outpost wall), no rifle fire
  await place(page, '1', 617, 518);
  const n = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0], E5 = P.enemies().find(e => e.id === 'E5');
    for (const e of P.enemies()) if (e !== E5) e.dead = true;
    E5.spotted = true; for (const s of E5.soldiers) s.ammo = 0; for (const s of t.soldiers) s.ammo = 0;
    const cover = P.coverFrom(E5, t);
    P.order('1', 'assault'); P.sim(40);
    return { cover, thrown: 4 - t.grenades, hurt: E5.soldiers.filter(s => s.st !== 'ok').length };
  });
  expect(n.cover).toBe('heavy');
  expect(n.thrown).toBeGreaterThan(0);
  expect(n.hurt).toBeGreaterThan(0);
  // Javelin: the weapons squad ~120 m south (garrisons are spotted only inside 150 m), no gun or rifle fire
  await page.evaluate(() => { window.__pc.seed(6); window.__pc.reset(); });
  await place(page, 'WS', 617, 620);
  const j = await page.evaluate(() => {
    const P = window.__pc, t = P.teams().find(t => t.id === 'WS'), E5 = P.enemies().find(e => e.id === 'E5');
    for (const e of P.enemies()) if (e !== E5) e.dead = true;
    for (const s of E5.soldiers) s.ammo = 0; for (const s of t.soldiers) s.ammo = 0;
    P.updateFog(); P.suppress('WS', 'E5'); P.sim(30);
    return { seen: E5.seen, fired: 4 - t.jav.reduce((n, j) => n + j.left, 0), hurt: E5.soldiers.filter(s => s.st !== 'ok').length };
  });
  expect(j.fired).toBeGreaterThan(0);
  expect(j.hurt).toBeGreaterThan(0);
  g.check();
});

// Owner decision: a garrison is harder to spot than a squad lying in the open (150 m vs 200 m), unless it fires.
test('garrisoned squads are spotted only within 150 m unless they fire', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, E5 = P.enemies().find(e => e.id === 'E5'), t = P.teams()[0];
    const at = (x, y) => { t.x = x; t.y = y; return P.sees(t, E5); };
    const out = {};
    for (const [dx, dy] of [[0, 1], [-1, 0], [1, 0], [0, -1], [-0.7, 0.7], [0.7, 0.7]]) {
      const far = at(E5.x + dx * 180, E5.y + dy * 180), near = at(E5.x + dx * 130, E5.y + dy * 130);
      if (!far && near) { out.ok = true; break; } // found a clear line of sight: hidden at 180 m, seen at 130 m
    }
    E5.lastFire = P.clock(); out.firedFar = at(t.x + (t.x - E5.x) * 0.38, t.y + (t.y - E5.y) * 0.38); // ~180 m out on the same line
    return out;
  });
  expect(r.ok).toBe(true);
  expect(r.firedFar).toBe(true);
  g.check();
});

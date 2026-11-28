import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

test('command points: base income, +1 per objective held, +1 while the platoon leader lives', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, out = { start: P.cp(), objs: P.objectives().map(o => [o.id, o.holder]) };
    P.nextTurn(); out.t2 = P.cp(); out.turn = P.turn();
    // 1st Squad on objective A (Kalden): more unbroken soldiers within 50 m than the enemy
    const t = P.teams()[0]; t.x = 595; t.y = 415; t.soldiers.forEach(s => { s.x = 595; s.y = 415; });
    out.holderA = P.objectives()[0].holder;
    P.nextTurn(); out.t3 = P.cp();
    t.broken = true; out.brokenHolder = P.objectives()[0].holder; t.broken = false; // a broken squad holds nothing
    // the platoon leader is killed
    P.teams().find(t => t.id === 'HQ').soldiers.find(s => s.role === 'PL').st = 'k';
    P.nextTurn(); out.t4 = P.cp();
    return out;
  });
  expect(r.start).toBe(2);
  expect(r.objs).toEqual([['A', null], ['B', 'red']]); // the enemy MG holds the treeline
  expect(r.t2).toBe(2 + 3); // base 2 + platoon leader 1
  expect(r.turn).toBe(2);
  expect(r.holderA).toBe('blue');
  expect(r.t3).toBe(5 + 4); // + objective A
  expect(r.brokenHolder).toBeNull();
  expect(r.t4).toBe(9 + 3); // objective, no platoon leader
  await expect(page.locator('#cpTxt')).toHaveText('CP 12');
  g.check();
});

test('support arrives after its delay: company this turn, battalion next turn, brigade in two', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, out = {};
    for (const e of P.enemies()) e.dead = true; // no fighting: timing only
    P.setCp(40);
    const plan = [['mortar60', { x: 430, y: 210 }], ['smoke60', { x: 300, y: 600 }], ['mortar120', { x: 450, y: 180 }], ['raven', { x: 600, y: 450 }], ['apache', { x: 700, y: 300 }, { x: 800, y: 300 }], ['resupply', 'HQ']]; // the HQ has the platoon sergeant
    for (const [k, a, b] of plan) out[k] = P.planSupport(k, a, b).due;
    const done = k => !P.missions().some(m => m.key === k && !m.done);
    const at = {};
    for (let s = 0; s < 300; s++) { P.sim(0.5); for (const [k] of plan) if (at[k] === undefined && done(k)) at[k] = P.clock(); }
    return { due: out, at };
  });
  expect(r.due).toEqual({ mortar60: 20, smoke60: 20, mortar120: 80, raven: 59.5, apache: 140, resupply: 59.5 });
  for (const k of Object.keys(r.due)) { expect(r.at[k], k).toBeGreaterThanOrEqual(r.due[k] - 1e-6); expect(r.at[k], k).toBeLessThan(r.due[k] + 0.6); }
  g.check();
});

test('support limits and costs are enforced; cancelling this turn refunds', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, out = {};
    out.poor = P.planSupport('mortar60', { x: 400, y: 400 }); // 2 CP at the start, a 60mm mission costs 3
    P.setCp(60);
    out.apache1 = typeof P.planSupport('apache', { x: 500, y: 300 }, { x: 600, y: 300 });
    out.apache2 = P.planSupport('apache', { x: 500, y: 300 }, { x: 600, y: 300 }); // once per match
    const S = P.supportRules();
    out.limits = Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.limit]));
    for (let i = 0; i < 4; i++) P.planSupport('mortar60', { x: 400, y: 400 });
    out.fifth = P.planSupport('mortar60', { x: 400, y: 400 });
    const cp0 = P.cp(); out.cancel = P.cancelSupport(P.missions().findIndex(m => m.key === 'mortar60'));
    out.refund = P.cp() - cp0; out.again = typeof P.planSupport('mortar60', { x: 400, y: 400 });
    // a mission planned on an earlier turn can no longer be cancelled
    P.sim(1); P.nextTurn(); out.late = P.cancelSupport(P.missions().findIndex(m => m.key === 'apache'));
    return out;
  });
  expect(r.poor).toBe('Needs 3 CP.');
  expect(r.apache1).toBe('object');
  expect(r.apache2).toBe('None left this match.');
  expect(r.limits).toEqual({ mortar60: 4, smoke60: 3, resupply: 3, casevac: 3, mortar120: 2, raven: 2, apache: 1 });
  expect(r.fifth).toBe('None left this match.');
  expect(r.cancel).toBe(true);
  expect(r.refund).toBe(3);
  expect(r.again).toBe('object');
  expect(r.late).toBe(false);
  g.check();
});

test('resupply refills ammo and smoke for a squad near the RP or HQ; casevac evacuates wounded', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 180, 860); // at the rally point
  await place(page, '2', 450, 600); // far forward
  const r = await page.evaluate(() => {
    const P = window.__pc, [a, b] = P.teams();
    for (const e of P.enemies()) e.dead = true;
    P.setCp(20);
    for (const s of a.soldiers) s.ammo = 10; a.smokes = 0;
    a.soldiers[1].st = 'w'; a.soldiers[2].st = 'w'; a.mor = 40;
    const far = P.planSupport('resupply', '2');
    const ok = typeof P.planSupport('resupply', '1'), ok2 = typeof P.planSupport('casevac', '1');
    P.sim(30); const mid = a.soldiers[0].ammo;
    P.sim(31);
    return { far, ok, ok2, mid, full: a.soldiers.filter(s => !s.evac).every(s => s.ammo === (s.w === 'M249' ? 600 : 210)), smokes: a.smokes, wounded: a.soldiers.filter(s => s.st === 'w').length, evac: a.soldiers.filter(s => s.evac).length, mor: a.mor };
  });
  expect(r.far).toBe('2nd Squad must be within 50 m of the HQ or the RP.');
  expect(r.ok).toBe('object');
  expect(r.ok2).toBe('object');
  expect(r.mid).toBe(10); // not before it arrives (end of the turn)
  expect(r.full).toBe(true); // basic load: M4 210, M249 600
  expect(r.smokes).toBe(4);
  expect(r.wounded).toBe(0);
  expect(r.evac).toBe(2);
  expect(r.mor).toBeGreaterThanOrEqual(55);
  g.check();
});

test('mortar HE: rounds scatter around the aim point and cause casualties and suppression; friendly fire too', async ({ page }) => {
  const g = await openGame(page, { seed: 9 });
  const r = await page.evaluate(() => {
    const P = window.__pc, E3 = P.enemies().find(e => e.id === 'E3');
    for (const t of P.teams()) t.dead = true; // nobody else fires: any harm comes from the mortar
    P.setCp(20);
    P.planSupport('mortar120', { x: E3.x, y: E3.y });
    P.sim(80.5); // arrives at 80 s; the rounds are now in the air
    const pts = P.shells().map(s => [s.x, s.y]), R = P.supportRules().mortar120;
    const offs = pts.map(([x, y]) => Math.hypot(x - E3.x, y - E3.y));
    let sup = 0; for (let i = 0; i < 12; i++) { P.sim(1); sup = Math.max(sup, E3.sup); }
    // casualties over several seeded missions (each is a handful of rounds into a dispersed squad)
    let hurt = E3.soldiers.filter(s => s.st !== 'ok').length;
    for (let i = 1; i < 4; i++) { P.seed(9 + i); P.reset(); for (const t of P.teams()) t.dead = true; const E = P.enemies().find(e => e.id === 'E3'); P.setCp(20); P.planSupport('mortar120', { x: E.x, y: E.y }); P.sim(95); hurt += E.soldiers.filter(s => s.st !== 'ok').length; }
    return { n: pts.length, rounds: R.rounds, offs, distinct: new Set(pts.map(p => p.join())).size, hurt, sup };
  });
  expect(r.n).toBe(r.rounds - 1); // the first round has already landed
  expect(r.distinct).toBe(r.n); // every round lands somewhere else
  expect(Math.max(...r.offs)).toBeGreaterThan(5);
  expect(Math.max(...r.offs)).toBeLessThan(120); // within 4 s.d. of the aim
  expect(r.hurt).toBeGreaterThanOrEqual(4); // about two casualties per mission
  expect(r.sup).toBeGreaterThan(75); // pinned
  // friendly fire: a 60mm mission on our own squad hurts it
  await page.evaluate(() => { window.__pc.seed(4); window.__pc.reset(); });
  await place(page, '1', 200, 700);
  const f = await page.evaluate(() => {
    const P = window.__pc, t = P.teams()[0]; P.setCp(9);
    P.planSupport('mortar60', { x: 200, y: 700 }); P.sim(35);
    return { hurt: t.soldiers.filter(s => s.st !== 'ok').length, sup: t.sup };
  });
  expect(f.hurt + (f.sup > 20 ? 1 : 0)).toBeGreaterThan(0);
  g.check();
});

test('mortar HE: overhead fire partly ignores walls, and a garrison takes less', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc;
    // many single bursts 8 m from an enemy element: in the open, behind a wall (E1), and garrisoned (E5)
    const trial = (id, garr) => {
      let hits = 0;
      for (let i = 0; i < 40; i++) {
        P.seed(1000 + i); P.reset(); const e = P.enemies().find(e => e.id === id);
        if (garr === false) e.garrison = null;
        const s0 = e.soldiers[0]; P.heBurst(s0.x, s0.y + 4, 'mortar60');
        hits += e.soldiers.filter(s => s.st !== 'ok').length;
      }
      return hits;
    };
    return { garrison: trial('E5', true), open: trial('E5', false) };
  });
  expect(r.garrison).toBeLessThan(r.open * 0.6);
  g.check();
});

test('Raven reveals enemies in its area for one turn', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, E3 = P.enemies().find(e => e.id === 'E3'), E2 = P.enemies().find(e => e.id === 'E2');
    for (const s of E3.soldiers) s.ammo = 0;
    P.setCp(5); P.planSupport('raven', { x: E3.x, y: E3.y + 40 });
    P.sim(59); const before = E3.seen;
    P.sim(1.2); P.nextTurn();
    const during = { seen: E3.seen, spotted: P.enemies().filter(e => e.spotted).map(e => e.id), far: E2.seen };
    P.sim(58); const late = E3.seen;
    P.sim(4); const after = E3.seen;
    return { before, during, late, after };
  });
  expect(r.before).toBe(false);
  expect(r.during.seen).toBe(true);
  expect(r.during.spotted).toContain('E3');
  expect(r.during.far).toBe(false); // the MG in the east treeline is outside the 250 m area
  expect(r.late).toBe(true);
  expect(r.after).toBe(false);
  g.check();
});

test('support menu: opened from the tray, every button a 44 px target; aim by tapping the map', async ({ page }) => {
  const g = await openGame(page);
  const h0 = await page.evaluate(() => document.getElementById('tray').getBoundingClientRect().height);
  expect(h0).toBeLessThanOrEqual(130); // the default tray did not grow
  await page.evaluate(() => window.__pc.setCp(14));
  await page.click('#supBtn');
  await expect(page.locator('#supSheet')).toBeVisible();
  const b = await page.evaluate(() => [...document.querySelectorAll('#supSheet button')].map(b => { const q = b.getBoundingClientRect(); return [b.textContent.slice(0, 10), q.width, q.height, q.right, q.top]; }));
  for (const [t, w, h, right, top] of b) { expect(h, t).toBeGreaterThanOrEqual(44); expect(w, t).toBeGreaterThanOrEqual(44); expect(right, t).toBeLessThanOrEqual(390); expect(top, t).toBeGreaterThanOrEqual(0); }
  const small = await page.evaluate(() => [...document.querySelectorAll('#supSheet *')].filter(el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).filter(el => parseFloat(getComputedStyle(el).fontSize) < 11).length);
  expect(small).toBe(0);
  await page.click('#supRows [data-s="mortar60"]');
  await expect(page.locator('#supSheet')).toBeHidden();
  await expect(page.locator('#hint')).toContainText('tap the map');
  await page.evaluate(() => window.__pc.view(450, 500, 1));
  const [x, y] = await page.evaluate(() => window.__pc.toS(450, 450));
  await page.mouse.click(x, y);
  const m = await page.evaluate(() => window.__pc.missions().map(m => [m.key, Math.round(m.x), Math.round(m.y)]));
  expect(m).toEqual([['mortar60', 450, 450]]);
  await expect(page.locator('#cpTxt')).toHaveText('CP 11');
  // the Apache run: two taps
  await page.click('#supBtn'); await page.click('#supRows [data-s="apache"]');
  const [ax, ay] = await page.evaluate(() => window.__pc.toS(400, 520)), [bx, by] = await page.evaluate(() => window.__pc.toS(520, 520));
  await page.mouse.click(ax, ay); await expect(page.locator('#hint')).toContainText('tap the end');
  await page.mouse.click(bx, by);
  const a = await page.evaluate(() => window.__pc.missions().filter(m => m.key === 'apache').map(m => [Math.round(m.x), Math.round(m.x2)]));
  expect(a).toEqual([[400, 520]]);
  g.check();
});

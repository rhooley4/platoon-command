import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

test('platoon composition matches the MTOE data table: three 9-man rifle squads, a 9-man weapons squad and a 4-man HQ', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, types = P.elementTypes();
    return {
      table: P.platoon().map(d => ({ id: d.id, tag: d.tag, wpns: types[d.type].wpns, roles: types[d.type].roles })),
      els: P.teams().map(t => ({ id: t.id, tag: t.tag, wpns: t.soldiers.map(s => s.w), roles: t.soldiers.map(s => s.role) })),
      squadTeams: P.teams()[0].soldiers.map(s => s.team),
      enemyMen: P.enemies().reduce((n, e) => n + e.soldiers.length, 0)
    };
  });
  expect(r.els).toEqual(r.table);
  expect(r.els.map(e => e.tag)).toEqual(['1st', '2nd', '3rd', 'Wpn', 'HQ']);
  for (const sq of r.els.slice(0, 3)) {
    // squad leader + Alpha (TL, GRN, AR, RFL) + Bravo (TL, GRN, AR, RFL), ATP 3-21.8
    expect(sq.roles).toEqual(['SL', 'TL', 'GRN', 'AR', 'RFL', 'TL', 'GRN', 'AR', 'RFL']);
    expect(sq.wpns).toEqual(['M4', 'M4', 'M4', 'M249', 'M4', 'M4', 'M4', 'M249', 'M4']);
  }
  expect(r.squadTeams).toEqual(['', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B']);
  // weapons squad: WSL + two M240B gun teams (gunner, AG) + two Javelin teams (gunner, ammo bearer), ATP 3-21.8
  expect(r.els[3].roles).toEqual(['WSL', 'MG', 'AG', 'MG', 'AG', 'JAV', 'AB', 'JAV', 'AB']);
  expect(r.els[3].wpns).toEqual(['M4', 'M240', 'M4', 'M240', 'M4', 'M4', 'M4', 'M4', 'M4']);
  expect(r.els[4].roles).toEqual(['PL', 'RTO', 'PSG', 'MED']);
  expect(r.els[4].wpns).toEqual(['M4', 'M4', 'M4', 'M4']);
  const men = r.els.reduce((n, e) => n + e.wpns.length, 0);
  expect(men).toBe(40);
  expect(r.enemyMen).toBeLessThan(men); // smaller than the platoon, but dug in
  g.check();
});

test('start positions are spread across the southwest, in the open', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, ts = P.teams();
    let minGap = 1e9;
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) minGap = Math.min(minGap, Math.hypot(ts[i].x - ts[j].x, ts[i].y - ts[j].y));
    const bad = ts.flatMap(t => t.soldiers.filter(s => [1, 2, 4].includes(P.cell(s.x, s.y))).map(() => t.id));
    return { pos: ts.map(t => [t.x, t.y]), minGap, bad };
  });
  for (const [x, y] of r.pos) {
    expect(x).toBeGreaterThanOrEqual(100); expect(x).toBeLessThanOrEqual(320);
    expect(y).toBeGreaterThanOrEqual(780); expect(y).toBeLessThanOrEqual(940);
  }
  expect(r.minGap).toBeGreaterThanOrEqual(60);
  expect(r.bad).toEqual([]);
  g.check();
});

test('squad formation: two fire-team wedges with the SL between, never inside buildings or walls', async ({ page }) => {
  const g = await openGame(page);
  const shape = await page.evaluate(() => {
    const S = window.__pc.teams()[0].soldiers;
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    let minSep = 1e9; for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) minSep = Math.min(minSep, d(S[i], S[j]));
    const c = l => ({ x: l.reduce((n, s) => n + s.x, 0) / l.length, y: l.reduce((n, s) => n + s.y, 0) / l.length });
    const ca = c(S.filter(s => s.team === 'A')), cb = c(S.filter(s => s.team === 'B'));
    return { minSep, teamGap: d(ca, cb), slToMid: d(S[0], { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 }) };
  });
  expect(shape.minSep).toBeGreaterThanOrEqual(5); // nobody bunched on top of each other
  expect(shape.teamGap).toBeGreaterThan(20); // Alpha and Bravo side by side
  expect(shape.slToMid).toBeLessThan(8); // SL between them
  // march the squad through the village: no soldier ever stands in a building or on a wall
  await place(page, '1', 450, 500);
  const r = await page.evaluate(() => {
    const P = window.__pc, sq = P.teams()[0]; let bad = 0;
    for (const e of P.enemies()) e.dead = true; // an empty village: this tests movement only
    sq.path = P.astar(sq, { x: 640, y: 340 }); sq.pace = 'normal';
    P.sim(240, () => { for (const s of sq.soldiers) if ([2, 4].includes(P.cell(s.x, s.y))) bad++; return !sq.path.length; });
    return { bad, arrived: !sq.path.length };
  });
  expect(r.arrived).toBe(true);
  expect(r.bad).toBe(0);
  g.check();
});

test('enemy positions are dug in facing the start area: out of buildings, or garrisoning one', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, from = { x: 210, y: 850 };
    return P.enemies().map(e => {
      const cov = e.soldiers.map(s => P.coverFrom(s, from));
      // a garrison stands inside its building (heavy cover on every side); everyone else outside buildings and walls
      const g = e.garrison != null, inside = s => P.cell(s.x, s.y) === 2 && P.buildingAt(s.x, s.y) === e.garrison;
      return { id: e.id, n: e.soldiers.length, g, placed: g ? e.soldiers.every(inside) : !e.soldiers.some(s => [2, 4].includes(P.cell(s.x, s.y))), covered: g ? e.soldiers.length : cov.filter(c => c !== 'none').length };
    });
  });
  expect(r.map(e => e.id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
  expect(r.filter(e => e.g).map(e => e.id)).toEqual(['E5']); // the village south house
  for (const e of r) {
    expect(e.placed, e.id).toBe(true);
    expect(e.covered / e.n, e.id).toBeGreaterThanOrEqual(0.75); // most of each element has cover from the southwest
  }
  g.check();
});

test('casualty morale and suppression scale with element size', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, sq = P.teams()[0], hq = P.teams().find(t => t.id === 'HQ');
    // a man who is already wounded and is hit again is killed
    const hit = el => { const s = el.soldiers[1], m0 = el.mor; s.st = 'w'; P.wound(el, s); return { lost: m0 - el.mor, killed: s.st === 'k' }; };
    const a = hit(sq), b = hit(hq);
    sq.sup = 0; hq.sup = 0; P.incoming(sq, 9); P.incoming(hq, 9);
    return { a, b, supSq: sq.sup, supHq: hq.sup, sqBroken: sq.broken };
  });
  expect(r.a.killed && r.b.killed).toBe(true);
  expect(r.a.lost).toBeCloseTo(22 * 4 / 9, 5); // one KIA costs a 9-man squad 4/9 of what it costs a 4-man element
  expect(r.b.lost).toBeCloseTo(22, 5);
  expect(r.sqBroken).toBe(false);
  expect(r.supSq).toBeCloseTo(9 * 4 / 9, 5);
  expect(r.supHq).toBeCloseTo(9, 5);
  g.check();
});

test('every element can be selected from the tray; a non-first element takes a drawn route', async ({ page }) => {
  const g = await openGame(page);
  for (const id of ['1', '2', '3', 'WS', 'HQ']) {
    const card = page.locator(`#teams [data-t="${id}"]`);
    await card.click();
    expect(await page.evaluate(() => window.__pc.sel().id)).toBe(id);
    await expect(card).toHaveClass(/\bon\b/);
  }
  await page.locator('#teams [data-t="3"]').click();
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '3'));
  await page.mouse.move(m.x, m.y); await page.mouse.down();
  await page.mouse.move(m.x + 50, m.y - 150, { steps: 10 }); await page.mouse.up();
  const r = await page.evaluate(() => ({ sel: window.__pc.sel().id, lens: window.__pc.teams().map(t => [t.id, t.path.length]) }));
  expect(r.sel).toBe('3');
  expect(Object.fromEntries(r.lens)['3']).toBeGreaterThan(2);
  expect(r.lens.filter(([id, n]) => id !== '3' && n > 0)).toEqual([]);
  await expect(page.locator('#teams [data-t="3"]')).toHaveClass(/\bord\b/);
  await expect(page.locator('#hint')).toContainText(/3rd Squad: \d+ m · Advance/);
  g.check();
});

// Measures the tray: every button a 44 px touch target, nothing past 390 px, no text under 11 px.
const measureTray = page => page.evaluate(() => {
  const tray = document.querySelector('.tray'), tr = tray.getBoundingClientRect(), strip = document.getElementById('teams');
  const cards = [...strip.querySelectorAll('[data-t]')].map(b => b.getBoundingClientRect());
  const vis = el => el.getClientRects().length > 0;
  const buttons = [...tray.querySelectorAll('button')].filter(vis).map(b => { const q = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 12), w: q.width, h: q.height, r: q.right, sw: b.scrollWidth - b.clientWidth }; });
  const small = [...tray.querySelectorAll('*')].filter(vis).filter(el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
    .map(el => ({ t: el.textContent.trim().slice(0, 12), px: parseFloat(getComputedStyle(el).fontSize) })).filter(x => x.px < 11);
  return { page: document.documentElement.scrollWidth, left: tr.left, right: tr.right, height: tr.height, tops: cards.map(c => Math.round(c.top)), rights: cards.map(c => c.right), overflow: strip.scrollWidth - strip.clientWidth, buttons, small };
});
const trayRules = r => {
  expect(r.page).toBeLessThanOrEqual(390);
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(390);
  expect(r.tops.length).toBe(5);
  expect(new Set(r.tops).size).toBe(1); // one row of cards
  expect(Math.max(...r.rights)).toBeLessThanOrEqual(390);
  expect(r.overflow).toBeLessThanOrEqual(0); // no horizontal scrolling
  for (const b of r.buttons) { expect(b.h, b.t).toBeGreaterThanOrEqual(44); expect(b.w, b.t).toBeGreaterThanOrEqual(44); expect(b.r, b.t).toBeLessThanOrEqual(390); expect(b.sw, b.t).toBeLessThanOrEqual(0); }
  expect(r.small).toEqual([]);
};
test('tray fits a 390 px phone: by default only the cards and END TURN, at most 150 px tall', async ({ page }) => {
  const g = await openGame(page);
  const r = await measureTray(page);
  trayRules(r);
  expect(r.height).toBeLessThanOrEqual(150); // was 246 px before the streamlined orders
  expect(r.buttons.map(b => b.t)).toEqual(['1st9/9Calm', '2nd9/9Calm', '3rd9/9Calm', 'Wpn9/9Calm', 'HQ4/4Calm', 'SupportCP 2', 'END TURN']);
  g.check();
});

test('with a squad and a route selected, the order bar fits too', async ({ page }) => {
  const g = await openGame(page);
  await page.locator('#teams [data-t="1"]').click();
  const s = await measureTray(page);
  trayRules(s);
  expect(s.buttons.map(b => b.t).slice(5)).toEqual(['Hold', 'Retreat', 'Smoke4 left', 'Details', 'END TURN']); // compact: no route yet
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '1'));
  await page.mouse.move(m.x, m.y); await page.mouse.down();
  await page.mouse.move(m.x + 50, m.y - 150, { steps: 10 }); await page.mouse.up();
  await expect(page.locator('#orders')).toBeVisible();
  const r = await measureTray(page);
  trayRules(r);
  expect(r.buttons.map(b => b.t).slice(0, 5)).toEqual(['Advance', 'Sneak', 'Rush', 'Assault', 'Hold']);
  expect(r.buttons.map(b => b.t)).toContain('Clear');
  expect(r.height).toBeLessThan(246); // still shorter than the old tray
  // the route's end stays visible above the grown tray
  const end = await page.evaluate(() => { const t = window.__pc.teams()[0], e = t.path.at(-1); return window.__pc.toS(e.x, e.y); });
  expect(end[1]).toBeLessThan(780 - r.height - 8);
  // tapping the selected card again deselects and returns to the default tray
  await page.locator('#teams [data-t="1"]').click();
  await expect(page.locator('#orders')).toBeHidden();
  await expect(page.locator('#acts')).toBeHidden();
  g.check();
});

test('zoomed out, overlapping markers are spread apart and taps pick the nearest', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc; P.setZoom(P.minZoom());
    P.teams()[1].sup = 50; // a state label makes that marker's box taller and wider
    const ms = P.markers();
    let overlaps = 0;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) if (Math.abs(ms[i].x - ms[j].x) < 42 && Math.abs(ms[i].y - ms[j].y) < 46) overlaps++;
    return { overlaps, picks: ms.map(m => [m.id, (P.teamAt(m.x + 5, m.y - 3) || {}).id]) };
  });
  expect(r.overlaps).toBe(0);
  for (const [id, got] of r.picks) expect(got).toBe(id);
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === 'HQ'));
  await page.mouse.click(m.x, m.y);
  expect(await page.evaluate(() => window.__pc.sel().id)).toBe('HQ');
  g.check();
});

test('seeded platoon fight runs several turns without errors', async ({ page }) => {
  const g = await openGame(page, { seed: 7 });
  const r = await page.evaluate(() => {
    const P = window.__pc, T = id => P.teams().find(t => t.id === id);
    const stamp = (path, pace, mv) => (path || []).map(p => ({ ...p, pace, mv, leg: 0 }));
    T('1').path = stamp(P.astar(T('1'), { x: 400, y: 560 }), 'rush', 'move');
    T('2').path = stamp(P.astar(T('2'), { x: 430, y: 600 }), 'normal', 'contact');
    T('3').mode = 'suppress'; T('3').supp = { x: 522, y: 450 }; T('3').rate = 'rapid'; T('3').smokePlan = { x: 320, y: 860 };
    T('HQ').path = stamp(P.astar(T('HQ'), { x: 240, y: 800 }), 'normal', 'assault'); T('HQ').roe = 'ret';
    const turns = [];
    for (let i = 0; i < 4 && P.phase() !== 'over'; i++) {
      P.beginExec(); P.sim(60); P.checkEnd();
      turns.push({ spotted: P.enemies().filter(e => e.spotted).length });
    }
    return { turns, clock: P.clock() };
  });
  expect(r.turns.length).toBeGreaterThanOrEqual(3);
  expect(r.clock).toBeGreaterThanOrEqual(180);
  expect(r.turns.at(-1).spotted).toBeGreaterThan(0);
  await page.click('#go'); // and one turn through the real frame loop
  await expect(page.locator('#turn')).toContainText('Planning', { timeout: 20_000 });
  await expect(page.locator('#contacts')).toHaveText(/Contacts \d\/5/);
  g.check();
});

test('win and loss count all five enemy elements and all five friendly elements', async ({ page }) => {
  const g = await openGame(page);
  const won = await page.evaluate(() => {
    const P = window.__pc; P.enemies().slice(0, 4).forEach(e => { e.dead = true; });
    const notYet = P.checkEnd();
    P.enemies()[4].dead = true;
    return { notYet, done: P.checkEnd(), stats: document.getElementById('endStats').textContent, title: document.getElementById('endTitle').textContent };
  });
  expect(won.notYet).toBe(false);
  expect(won.done).toBe(true);
  expect(won.title).toBe('Objective clear');
  expect(won.stats).toContain('5/5');
  await page.click('#again');
  const lost = await page.evaluate(() => {
    const P = window.__pc, ts = P.teams();
    ts.slice(0, 4).forEach(t => { t.broken = true; });
    const notYet = P.checkEnd();
    ts[4].dead = true;
    return { notYet, done: P.checkEnd(), stats: document.getElementById('endStats').textContent, title: document.getElementById('endTitle').textContent };
  });
  expect(lost.notYet).toBe(false);
  expect(lost.done).toBe(true);
  expect(lost.title).toBe('Platoon combat ineffective');
  expect(lost.stats).toContain('1/5');
  g.check();
});

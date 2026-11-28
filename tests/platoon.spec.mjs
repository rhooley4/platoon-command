import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';

test('platoon composition matches the MTOE data table', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, types = P.elementTypes();
    return {
      table: P.platoon().map(d => ({ id: d.id, tag: d.tag, squad: d.squad, wpns: types[d.type].wpns, roles: types[d.type].roles })),
      els: P.teams().map(t => ({ id: t.id, tag: t.tag, squad: t.squad, wpns: t.soldiers.map(s => s.w), roles: t.soldiers.map(s => s.role) }))
    };
  });
  expect(r.els).toEqual(r.table);
  expect(r.els.length).toBe(8);
  const fireTeams = r.els.filter(e => /^[123][AB]$/.test(e.id));
  expect(fireTeams.length).toBe(6);
  for (const t of fireTeams) {
    expect(t.wpns).toEqual(['M4', 'M4', 'M249', 'M4']); // TL, grenadier, AR, rifleman (ATP 3-21.8)
    expect(t.roles).toEqual(['TL', 'GRN', 'AR', 'RFL']);
  }
  for (const id of ['PL', 'PSG']) {
    const e = r.els.find(e => e.id === id);
    expect(e.squad).toBe('HQ');
    expect(e.wpns).toEqual(['M4', 'M4']);
  }
  expect([...new Set(r.els.map(e => e.squad))]).toEqual(['1st', '2nd', '3rd', 'HQ']);
  expect(new Set(r.els.map(e => e.tag)).size).toBe(8);
  expect(r.els.reduce((n, e) => n + e.wpns.length, 0)).toBe(28);
  g.check();
});

test('start positions are spread across the southwest, in the open', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, ts = P.teams();
    let minGap = 1e9;
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) minGap = Math.min(minGap, Math.hypot(ts[i].x - ts[j].x, ts[i].y - ts[j].y));
    // every soldier stands outside buildings, walls and woods
    const bad = ts.flatMap(t => t.soldiers.filter(s => [1, 2, 4].includes(P.cell(s.x, s.y))).map(() => t.id));
    return { pos: ts.map(t => [t.x, t.y]), minGap, bad };
  });
  for (const [x, y] of r.pos) {
    expect(x).toBeGreaterThanOrEqual(100); expect(x).toBeLessThanOrEqual(320);
    expect(y).toBeGreaterThanOrEqual(780); expect(y).toBeLessThanOrEqual(940);
  }
  expect(r.minGap).toBeGreaterThanOrEqual(35);
  expect(r.bad).toEqual([]);
  g.check();
});

test('enemy positions are out of buildings and in cover facing the start area', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, from = { x: 210, y: 860 };
    return P.enemies().map(e => ({ id: e.id, cell: P.cell(e.x, e.y), inBuilding: e.soldiers.some(s => P.cell(s.x, s.y) === 2), cover: P.coverFrom(e, from) }));
  });
  expect(r.map(e => e.id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E6']);
  for (const e of r) {
    expect(e.inBuilding, e.id).toBe(false);
    expect(['heavy', 'light'], e.id).toContain(e.cover);
  }
  g.check();
});

test('every element can be selected from the tray; a non-first element takes a drawn route', async ({ page }) => {
  const g = await openGame(page);
  const ids = await page.evaluate(() => window.__pc.platoon().map(d => d.id));
  for (const id of ids) {
    const chip = page.locator(`#teams [data-t="${id}"]`);
    await chip.click();
    expect(await page.evaluate(() => window.__pc.sel().id)).toBe(id);
    await expect(chip).toHaveClass(/\bon\b/);
    const full = await page.evaluate(id => window.__pc.platoon().find(d => d.id === id).full, id);
    await expect(page.locator('#selCard')).toContainText(full.toUpperCase());
  }
  // draw a route for 3rd Squad Bravo by dragging from its marker on the map
  await page.locator('#teams [data-t="3B"]').click();
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '3B'));
  await page.mouse.move(m.x, m.y); await page.mouse.down();
  await page.mouse.move(m.x + 50, m.y - 150, { steps: 10 }); await page.mouse.up();
  const r = await page.evaluate(() => ({ sel: window.__pc.sel().id, lens: window.__pc.teams().map(t => [t.id, t.path.length]) }));
  expect(r.sel).toBe('3B');
  expect(Object.fromEntries(r.lens)['3B']).toBeGreaterThan(2);
  expect(r.lens.filter(([id, n]) => id !== '3B' && n > 0)).toEqual([]);
  await expect(page.locator('#selCard')).toContainText(/\d+ m · normal/);
  await expect(page.locator('#teams [data-t="3B"]')).toHaveClass(/\bord\b/);
  g.check();
});

test('tray fits a 390 px phone: no overflow, 44 px targets, no tiny text', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const tray = document.querySelector('.tray'), tr = tray.getBoundingClientRect();
    const buttons = [...tray.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 12), w: q.width, h: q.height }; });
    const small = [...tray.querySelectorAll('*')].filter(el => el.childNodes.length && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
      .map(el => ({ t: el.textContent.trim().slice(0, 12), px: parseFloat(getComputedStyle(el).fontSize) })).filter(x => x.px < 11);
    return { page: document.documentElement.scrollWidth, left: tr.left, right: tr.right, height: tr.height, buttons, small };
  });
  expect(r.page).toBeLessThanOrEqual(390);
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(390);
  expect(r.height).toBeLessThanOrEqual(325); // one-squad tray was 295 px; allow ~10% more
  for (const b of r.buttons) { expect(b.h, b.t).toBeGreaterThanOrEqual(44); expect(b.w, b.t).toBeGreaterThanOrEqual(44); }
  expect(r.small).toEqual([]);
  // the last chip (PSG) is reachable by scrolling the strip, and tapping it selects it
  await page.locator('#teams [data-t="PSG"]').click();
  expect(await page.evaluate(() => window.__pc.sel().id)).toBe('PSG');
  const box = await page.locator('#teams [data-t="PSG"]').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  g.check();
});

test('zoomed out, overlapping markers are spread apart and taps pick the nearest', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc; P.setZoom(P.minZoom());
    // mark two elements suppressed so their markers carry a state label (a taller, wider box)
    P.teams()[1].sup = 50; P.teams()[3].sup = 50;
    const ms = P.markers();
    let overlaps = 0;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) if (Math.abs(ms[i].x - ms[j].x) < 42 && Math.abs(ms[i].y - ms[j].y) < 46) overlaps++;
    return { overlaps, picks: ms.map(m => [m.id, (P.teamAt(m.x + 5, m.y - 3) || {}).id]) };
  });
  expect(r.overlaps).toBe(0);
  for (const [id, got] of r.picks) expect(got).toBe(id);
  // a real tap on a marker selects that element
  const m = await page.evaluate(() => window.__pc.markers().find(m => m.id === '2B'));
  await page.mouse.click(m.x, m.y);
  expect(await page.evaluate(() => window.__pc.sel().id)).toBe('2B');
  g.check();
});

test('seeded full-platoon fight runs several turns without errors', async ({ page }) => {
  const g = await openGame(page, { seed: 7 });
  const r = await page.evaluate(() => {
    const P = window.__pc, T = id => P.teams().find(t => t.id === id);
    const stamp = (path, pace, mv) => (path || []).map(p => ({ ...p, pace, mv, leg: 0 }));
    // 1st Squad bounds up the west side, 2nd moves to contact, 3rd suppresses the village edge, HQ follows
    T('1A').path = stamp(P.astar(T('1A'), { x: 300, y: 620 }), 'rush', 'move');
    T('1B').path = stamp(P.astar(T('1B'), { x: 280, y: 650 }), 'careful', 'contact');
    T('2A').path = stamp(P.astar(T('2A'), { x: 400, y: 640 }), 'normal', 'contact');
    T('2B').path = stamp(P.astar(T('2B'), { x: 420, y: 680 }), 'normal', 'assault');
    T('3A').mode = 'suppress'; T('3A').supp = { x: 522, y: 450 }; T('3A').rate = 'rapid';
    T('3B').smokePlan = { x: 320, y: 860 };
    T('PL').path = stamp(P.astar(T('PL'), { x: 240, y: 800 }), 'normal', 'move');
    T('PSG').roe = 'ret';
    const turns = [];
    for (let i = 0; i < 4 && P.phase() !== 'over'; i++) {
      P.beginExec(); P.sim(60); P.checkEnd();
      turns.push({ spotted: P.enemies().filter(e => e.spotted).length, kia: P.teams().reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0) });
    }
    return { turns, clock: P.clock(), contacts: document.getElementById('contacts').textContent };
  });
  expect(r.turns.length).toBeGreaterThanOrEqual(3);
  expect(r.clock).toBeGreaterThanOrEqual(180);
  expect(r.turns.at(-1).spotted).toBeGreaterThan(0);
  // the real frame loop also runs a turn with all eight elements
  await page.click('#go');
  await expect(page.locator('#turn')).toContainText('Planning', { timeout: 20_000 });
  await expect(page.locator('#contacts')).toHaveText(/Contacts \d\/6/);
  g.check();
});

test('win and loss count all six enemy elements and all eight friendly elements', async ({ page }) => {
  const g = await openGame(page);
  const won = await page.evaluate(() => {
    const P = window.__pc; P.enemies().slice(0, 5).forEach(e => { e.dead = true; });
    const notYet = P.checkEnd();
    P.enemies()[5].dead = true;
    return { notYet, done: P.checkEnd(), stats: document.getElementById('endStats').textContent, title: document.getElementById('endTitle').textContent };
  });
  expect(won.notYet).toBe(false);
  expect(won.done).toBe(true);
  expect(won.title).toBe('Objective clear');
  expect(won.stats).toContain('6/6');
  await page.click('#again');
  const lost = await page.evaluate(() => {
    const P = window.__pc, ts = P.teams();
    ts.slice(0, 7).forEach(t => { t.broken = true; });
    const notYet = P.checkEnd();
    ts[7].dead = true;
    return { notYet, done: P.checkEnd(), stats: document.getElementById('endStats').textContent, title: document.getElementById('endTitle').textContent };
  });
  expect(lost.notYet).toBe(false);
  expect(lost.done).toBe(true);
  expect(lost.title).toBe('Platoon combat ineffective');
  expect(lost.stats).toContain('1/8');
  g.check();
});

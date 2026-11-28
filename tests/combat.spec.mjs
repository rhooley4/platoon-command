import { test, expect } from '@playwright/test';
import { openGame, place } from './helpers.mjs';

test('cover is directional: a wall protects from the front, not the flank', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(() => {
    const P = window.__pc, pos = { x: 522, y: 446 }; // behind the low wall at y = 452, village SW corner
    return { south: P.coverFrom(pos, { x: 522, y: 650 }), west: P.coverFrom(pos, { x: 300, y: 446 }) };
  });
  expect(r.south).toBe('heavy');
  expect(r.west).toBe('none');
  g.check();
});

test('move to contact halts at the first new contact', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 300, 720);
  const r = await page.evaluate(() => {
    const P = window.__pc, A = P.teams()[0];
    A.path = (P.astar(A, { x: 470, y: 580 }) || []).map(p => ({ ...p, pace: 'rush', mv: 'contact', leg: 0 }));
    A.mv = 'contact'; P.beginExec(); P.sim(60);
    return { left: A.path.length, x: A.x, y: A.y, spotted: P.enemies().some(e => e.spotted) };
  });
  expect(r.spotted).toBe(true);
  expect(r.left).toBe(0);
  expect(Math.hypot(r.x - 470, r.y - 580)).toBeGreaterThan(30); // stopped short of the destination
  g.check();
});

test('smoke blocks line of sight', async ({ page }) => {
  const g = await openGame(page);
  await place(page, '1', 420, 600);
  const r = await page.evaluate(() => {
    const P = window.__pc, A = P.teams()[0], E1 = P.enemies()[0];
    const before = P.los(A, E1, 14);
    A.roe = 'hold'; A.smokePlan = { x: 440, y: 570 }; P.sim(10);
    return { before, after: P.los(A, E1, 14), left: A.smokes };
  });
  expect(r.before).toBe(true);
  expect(r.after).toBe(false);
  expect(r.left).toBe(3); // a squad carries 4 smoke grenades (2 per fire team)
  g.check();
});

// Balance guard: charging a defended position across open ground should fail.
// Seeded, so the result is deterministic; if a change flips it, that change altered balance.
// All three rifle squads rush the village south edge abreast with the Rush order; the platoon HQ stays back.
// The attack "fails" when Kalden is not cleared and the squads lose at least a quarter of their 27 men killed.
// Since automatic smoke (streamlined orders), rushing squads screen themselves and close further before they are
// stopped, so the rush costs more men (KIA 21-26 per seed, was 12-21) but still never clears the village.
// Since the weapons squad (it stays in the assembly area here, ~540 m out, and its Javelins engage the walled village
// squad on their own once it is spotted, its guns add suppression), the rush costs 8-23 KIA but still never clears.
// Since garrisons (E5 holds the village south house instead of the east field wall): 10-21 KIA, never clears.
// Since Javelins became command-operated only (owner decision; none are ordered here): 14-24 KIA, never clears. Garrisons spotted at 150 m: unchanged.
const SQUADS = ['1', '2', '3'];
test('frontal rush on the village fails', async ({ page }) => {
  test.setTimeout(180_000); // 8 seeds of up to 600 s each; ~60 s with five elements and garrisons
  const g = await openGame(page);
  const r = await page.evaluate(SQUADS => {
    const P = window.__pc; let fails = 0, cleared = 0;
    const goals = { 1: [490, 490], 2: [540, 500], 3: [600, 560] };
    for (let i = 0; i < 8; i++) {
      P.seed(100 + i); P.reset();
      const rifles = P.teams().filter(t => SQUADS.includes(t.id));
      for (const t of rifles) { const [x, y] = goals[t.id]; t.path = P.astar(t, { x, y }).map(q => ({ ...q, leg: 0 })); P.order(t.id, 'rush'); }
      P.sim(600, () => rifles.every(t => t.dead || t.broken) || P.enemies().every(e => e.dead));
      const won = P.enemies().every(e => e.dead), kia = rifles.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
      if (won) cleared++;
      if (!won && kia >= 27 * 0.25) fails++;
    }
    return { fails, cleared };
  }, SQUADS);
  expect(r.cleared).toBe(0); // currently 0 of 8 with these seeds
  expect(r.fails).toBeGreaterThanOrEqual(6); // currently 8 of 8 with these seeds
  g.check();
});

// Balance guard, the other way: a sensible plan beats the village's southwest position.
// 1st Squad advances up the west side and, once it can see the wall position, the player taps it to suppress;
// 2nd Squad advances through the woods onto the position's open (west) flank, then assaults; 3rd is in reserve.
// Uses the order presets (Advance, Assault) and tap-to-suppress, as a player would.
// Played as real 60 s WEGO turns. Success = the village wall squad (E1) is destroyed or withdraws while
// the platoon loses fewer than a quarter of its squads' men killed.
test('suppress and flank beats the village wall position', async ({ page }) => {
  const g = await openGame(page);
  const r = await page.evaluate(SQUADS => {
    const P = window.__pc, T = id => P.teams().find(t => t.id === id);
    const order = (t, pts, o) => {
      t.mode = 'move'; t.supp = null; t.path = []; let a = t;
      for (const [x, y] of pts) { const q = { x, y }; t.path.push(...(P.astar(a, q) || [q]).map(z => ({ ...z, leg: 0 }))); a = q; }
      P.order(t.id, o);
    };
    let wins = 0; const notes = [];
    for (let i = 0; i < 8; i++) {
      P.seed(100 + i); P.reset();
      const S = T('1'), F = T('2'), R = T('3'), E1 = P.enemies().find(e => e.id === 'E1');
      order(S, [[230, 600], [290, 445]], 'advance');
      order(F, [[230, 600], [260, 470], [330, 420]], 'advance');
      order(R, [[230, 640]], 'advance');
      let supOn = 0, assault = false;
      for (let turn = 1; turn <= 12 && !E1.dead; turn++) {
        if (!supOn && !S.path.length && !S.dead && !S.broken && E1.spotted && P.los(S, E1, 14)) { P.suppress('1', 'E1'); supOn = turn; }
        if (supOn && turn > supOn && !assault && !F.path.length && !F.dead && !F.broken) { order(F, [[480, 435]], 'assault'); assault = true; }
        P.beginExec(); P.sim(60); P.checkEnd();
      }
      const kia = P.teams().filter(t => SQUADS.includes(t.id)).reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
      if (E1.dead && kia < 27 * 0.25) wins++;
      notes.push({ seed: 100 + i, e1: E1.dead, kia });
    }
    return { wins, notes };
  }, SQUADS);
  expect(r.wins, JSON.stringify(r.notes)).toBeGreaterThanOrEqual(4); // currently 8 of 8 with these seeds (0 KIA)
  g.check();
});

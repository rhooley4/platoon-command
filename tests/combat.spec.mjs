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
// Since the enemy AI (issue #6) the enemy plans every 60 s turn (the rush is played as ten turns, aiPlan before each):
// at Normal it shifts positions, supports neighbours and counterattacks: 5-27 KIA (7 of 8 cost a quarter), never
// clears (per-seed numbers in the PR). Easy: 4-22 KIA (seed 101 is cheap, 4 KIA), never clears; Hard: 8-27 KIA, never clears.
const RIFLES = ['1', '2', '3'];
const rushVillage = async (page, level) => page.evaluate(([SQUADS, level]) => {
  const P = window.__pc; let fails = 0, cleared = 0; const notes = [];
  const goals = { 1: [490, 490], 2: [540, 500], 3: [600, 560] };
  for (let i = 0; i < 8; i++) {
    P.seed(100 + i); P.reset(); P.difficulty(level);
    const rifles = P.teams().filter(t => SQUADS.includes(t.id));
    for (const t of rifles) { const [x, y] = goals[t.id]; t.path = P.astar(t, { x, y }).map(q => ({ ...q, leg: 0 })); P.order(t.id, 'rush'); }
    const over = () => rifles.every(t => t.dead || t.broken) || P.enemies().every(e => e.dead);
    for (let turn = 0; turn < 10 && !over(); turn++) { P.aiPlan(); P.sim(60, over); }
    const won = P.enemies().every(e => e.dead), kia = rifles.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
    if (won) cleared++;
    if (!won && kia >= 27 * 0.25) fails++;
    notes.push({ seed: 100 + i, won, kia });
  }
  return { fails, cleared, notes };
}, [RIFLES, level]);
test('frontal rush on the village fails', async ({ page }) => {
  test.setTimeout(180_000); // 8 seeds of up to 600 s each
  const g = await openGame(page);
  const r = await rushVillage(page, 'normal');
  expect(r.cleared, JSON.stringify(r.notes)).toBe(0); // currently 0 of 8 with these seeds
  expect(r.fails, JSON.stringify(r.notes)).toBeGreaterThanOrEqual(6); // currently 7 of 8 with these seeds at Normal (seed 104: 5 KIA)
  g.check();
});

// Balance guard, the other way: a sensible plan beats the village's southwest position.
// 1st Squad advances up the west side and, once it can see the wall position, the player taps it to suppress;
// 2nd Squad advances through the woods onto the position's open (west) flank, then assaults; 3rd is in reserve.
// Uses the order presets (Advance, Assault) and tap-to-suppress, as a player would.
// Played as real 60 s WEGO turns. Success = the village wall squad (E1) is destroyed or withdraws while
// the platoon loses fewer than a quarter of its squads' men killed.
// Since the enemy AI (issue #6) the enemy plans each turn (aiPlan): E1 no longer waits at the wall to be flanked; it
// may shift into the house behind it, or pull back into the village when hurt, and its neighbours fire on the
// attackers. This fixed plan then wins 4 of 8 at Normal (was 8 of 8 against the static defence; Easy 7, Hard 0).
// The next test shows the plan that copes with a defender that moves.
const SQUADS = ['1', '2', '3'];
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
      P.seed(100 + i); P.reset(); P.difficulty('normal');
      const S = T('1'), F = T('2'), R = T('3'), E1 = P.enemies().find(e => e.id === 'E1');
      order(S, [[230, 600], [290, 445]], 'advance');
      order(F, [[230, 600], [260, 470], [330, 420]], 'advance');
      order(R, [[230, 640]], 'advance');
      let supOn = 0, assault = false;
      for (let turn = 1; turn <= 12 && !E1.dead; turn++) {
        if (!supOn && !S.path.length && !S.dead && !S.broken && E1.spotted && P.los(S, E1, 14)) { P.suppress('1', 'E1'); supOn = turn; }
        if (supOn && turn > supOn && !assault && !F.path.length && !F.dead && !F.broken) { order(F, [[480, 435]], 'assault'); assault = true; }
        P.aiPlan(); P.beginExec(); P.sim(60); P.checkEnd();
      }
      const kia = P.teams().filter(t => SQUADS.includes(t.id)).reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
      if (E1.dead && kia < 27 * 0.25) wins++;
      notes.push({ seed: 100 + i, e1: E1.dead, kia });
    }
    return { wins, notes };
  }, SQUADS);
  expect(r.wins, JSON.stringify(r.notes)).toBeGreaterThanOrEqual(4); // currently 4 of 8 with these seeds at Normal
  g.check();
});

// Against a defender that moves, the player's plan has to move with it: the weapons squad joins the base of fire (its
// guns, and Javelins on E1, which is in a house more often than not), and each turn 1st Squad, the weapons squad and
// 2nd Squad's assault are re-aimed at where E1 was last seen (never where it really is, if unseen). Normal 6 of 8,
// Easy 8, Hard 0; with no enemy AI 8 of 8.
test('suppress and flank, re-aimed each turn with the weapons squad, beats the moving defender at Normal', async ({ page }) => {
  test.setTimeout(120_000);
  const g = await openGame(page);
  const r = await page.evaluate(SQUADS => {
    const P = window.__pc, T = id => P.teams().find(t => t.id === id);
    const order = (t, pts, o) => {
      t.mode = 'move'; t.supp = null; t.path = []; let a = t;
      for (const [x, y] of pts) { const q = { x, y }; t.path.push(...(P.astar(a, q) || [q]).map(z => ({ ...z, leg: 0 }))); a = q; }
      P.order(t.id, o);
    };
    const ok = t => !t.dead && !t.broken && !t.retreat;
    let wins = 0; const notes = [];
    for (let i = 0; i < 8; i++) {
      P.seed(100 + i); P.reset(); P.difficulty('normal');
      const S = T('1'), F = T('2'), R = T('3'), W = T('WS'), E1 = P.enemies().find(e => e.id === 'E1');
      order(S, [[230, 600], [290, 445]], 'advance');
      order(F, [[230, 600], [260, 470], [330, 420]], 'advance');
      order(R, [[230, 640]], 'advance');
      order(W, [[230, 640], [270, 480]], 'advance');
      let supOn = 0, assault = null;
      // tap E1 (where the player last saw it) with a squad that is in place and can see that spot
      const aim = (t, at) => { if (ok(t) && !t.path.length && (!t.supp || Math.hypot(t.supp.x - at.x, t.supp.y - at.y) > 20) && P.los(t, at, 14)) { if (t.mode === 'suppress') P.suppress(t.id, 'E1'); P.suppress(t.id, 'E1'); t.supp = { ...at }; return true; } return false; };
      for (let turn = 1; turn <= 12 && !E1.dead; turn++) {
        const at = E1.seen ? { x: E1.x, y: E1.y } : { x: E1.lx, y: E1.ly };
        if (E1.spotted) { if (aim(S, at)) supOn = supOn || turn; aim(W, at); }
        if (supOn && turn > supOn && ok(F) && !F.path.length && (!assault || Math.hypot(assault.x - at.x, assault.y - at.y) > 25)) {
          // assault onto it from the flanking squad's side, stopping 20 m short
          const L = Math.hypot(F.x - at.x, F.y - at.y) || 1;
          const g = P.api.snapOpen({ x: at.x + (F.x - at.x) / L * 20, y: at.y + (F.y - at.y) / L * 20 });
          order(F, [[g.x, g.y]], 'assault'); assault = { ...at };
        }
        P.aiPlan(); P.beginExec(); P.sim(60); P.checkEnd();
      }
      const kia = P.teams().filter(t => SQUADS.includes(t.id)).reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
      if (E1.dead && kia < 27 * 0.25) wins++;
      notes.push({ seed: 100 + i, e1: E1.dead, kia });
    }
    return { wins, notes };
  }, SQUADS);
  expect(r.wins, JSON.stringify(r.notes)).toBeGreaterThanOrEqual(4); // currently 6 of 8 with these seeds at Normal
  g.check();
});

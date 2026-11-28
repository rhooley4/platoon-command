// Node tests for the enemy AI (issue #6, src/sim/ai.js): it repositions, supports, counterattacks and withdraws
// through standard order sets built only from what its side can see. Seeded and deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../src/sim/index.js';

const B = (S, id) => S.sides.blue.elements.find(t => t.id === id), R = (S, id) => S.sides.red.elements.find(t => t.id === id);
const place = (t, x, y) => { t.x = x; t.y = y; t.path = []; t.soldiers.forEach(s => { s.x = x; s.y = y; }); };
const atHome = (e, x, y) => Math.hypot(e.x - x, e.y - y) < 5;
// play a turn: blue's plan made on a copy (as a remote client would), the AI's orders through JSON
function turn(S, planBlue) {
  const P = api.cloneState(S); if (planBlue) planBlue(P);
  const red = JSON.parse(JSON.stringify(api.aiOrders(S, 'red')));
  return { red, ...api.resolveTurn(S, { blue: api.extractOrders(P, 'blue'), red }) };
}

test('a suppressed and flanked defender relocates to cover, under smoke', () => {
  // E1 holds the village's southwest wall facing south; 2nd Squad sits on its open west flank, 1st to the south, both
  // firing on it. A static defender stays at the wall and is shot to pieces from the flank.
  const S = api.newGame({ seed: 11 }), E1 = R(S, 'E1');
  place(B(S, '2'), 420, 440); place(B(S, '1'), 480, 600); api.spot(S);
  let moved = null, smoke = false;
  for (let i = 0; i < 4 && !(moved && !E1.path.length); i++) {
    const { red } = turn(S, P => { const e = R(P, 'E1'); if (e.spotted && !moved) for (const id of ['1', '2']) api.suppressEnemy(P, B(P, id), e); });
    if (red.elements.E1 && red.elements.E1.smoke) smoke = true;
    if (!atHome(E1, 522, 445) && !E1.dead) moved = { x: E1.x, y: E1.y, g: E1.garrison };
  }
  assert.ok(moved, 'E1 left the flanked wall position');
  assert.ok(smoke, 'it moved under smoke');
  // its new position has cover from the flanking squad: a building (heavy all round) or heavy cover from 2nd Squad
  const F = B(S, '2'), covered = E1.garrison != null || api.alive(E1).filter(s => api.coverFrom(s, F) === 'heavy').length * 2 >= api.alive(E1).length;
  assert.ok(covered, `E1 at ${Math.round(E1.x)},${Math.round(E1.y)} has cover from the flank`);
  // and the same game without the AI (no enemy orders) leaves it at the wall
  const T = api.newGame({ seed: 11 }); place(B(T, '2'), 420, 440); place(B(T, '1'), 480, 600); api.spot(T);
  for (let i = 0; i < 2; i++) api.resolveTurn(T, { blue: api.extractOrders(T, 'blue') });
  assert.ok(R(T, 'E1').dead || atHome(R(T, 'E1'), 522, 445));
});

test('mutual support: a neighbour suppresses the attacker of another element', () => {
  // 1st Squad lies 150 m south-west of the outpost (E4) and fights it. After a turn of fire the AI puts neighbours
  // that can see 1st Squad (the wall squad E1, the MG team E2) onto it with suppressive fire.
  const S = api.newGame({ seed: 5 });
  place(B(S, '1'), 480, 620); api.spot(S);
  let sup = null, o;
  for (let i = 0; i < 3 && !sup; i++) {
    o = api.aiOrders(S, 'red');
    sup = Object.entries(o.elements).find(([id, q]) => q.suppress && q.suppress.target === '1' && id !== 'E4');
    if (!sup) api.resolveTurn(S, { blue: api.extractOrders(S, 'blue'), red: o });
  }
  assert.ok(sup, 'a neighbour was ordered to suppress 1st Squad');
  const [id, q] = sup;
  assert.ok(S.clock - R(S, 'E4').lastIn < 12, 'the outpost it supports is under fire');
  assert.ok(Math.hypot(q.suppress.x - B(S, '1').x, q.suppress.y - B(S, '1').y) < 40, 'aimed at the attacker');
  // the order is the standard format, validated and applied like a player's: the element now fires on that area
  api.applyOrders(S, 'red', JSON.parse(JSON.stringify(o)));
  assert.equal(R(S, id).mode, 'suppress'); assert.equal(R(S, id).suppId, '1');
  const before = B(S, '1').sup; api.advance(S, 5);
  assert.ok(R(S, id).lastFire > S.clock - 5, `${id} fires`);
  assert.ok(B(S, '1').sup >= Math.min(before, 60), '1st Squad stays under suppression');
});

test('counterattack: a fresh element assaults a broken attacker near an objective, then returns to its position', () => {
  const S = api.newGame({ seed: 3 });
  // 3rd Squad got into the village south edge and broke there, in plain view of the defenders
  const t = B(S, '3'); place(t, 575, 462); t.broken = true; t.mor = 15; api.spot(S);
  assert.ok(t.seen, 'the enemy sees the broken squad');
  const o = api.aiOrders(S, 'red');
  const ca = Object.entries(o.elements).find(([, q]) => q.route.length && q.route.at(-1).order === 'assault');
  assert.ok(ca, 'someone counterattacks with the Assault order');
  const [id, q] = ca, end = q.route.at(-1);
  assert.ok(Math.hypot(end.x - t.x, end.y - t.y) < 25, 'the assault ends on the broken squad');
  // the order passes validation: the element takes the whole route
  api.applyOrders(S, 'red', JSON.parse(JSON.stringify(o)));
  assert.equal(R(S, id).path.length, q.route.length);
  // once the target is gone, the counterattacker goes back to defend
  api.advance(S, 30); // it closes in
  assert.ok(Math.hypot(R(S, id).x - t.x, R(S, id).y - t.y) < Math.hypot(q.route[0].x - t.x, q.route[0].y - t.y) + 30);
  t.dead = true; t.soldiers.forEach(s => { s.st = 'k'; }); api.advance(S, 1);
  const o2 = api.aiOrders(S, 'red'), back = o2.elements[id];
  assert.ok(back.route.length, 'it moves again');
  assert.notEqual(back.route.at(-1).order, 'assault', 'not another assault');
});

test('no counterattack at Easy; a steady attacker is not counterattacked', () => {
  const S = api.newGame({ seed: 3 }); api.setDifficulty(S, 'red', 'easy');
  const t = B(S, '3'); place(t, 575, 462); t.broken = true; t.mor = 15; api.spot(S);
  assert.ok(!Object.values(api.aiOrders(S, 'red').elements).some(q => q.route.length && q.route.at(-1).order === 'assault'));
  const N = api.newGame({ seed: 3 }), u = B(N, '3'); place(u, 575, 462); api.spot(N);
  assert.ok(!Object.values(api.aiOrders(N, 'red').elements).some(q => q.route.length && q.route.at(-1).order === 'assault'));
});

test('a badly hurt element withdraws to a rear position rather than waiting to break', () => {
  const S = api.newGame({ seed: 8 }), E1 = R(S, 'E1');
  place(B(S, '1'), 480, 600); api.spot(S);
  E1.soldiers.slice(0, 4).forEach(s => { s.st = 'k'; }); E1.mor = 40; E1.lastIn = S.clock;
  const o = api.aiOrders(S, 'red').elements.E1;
  assert.ok(o.route.length, 'E1 moves');
  const end = o.route.at(-1), rear = api.DEFENCE.E1.rear.map(q => q.b != null ? api.bCentre(q.b) : q);
  assert.ok(rear.some(p => Math.hypot(p.x - end.x, p.y - end.y) < 5), 'to one of its rear positions');
  assert.ok(end.y < 445, 'away from the attacker (north, into the village)');
});

test('the AI never uses what it has not seen: hidden enemies do not change its orders', () => {
  // Base: 1st Squad is seen south of the village. A second blue squad is on E1's open west flank, 60 m away, where
  // acting on it would make E1 relocate; but it has not been seen (seen/spotted false).
  const base = () => {
    const S = api.newGame({ seed: 21 });
    place(B(S, '1'), 480, 600); place(B(S, '2'), 460, 445); api.spot(S);
    const h = B(S, '2'); h.seen = false; h.spotted = false; delete h.lx; delete h.ly; delete h.lg;
    return S;
  };
  const A = base(), Bs = base();
  // B differs only in what red cannot know: the hidden squad's position, strength, stress and planned orders
  const h = B(Bs, '2'); place(h, 300, 460); h.soldiers[3].st = 'k'; h.sup = 90; h.mor = 30;
  api.addPoint(Bs, B(Bs, '1'), 520, 520, { leg: 0 }); api.setOrder(B(Bs, '1'), 'assault'); // blue's draft on the state
  B(Bs, '3').retreat = true;
  for (const level of ['easy', 'normal', 'hard']) {
    const a = api.cloneState(A), b = api.cloneState(Bs);
    api.setDifficulty(a, 'red', level); api.setDifficulty(b, 'red', level);
    assert.deepEqual(api.aiOrders(b, 'red'), api.aiOrders(a, 'red'), `${level}: same orders whatever the hidden enemy does`);
    assert.equal(a.rng, b.rng, `${level}: same random draws`);
  }
  // and the case is one where the information would matter: once that squad is seen, E1 reacts to it
  const C = base(), c2 = B(C, '2'); c2.seen = true; c2.spotted = true; c2.lx = c2.x; c2.ly = c2.y;
  api.setDifficulty(C, 'red', 'hard');
  const D = base(); api.setDifficulty(D, 'red', 'hard');
  assert.notDeepEqual(api.aiOrders(C, 'red').elements.E1, api.aiOrders(D, 'red').elements.E1);
});

test('AI orders are standard order sets: JSON round-trip, validation keeps them whole, deterministic', () => {
  for (const level of ['easy', 'normal', 'hard']) {
    const S = api.newGame({ seed: 42 }); api.setDifficulty(S, 'red', level);
    const T = id => B(S, id);
    for (const [id, x, y] of [['1', 290, 445], ['2', 330, 420], ['3', 470, 560], ['WS', 300, 720]]) api.addPoint(S, T(id), x, y, { leg: 0 });
    api.setOrder(T('3'), 'rush');
    let checked = 0;
    for (let n = 0; n < 6 && !S.over; n++) {
      const o = api.aiOrders(S, 'red');
      assert.deepEqual(JSON.parse(JSON.stringify(o)), o, 'plain JSON');
      assert.deepEqual(api.aiOrders(S, 'red'), o, 'a second call in the same planning phase gives the same orders');
      assert.equal(o.side, 'red'); assert.equal(o.turn, S.turn);
      // applying it drops nothing: every route is taken whole, every suppress target kept
      const C = api.cloneState(S); api.applyOrders(C, 'red', JSON.parse(JSON.stringify(o)));
      for (const [id, q] of Object.entries(o.elements)) {
        const el = R(C, id);
        assert.equal(el.path.length, q.route.length, `${level} turn ${S.turn}: ${id}'s route survives validation`);
        if (q.suppress) { assert.equal(el.mode, 'suppress'); assert.equal(el.suppId, q.suppress.target); checked++; }
        if (q.route.length) checked++;
      }
      api.resolveTurn(S, { blue: api.extractOrders(S, 'blue'), red: JSON.parse(JSON.stringify(o)) });
    }
    if (level !== 'easy') assert.ok(checked > 0, `${level}: the AI gave some orders`);
  }
  // same seed, same game
  const run = () => { const S = api.newGame({ seed: 9 }); api.addPoint(S, B(S, '1'), 470, 520, { leg: 0 }); api.setOrder(B(S, '1'), 'rush'); for (let i = 0; i < 4; i++) turn(S); return api.hashState(S); };
  assert.equal(run(), run());
});

test('difficulty changes behaviour: Easy reacts least, Hard most', () => {
  const acts = {};
  for (const level of ['easy', 'normal', 'hard']) {
    acts[level] = { moves: 0, supp: 0, assault: 0 };
    for (const seed of [100, 101, 102, 103]) {
      const S = api.newGame({ rng: seed }); api.setDifficulty(S, 'red', level);
      const goals = { 1: [490, 490], 2: [540, 500], 3: [600, 560] };
      for (const id of ['1', '2', '3']) { const t = B(S, id); api.addPoint(S, t, ...goals[id], { leg: 0 }); api.setOrder(t, 'rush'); }
      for (let i = 0; i < 6 && !S.over; i++) {
        const { red } = turn(S, P => { for (const id of ['1', '2', '3']) { const t = B(P, id); const g = goals[id]; if (api.usable(t) && !t.path.length && Math.hypot(t.x - g[0], t.y - g[1]) > 20) { api.addPoint(P, t, ...g, { leg: 0 }); api.setOrder(t, 'rush'); } } });
        for (const q of Object.values(red.elements)) {
          if (q.suppress) acts[level].supp++;
          if (q.route.length && q.route.at(-1).order === 'assault') acts[level].assault++;
          else if (q.route.length) acts[level].moves++;
        }
      }
    }
  }
  const total = a => a.moves + a.supp + a.assault;
  assert.ok(total(acts.easy) < total(acts.normal), JSON.stringify(acts));
  assert.ok(total(acts.easy) < total(acts.hard), JSON.stringify(acts));
  assert.equal(acts.easy.assault, 0, 'Easy never counterattacks');
  assert.equal(api.aiLevel(api.newGame({ seed: 1 }), 'red'), 'normal', 'Normal is the default');
  assert.equal(api.setDifficulty(api.newGame({ seed: 1 }), 'red', 'brutal'), false, 'unknown levels are refused');
});

test('the AI explains its moves on the radio only when the player can see the element', () => {
  const play = seen => {
    const S = api.newGame({ seed: 11 }), E1 = R(S, 'E1');
    place(B(S, '2'), 420, 440); place(B(S, '1'), 480, 600); api.spot(S);
    S.sides.red.ai = undefined; api.setDifficulty(S, 'red', 'hard'); E1.lastIn = S.clock; E1.sup = 50;
    E1.seen = seen; // what blue sees right now
    const lines = []; api.on(S, ev => { if (ev.type === 'radio' && ev.to === 'blue') lines.push(ev.text); });
    const o = api.aiOrders(S, 'red');
    return { lines, moves: o.elements.E1.route.length > 0 };
  };
  const vis = play(true), hid = play(false);
  assert.ok(vis.moves && hid.moves, 'E1 relocates either way');
  assert.ok(vis.lines.some(l => /Enemy rifle squad (shifting|is pulling back)/.test(l)), JSON.stringify(vis.lines));
  assert.deepEqual(hid.lines.filter(l => /Enemy rifle squad/.test(l)), [], 'nothing about an element the player cannot see');
});

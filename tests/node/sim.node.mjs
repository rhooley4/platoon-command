// Node tests for the server-ready simulation (issue #9): it runs headless in Node, deterministically, takes orders as
// data, and gives each side only what it may see. Run by `npm test` (node --test) before the Playwright suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as api from '../../src/sim/index.js';
import { runMatch, MATCH_HASH } from '../match.mjs';

test('the sim is DOM-free and uses no unseeded randomness, wall-clock time or engine-dependent math', () => {
  const dir = new URL('../../src/sim/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*$/gm, '');
    for (const bad of ['document', 'window', 'performance', 'Math.random', 'Date.now', 'new Date', 'requestAnimationFrame', 'setTimeout', 'localStorage'])
      assert.ok(!src.includes(bad), `${f} uses ${bad}`);
    // engine-dependent float functions: the sim uses dmath.js instead (bit-identical in every engine)
    if (f !== 'dmath.js') for (const fn of ['sin', 'cos', 'tan', 'atan', 'atan2', 'log', 'exp', 'pow', 'hypot', 'cbrt', 'expm1', 'log1p', 'log2', 'log10'])
      assert.ok(!src.includes(`Math.${fn}(`), `${f} uses Math.${fn}; use dm.${fn} (dmath.js)`);
  }
});

test('a seeded multi-turn match runs headless and is deterministic', () => {
  const a = runMatch(api), b = runMatch(api);
  assert.deepEqual(a, b);
  assert.equal(a.hashes.length, 6);
  assert.ok(a.blueKia + a.redKia > 0, 'there was a fight');
  assert.ok(a.spotted.length >= 2);
  assert.equal(a.hash, MATCH_HASH);
  // a different seed gives a different game
  assert.notEqual(runMatch(api, { seed: 43 }).hash, a.hash);
});

test('orders round-trip through JSON: planned on a copy and sent as JSON = planned on the game itself', () => {
  const remote = runMatch(api, { planOnClone: true, viaJSON: true });
  const local = runMatch(api, { planOnClone: false, viaJSON: false });
  assert.deepEqual(remote.hashes, local.hashes);
  // and the order set itself survives JSON unchanged
  const S = api.newGame({ seed: 3 }), t = S.sides.blue.elements[0];
  api.addPoint(S, t, 230, 600, { leg: 0 }); api.addPoint(S, t, 290, 445, { leg: 1 }); api.setOrder(t, 'rush');
  api.setSector(S, t, 0.5); api.planSmoke(t, { x: t.x + 20, y: t.y }); api.planSupport(S, 'smoke60', { x: 300, y: 600 });
  const o = api.extractOrders(S, 'blue');
  assert.deepEqual(JSON.parse(JSON.stringify(o)), o);
  assert.equal(o.elements['1'].route.at(-1).order, 'rush');
  assert.deepEqual(o.support, [{ key: 'smoke60', x: 300, y: 600 }]);
});

test('a game serialized mid-match continues exactly as the original', () => {
  const straight = runMatch(api), reloaded = runMatch(api, { reloadAt: 3 });
  assert.deepEqual(reloaded.hashes, straight.hashes);
  const S = api.newGame({ seed: 9 });
  api.resolveTurn(S, { blue: api.extractOrders(S, 'blue') });
  assert.equal(api.hashState(api.cloneState(S)), api.hashState(S));
});

test('the tick-by-tick turn (the local client) equals resolveTurn (a server)', () => {
  const plan = S => { const t = S.sides.blue.elements[1]; api.addPoint(S, t, 260, 640, { leg: 0 }); api.addPoint(S, t, 330, 560, { leg: 0 }); api.setOrder(t, 'rush'); };
  const A = api.newGame({ seed: 5 }), B = api.newGame({ seed: 5 });
  plan(A); plan(B);
  api.resolveTurn(A, { blue: api.extractOrders(A, 'blue'), red: api.aiOrders(A, 'red') });
  api.startTurn(B, { blue: api.extractOrders(B, 'blue'), red: api.aiOrders(B, 'red') });
  let ticks = 0; while (api.tickTurn(B)) ticks++;
  assert.equal(ticks + 1, 600); // 60 s in 0.1 s ticks
  assert.equal(api.hashState(B), api.hashState(A));
  assert.equal(B.turn, 2); assert.equal(B.phase, 'plan');
});

// every point in a view: any object with a coordinate pair (x/y, x1/y1, x2/y2, x0/y0, tx/ty)
const PAIRS = [['x', 'y'], ['x1', 'y1'], ['x2', 'y2'], ['x0', 'y0'], ['tx', 'ty']];
function points(v, out = []) {
  if (Array.isArray(v)) for (const q of v) points(q, out);
  else if (v && typeof v === 'object') { for (const [a, b] of PAIRS) if (typeof v[a] === 'number' && typeof v[b] === 'number') out.push([v[a], v[b]]); for (const k in v) points(v[k], out); }
  return out;
}
function assertHidden(S, side, view, when) {
  const pts = points(view), txt = JSON.stringify(view);
  for (const e of api.els(S, api.other(side))) {
    if (e.seen) continue;
    const v = view.enemy.find(q => q.id === e.id);
    if (!e.spotted) assert.equal(v, undefined, `${when}: never-seen ${e.id} is in ${side}'s view`);
    else { assert.equal(v.seen, false); assert.equal(v.soldiers, undefined); assert.deepEqual([v.x, v.y], [e.lx, e.ly], `${when}: ${e.id} shown at its last-seen position`); }
    if (e.dead) continue;
    // its present position (the element's or any soldier's) appears nowhere in the view, events included, unless it
    // is exactly where the side last saw it
    for (const s of [e, ...e.soldiers.filter(s => s.st !== 'k')]) {
      if (e.spotted && Math.hypot(s.x - e.lx, s.y - e.ly) < 30) continue; // still where it was last seen
      assert.ok(!pts.some(([x, y]) => Math.hypot(x - s.x, y - s.y) < 0.5), `${when}: ${side}'s view shows ${e.id} at ${s.x},${s.y}`);
      if (!Number.isInteger(s.x)) assert.ok(!txt.includes(JSON.stringify(s.x)), `${when}: ${side}'s view contains ${e.id}'s coordinate ${s.x}`);
    }
  }
}
test("per-side views: a hidden enemy's position never appears in the other side's view", () => {
  const S = api.newGame({ seed: 42 });
  // at the start nobody has seen anyone: the views list no enemies at all
  for (const side of api.SIDES) { const v = api.viewFor(S, side); assert.deepEqual(v.enemy, []); assertHidden(S, side, v, 'start'); assert.equal(v.own.length, api.els(S, side).length); }
  // play the scripted match's opening turns and check both views (with the turn's events) after each
  const T = id => S.sides.blue.elements.find(t => t.id === id);
  for (const [id, x, y] of [['1', 290, 445], ['2', 330, 420], ['3', 400, 600], ['WS', 300, 720]]) api.addPoint(S, T(id), x, y, { leg: 0 });
  let hiddenShots = 0;
  for (let turn = 1; turn <= 4; turn++) {
    const { events } = api.resolveTurn(S, { blue: api.extractOrders(S, 'blue'), red: api.aiOrders(S, 'red') });
    for (const side of api.SIDES) {
      const v = api.viewFor(S, side, events);
      assertHidden(S, side, v, `turn ${turn}`);
      // no event in the view names an enemy element the side did not see at the time
      for (const ev of v.events) assert.ok(!('vis' in ev));
      hiddenShots += v.events.filter(ev => ev.type === 'shot' && ev.hidden).length;
      // radio messages are only the side's own
      assert.ok(v.events.filter(ev => ev.type === 'radio').every(ev => ev.to === side));
      // the other side's support missions are not in the view
      assert.ok(v.missions.every(m => m.side === side));
    }
  }
  assert.ok(S.sides.red.elements.some(e => e.spotted) && S.sides.red.elements.some(e => !e.seen), 'the scenario has both seen and hidden enemies');
  assert.ok(hiddenShots > 0, 'some shots came from unseen shooters and were reduced to sound');
});

test('orders are validated: routes through buildings are cut, enemy elements and unknown support are ignored', () => {
  const S = api.newGame({ seed: 1 }), t = S.sides.blue.elements[0], E1 = S.sides.red.elements[0], h0 = api.hashState(S);
  api.applyOrders(S, 'blue', { elements: { E1: { route: [{ x: 100, y: 900 }] } }, support: [{ key: 'nuke', x: 1, y: 1 }] });
  assert.equal(E1.path.length, 0);
  assert.equal(api.hashState(S), h0, 'nothing changed');
  // a straight line through the village houses: cut before the first blocked leg
  api.applyOrders(S, 'blue', { elements: { 1: { route: [{ x: 300, y: 700 }, { x: 640, y: 380 }, { x: 700, y: 300 }], order: 'rush', pace: 'warp' } } });
  assert.deepEqual(t.path.map(p => [p.x, p.y]), [[300, 700]]);
  assert.equal(t.order, 'rush'); assert.equal(t.pace, 'normal'); // the bad setting is ignored
  // support still costs points and respects limits
  const cp = S.sides.blue.cp;
  api.applyOrders(S, 'blue', { support: [{ key: 'mortar120', x: 400, y: 400 }] });
  assert.equal(S.missions.length, 0); assert.equal(S.sides.blue.cp, cp);
  // a suppress order on an enemy nobody has spotted is plain area fire (no Javelin target)
  api.applyOrders(S, 'blue', { elements: { WS: { suppress: { x: 617, y: 492, target: 'E5' } } } });
  const ws = S.sides.blue.elements.find(e => e.id === 'WS');
  assert.equal(ws.mode, 'suppress'); assert.equal(ws.suppId, null);
});

test('events: the stable names are emitted during a fight', () => {
  const S = api.newGame({ seed: 7 }), seen = new Set();
  api.on(S, ev => seen.add(ev.type));
  const T = id => S.sides.blue.elements.find(t => t.id === id);
  api.addPoint(S, T('1'), 470, 500, { leg: 0 }); api.setOrder(T('1'), 'rush');
  api.resolveTurn(S, { blue: api.extractOrders(S, 'blue') });
  api.planSupport(S, 'mortar60', { x: 522, y: 445 }); api.planSupport(S, 'smoke60', { x: 400, y: 560 });
  for (let i = 0; i < 6 && !S.over && !(seen.has('hit') && seen.has('kill')); i++) api.resolveTurn(S, { blue: api.extractOrders(S, 'blue') });
  for (const type of ['shot', 'hit', 'kill', 'mortar_impact', 'smoke', 'contact', 'radio', 'turn']) assert.ok(seen.has(type), type);
});

// The contract the sound layer (PR #18) relies on: names, payloads and semantics (docs/design.md, "Events").
test('event payloads: shot, hit / kill (exclusive), mortar and gun-run calibres', () => {
  const S = api.newGame({ seed: 11 }), evs = [];
  api.on(S, ev => evs.push(ev));
  S.sides.blue.cp = 20;
  api.planSupport(S, 'apache', { x: 480, y: 420 }, { x: 560, y: 460 }); api.planSupport(S, 'mortar120', { x: 522, y: 445 });
  const T = id => S.sides.blue.elements.find(t => t.id === id);
  api.addPoint(S, T('1'), 470, 500, { leg: 0 }); api.setOrder(T('1'), 'rush');
  for (let i = 0; i < 3; i++) api.resolveTurn(S, { blue: api.extractOrders(S, 'blue') });
  const of = type => evs.filter(e => e.type === type);
  const shot = of('shot')[0];
  for (const k of ['x', 'y', 'side', 'weapon']) assert.ok(k in shot, `shot.${k}`);
  assert.ok(of('gun_burst').length > 0 && of('gun_burst').every(e => e.caliber === 30 && 'x' in e && 'y' in e));
  assert.ok(of('mortar_impact').length > 0 && of('mortar_impact').every(e => e.caliber === 120));
  // every casualty emits exactly one of 'hit' (wounded) or 'kill'
  const casualties = S.sides.blue.elements.concat(S.sides.red.elements).reduce((n, el) => n + el.soldiers.filter(s => s.st !== 'ok').length, 0);
  const woundedThenKilled = of('kill').filter(k => of('hit').some(h => h.id === k.id && h.i === k.i)).length;
  assert.equal(of('hit').length + of('kill').length - woundedThenKilled, casualties);
  for (const e of [...of('hit'), ...of('kill')]) for (const k of ['x', 'y', 'side']) assert.ok(k in e);
  assert.ok(of('contact').every(e => e.side && e.name));
  assert.ok(of('radio').every(e => typeof e.text === 'string' && 'kind' in e));
});

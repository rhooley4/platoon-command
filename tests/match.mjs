// A scripted, seeded multi-turn match, played only through the sim's public API (src/sim/index.js).
// Shared by the Node tests (tests/node) and the browser test (tests/determinism.spec.mjs), which runs this very
// function inside the page (it is passed as source text, so it must not use anything outside its own body).
//
// opts.planOnClone: plan each turn on a copy of the game, as a remote client would, instead of on the game itself.
// opts.viaJSON: send each turn's orders through JSON.stringify / JSON.parse, as a network would.
// opts.reloadAt: after that many turns, serialize the whole game state and continue from the parsed copy.
// The match's final state hash (seed 42, 6 turns), in Node and in the browser. If a deliberate gameplay change moves
// it, update it here and say so in the PR.
// Enemy AI (issue #6): the enemy now plans too; in this match E1, hurt and under 1st Squad's fire, pulls back into the
// village under smoke on turn 5, E3 moves into the north houses and the MG team suppresses 3rd Squad on turn 6.
export const MATCH_HASH = '1f8a97ea0a8997';

export function runMatch(api, opts = {}) {
  const { seed = 42, turns = 6, planOnClone = true, viaJSON = true, reloadAt = 0 } = opts;
  let S = api.newGame({ seed });
  const hashes = [], counts = [];
  const plan = (P, turn) => {
    const T = id => P.sides.blue.elements.find(t => t.id === id), E = id => P.sides.red.elements.find(e => e.id === id);
    const route = (id, pts, order) => { const t = T(id); if (!api.usable(t)) return; api.clearRoute(t); for (const [x, y] of pts) api.addPoint(P, t, x, y, { leg: 0 }); api.setOrder(t, order); };
    const free = id => { const t = T(id); return api.usable(t) && !t.path.length && t.mode !== 'suppress'; };
    if (turn === 1) {
      route('1', [[230, 600], [290, 445]], 'advance');
      route('2', [[230, 600], [260, 470], [330, 420]], 'advance');
      route('3', [[300, 700], [360, 640]], 'rush');
      api.planSmoke(T('3'), { x: T('3').x + 25, y: T('3').y - 25 });
      route('WS', [[300, 720]], 'sneak');
      api.setSector(P, T('HQ'), -0.8);
    }
    if (turn === 2) {
      api.planSupport(P, 'mortar60', { x: 522, y: 445 }); // 5 CP by now
      if (free('WS')) api.setSector(P, T('WS'), -1.2);
      if (api.usable(T('3'))) { api.addPoint(P, T('3'), 420, 560, { leg: 1 }); api.setDetail(T('3'), 'pace', 'careful'); }
    }
    const e1 = E('E1');
    if (turn >= 3 && e1 && !e1.dead && e1.spotted) {
      if (free('1')) api.suppressEnemy(P, T('1'), e1);
      if (free('WS')) api.suppressEnemy(P, T('WS'), e1);
    }
    if (turn === 3 && P.sides.blue.cp >= 3) api.planSupport(P, 'raven', { x: 640, y: 480 });
    if (turn === 4 && api.usable(T('2'))) route('2', [[480, 435]], 'assault');
    if (turn === 5 && api.usable(T('HQ'))) api.planSupport(P, 'resupply', T('HQ'));
  };
  for (let turn = 1; turn <= turns && !S.over; turn++) {
    const P = planOnClone ? api.cloneState(S) : S;
    plan(P, turn);
    let orders = { blue: api.extractOrders(P, 'blue'), red: api.aiOrders(S, 'red') };
    if (viaJSON) orders = JSON.parse(JSON.stringify(orders));
    const { events } = api.resolveTurn(S, orders);
    hashes.push(api.hashState(S)); counts.push(events.length);
    if (reloadAt && turn === reloadAt) S = api.fromJSON(api.toJSON(S));
  }
  const kia = side => S.sides[side].elements.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0);
  return { hashes, counts, hash: api.hashState(S), turn: S.turn, clock: S.clock, over: S.over, blueKia: kia('blue'), redKia: kia('red'), spotted: S.sides.red.elements.filter(e => e.spotted).map(e => e.id) };
}

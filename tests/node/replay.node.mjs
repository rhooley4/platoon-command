// Node tests for turn replays (issue #8, src/sim/record.js): recording never changes the game, a side's replay holds
// only what that side saw, decoding it reproduces the turn, and a busy turn stays small enough to send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../src/sim/index.js';
import { runMatch, MATCH_HASH } from '../match.mjs';

// A busy seeded game: three rifle squads rush the village (the frontal-rush balance scenario).
function rushGame(seed = 101) {
  const S = api.newGame({ seed }), goals = { 1: [490, 490], 2: [540, 500], 3: [600, 560] };
  for (const t of S.sides.blue.elements) if (goals[t.id]) { api.addPoint(S, t, ...goals[t.id], { leg: 0 }); api.setOrder(t, 'rush'); }
  return S;
}
const orders = S => ({ blue: api.extractOrders(S, 'blue'), red: api.aiOrders(S, 'red') });

test('varint strings round-trip, zero runs included', () => {
  const a = [0, 1, -1, 15, -16, 16, -17, 1000, -123456, 0, 0, 0, 0, 0, 7, 0, 0, 2 ** 40, -(2 ** 33)];
  assert.deepEqual(api.decInts(api.encInts(a)), a);
  assert.equal(api.encInts([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).length, 2);
});

test('recording a turn does not change the game (state hash unchanged)', () => {
  // the scripted match, every turn recorded for both sides
  const rec = runMatch({ ...api, resolveTurn: (S, o) => api.resolveTurnRecorded(S, o) });
  assert.equal(rec.hash, MATCH_HASH);
  assert.deepEqual(rec, runMatch(api));
  // a busy rush, turn by turn
  const A = rushGame(), B = rushGame();
  for (let i = 0; i < 4; i++) {
    const a = api.resolveTurn(A, orders(A)), b = api.resolveTurnRecorded(B, orders(B));
    assert.equal(api.hashState(B), api.hashState(A), `turn ${i + 1}`);
    assert.equal(b.events.length, a.events.length);
    assert.ok(b.replay.blue && b.replay.red);
  }
  // the tick-by-tick recorder (the local client) gives the same replay as resolveTurnRecorded
  const C = rushGame(), D = rushGame();
  const viaResolve = api.resolveTurnRecorded(C, orders(C), ['blue']).replay.blue;
  const rec2 = api.startTurnRecorded(D, orders(D), ['blue']);
  for (let more = true; more;) { more = api.tickTurn(D); rec2.tick(D); }
  assert.deepEqual(rec2.finish(D).blue, viaResolve);
  assert.equal(api.hashState(D), api.hashState(C));
});

test("a side's replay never contains an enemy position the side did not see", () => {
  const S = rushGame();
  let hiddenFrames = 0, seenFrames = 0;
  for (let turn = 1; turn <= 3; turn++) {
    // ground truth at every keyframe: where each element really was, and whether the other side saw it
    const truth = [], snap = () => truth.push(api.allEls(S).map(e => ({ id: e.id, side: e.side, seen: e.seen, spotted: e.spotted, lx: e.lx, ly: e.ly, x: e.x, y: e.y, soldiers: e.soldiers.map(s => ({ x: s.x, y: s.y, st: s.st })) })));
    const rec = api.startTurnRecorded(S, orders(S)); snap();
    let n = 0; for (let more = true; more;) { more = api.tickTurn(S); rec.tick(S); if (++n % 5 === 0 || !more) snap(); }
    const replays = rec.finish(S);
    for (const side of api.SIDES) {
      const rp = replays[side], D = api.decodeReplay(rp), txt = JSON.stringify(rp);
      assert.equal(D.nF, truth.length);
      for (let f = 0; f < D.nF; f++) {
        const s = api.sampleReplay(D, Math.min(f * rp.key, rp.ticks) / 10);
        for (const e of truth[f].filter(e => e.side !== side)) {
          const shown = s.enemy.find(q => q.id === e.id);
          if (!e.spotted) { assert.equal(shown, undefined, `turn ${turn} frame ${f}: never-spotted ${e.id} in ${side}'s replay`); continue; }
          if (e.seen) { seenFrames++; assert.ok(shown && shown.seen); assert.ok(Math.abs(shown.x - e.x) <= 0.05 && Math.abs(shown.y - e.y) <= 0.05); continue; }
          hiddenFrames++;
          // unseen: only its last-seen position, no soldiers
          assert.ok(shown && !shown.seen, `turn ${turn} frame ${f}: ${e.id}`);
          assert.equal(shown.soldiers, undefined);
          assert.ok(Math.abs(shown.x - e.lx) <= 0.05 && Math.abs(shown.y - e.ly) <= 0.05, `${e.id} shown at its last-seen position`);
        }
      }
      // enemies never spotted by the end of the turn are not named anywhere in the replay
      for (const e of api.els(S, api.other(side))) if (!e.spotted) assert.ok(!txt.includes(`"${e.id}"`), `${e.id} named in ${side}'s replay`);
      // the decoded events are exactly what the side may see (filterEvents), and keyframe values only exist for
      // frames where the enemy was seen: every enemy track's presence matches the truth
      for (const tr of D.tracks.filter(t => !t.meta.own)) tr.frames.forEach((v, f) => assert.equal(!!v, !!truth[f].find(e => e.id === tr.meta.id).seen));
    }
  }
  assert.ok(hiddenFrames > 0 && seenFrames > 0, 'the scenario has enemies both seen and hidden from view');
  assert.ok(S.sides.red.elements.some(e => !e.spotted), 'and one never spotted');
});

test('replaying a recorded turn reproduces the end positions and the event sequence', () => {
  const S = rushGame();
  for (let turn = 1; turn <= 3; turn++) {
    const { events, replay } = api.resolveTurnRecorded(S, orders(S));
    for (const side of api.SIDES) {
      const D = api.decodeReplay(JSON.parse(JSON.stringify(replay[side]))), end = api.sampleReplay(D, D.dur);
      // own elements and every soldier end where the sim left them, within the 0.1 m quantization
      assert.equal(end.own.length, api.els(S, side).length);
      for (const o of end.own) {
        const e = api.elById(S, o.id);
        assert.ok(Math.abs(o.x - e.x) <= 0.05 && Math.abs(o.y - e.y) <= 0.05);
        o.soldiers.forEach((s, i) => { assert.ok(Math.abs(s.x - e.soldiers[i].x) <= 0.05 && Math.abs(s.y - e.soldiers[i].y) <= 0.05); assert.equal(s.st, e.soldiers[i].st); });
        assert.equal(o.state, api.stateOf(e));
      }
      // the same events in the same order as the side's view of the turn
      const ref = api.filterEvents(events, side);
      assert.equal(D.events.length, ref.length);
      ref.forEach((e, i) => {
        const d = D.events[i];
        assert.equal(d.type, e.type); assert.ok(Math.abs(d.t - e.t) < 0.011, `${e.type} at ${e.t}`);
        for (const [k, v] of Object.entries(e)) {
          if (k === 't') continue;
          if (typeof v === 'number') assert.ok(Math.abs(d[k] - v) <= 0.051, `${e.type}.${k}`);
          else assert.deepEqual(d[k], v, `${e.type}.${k}`);
        }
      });
    }
  }
});

test('a busy turn replay stays under 60 KB a side', () => {
  const S = rushGame();
  let busiest = 0;
  for (let turn = 1; turn <= 4 && !S.over; turn++) {
    const { events, replay } = api.resolveTurnRecorded(S, orders(S));
    const shots = events.filter(e => e.type === 'shot').length; busiest = Math.max(busiest, shots);
    for (const side of api.SIDES) assert.ok(api.replayBytes(replay[side]) < 60_000, `turn ${turn} ${side}: ${api.replayBytes(replay[side])} bytes, ${shots} shots`);
  }
  assert.ok(busiest > 500, `the scenario is busy (${busiest} shots in a turn)`);
});

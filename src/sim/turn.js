// The turn resolver: apply both sides' orders, run 60 s of game time in fixed 0.1 s ticks, end the turn.
//
//   resolveTurn(S, { blue: orders, red: orders })  -> { events }   the whole turn at once (a server)
//   startTurn / tickTurn / finishTurn                              the same turn tick by tick (the local client, which
//                                                                  paces the ticks in real time); identical result
//
// Spotting runs every 5th tick (0.5 s) and once more at the end of the turn. The game ends (checkEnd) as soon as a
// side has won, even mid-turn.
import { TURN, TICK } from './config.js';
import { OBJECTIVES } from './terrain.js';
import { SIDES, els, emit, ALL } from './state.js';
import { losEl, spot } from './sight.js';
import { step } from './combat.js';
import { awardCp, objHolder } from './support.js';
import { applyOrders, stopSupp } from './orders.js';

// at the start of execution each squad notes the enemies it already knows (Advance halts only at NEW contact)
export function beginExec(S) { for (const t of els(S, 'blue')) { t.startSeen = els(S, 'red').filter(e => e.seen).map(e => e.id); t.quiet = S.clock - t.lastIn > 5; } }

// Win: every enemy element destroyed or withdrawn. Loss: every friendly element destroyed or broken.
export function checkEnd(S) {
  if (S.over) return true;
  const teams = els(S, 'blue'), enemies = els(S, 'red');
  const won = enemies.every(e => e.dead), lost = teams.every(t => t.dead || t.broken);
  if (!won && !lost) return false;
  S.over = true; S.phase = 'over';
  S.result = {
    winner: won ? 'blue' : 'red', turn: S.turn,
    kia: teams.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k' && !s.evac).length, 0),
    wia: teams.reduce((n, t) => n + t.soldiers.filter(s => s.st === 'w' || s.evac).length, 0),
    men: teams.reduce((n, t) => n + t.soldiers.length, 0),
    lostEls: teams.filter(t => t.dead).length, els: teams.length,
    enemyKia: enemies.reduce((n, e) => n + e.soldiers.filter(s => s.st === 'k').length, 0),
    enemyGone: enemies.filter(e => e.dead).length, enemyEls: enemies.length
  };
  emit(S, 'end', { ...S.result }, ALL);
  return true;
}
// End of a turn's execution: back to planning, earn command points, drop suppression a squad can no longer see.
export function nextTurn(S) {
  S.phase = 'plan'; S.turn++; awardCp(S);
  for (const t of els(S, 'blue')) if (t.mode === 'suppress' && (!t.supp || !losEl(S, t, t.supp, 14) || (els(S, 'red').find(e => e.id === t.suppId) || {}).dead)) stopSupp(t);
  S.holders = S.holders || {};
  for (const o of OBJECTIVES) { const h = objHolder(S, o); if (h !== (S.holders[o.id] ?? null)) { S.holders[o.id] = h; emit(S, 'objective', { id: o.id, holder: h }, ALL); } }
  spot(S);
  emit(S, 'turn', { turn: S.turn }, ALL);
}

export function startTurn(S, ordersBySide = {}) {
  if (S.phase !== 'plan') return false;
  for (const side of SIDES) applyOrders(S, side, ordersBySide[side]);
  beginExec(S); S.phase = 'exec'; S.simT = 0; S.exec = { t: 0 };
  return true;
}
// One tick of the running turn. Returns false once the turn (or the game) is over.
export function tickTurn(S) {
  if (S.phase !== 'exec' || !S.exec) return false;
  const x = S.exec;
  S.simT = Math.min(TURN, S.simT + TICK); step(S, TICK);
  if (Math.round(x.t * 10) % 5 === 0) spot(S);
  x.t += TICK;
  if (checkEnd(S)) { S.exec = null; spot(S); return false; }
  if (x.t >= TURN) { finishTurn(S); return false; }
  return true;
}
export function finishTurn(S) {
  S.exec = null; S.phase = 'plan'; S.simT = 0; spot(S);
  if (!checkEnd(S)) nextTurn(S);
}
// Resolve a whole turn. Returns the turn's events (and empties the state's event buffer).
export function resolveTurn(S, ordersBySide = {}) {
  if (startTurn(S, ordersBySide)) while (tickTurn(S));
  return { events: S.events.splice(0) };
}
// Run the simulation for secs seconds without turn bookkeeping (test hook window.__pc.sim; scenario tools).
// Same ticks and spotting cadence as a turn; stopWhen() can end it early.
export function advance(S, secs, stopWhen) {
  S.phase = 'exec';
  for (let t = 0; t < secs; t += TICK) { S.simT = Math.min(TURN, S.simT + TICK); step(S, TICK); if (Math.round(t * 10) % 5 === 0) spot(S); if (stopWhen && stopWhen()) break; }
  S.phase = 'plan'; S.simT = 0; spot(S);
}

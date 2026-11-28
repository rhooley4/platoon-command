// Per-side views: what one side may know. A server sends a player only this, never the full state.
//   viewFor(S, side, events) -> {
//     side, turn, phase, clock, simT, over, result, cp, used,
//     own:    the side's elements, in full
//     enemy:  enemy elements it sees now (position, soldiers, state) or has seen before (last-seen position and
//             turn only); enemies it has never seen are left out entirely
//     smokes, dead (casualties it saw), missions / shells / missiles (its own), objectives (holders: public)
//     events: the events it may see (filterEvents)
//   }
import { OBJECTIVES } from './terrain.js';
import { stateOf } from './units.js';
import { els, other } from './state.js';
import { objHolder } from './support.js';

const copy = v => JSON.parse(JSON.stringify(v));
// what a side knows of an enemy element
function enemyView(e) {
  if (e.seen) return {
    id: e.id, side: e.side, label: e.label, name: e.name, tag: e.tag, seen: true, last: e.last,
    x: e.x, y: e.y, h: e.h, garrison: e.garrison, state: stateOf(e), sup: e.sup, dead: e.dead,
    soldiers: e.soldiers.map(s => ({ x: s.x, y: s.y, st: s.st, w: s.w }))
  };
  if (e.spotted) return { id: e.id, side: e.side, label: e.label, name: e.name, tag: e.tag, seen: false, last: e.last, x: e.lx, y: e.ly, garrison: e.lg ?? null, dead: e.dead };
  return null;
}
// Events one side may see: those whose vis allows it. A shot by a hidden enemy is reduced to "a weapon fired" (no
// position), so the client can still play its sound.
export function filterEvents(events, side) {
  const out = [];
  for (const ev of events || []) {
    const { vis, ...rest } = ev;
    if (!vis || vis[side]) out.push(rest);
    else if (ev.type === 'shot') out.push({ t: ev.t, type: 'shot', side: ev.side, weapon: ev.weapon, hidden: true });
  }
  return out;
}
export function viewFor(S, side, events = []) {
  const foe = other(side);
  return {
    v: 1, side, turn: S.turn, phase: S.phase, clock: S.clock, simT: S.simT, over: S.over, result: S.result ? copy(S.result) : null,
    cp: S.sides[side].cp, used: copy(S.sides[side].used),
    // own elements in full, minus what the ENEMY knows of them (seen, spotted, last, last-seen position)
    own: els(S, side).map(({ seen, spotted, last, lx, ly, lg, ...el }) => copy(el)),
    enemy: els(S, foe).map(enemyView).filter(Boolean),
    smokes: copy(S.smokes),
    dead: S.dead.filter(d => d.seen[side]).map(d => ({ x: d.x, y: d.y, side: d.side })),
    missions: copy(S.missions.filter(m => m.side === side)),
    shells: copy(S.shells.filter(sh => sh.side === side)),
    missiles: copy(S.missiles.filter(m => els(S, side).some(t => t.id === m.by))),
    objectives: OBJECTIVES.map(o => ({ ...o, holder: objHolder(S, o) })),
    events: filterEvents(events, side)
  };
}

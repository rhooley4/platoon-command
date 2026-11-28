// Units as data: formations, MTOE-style element types, the platoon, the enemy, and the element factory.
// Also small read-only helpers on elements shared by every sim module.
import { LOAD, ORDERS, UNLIMITED } from './config.js';
import { cell } from './terrain.js';
import { rand } from './rng.js';
import * as dm from './dmath.js';

// Formations: per-soldier [right, back] offsets in metres from the element's position, relative to its heading.
// A slot that lands in a building or wall collapses onto the element's centre (mkEl, moveStep).
export const FORMS = {
  // rifle squad: SL centred just behind two fire-team wedges side by side (ATP 3-21.8, squad formations)
  squad: [[0, 6], [-12, 0], [-18, 6], [-6, 6], [-24, 12], [12, 0], [18, 6], [6, 6], [24, 12]],
  hq: [[0, 0], [-5, 4], [5, 4], [0, 8]],
  // weapons squad: squad leader centred, gun teams (gunner, AG) on the flanks, Javelin teams (gunner, ammo bearer) behind
  ws: [[0, 4], [-16, 0], [-19, 4], [16, 0], [19, 4], [-7, 11], [-10, 15], [7, 11], [10, 15]],
  team: [[0, 0], [-6, 4], [6, 4], [0, 9]],
  // dug-in defenders: a firing line along the element's front (lateral spread, little depth)
  line: [[0, 0], [-5, 1], [5, 1], [-10, 0], [10, 0], [-15, 1], [15, 1], [-20, 0], [20, 0]]
};
export function formPos(t, [r, b]) { const fx = dm.cos(t.h), fy = dm.sin(t.h); return { x: t.x + (-fy) * r - fx * b, y: t.y + fx * r - fy * b }; }
// A new element. o: its definition (id, side, x, y, h, ...); wpns: one weapon per soldier; form: a FORMS key.
// Each soldier's fire cooldown starts at a random fraction of a second (drawn from the game's RNG).
export function mkEl(S, o, wpns, form) {
  const el = { path: [], pace: 'normal', mode: 'move', supp: null, suppId: null, retreat: false, mv: 'move', roe: 'free', rate: 'sustained', sector: null, garrison: null, smokes: 2, smokePlan: null, sup: 0, mor: 100, broken: false, dead: false, stillT: 10, lastFire: -99, lastIn: -99, h: o.h ?? -Math.PI / 2, soldiers: [], ...o };
  // same rule as moveStep: a formation slot inside a building or wall collapses onto the element's centre
  el.form = form;
  const slot = i => { const f = formPos(el, FORMS[form][i]), c = cell(f.x, f.y); return c === 2 || c === 4 ? { x: el.x, y: el.y } : f; };
  el.gunH = el.h; // direction the machine guns are laid (weapons squad)
  el.soldiers = wpns.map((w, i) => ({ ...slot(i), w, st: 'ok', cd: rand(S), ammo: LOAD[w] || UNLIMITED }));
  return el;
}
export const ELEMENT_TYPES = {
  // 9-man rifle squad: squad leader + Alpha team (TL, GRN, AR, RFL) + Bravo team (TL, GRN, AR, RFL)
  // grenades: hand grenades the element throws on its own when assaulting (one each for the two team leaders and
  // two grenadiers; a game abstraction of the squad's basic load)
  rifleSquad: { kind: 'Rifle squad', form: 'squad', smokes: 4, grenades: 4,
    roles: ['SL', 'TL', 'GRN', 'AR', 'RFL', 'TL', 'GRN', 'AR', 'RFL'],
    teams: ['', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B'],
    wpns: ['M4', 'M4', 'M4', 'M249', 'M4', 'M4', 'M4', 'M249', 'M4'] },
  // platoon headquarters: PL, RTO, PSG and the combat medic attached from the company
  platoonHq: { kind: 'Platoon HQ', form: 'hq', smokes: 2, grenades: 2,
    roles: ['PL', 'RTO', 'PSG', 'MED'], teams: ['', '', '', ''],
    wpns: ['M4', 'M4', 'M4', 'M4'] },
  // 9-man weapons squad (ATP 3-21.8): weapons squad leader + two M240B gun teams (gunner, assistant gunner) + two
  // Javelin close combat missile teams (gunner, ammo bearer). Ordered as one squad; its teams fight by their own rules
  // (setup and arcs for the guns, MG in 00-config.js; missiles for the Javelins, JAV). The Javelin gunners and ammo
  // bearers carry M4s for close defence. javelins: missiles per team for this scenario (a dismounted team man-packs
  // the CLU and one or two rounds, FM 3-22.37).
  weaponsSquad: { kind: 'Weapons squad', form: 'ws', smokes: 2, grenades: 2,
    roles: ['WSL', 'MG', 'AG', 'MG', 'AG', 'JAV', 'AB', 'JAV', 'AB'],
    teams: ['', 'G1', 'G1', 'G2', 'G2', 'J1', 'J1', 'J2', 'J2'],
    wpns: ['M4', 'M240', 'M4', 'M240', 'M4', 'M4', 'M4', 'M4', 'M4'],
    javelins: { J1: 2, J2: 2 } }
};
// The player's platoon, in tray order. Start: southwest assembly area, squads abreast facing the village (NE),
// weapons squad and HQ trailing.
export const PLATOON = [
  { id: '1', tag: '1st', name: '1st Squad', type: 'rifleSquad', x: 125, y: 835, h: -0.8 },
  { id: '2', tag: '2nd', name: '2nd Squad', type: 'rifleSquad', x: 205, y: 815, h: -0.8 },
  { id: '3', tag: '3rd', name: '3rd Squad', type: 'rifleSquad', x: 290, y: 850, h: -0.8 },
  { id: 'WS', tag: 'Wpn', name: 'Weapons Squad', type: 'weaponsSquad', x: 275, y: 922, h: -0.8 },
  { id: 'HQ', tag: 'HQ', name: 'Platoon HQ', type: 'platoonHq', x: 200, y: 905, h: -0.8 }
];
// Enemy elements: hidden defenders around Kalden, dug in. ambush = range (m) at which they open fire unprovoked.
// Riflemen in a firing line along walls (h = facing), so most of each squad has the wall between it and the southwest.
export const enemyDefs = [
  { id: 'E1', x: 522, y: 445, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'village, southwest wall', ambush: 220, wpns: ['AK','AK','RPK','AK','AK','AK','RPK','AK'] },
  { id: 'E2', x: 740, y: 560, h: Math.PI, form: 'team', label: 'MG', name: 'enemy machine gun team', where: 'east treeline', ambush: 320, wpns: ['PKM','AK','AK'] },
  { id: 'E3', x: 430, y: 210, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'north woods', ambush: 220, wpns: ['AK','RPK','AK','AK','AK','RPK','AK'] },
  { id: 'E4', x: 624, y: 517, h: Math.PI / 2, form: 'line', label: 'OP', name: 'enemy outpost', where: 'village, south wall', ambush: 200, wpns: ['AK','RPK','AK'] },
  // E5 garrisons the house on the village's south edge, behind the outpost (garrison: a point inside the building; see
  // garrisons in 05-combat.js). It held the field wall at the east houses before garrisons existed; houses farther back
  // see less of the approach, and this one keeps a frontal rush as costly as before (PR notes).
  { id: 'E5', x: 617, y: 492, h: Math.PI / 2, form: 'line', label: 'SQUAD', name: 'enemy rifle squad', where: 'village, south house', ambush: 250, garrison: [617, 492], wpns: ['AK','RPK','AK','AK','AK','RPK','AK'] }
];
// the leg settings an order stamps on route points: { order, pace, mv, roe, rate }
export const legOf = o => { const O = ORDERS[o]; return { order: o, pace: O.pace, mv: O.mv, roe: O.roe, rate: O.rate }; };

// ---------- element helpers (read-only) ----------
export const alive = el => el.soldiers.filter(s => s.st !== 'k');
export const dist = (a, b) => dm.hypot(a.x - b.x, a.y - b.y);
export const stateOf = el => el.dead ? 'dead' : el.broken ? 'broken' : el.retreat ? 'retreat' : el.sup > (el.mv === 'assault' && el.path.length ? 92 : 75) ? 'pin' : el.sup > 40 ? 'supp' : el.sup > 20 ? 'worried' : 'steady';
export const moving = el => el.path.length > 0 && !el.dead && (el.retreat || (stateOf(el) !== 'pin' && el.mode === 'move'));
export const fired = (S, el) => S.clock - el.lastFire < 6;
export const garrisoned = el => !!el && el.garrison != null;
export const usable = t => !!t && !t.dead && !t.broken;
export const hasGuns = el => el.soldiers.some(s => s.w === 'M240');
export const teamAmmo = t => { const a = alive(t); const tot = a.reduce((n, s) => n + LOAD[s.w], 0); return tot ? a.reduce((n, s) => n + Math.max(0, s.ammo), 0) / tot : 0; };
export const cap = s => s[0].toUpperCase() + s.slice(1);

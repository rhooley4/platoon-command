// Turn replays (issue #8): play back a recorded turn from ONE side's replay (src/sim/record.js), without the game
// state and without re-running the simulation. The shown state app.S is swapped for a small stand-in built from the
// replay's keyframes (interpolated), so render.js draws it like the live game: own elements, enemies as the side saw
// them (fog of war from its own soldiers' sight), smoke, casualties; the recorded events drive tracers, bursts, the
// radio log and sound.
//
//   playReplay(replay, { onEvent, onDone, speed, autoplay, t })   open replay mode with a replay (single player: one
//                                                                   of the kept turns; multiplayer: the server's
//                                                                   turn_result.replay); returns false if invalid
//   exitReplay()                                                   back to the live game (planning)
//   onReplayEvent(fn)                                              every event replay playback re-emits (side-
//                                                                   filtered, with replay: true); returns unsubscribe
//   keepReplay(replay) / replays()                                 the last KEEP turns, for the Replay button
//
// Events are re-emitted only while playing forward (not while scrubbing or jumping), in their recorded order.
import { decodeReplay, sampleReplay, LOAD, UNLIMITED } from '../sim/index.js';
import { app, $ } from './app.js';

export const KEEP = 3;                 // turns kept for replay (memory: ~15-40 KB each)
export const SPEEDS = [1, 2, 4];       // game seconds per real second
const listeners = [];
export const RP = { list: [], on: false, rp: null, D: null, t: 0, playing: false, speed: 4, live: null, opts: {}, ei: 0, R: null, logKey: '' };
export const replays = () => RP.list;
export function keepReplay(rp) { if (!rp) return; RP.list.push(rp); while (RP.list.length > KEEP) RP.list.shift(); }
export function clearReplays() { if (RP.on) exitReplay(); RP.list = []; }
export function onReplayEvent(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
// hooks set by main.js: ui() repaint, and the client's live event path (radio log, effects, sound)
export const hooks = { ui: () => {}, emit: () => {} };

const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// keep the recorded state label: clamp sup into its band so stateOf() (units.js) gives the same answer
const BAND = { steady: [0, 20], worried: [20.01, 40], supp: [40.01, 75], pin: [75.01, 100] };
function ownEl(o) {
  const st = o.state, b = BAND[st], sup = b ? Math.max(b[0], Math.min(b[1], o.sup)) : o.sup;
  return {
    ...o, path: [], mode: 'move', mv: 'move', roe: 'free', rate: 'auto', sector: null, smokePlan: null, sup,
    dead: st === 'dead', broken: st === 'broken', retreat: st === 'retreat', stillT: 99, relayT: -99, lastFire: -99, gunH: 0, h: 0,
    jav: o.jav ? [{ team: 'J', left: o.jav, t: -99 }] : null,
    soldiers: o.soldiers.map(s => ({ ...s, ammo: (LOAD[s.w] || UNLIMITED) * o.ammo }))
  };
}
const foeEl = e => e.seen ? { ...e, spotted: true, last: 0, dead: e.state === 'dead', sup: e.sup, path: [], mode: 'move', mv: 'move' } : { ...e, spotted: true, soldiers: [], sup: 0, path: [] };
// the stand-in state render.js and ui.js read while a replay is shown
function build(t) {
  const s = sampleReplay(RP.D, t), side = RP.rp.side, foe = side === 'blue' ? 'red' : 'blue';
  const R = RP.R || (RP.R = { replay: true, phase: 'replay', over: false, events: [], nades: [], shells: [], missions: [], tracerDraws: 0 });
  Object.assign(R, {
    side, turn: s.turn, clock: s.clock, simT: s.t, holders: s.holders, smokes: s.smokes,
    dead: s.dead.map(d => ({ ...d, seen: { blue: true, red: true } })),
    sides: { [side]: { cp: RP.live ? RP.live.sides?.[side]?.cp ?? 0 : 0, used: {}, elements: s.own.map(ownEl) }, [foe]: { cp: 0, used: {}, elements: s.enemy.map(foeEl) } },
    // Javelins in flight, from their launch events: launcher to aim point
    missiles: RP.D.events.filter(e => e.type === 'javelin_launch' && e.t <= s.clock && s.clock < e.t1).map(e => ({ x0: e.x, y0: e.y, t0: e.t, t1: e.t1, aim: { x: e.tx, y: e.ty }, by: e.id }))
  });
  return R;
}
function show() { app.S = build(RP.t); app.fogDirty = true; }

export function playReplay(rp, opts = {}) {
  if (!rp || !rp.els || rp.v !== 1) return false;
  if (!RP.on) RP.live = app.S;
  RP.on = true; RP.rp = rp; RP.D = decodeReplay(rp); RP.opts = opts; RP.speed = opts.speed || RP.speed;
  RP.t = Math.max(0, Math.min(RP.D.dur, opts.t || 0)); RP.ei = firstAfter(RP.t); RP.playing = opts.autoplay !== false;
  app.sel = null; app.tool = null; app.details = false; app.supOpen = false; app.supTool = null; app.supLine = null; app.sectorPrev = null; app.losPrev = null;
  app.tracers = []; app.blasts = []; app.trails = [];
  show(); $('tray').hidden = true; $('replay').hidden = false; $('replayBtn').hidden = true; document.body.classList.add('replaying');
  RP.logKey = ''; renderPanel(); hooks.ui();
  return true;
}
export function exitReplay() {
  if (!RP.on) return;
  const done = RP.opts.onDone; RP.on = false; RP.playing = false;
  app.S = RP.live; RP.live = null; RP.R = null;
  app.tracers = []; app.blasts = []; app.trails = []; app.fogDirty = true;
  $('tray').hidden = false; $('replay').hidden = true; $('rpLog').hidden = true; document.body.classList.remove('replaying');
  hooks.ui(); updateButton();
  if (done) done({ exited: true });
}
// index of the first event after time t (s into the turn): playback re-emits from there
const firstAfter = t => { const ev = RP.D.events, k = Math.round(t * 10); let i = 0; while (i < ev.length && ev[i].k <= k) i++; return i; };
export function seekReplay(t, { quiet = true } = {}) {
  if (!RP.on) return;
  RP.t = Math.max(0, Math.min(RP.D.dur, t)); if (quiet) RP.ei = firstAfter(RP.t);
  app.tracers = []; app.blasts = []; app.trails = [];
  show(); renderPanel();
}
function emitUpTo(t) {
  const ev = RP.D.events, k = Math.round(t * 10 + 1e-6);
  while (RP.ei < ev.length && ev[RP.ei].k <= k) {
    const e = { ...ev[RP.ei++], replay: true };
    hooks.emit(e); for (const f of listeners) f(e); if (RP.opts.onEvent) RP.opts.onEvent(e);
  }
}
// advance playback by dt real seconds (called every frame by main.js)
export function replayFrame(dt) {
  if (!RP.on || !RP.playing) return;
  RP.t = Math.min(RP.D.dur, RP.t + dt * RP.speed);
  emitUpTo(RP.t); show();
  if (RP.t >= RP.D.dur) { RP.playing = false; if (RP.opts.onDone) RP.opts.onDone({ exited: false }); }
  renderPanel();
}
export function setPlaying(p) {
  if (!RP.on) return;
  if (p && RP.t >= RP.D.dur) seekReplay(0);
  RP.playing = p; renderPanel();
}

// ---------- the panel: scrub bar; play/pause, speed, time, log, exit; the log sheet (tap a line to jump) ----------
const MARK = { kill: 'k', destroyed: 'k', contact: 'c', sighted: 'c', morale_break: 'b', withdraw: 'b', javelin_impact: 'x', mortar_impact: 'x', gun_burst: 'x' };
function renderPanel() {
  if (!RP.on) return;
  const D = RP.D, sc = $('rpScrub');
  sc.max = String(D.rp.ticks); sc.value = String(Math.round(RP.t * 10));
  $('rpTime').textContent = `T${D.rp.turn} ${fmt(RP.t)}`;
  $('rpPlay').textContent = RP.playing ? 'Pause' : RP.t >= D.dur ? 'Again' : 'Play';
  $('rpPlay').setAttribute('aria-pressed', String(RP.playing));
  $('rpSpeed').querySelectorAll('[data-x]').forEach(b => { const on = +b.dataset.x === RP.speed; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const key = `${RP.list.indexOf(RP.rp)}|${D.rp.turn}|${D.events.length}`;
  if (RP.logKey !== key) {
    RP.logKey = key;
    // event marks along the scrub bar (kills, contacts, breaks, big bursts)
    $('rpMarks').innerHTML = D.events.filter(e => MARK[e.type]).map(e => `<i class="m-${MARK[e.type]}" style="left:${(e.k / Math.max(1, D.rp.ticks) * 100).toFixed(1)}%"></i>`).join('');
    // the log: this side's radio lines with their times, and the kept turns
    $('rpTurns').innerHTML = RP.list.map((r, i) => `<button data-i="${i}" class="${r === RP.rp ? 'on' : ''}" aria-pressed="${r === RP.rp}">Turn ${r.turn}</button>`).join('');
    const lines = D.events.filter(e => e.type === 'radio');
    $('rpLines').innerHTML = lines.length ? lines.map(e => `<button data-k="${e.k}" class="${e.kind || ''}"><small>${fmt(e.k / 10)}</small><span>${e.text.replace(/[<&]/g, c => c === '<' ? '&lt;' : '&amp;')}</span></button>`).join('') : '<p class="hint">No radio traffic this turn.</p>';
  }
}
export function updateButton() {
  const b = $('replayBtn'), last = RP.list[RP.list.length - 1], can = !!last && !RP.on && app.S && app.S.phase === 'plan';
  b.hidden = !can; document.body.classList.toggle('has-replay', can);
  if (last) $('replayTurn').textContent = `T${last.turn}`;
}
// tap a radio line: jump a moment before it (1 s) so the player sees it happen
export function jumpTo(k) { seekReplay(Math.max(0, k / 10 - 1)); $('rpLog').hidden = true; $('rpLogBtn').classList.remove('on'); setPlaying(true); }

$('replayBtn').addEventListener('click', () => { const last = RP.list[RP.list.length - 1]; if (last) playReplay(last); });
$('rpExit').addEventListener('click', exitReplay);
$('rpPlay').addEventListener('click', () => setPlaying(!RP.playing));
$('rpSpeed').addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (!b) return; RP.speed = +b.dataset.x; renderPanel(); });
$('rpScrub').addEventListener('input', e => seekReplay(+e.target.value / 10));
$('rpLogBtn').addEventListener('click', () => { const h = !$('rpLog').hidden; $('rpLog').hidden = h; $('rpLogBtn').classList.toggle('on', !h); });
$('rpLines').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) jumpTo(+b.dataset.k); });
$('rpTurns').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const rp = RP.list[+b.dataset.i]; if (rp && rp !== RP.rp) playReplay(rp, { autoplay: false }); });

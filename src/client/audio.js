// Sound: everything synthesized with the Web Audio API (no audio files, no network). Client layer only: the sim never
// imports this; main.js subscribes audioEvent to the shown game's events (on(S, fn), src/sim/state.js). Sound
// randomness uses Math.random() (presentation only), never the sim's rand(S), so seeded games play out bit for bit the
// same with or without sound.
// Mobile autoplay rules: the AudioContext is created and resumed on the first tap (the START button, or any tap).
// Budget: at most SND.voices sounds at once (a firefight merges rapid shots), persistent ambience is a handful of
// nodes, and every voice's nodes are disconnected when it ends.
// Multiplayer-ready: an event this side may not see is dropped, except a shot, which is heard as a distant, unplaced
// report (a side view sends hidden shooters' shots as { shot, side, weapon, hidden } with no position).
import { app, V, cam, $ } from './app.js';

export const SND = {
  voices: 12, // simultaneous sound voices (ambience not counted)
  key: 'pc.audio', // localStorage: { muted, vol, voice }
  // a shot from the same side and weapon class within this many seconds (real time) is merged into the voice playing
  merge: { rifle: 0.06, lmg: 0.16, mmg: 0.26 },
  radioGap: 0.5, // at most one radio cue per half second
  amb: { plan: 0.55, exec: 0.12 } // ambience level while planning, and ducked while the turn plays out
};
// Weapon voices (data): band = centre of the muzzle report's noise band (Hz), thump = low body (Hz), rounds per burst,
// gap = seconds between rounds (cyclic rate), len = decay of one report (s), lvl = loudness.
// Cyclic rates: M249 ~750-850 rpm, M240B ~650-950 rpm (FM 3-22.68); RPK ~600 rpm, PKM ~650 rpm (public specs).
const SND_WPN = {
  M4:   { cls: 'rifle', band: 2700, thump: 150, rounds: 1, gap: 0, len: 0.07, lvl: 0.42 },
  AK:   { cls: 'rifle', band: 1900, thump: 120, rounds: 1, gap: 0, len: 0.09, lvl: 0.42 },
  M249: { cls: 'lmg', band: 2300, thump: 125, rounds: 3, gap: 0.075, len: 0.06, lvl: 0.5 },
  RPK:  { cls: 'lmg', band: 1700, thump: 110, rounds: 3, gap: 0.1, len: 0.075, lvl: 0.5 },
  M240: { cls: 'mmg', band: 1400, thump: 92, rounds: 5, gap: 0.08, len: 0.085, lvl: 0.62 },
  PKM:  { cls: 'mmg', band: 1150, thump: 82, rounds: 5, gap: 0.092, len: 0.095, lvl: 0.62 }
};
// Explosions (data): noise low-passed from lp0 to lp1 Hz over the tail (s), a sub-bass drop sub0 -> sub1 Hz,
// crack = short bright attack (0-1).
const SND_BOOM = {
  grenade: { lvl: 0.85, lp0: 3200, lp1: 300, tail: 0.7, sub0: 75, sub1: 40, crack: 0.6 },
  javelin_impact: { lvl: 1.0, lp0: 4000, lp1: 240, tail: 1.3, sub0: 62, sub1: 30, crack: 0.8 },
  mortar60: { lvl: 0.95, lp0: 3400, lp1: 260, tail: 1.2, sub0: 58, sub1: 32, crack: 0.5 },
  mortar120: { lvl: 1.25, lp0: 2400, lp1: 150, tail: 2.6, sub0: 44, sub1: 24, crack: 0.4 },
  gun_burst: { lvl: 0.6, lp0: 3000, lp1: 500, tail: 0.35, sub0: 95, sub1: 55, crack: 0.7 }
};
// Radio messages worth a cue (by text); everything else in the radio log stays silent.
const SND_RADIO = [
  [/^Contact!|contact! Halting/, 'contact'],
  [/man down|has been destroyed/, 'down'],
  [/is broken|breaks and falls back|withdraws/, 'broken'],
  [/has rallied|reached the rally point/, 'rally'],
  [/shot, over|on the way|inbound|overhead|resupplied|evacuated/, 'support']
];
// beep pitches (Hz) per cue, played after a squelch burst
const SND_CUE = { contact: [1000, 1000, 1000], down: [760, 560], broken: [620, 470], rally: [900, 1300], support: [900, 1150, 1400], endturn: [620, 930], phase: [1200] };

const sndPrefs = (() => { const d = { muted: false, vol: 0.8, voice: false }; try { return { ...d, ...JSON.parse(localStorage.getItem(SND.key) || '{}') }; } catch (_) { return d; } })();
const sndSave = () => { try { localStorage.setItem(SND.key, JSON.stringify(sndPrefs)); } catch (_) {} };
let actx = null, sndMaster = null, sfxBus = null, uiBus = null, ambBus = null, noiseBuf = null, sndTimer = null, sndPhase = null, radioT = -9, ambNow = 0;
let voices = [];
const shotKey = {};
const sndStats = { started: 0, dropped: 0, merged: 0, stolen: 0, maxActive: 0, byKind: {}, speech: 0 };
const sndLive = () => !!actx && !sndPrefs.muted && actx.state === 'running';

// ---- context, buses and ambience: built once, on the first user gesture ----
function sndUnlock() {
  if (!actx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { actx = new AC(); } catch (_) { actx = null; return; }
    const comp = actx.createDynamicsCompressor(); // keeps a big firefight from clipping
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.25;
    sndMaster = actx.createGain(); sndMaster.gain.value = sndPrefs.muted ? 0 : sndPrefs.vol;
    sndMaster.connect(comp); comp.connect(actx.destination);
    sfxBus = actx.createGain(); uiBus = actx.createGain(); ambBus = actx.createGain(); ambBus.gain.value = 0;
    for (const b of [sfxBus, uiBus, ambBus]) b.connect(sndMaster);
    const n = actx.sampleRate | 0, buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    sndAmbience();
    try { const s = actx.createBufferSource(); s.buffer = actx.createBuffer(1, 1, actx.sampleRate); s.connect(actx.destination); s.start(0); s.onended = () => s.disconnect(); } catch (_) {} // iOS: unlock with a silent buffer
    sndTimer = setInterval(sndTick, 250);
    if (sndPrefs.muted) actx.suspend().catch(() => {});
  }
  if (!sndPrefs.muted && !document.hidden && actx.state !== 'running' && actx.state !== 'closed') actx.resume().catch(() => {});
}
// wind (looped noise, low-passed, slowly swelling) under the whole game; birds are added by sndTick while planning
function sndAmbience() {
  const src = actx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.4;
  const g = actx.createGain(); g.gain.value = 0.22;
  const lfo = actx.createOscillator(); lfo.frequency.value = 0.11; const lfoG = actx.createGain(); lfoG.gain.value = 0.12;
  const lfo2 = actx.createOscillator(); lfo2.frequency.value = 0.067; const lfo2G = actx.createGain(); lfo2G.gain.value = 180;
  lfo.connect(lfoG); lfoG.connect(g.gain); lfo2.connect(lfo2G); lfo2G.connect(lp.frequency);
  src.connect(lp); lp.connect(g); g.connect(ambBus);
  src.start(); lfo.start(); lfo2.start();
}
function sndTick() {
  if (!actx) return;
  const now = actx.currentTime; sndPrune(now);
  const target = sndPrefs.muted ? 0 : app.S.phase === 'plan' ? SND.amb.plan : SND.amb.exec;
  if (target !== ambNow) { ambNow = target; ambBus.gain.setTargetAtTime(target, now, 0.5); }
  if (sndPhase === 'exec' && app.S.phase === 'plan') sndCue('phase'); // the turn is over: back to planning
  sndPhase = app.S.phase;
  if (app.S.phase === 'plan' && sndLive() && Math.random() < 0.06) sndBird();
}
function sndSetMuted(m) {
  sndPrefs.muted = !!m; sndSave(); sndButton();
  if (sndPrefs.muted) try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (_) {}
  if (!actx) return;
  const now = actx.currentTime;
  sndMaster.gain.cancelScheduledValues(now); sndMaster.gain.setValueAtTime(sndPrefs.muted ? 0 : sndPrefs.vol, now);
  if (sndPrefs.muted) { for (const v of voices.slice()) sndKill(v); actx.suspend().catch(() => {}); }
  else sndUnlock();
}
function sndSetVol(v) {
  sndPrefs.vol = Math.max(0, Math.min(1, v)); sndSave();
  if (actx && !sndPrefs.muted) sndMaster.gain.setTargetAtTime(sndPrefs.vol, actx.currentTime, 0.02);
}

// ---- voices: every sound is one voice (its nodes, its end time); at most SND.voices at once ----
function sndVoice(kind, prio, dur, bus) {
  const now = actx.currentTime; sndPrune(now);
  if (voices.length >= SND.voices) {
    let low = null; for (const q of voices) if (q.prio < prio && (!low || q.prio < low.prio || (q.prio === low.prio && q.t0 < low.t0))) low = q;
    if (!low) { sndStats.dropped++; return null; }
    sndKill(low); sndStats.stolen++;
  }
  const out = actx.createGain(), v = { kind, prio, t0: now, end: now + dur + 0.05, nodes: [out], srcs: [], out };
  out.connect(bus || uiBus);
  voices.push(v); sndStats.started++; sndStats.byKind[kind] = (sndStats.byKind[kind] || 0) + 1;
  sndStats.maxActive = Math.max(sndStats.maxActive, voices.length);
  return v;
}
function sndKill(v) {
  for (const s of v.srcs) { try { s.stop(); } catch (_) {} }
  for (const n of v.nodes) { try { n.disconnect(); } catch (_) {} }
  voices = voices.filter(q => q !== v);
}
function sndPrune(now) { for (const v of voices) if (v.end <= now) sndKill(v); }
const sndNode = (v, n) => { v.nodes.push(n); return n; };
const chain = (...ns) => { for (let i = 0; i < ns.length - 1; i++) ns[i].connect(ns[i + 1]); return ns[ns.length - 1]; };
function noiseSrc(v, t, dur) { const s = sndNode(v, actx.createBufferSource()); s.buffer = noiseBuf; s.loop = true; s.start(t, Math.random() * 0.5); s.stop(t + dur); v.srcs.push(s); return s; }
function oscSrc(v, t, dur, type, f0, f1) {
  const o = sndNode(v, actx.createOscillator()); o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  o.start(t); o.stop(t + dur); v.srcs.push(o); return o;
}
function filt(v, type, f, q) { const b = sndNode(v, actx.createBiquadFilter()); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; }
// an envelope with one peak per entry of hits [time, peak]: fast attack, exponential decay over len seconds
function envGain(v, hits, len, a = 0.002) {
  const g = sndNode(v, actx.createGain()); g.gain.value = 0;
  hits.forEach(([t, p], i) => { // each decay ends before the next attack, so the automation events stay in time order
    const next = i + 1 < hits.length ? hits[i + 1][0] : Infinity, l = Math.max(0.005, Math.min(len, next - t - a - 0.001));
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(p, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + l);
  });
  return g;
}
// where a sound happens, heard from the camera: louder and brighter near the centre of the view, duller and quieter far
// away or zoomed out (the listener "rises" as the map zooms out), panned left/right by screen position
function sndSpace(x, y) {
  if (x == null || y == null) return { g: 0.22, lp: 900, pan: 0, d: 600 }; // position unknown (hidden shooter): distant, centred
  const alt = 120 / Math.max(cam.s, 0.2), d = Math.hypot(x - cam.x, y - cam.y, alt);
  return { g: Math.min(1, 170 / (50 + d)), lp: Math.max(650, 16000 * Math.exp(-d / 230)), pan: Math.max(-0.8, Math.min(0.8, (x - cam.x) * cam.s / ((V.W || 390) / 2))), d };
}
// route a voice's output through distance (low-pass, gain) and stereo position into the effects bus
function sndPlace(v, x, y, lvl) {
  const sp = sndSpace(x, y), lp = filt(v, 'lowpass', sp.lp, 0.5);
  v.out.disconnect(); v.out.gain.value = lvl * sp.g; v.out.connect(lp);
  if (actx.createStereoPanner) { const p = sndNode(v, actx.createStereoPanner()); p.pan.value = sp.pan; chain(lp, p, sfxBus); } else lp.connect(sfxBus);
  return sp;
}

// ---- sounds ----
function sndShot(p) {
  const P = SND_WPN[p.weapon] || SND_WPN.M4, key = p.side + P.cls, now = actx.currentTime, k = shotKey[key];
  if (k && now - k.t < SND.merge[P.cls]) { k.n++; sndStats.merged++; return; }
  // shots merged since the last voice of this kind come back as a volley: up to two extra reports
  const extra = k ? Math.min(2, Math.floor(Math.log2(1 + k.n))) : 0; shotKey[key] = { t: now, n: 0 };
  const red = p.side === 'red', band = P.band * (red ? 0.93 : 1), rounds = P.rounds + (P.rounds > 1 ? Math.round(Math.random() * 2) : 0);
  const hits = [];
  for (let r = 0; r < rounds; r++) hits.push([now + 0.005 + r * P.gap * (0.95 + Math.random() * 0.1), 0.9 + Math.random() * 0.1]);
  for (let e = 0; e < extra; e++) hits.push([now + 0.04 + e * 0.07 + Math.random() * 0.03, 0.6]);
  hits.sort((a, b) => a[0] - b[0]);
  const dur = hits[hits.length - 1][0] - now + P.len * 2.2, v = sndVoice('shot', P.cls === 'mmg' ? 2 : 1, dur, sfxBus); if (!v) return;
  const len = P.len * (red ? 1.15 : 1);
  chain(noiseSrc(v, now, dur), filt(v, 'bandpass', band, 1.1), envGain(v, hits, len), v.out);
  chain(oscSrc(v, now, dur, 'triangle', P.thump * 1.4, P.thump), envGain(v, hits.map(([t, a]) => [t, a * 0.7]), len * 1.4, 0.003), v.out);
  sndPlace(v, p.x, p.y, P.lvl);
}
function sndBoom(p, B, kind) {
  const now = actx.currentTime, dur = B.tail + 0.1, v = sndVoice(kind, 3, dur, sfxBus); if (!v) return;
  const lp = filt(v, 'lowpass', B.lp0, 0.7); lp.frequency.setValueAtTime(B.lp0, now); lp.frequency.exponentialRampToValueAtTime(B.lp1, now + B.tail);
  chain(noiseSrc(v, now, dur), lp, envGain(v, [[now, 1]], B.tail, 0.004), v.out);
  chain(oscSrc(v, now, dur, 'sine', B.sub0, B.sub1), envGain(v, [[now, 0.9]], B.tail * 0.7, 0.006), v.out);
  if (B.crack) chain(noiseSrc(v, now, 0.12), filt(v, 'highpass', 1800), envGain(v, [[now, B.crack]], 0.06, 0.001), v.out);
  sndPlace(v, p.x, p.y, B.lvl);
}
// Javelin: soft launch pop (the eject motor), then the flight motor's whoosh
function sndJavLaunch(p) {
  const now = actx.currentTime, dur = 1.7, v = sndVoice('javelin_launch', 3, dur, sfxBus); if (!v) return;
  chain(noiseSrc(v, now, 0.15), filt(v, 'lowpass', 900), envGain(v, [[now, 0.8]], 0.1, 0.003), v.out);
  const bp = filt(v, 'bandpass', 500, 0.8), t1 = now + 0.25; bp.frequency.setValueAtTime(500, t1); bp.frequency.exponentialRampToValueAtTime(2600, t1 + 0.6); bp.frequency.exponentialRampToValueAtTime(1200, t1 + 1.4);
  const g = sndNode(v, actx.createGain()); g.gain.value = 0; g.gain.setValueAtTime(0.0001, t1); g.gain.exponentialRampToValueAtTime(1, t1 + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t1 + 1.4);
  chain(noiseSrc(v, t1, 1.45), bp, g, v.out);
  sndPlace(v, p.x, p.y, 0.8);
}
// smoke grenade or round: a small pop, then a soft hiss
function sndSmoke(p) {
  const now = actx.currentTime, dur = 1.7, v = sndVoice('smoke', 1, dur, sfxBus); if (!v) return;
  chain(oscSrc(v, now, 0.08, 'sine', 260, 120), envGain(v, [[now, 0.5]], 0.06), v.out);
  const g = sndNode(v, actx.createGain()); g.gain.value = 0; g.gain.setValueAtTime(0.0001, now + 0.05); g.gain.linearRampToValueAtTime(0.22, now + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
  chain(noiseSrc(v, now, dur), filt(v, 'highpass', 2600), g, v.out);
  sndPlace(v, p.x, p.y, 0.7);
}
// radio cue: a squelch burst then beeps (pitches from SND_CUE); not placed on the map
function sndCue(cue) {
  if (!sndLive()) return;
  const now = actx.currentTime, tones = SND_CUE[cue] || [1200], dur = 0.16 + tones.length * 0.11 + 0.1, ui = cue === 'endturn' || cue === 'phase';
  if (!ui) { if (now - radioT < SND.radioGap) { sndStats.dropped++; return; } radioT = now; }
  const v = sndVoice(ui ? cue : 'radio', 4, dur, uiBus); if (!v) return;
  v.out.gain.value = 0.5;
  chain(noiseSrc(v, now, 0.14), filt(v, 'bandpass', 1900, 0.7), envGain(v, [[now, 0.35]], 0.1, 0.004), v.out);
  tones.forEach((f, i) => { const t = now + 0.15 + i * 0.11; chain(oscSrc(v, t, 0.09, 'square', f), filt(v, 'lowpass', 2800), envGain(v, [[t, 0.12]], 0.07, 0.004), v.out); });
}
function sndRadio(p) {
  if (/^Contact!/.test(p.text)) return; // the 'contact' event already sounded
  const hit = SND_RADIO.find(([re]) => re.test(p.text)); if (!hit) return;
  sndCue(hit[1]); sndSpeak(p.text);
}
// optional radio voice (speech synthesis), off by default
function sndSpeak(text) {
  const S = window.speechSynthesis; if (!sndPrefs.voice || sndPrefs.muted || !S || !window.SpeechSynthesisUtterance) return;
  try { if (S.pending) return; const u = new SpeechSynthesisUtterance(text); u.rate = 1.15; u.volume = sndPrefs.vol; S.speak(u); sndStats.speech++; } catch (_) {}
}
function sndClick() {
  if (!sndLive()) return;
  const now = actx.currentTime, v = sndVoice('ui', 4, 0.04, uiBus); if (!v) return;
  v.out.gain.value = 0.25; chain(oscSrc(v, now, 0.03, 'sine', 2100, 1500), envGain(v, [[now, 0.5]], 0.025, 0.001), v.out);
}
function sndBird() {
  const now = actx.currentTime, notes = 2 + (Math.random() * 3 | 0), f = 2800 + Math.random() * 1800, v = sndVoice('bird', 0, notes * 0.12 + 0.05, ambBus); if (!v) return;
  v.out.gain.value = 0.05;
  for (let i = 0; i < notes; i++) { const t = now + i * 0.12, up = Math.random() < 0.5; chain(oscSrc(v, t, 0.07, 'sine', up ? f : f * 1.3, up ? f * 1.3 : f), envGain(v, [[t, 1]], 0.06, 0.01), v.out); }
}
// the subscriber: sim events (src/sim/state.js, docs/design.md "Events") -> sounds, as this client's side may hear them
export function audioEvent(ev) {
  if (!sndLive()) return;
  const side = app.side, type = ev.type;
  if (ev.vis && !ev.vis[side]) { if (type === 'shot') sndShot({ side: ev.side, weapon: ev.weapon, hidden: true }); return; }
  if (type === 'shot') sndShot(ev);
  else if (type === 'grenade') sndBoom(ev, SND_BOOM.grenade, type);
  else if (type === 'javelin_impact') sndBoom(ev, SND_BOOM.javelin_impact, type);
  else if (type === 'mortar_impact') sndBoom(ev, ev.caliber >= 120 ? SND_BOOM.mortar120 : SND_BOOM.mortar60, type);
  else if (type === 'gun_burst') sndBoom(ev, SND_BOOM.gun_burst, type);
  else if (type === 'javelin_launch') sndJavLaunch(ev);
  else if (type === 'smoke') sndSmoke(ev);
  else if (type === 'contact' && ev.side !== side) sndCue('contact');
  else if (type === 'radio' && (ev.to || side) === side) sndRadio(ev);
}

// ---- controls: speaker toggle (top bar), volume and radio voice (help card), clicks on buttons ----
const SPK = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>';
function sndButton() {
  const b = $('sndBtn'); if (!b) return;
  b.innerHTML = SPK + (sndPrefs.muted ? '<path d="M17 9l5 6M22 9l-5 6"/></svg>' : '<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>');
  b.setAttribute('aria-pressed', String(sndPrefs.muted)); b.classList.toggle('off', sndPrefs.muted);
  if ($('sndVol')) $('sndVol').value = Math.round(sndPrefs.vol * 100);
  if ($('sndVoice')) { $('sndVoice').setAttribute('aria-pressed', String(sndPrefs.voice)); $('sndVoice').textContent = `Radio voice: ${sndPrefs.voice ? 'on' : 'off'}`; }
}
// wire the controls and the first-tap unlock; call once at startup, after the game's own listeners
export function initAudio() {
  for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, sndUnlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!actx) return; if (document.hidden) actx.suspend().catch(() => {}); else sndUnlock(); });
  $('sndBtn').addEventListener('click', () => { sndSetMuted(!sndPrefs.muted); sndClick(); });
  $('sndVol').addEventListener('input', e => sndSetVol(e.target.value / 100));
  $('sndVoice').addEventListener('click', () => { sndPrefs.voice = !sndPrefs.voice; sndSave(); sndButton(); if (!sndPrefs.voice) try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (_) {} });
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button'); if (!b || b.id === 'sndBtn') return;
    if (b.id === 'go') { if (app.S.phase === 'exec' && app.S.simT === 0) sndCue('endturn'); } else if (!b.disabled) sndClick(); // END TURN disables itself
  }); // bubbling, so END TURN's own handler has already started the turn
  window.addEventListener('keydown', e => { if (e.key === 'Enter' && app.S.phase === 'exec' && app.S.simT === 0) sndCue('endturn'); });
  sndButton();
}
// test hooks (tests/sound.spec.mjs), merged into window.__pc by main.js
export const audioHooks = {
  audio: () => ({ state: actx ? actx.state : 'locked', muted: sndPrefs.muted, vol: sndPrefs.vol, voice: sndPrefs.voice, cap: SND.voices, active: voices.length, amb: ambNow, ...sndStats, byKind: { ...sndStats.byKind } }),
  sound: ev => audioEvent({ vis: { blue: true, red: true }, ...ev }), // play one event as if the sim had emitted it
  audioTick: () => sndTick(), setMuted: m => sndSetMuted(m)
};

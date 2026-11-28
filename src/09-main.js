// ---------- loop ----------
let lastT = 0, uiTick = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - lastT) / 1000 || 0); lastT = ts;
  if (phase === 'exec') {
    let sdt = Math.min(dt * SIMX, TURN - simT);
    simT += sdt;
    while (sdt > 0) { const h = Math.min(0.1, sdt); step(h); sdt -= h; }
    fogDirty = true;
    if ((uiTick += dt) > 0.25) { uiTick = 0; ui(); }
    if (!checkEnd() && simT >= TURN - 1e-6) {
      phase = 'plan'; turn++;
      for (const t of teams) if (t.mode === 'suppress' && t.supp && !los(t, t.supp, 14)) t.supp = null;
      if (!usable(sel)) sel = teams.find(usable) || sel;
      ui(); toast(`Turn ${turn}. Plan your moves.`);
    }
  }
  if (fogDirty) updateFog();
  draw(); requestAnimationFrame(frame);
}
window.addEventListener('resize', () => { resize(); clampCam(); });
resize(); paintTerrain(); reset();
document.fonts && document.fonts.ready.then(paintTerrain);
requestAnimationFrame(frame);
// Test hooks: used by tests/*.spec.mjs. Keep these stable; add new ones rather than renaming.
window.__pc = {
  teams: () => teams, enemies: () => enemies, phase: () => phase, clock: () => clock,
  toS, toW, step, updateFog, astar, reset, los, coverFrom, sees, blocked, cell, turnReach, legsOf, beginExec,
  seed: n => { rand = mulberry32(n); },
  // run the simulation headlessly for `secs` seconds of game time (fog/spotting updated every 0.5 s)
  sim: (secs, stopWhen) => { phase = 'exec'; for (let t = 0; t < secs; t += 0.1) { simT = Math.min(TURN, simT + 0.1); step(0.1); if (Math.round(t * 10) % 5 === 0) updateFog(); if (stopWhen && stopWhen()) break; } phase = 'plan'; simT = 0; updateFog(); }
};

import { test, expect } from '@playwright/test';
import { openGame } from './helpers.mjs';
import { fakeAudio } from './audio-fake.mjs';

// A seeded firefight that exercises every sim event: the weapons squad (moved south of the village wall squad, E1)
// is ordered onto E1 (Javelins), 1st Squad assaults E1's wall (grenades), 2nd and 3rd rush the village, and the
// player calls 60mm HE on E1, 120mm HE on the north woods squad (E3) and 60mm smoke. Returns event counts by type.
const firefight = (seed, secs = 100) => {
  const P = window.__pc, counts = {};
  P.seed(seed); P.reset(); // a new game state: subscribe after it
  const off = P.onEmit(ev => {
    counts[ev.type] = (counts[ev.type] || 0) + 1;
    if (ev.type === 'mortar_impact') counts['mortar' + ev.caliber] = (counts['mortar' + ev.caliber] || 0) + 1;
  });
  const T = id => P.teams().find(t => t.id === id), at = (t, x, y) => { t.x = x; t.y = y; t.soldiers.forEach(s => { s.x = x; s.y = y; }); };
  at(T('WS'), 522, 620); at(T('1'), 522, 472);
  P.updateFog();
  P.suppress('WS', 'E1'); P.order('1', 'assault');
  for (const [id, x, y] of [['2', 540, 500], ['3', 600, 560]]) { const t = T(id); t.path = P.astar(t, { x, y }).map(q => ({ ...q, leg: 0 })); P.order(id, 'rush'); }
  const E1 = P.enemies().find(e => e.id === 'E1'), E3 = P.enemies().find(e => e.id === 'E3');
  P.setCp(20);
  P.planSupport('mortar60', { x: E1.x, y: E1.y }); P.planSupport('mortar120', { x: E3.x, y: E3.y }); P.planSupport('smoke60', { x: 300, y: 600 });
  P.beginExec(); P.sim(secs);
  off();
  const kia = P.teams().reduce((n, t) => n + t.soldiers.filter(s => s.st === 'k').length, 0), ek = P.enemies().reduce((n, e) => n + e.soldiers.filter(s => s.st === 'k').length, 0);
  return { counts, kia, ek, hash: P.hash() };
};

test('sim events: a seeded firefight emits every event type, the same counts every time', async ({ page }) => {
  const g = await openGame(page);
  const a = await page.evaluate(firefight, 100), b = await page.evaluate(firefight, 100);
  for (const k of ['shot', 'hit', 'kill', 'grenade', 'javelin_launch', 'javelin_impact', 'mortar_impact', 'mortar60', 'mortar120', 'smoke', 'contact', 'radio']) expect(a.counts[k] || 0, k).toBeGreaterThan(0);
  expect(a.counts.mortar60).toBe(6); // one event per round (SUPPORT.mortar60.rounds)
  expect(a.counts.mortar120).toBe(4);
  expect(a.counts.smoke).toBeGreaterThanOrEqual(4); // four 60mm smoke rounds, plus any thrown by the squads
  expect(b).toEqual(a);
  // payloads carry what the sound layer reads (docs/design.md, "Events")
  const p = await page.evaluate(() => {
    const P = window.__pc; P.seed(3); P.reset();
    const seen = {}, off = P.onEmit(ev => { if (!seen[ev.type]) seen[ev.type] = Object.keys(ev); });
    const t = P.teams()[0]; t.x = 420; t.y = 600; t.soldiers.forEach(s => { s.x = 420; s.y = 600; });
    P.updateFog(); P.sim(20); off(); return seen;
  });
  expect(p.shot).toEqual(expect.arrayContaining(['x', 'y', 'side', 'weapon', 'vis']));
  expect(p.contact).toEqual(expect.arrayContaining(['side', 'name', 'vis']));
  expect(p.radio).toEqual(expect.arrayContaining(['text', 'kind', 'to']));
  g.check();
});

// Sound must never touch the simulation (it uses Math.random, never rand): the same seeded fight gives the same
// result with sound running (after START) as with no audio context at all.
test('sound does not change seeded results', async ({ browser }) => {
  const run = async (start) => {
    const page = await browser.newPage();
    const g = await openGame(page, { start });
    const r = await page.evaluate(firefight, 101);
    const audio = await page.evaluate(() => window.__pc.audio());
    g.check(); await page.close();
    return { r, audio };
  };
  const on = await run(true), off = await run(false);
  expect(off.audio.state).toBe('locked');
  expect(on.audio.state).not.toBe('locked');
  expect(on.r).toEqual(off.r);
});

test.describe('with a fake AudioContext', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(fakeAudio); });

  test('nothing plays before the first tap; START creates and resumes the audio context', async ({ page }) => {
    const g = await openGame(page, { start: false });
    await page.evaluate(() => { window.__pc.sound({ type: 'shot', x: 300, y: 800, side: 'blue', weapon: 'M4' }); window.__pc.sim(5); });
    expect(await page.evaluate(() => [window.__fa.ctors, window.__fa.started.length])).toEqual([0, 0]);
    expect((await page.evaluate(() => window.__pc.audio())).state).toBe('locked');
    await page.click('#start');
    const r = await page.evaluate(() => ({ fa: { ctors: window.__fa.ctors, resumed: window.__fa.resumed }, a: window.__pc.audio() }));
    expect(r.fa.ctors).toBe(1);
    expect(r.fa.resumed).toBeGreaterThan(0);
    expect(r.a.state).toBe('running');
    g.check();
  });

  test('events make sounds: weapons by type, explosions, Javelin, smoke, important radio only', async ({ page }) => {
    const g = await openGame(page);
    const r = await page.evaluate(() => {
      const P = window.__pc, fa = window.__fa, out = {};
      const play = (type, p) => { fa.now += 1; P.audioTick(); const n = fa.started.length, k = P.audio().started; P.sound({ type, ...p }); return { sources: fa.started.length - n, voices: P.audio().started - k }; };
      const c = { x: 300, y: 800 };
      for (const w of ['M4', 'AK', 'M249', 'RPK', 'M240', 'PKM']) out[w] = play('shot', { ...c, side: w === 'AK' || w === 'RPK' || w === 'PKM' ? 'red' : 'blue', weapon: w });
      out.grenade = play('grenade', c); out.jl = play('javelin_launch', c); out.ji = play('javelin_impact', c);
      out.m60 = play('mortar_impact', { ...c, caliber: 60 }); out.m120 = play('mortar_impact', { ...c, caliber: 120 }); out.smoke = play('smoke', c);
      out.contact = play('contact', { side: 'red', name: 'enemy rifle squad' });
      out.radioDown = play('radio', { text: '1st Squad: man down, KIA', kind: 'red' });
      out.radioRally = play('radio', { text: '2nd Squad has rallied', kind: 'blue' });
      out.radioSupport = play('radio', { text: '60mm HE: shot, over', kind: 'acc' });
      out.radioMinor = play('radio', { text: '1st Squad: frag out!', kind: 'blue' });
      out.hit = play('hit', { ...c, side: 'red' });
      out.byKind = P.audio().byKind;
      return out;
    });
    for (const k of ['M4', 'AK', 'M249', 'RPK', 'M240', 'PKM', 'grenade', 'jl', 'ji', 'm60', 'm120', 'smoke', 'contact', 'radioDown', 'radioRally', 'radioSupport']) { expect(r[k].voices, k).toBe(1); expect(r[k].sources, k).toBeGreaterThan(0); }
    expect(r.M240.sources).toBeGreaterThanOrEqual(r.M4.sources); // a burst, not a single crack
    expect(r.radioMinor.voices).toBe(0); // routine chatter stays silent
    expect(r.hit.voices).toBe(0);
    expect(r.byKind.mortar_impact).toBe(2);
    g.check();
  });

  test('distance: the same shot is quieter and duller far from the camera or zoomed out', async ({ page }) => {
    const g = await openGame(page);
    const r = await page.evaluate(() => {
      const P = window.__pc, fa = window.__fa;
      // the gain of the voice output (the first gain created after the emit) for a shot at (x, y)
      const level = (x, y) => { fa.now += 1; P.audioTick(); const made = []; const orig = fa.ctx.createGain; fa.ctx.createGain = function () { const n = orig.call(this); made.push(n); return n; };
        P.sound({ type: 'shot', x, y, side: 'blue', weapon: 'M4', ...extra }); fa.ctx.createGain = orig; return made[0].gain.value; };
      let extra = {};
      P.view(500, 500, 1);
      const near = level(500, 500), far = level(950, 950);
      // a shooter this side cannot see: in a side view it has no position; locally its event is marked not visible
      extra = { hidden: true }; const hidden = level(undefined, undefined);
      extra = { vis: { blue: false, red: true } }; const unseen = level(500, 500);
      P.view(500, 500, P.minZoom()); extra = {}; const zoomed = level(500, 500);
      return { near, far, zoomed, hidden, unseen };
    });
    expect(r.far).toBeLessThan(r.near * 0.6);
    expect(r.zoomed).toBeLessThan(r.near);
    expect(r.hidden).toBeGreaterThan(0); // still heard, as a distant report
    expect(r.hidden).toBeLessThan(r.near * 0.5);
    expect(r.unseen).toBe(r.hidden); // the local game hears unseen shooters exactly as a side view would
    g.check();
  });

  test('voice cap: a 60 s firefight never has more than 12 voices and leaves no nodes behind', async ({ page }) => {
    test.setTimeout(120_000);
    const g = await openGame(page);
    const r = await page.evaluate(() => {
      const P = window.__pc, fa = window.__fa;
      // 200 shots and 20 explosions at the same instant
      for (let i = 0; i < 200; i++) P.sound({ type: 'shot', x: 300 + i, y: 700, side: i % 2 ? 'red' : 'blue', weapon: ['M4', 'AK', 'M249', 'RPK', 'M240', 'PKM'][i % 6] });
      for (let i = 0; i < 20; i++) P.sound({ type: 'mortar_impact', x: 400, y: 600, caliber: 120 });
      const burst = { ...P.audio() };
      // a seeded 60 s fight played in real-time-sized slices (the game runs 6 game seconds per real second)
      P.seed(100); P.reset();
      for (const [id, x, y] of [['1', 490, 490], ['2', 540, 500], ['3', 600, 560]]) { const t = P.teams().find(t => t.id === id); t.path = P.astar(t, { x, y }).map(q => ({ ...q, leg: 0 })); P.order(id, 'rush'); }
      P.beginExec();
      let maxLive = 0, maxActive = 0;
      for (let k = 0; k < 600; k++) { P.sim(0.1); fa.now += 0.1 / 6; if (k % 2 === 0) P.audioTick(); maxLive = Math.max(maxLive, fa.live); maxActive = Math.max(maxActive, P.audio().active); }
      fa.now += 10; P.audioTick();
      const end = P.audio();
      return { burst, maxLive, maxActive, end, live: fa.live, merged: end.merged, started: end.started };
    });
    expect(r.burst.active).toBeLessThanOrEqual(12);
    expect(r.burst.dropped + r.burst.merged).toBeGreaterThan(150); // most of the 200 shots merge or drop
    expect(r.burst.byKind.mortar_impact).toBeGreaterThanOrEqual(10); // explosions take voices from gunfire
    expect(r.maxActive).toBeLessThanOrEqual(12);
    expect(r.end.maxActive).toBeLessThanOrEqual(12);
    expect(r.started).toBeGreaterThan(20); // the fight was heard
    expect(r.merged).toBeGreaterThan(0);
    expect(r.end.active).toBe(0); // every voice ended and was disconnected
    expect(r.live).toBeLessThan(25); // only the buses and the wind are left
    expect(r.maxLive).toBeLessThan(12 * 16 + 25);
    g.check();
  });

  test('mute stops all output and persists across a reload; volume persists too', async ({ page }) => {
    const g = await openGame(page);
    await expect(page.locator('#sndBtn')).toHaveAttribute('aria-pressed', 'false');
    await page.evaluate(() => { window.__fa.now = 1; window.__pc.sound({ type: 'mortar_impact', x: 300, y: 800, caliber: 60 }); });
    expect((await page.evaluate(() => window.__pc.audio())).active).toBe(1);
    await page.click('#sndBtn');
    await expect(page.locator('#sndBtn')).toHaveAttribute('aria-pressed', 'true');
    const r = await page.evaluate(() => {
      const P = window.__pc, fa = window.__fa, n = fa.started.length;
      fa.now = 2; P.sound({ type: 'shot', x: 300, y: 800, side: 'blue', weapon: 'M4' }); P.sound({ type: 'radio', text: '1st Squad: man down, KIA', kind: 'red' }); P.sim(10);
      return { a: P.audio(), newSources: fa.started.length - n, state: fa.ctx.state, suspended: fa.suspended };
    });
    expect(r.a.muted).toBe(true);
    expect(r.a.active).toBe(0); // the playing explosion was cut
    expect(r.newSources).toBe(0);
    expect(r.state).toBe('suspended');
    await page.evaluate(() => { const v = document.getElementById('sndVol'); v.value = 35; v.dispatchEvent(new Event('input')); });
    await page.reload();
    await page.waitForFunction(() => window.__pc && window.__pc.teams().length === 5);
    await expect(page.locator('#sndBtn')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => [window.__pc.audio().muted, window.__pc.audio().vol, document.getElementById('sndVol').value])).toEqual([true, 0.35, '35']);
    await page.click('#start');
    expect(await page.evaluate(() => [window.__fa.ctx.state, window.__pc.audio().state])).toEqual(['suspended', 'suspended']); // still muted after the tap
    await page.click('#sndBtn'); // unmute
    expect(await page.evaluate(() => [window.__pc.audio().muted, window.__fa.ctx.state])).toEqual([false, 'running']);
    g.check();
  });

  test('radio voice (speech) is off by default and speaks only when turned on', async ({ page }) => {
    const g = await openGame(page);
    const msg = { text: '1st Squad: man down, KIA', kind: 'red' };
    await page.evaluate(m => { window.__fa.now = 1; window.__pc.sound({ type: 'radio', ...m }); }, msg);
    expect(await page.evaluate(() => [window.__pc.audio().voice, window.__fa.speech.length])).toEqual([false, 0]);
    await expect(page.locator('#sndVoice')).toHaveText('Radio voice: off');
    await page.click('#helpBtn'); await page.click('#sndVoice'); await page.click('#start');
    await page.evaluate(m => { window.__fa.now = 2; window.__pc.sound({ type: 'radio', ...m }); }, msg);
    expect(await page.evaluate(() => window.__fa.speech)).toEqual([msg.text]);
    g.check();
  });

  test('ambience is ducked while the turn plays; buttons tick and END TURN has its own sound', async ({ page }) => {
    const g = await openGame(page);
    await page.evaluate(() => window.__pc.audioTick());
    const plan = (await page.evaluate(() => window.__pc.audio())).amb;
    await page.locator('#teams [data-t="1"]').click();
    await page.click('#hold');
    await page.evaluate(() => { window.__fa.now = 5; });
    await page.click('#go');
    await page.evaluate(() => window.__pc.audioTick());
    const a = await page.evaluate(() => window.__pc.audio());
    expect(plan).toBeGreaterThan(0);
    expect(a.amb).toBeLessThan(plan);
    expect(a.byKind.ui).toBeGreaterThanOrEqual(2); // card, Hold
    expect(a.byKind.endturn).toBe(1);
    g.check();
  });
});

test('top bar fits a 390 px phone with the sound toggle; both icon buttons are 44 px targets', async ({ page }) => {
  const g = await openGame(page);
  for (const txt of [null, 'Turn <b>12</b> · Executing 0:45']) {
    if (txt) await page.evaluate(t => { document.getElementById('turn').innerHTML = t; }, txt);
    const r = await page.evaluate(() => [...document.querySelectorAll('.top > *')].map(e => { const q = e.getBoundingClientRect(); return { id: e.id, l: q.left, r: q.right, w: q.width, h: q.height, b: q.bottom, over: e.scrollWidth - e.clientWidth, font: parseFloat(getComputedStyle(e).fontSize) }; }));
    expect(r.map(e => e.id)).toEqual(['turn', 'contacts', 'sndBtn', 'helpBtn']);
    for (const e of r) { expect(e.l, e.id).toBeGreaterThanOrEqual(0); expect(e.r, e.id).toBeLessThanOrEqual(390); expect(e.over, e.id).toBeLessThanOrEqual(0); expect(e.font, e.id).toBeGreaterThanOrEqual(11); expect(e.b, e.id).toBeLessThanOrEqual(60); }
    for (let i = 1; i < r.length; i++) expect(r[i].l).toBeGreaterThanOrEqual(r[i - 1].r); // no overlap
    for (const e of r.slice(2)) { expect(e.w, e.id).toBeGreaterThanOrEqual(44); expect(e.h, e.id).toBeGreaterThanOrEqual(44); }
  }
  // the help card's sound settings are 44 px targets too
  await page.click('#helpBtn');
  const s = await page.evaluate(() => ['sndVol', 'sndVoice'].map(id => document.getElementById(id).getBoundingClientRect().height));
  for (const h of s) expect(h).toBeGreaterThanOrEqual(44);
  g.check();
});

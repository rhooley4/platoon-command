# Platoon Command: design

Living copy for agents. The owner edits the shared design doc on claude.ai
(https://claude.ai/artifact/HCuSbUNYTewQo1ChfAd8cp); when the two disagree, ask the owner.

## Pitch

A phone-first online tactics game. Each player commands one modern US Army platoon
(2010 to today) against a friend. Players order squads (the smallest command element), never individual soldiers,
then watch both plans play out at once.

## Pillars

- **Command, not control.** Orders go to elements (squads, weapon teams, vehicles). Soldiers act on their own inside them. Orders can go wrong.
- **Fixed force.** You fight with the platoon you start with. No base building, no reinforcements.
- **Grounded realism.** Organization, weapons and tactics follow US Army doctrine and MTOEs (ATP 3-21.8). Lethality is realistic: open ground kills, suppression and cover decide fights.
- **Readable.** Inspired by Company of Heroes 1 (readable cover, flanking, retreat) and Wargame (real ranges, line of sight, stress). A player should see why something happened.
- **Fair.** Plans decide matches, not tapping speed.

## Decisions (settled)

| Area | Decision |
| --- | --- |
| Turns | WEGO: both players plan in secret, then the server resolves 60 s of game time. Live or asynchronous play. |
| Platform | Phone-first web app; wrapped for app stores later (Capacitor). |
| Forces | Mirror US forces first. Each player picks IBCT, SBCT or ABCT platoon. Other nations later. |
| Balance | Command points earned in play, spent on a per-brigade support menu (company, battalion, brigade tiers). Support is "stretched but not crazy": delayed, limited, counterable. |
| Build order | Infantry first (IBCT), then vehicles. Units are data (MTOE-style), not code. |
| Command level | Smallest player-commanded element is the squad. Fire teams are not ordered separately; soldiers still fight, take cover and get hit individually. |
| Orders | Orders are five presets (Advance, Sneak, Rush, Assault, Hold) set per route leg; rate of fire and smoke are automatic. Tapping a spotted enemy orders suppression. Individual settings stay available in an expert Details sheet. |
| Auto smoke and frontal assaults | Intended: auto smoke lets squads charging a dug-in position close to its wall, where they are cut down (frontal rush loses ~21–26 of 27). Charging prepared positions should be suicidal; don't "fix" auto smoke to make rushes cheaper. (Owner decision, PR #14.) |
| Architecture | Authoritative server runs the deterministic simulation and sends each player only what their units see. The simulation is server-ready (#9): see Architecture below. |

## Current prototype (Phase 2, single player)

The player commands an IBCT rifle platoon (ATP 3-21.8) as four elements, defined as data
(`PLATOON` and `ELEMENT_TYPES` in `src/sim/units.js`): 1st, 2nd and 3rd Squad, 9 soldiers each
(SL with M4; Alpha and Bravo fire teams of TL M4, grenadier M4, AR M249, rifleman M4), the Weapons
Squad (weapons squad leader, two M240B gun teams of gunner and assistant gunner, two Javelin teams of
gunner and ammo bearer; 9 soldiers, ordered as one squad, tagged "Wpn") and the platoon HQ (PL, RTO,
PSG, medic; M4s). 40 soldiers. A squad moves as two fire-team wedges side by side with the SL between;
formation slots that fall in buildings or walls collapse onto the squad's centre. The platoon starts abreast in the
southwest. Five hidden enemy elements (28 men) are dug in around Kalden: a rifle squad along the
village SW wall, a rifle squad garrisoning the house on the village's south edge, an MG team in the
east treeline, a 3-man outpost at the village south wall, and a rifle squad in the north woods.

Implemented:

- **Movement:** drag a route, tap waypoints, A* around buildings and walls. Pace: careful 0.8 m/s, normal 1.6, rush 3.0.
- **Orders (presets, `ORDERS` in `src/sim/config.js`):** Advance (normal, halt at first new contact, fire at will), Sneak (careful, halt at contact, hold fire beyond 100 m), Rush (rush, keep going, return fire only), Assault (rush, fire on the move, hard to pin, rapid fire, grenades), Hold (clears the route, fire at will, aimed fire).
- **Queued legs:** each route point carries its leg's order and settings; the order bar sets the last leg. Leg labels on the map show order names (`*` = changed in Details).
- **Details sheet (experts):** pace, movement mode (Move / To contact / Assault), posture (fire at will / return fire / hold fire), rate (auto / sustained / rapid / aimed) for the last leg, or the standing orders when there is no route.
- **Sight:** 350 m range; buildings block; woods block after 60 m of depth; smoke blocks. Spotting ranges depend on target cover, pace and whether it fired recently. Fog of war: never seen / seen before / in view.
- **Combat:** per-soldier fire with weapon range, rate and base hit chance; hit chance falls with range; wounded or killed; suppression (worried 20, suppressed 40, pinned 75); morale (breaks at 20, rallies at 45). Enemy elements that break twice, or break at half strength, withdraw.
- **Element size:** suppression and morale are per element, scaled by its size against a 4-man team: each round's suppression, and each casualty's morale loss (wounded 12, killed 22) and suppression (+20), are multiplied by 4 / soldiers in the element. A 9-man squad loses about 10 morale per KIA and needs roughly the same *share* of casualties as a fire team to break. Movement slows with the share of wounded, not their number.
- **Directional cover:** a wall or building within 10 m between target and shooter = heavy (x0.3 hits), woods = light (x0.6), else none. Cover shields on the map rate cover vs the nearest known enemy.
- **Fire controls:** posture and rate come with the order. Automatic rate: rapid when suppressing or assaulting, aimed beyond 60% of the weapon's range, sustained otherwise; any squad under 25% ammo drops to aimed fire. Ammo basic load (M4 210, M249 600). Sector of fire (press-and-hold a route end or element, 90° arc).
- **Smoke:** 4 per squad, 2 for HQ; 40 m throw, ~90 s. Automatic: a squad on a Rush or Advance leg with no cover from the nearest known shooter, taking fire in the last 2 s, throws one toward that shooter (at most once per 30 s). Manual: Smoke button, then tap within 40 m.
- **Grenades:** 4 per squad, 2 for HQ (data). An element whose movement mode is Assault throws one every 4 s at a spotted enemy within 30 m that has heavy cover from it; after a 1.5 s fuse it can wound or kill anyone within 10 m (50% at the burst point, falling to 0 at 10 m), ignoring cover, and adds suppression.
- **Suppress:** tap a spotted enemy with a squad selected: the squad drops its route, stays and fires on that spot, suppressing anything within 35 m. Tap it again to stop; tapping ground plots a route instead.
- **Weapons squad, M240 (`MG`, `WPN.M240`):** 800 m, 900 rounds per gun (FM 3-22.68 ranges and rates; load is unit SOP). A gun fires only after the squad has stood still 5 s (marker shows SETTING UP), never on the move, and only inside its arc: the squad's sector of fire if set, else 90° around its last direction of movement. Tapping a target outside the arc (or setting a new sector while stopped) re-lays the guns: another 5 s. About twice a rifle squad's suppression on the same target.
- **Weapons squad, Javelin (`JAV`):** 2 missiles per team (4), 65 m minimum, 2,000 m maximum (FM 3-22.37), ~140 m/s flight shown as a smoke trail. **Command-operated only (owner decision):** a team fires only at the enemy the player taps with the weapons squad selected, never on its own, once the squad has been still 4 s and is not pinned, regardless of posture. One missile in the air per target, 20 s reload, 90% hit. Burst: 90% casualty chance at the impact falling to 30% at 8 m, ignoring cover; heavy suppression within 25 m. Any surviving team member takes over the launcher.
- **Garrisons (buildings):** a route that ends on a building (tap or drag onto it) goes to the building's door and in (ENTER on the map). Inside: heavy cover from every direction (x0.3 hits), soldiers at the windows along the walls, and the squad sees and fires from (and is seen at) the wall facing each target; spotting range 150 m unless it fired (owner decision: harder to spot than a squad lying in the open, 200 m). One squad per building (`BUILDING_CAP`); planning refuses a building a friendly squad holds or is ordered into, or a known enemy holds; a squad that finds an unknown enemy inside waits at the door. Any new route (or retreat) leaves by the door. Selecting a squad in planning shows each building's room (0/1 green, 1/1 red); held buildings are outlined in blue or red with a house badge. Counters: grenades (a garrison is in heavy cover, so assaulting squads within 30 m throw them), Javelins (eligible targets), suppression (unaffected by cover), and approaching where the building's walls cannot see. The enemy rifle squad E5 garrisons the village south house.
- **Command points (`CP_*`, `OBJECTIVES`):** start with 2; at the end of every turn +2, +1 per objective held, +1 while the platoon leader is alive. Objectives: A Kalden (village centre) and B Treeline (east treeline, enemy-held at the start); held by the side with more unbroken soldiers within 50 m (a tie holds nothing), shown as a ring and flag in the holder's colour. The enemy does not use points yet.
- **Support (`SUPPORT` in `src/sim/config.js`):** the **Support** button sits in the default tray next to END TURN and shows the points (the top bar has no room at 390 px). It opens a sheet of assets by tier, each with cost, arrival and uses left; this turn's requests can be cancelled for a refund. Choose one, then tap the map (a squad for resupply and casevac; two taps for the Apache line). Planned strikes show a crosshair, spread ring, name and ETA.

  | Tier | Asset | CP | Arrives | Per match | Effect |
  | --- | --- | --- | --- | --- | --- |
  | Company | 60mm HE | 3 | 20 s | 4 | 6 rounds, 2 s apart, scatter s.d. 22 m; casualty chance 35% → 0 at 20 m; suppression within 40 m |
  | Company | 60mm smoke | 2 | 20 s | 3 | 4 smoke clouds around the aim point (90 s) |
  | Company | Resupply | 2 | end of turn | 3 | refills ammo and smoke for a squad within 50 m of the RP or the PSG |
  | Company | Casevac | 1 | end of turn | 3 | evacuates the squad's wounded (no more wounded penalty), +15 morale; same 50 m rule |
  | Battalion | 120mm HE | 5 | next turn, 20 s in | 2 | 4 rounds, 3 s apart, scatter s.d. 28 m; 60% → 0 at 40 m; suppression within 75 m |
  | Battalion | Raven pass | 3 | end of turn | 2 | enemies within 250 m of the aim are seen through the next turn |
  | Brigade | AH-64 gun run | 8 | in 2 turns, 20 s in | 1 | 8 bursts along a line ≤ 400 m; 45% → 0 at 12 m |

  HE from above partly ignores directional cover (heavy ×0.6, light ×0.85); a garrison takes ×0.35. It hits friendly troops as readily as the enemy, and the toast warns "Danger close".
- **Retreat:** sprint to the rally point, half as likely to be hit, cannot fire or be pinned; arriving resets stress.
- **Line-of-sight preview:** press and hold empty ground.
- **Command tray:** by default only one compact card per element (five across a phone: tag, strength and wounded, state, ammo and morale bars, a dot when it has orders), a hint and END TURN (about 120 px tall). Selecting a squad adds its actions left of END TURN (Hold or Clear, Retreat, Smoke, Details) and the hint moves on top; with a route, the order bar (five presets) slides in above the cards. Tap the selected card again to deselect. After a route is drawn the map pans so its end stays above the tray.
- **Map markers:** tagged 1st, 2nd, 3rd, Wpn, HQ. The weapons squad's gun arc is drawn as a faint orange wedge when it has no sector. Overlapping markers (zoomed out) are spread apart with a leader line; a tap picks the nearest marker.
- **Sound (`src/client/audio.js`, client only):** all synthesized with Web Audio, no files. Weapon reports by type (M4/AK cracks, M249/RPK and M240/PKM bursts), friendly and enemy subtly different, quieter and duller with distance from the view centre and when zoomed out (a shooter the side cannot see is heard as a distant, unplaced report); grenade, Javelin launch and impact, 60mm and 120mm mortar, 30mm gun run, smoke hiss; a squelch and beeps for important radio messages (contact, man down, broken, rallied, support arriving); wind and birds while planning, ducked during the turn; button ticks and an END TURN cue. At most 12 voices at once; rapid shots merge. Speaker toggle in the top bar (remembered); volume and an optional radio voice (speech, off by default) in the help card. Starts on the first tap. Driven only by sim events; never touches the sim's RNG.
- **Enemy AI (issue #6):** the defenders reposition when flanked or kept under fire (under smoke), support each other with suppressive fire, counterattack a broken or pinned attacker near an objective and then return, pull a badly hurt element back to a rear position, and the reserve garrisons a village house. Easy / Normal / Hard on the help card. See "The AI side" below.
- **Replay:** after each turn, Replay (under the top bar) plays it back from the player's fog-of-war view, with play/pause, scrub, speed and a tappable radio log; the last 3 turns are kept (see Architecture, Replays).
- **Win/loss:** win when every enemy element is destroyed or has withdrawn; lose when every friendly element is destroyed or broken.
- **Balance guards (seeded tests, enemy AI at Normal, planning every turn):** a three-squad frontal rush on the village fails (not cleared, at least 25% killed; 5–27 of 27 KIA, 7 of 8 seeds costly); suppressing the village wall position from the west woods while a second squad works onto its open west flank destroys it at low cost in at least half the seeds (4 of 8 at Normal: the defender now shifts when flanked); re-aiming that suppression and assault each turn at where it was last seen, with the weapons squad (guns and Javelins) in the base of fire, wins 6 of 8.

## Architecture (issue #9)

The game is two layers. **`src/sim/`** is the simulation: plain ES modules with no DOM, canvas, `window`,
`performance.now`, `Math.random` or engine-dependent math, so it runs identically in the browser and in Node (the
future authoritative server). **`src/client/`** draws, takes input and runs the UI on top of it. `build.mjs` bundles
`src/client/main.js` (esbuild) into the single page `dist/index.html`.

- **One game state object** (`newGame` in `src/sim/state.js`): turn, phase (`plan` / `exec` / `over`), clock, the
  RNG state, and per side its command points, support used and elements; plus smokes, grenades and missiles in
  flight, rounds due, support missions and casualty markers. Plain JSON: cross-references are ids. `toJSON`,
  `fromJSON`, `cloneState`; `hashState` hashes it (canonical JSON) to compare games. A server holds one per match.
- **Determinism.** All randomness is `rand(S)` (mulberry32 state in `S.rng`); time is only the sim clock; floating
  point uses `src/sim/dmath.js` (sin, cos, atan2, log, exp, pow, hypot from IEEE-exact operations: Node 22 and
  Chromium already differ in the last bit of `Math.atan2`). Same seed + same orders = the same game, bit for bit.
- **Turns.** `resolveTurn(S, { blue, red })` applies both sides' orders and runs 60 s in 600 ticks of 0.1 s, spotting
  every 0.5 s and at the end, then ends the turn (command points, next turn). The game ends as soon as a side has won.
  The local client runs the same turn tick by tick (`startTurn`, `tickTurn`), paced in real time (6x).
- **The AI side** (`src/sim/ai.js`, issue #6). `aiOrders(S, side)` plans the computer side's turn as a standard order
  set (routes with order presets, suppress targets, smoke), built only from `viewFor(S, side)` plus its own memory of
  earlier views (`S.sides[side].ai`): never from enemies it has not seen. Enemy stress comes from what it observes
  (suppression, broken), not `view.state`, which also reflects the other side's drafted Assault or Retreat while it
  plans. Chance and position noise use `rand(S)`; a second call in the same planning phase returns the same orders.
  Defensive doctrine (ATP 3-21.8, the defense), per turn: a badly hurt element (half its men, or morale under 35)
  withdraws to a rear position; one suppressed for a sustained time, or flanked (a known enemy sees it where half its
  men have no cover), shifts to its best alternate position (`DEFENCE`: alternates and rear positions per element,
  buildings among them), under smoke when under fire, by a route that never closes on a known enemy; a neighbour that
  can see the attacker of an element under fire suppresses it; a fresh element counterattacks (Assault) a broken,
  pinned or half-destroyed attacker near an objective, for a turn or two, then returns to its position; the reserve
  (E3) occupies a key village building once the enemy closes in. It tells the player its intent on the radio
  ("Enemy rifle squad shifting to the house behind the wall"), only for elements the player sees, at most two lines a
  turn. Difficulty (`AI_LEVELS`, picked on the help card, default Normal; `setDifficulty`): Easy reacts after two
  turns of pressure, rarely repositions or supports, never counterattacks or garrisons, knows positions to ±25 m and
  only what it sees now (close to the old static defence); Normal reacts after a turn (at once to heavy fire),
  remembers contacts for 60 s, ±8 m; Hard reacts at once, always acts, exact positions, 120 s memory. Combat rules are
  still partly asymmetric (red ignores per-leg settings, fire posture and grenades; ambush range and break/withdraw
  are built in), so the AI sets the standing order and pace; it does not use Retreat (its route goes to blue's rally
  point) or support yet. Making both sides playable is #10.

### Orders (one order set per side per turn, JSON)

The client plans by editing its own elements as a draft (helpers in `src/sim/orders.js`: `addPoint`, `setOrder`,
`setDetail`, `suppressEnemy`, `setSector`, `planSmoke`, `toggleRetreat`, `planSupport`), then `extractOrders` turns
the draft into the order set below. `applyOrders` applies one at the start of the turn and validates it: waypoints in
the map, legal settings, every new leg clear of buildings and walls (except into and out of a building by its door),
suppress targets only enemies the side has spotted, retreat routes worked out by the sim, support through the usual
cost, limit and range checks. An element left out keeps its orders.

```js
{ v: 1, side: 'blue', turn: 3,
  elements: { '1': {
    order: 'advance', pace: 'normal', mv: 'contact', roe: 'free', rate: 'auto',  // standing orders (Details sheet)
    route: [{ x, y, leg: 0, order, pace, mv, roe, rate }, { x, y, leg: 1, ..., enter: 7 }],  // each waypoint carries its leg's settings
    suppress: { x, y, target: 'E1' } | null,   // area fire; target = enemy element (Javelin priority)
    sector: { a, w } | null, smoke: { x, y } | null, retreat: false } },
  support: [{ key: 'mortar60', x, y }, { key: 'resupply', team: 'HQ' }, { key: 'apache', x, y, x2, y2 }] }
```

### Events

The sim reports what happens through `emit(S, type, payload)` (also `S.emit`); `on(S, fn)` subscribes. Every event
has `t` (game clock) and `vis` (which sides may see it). The client turns them into the radio log, tracers, bursts
and missile trails, and sound (`src/client/audio.js`); `resolveTurn` returns the turn's events for the server. Names are stable:
add new ones, don't rename.

| Event | Payload | Seen by |
| --- | --- | --- |
| `shot` | x, y (shooter), side, weapon, id, tx, ty (aim), tracer | own side; the other if it sees the shooter (else it gets `{ shot, side, weapon, hidden: true }`) |
| `hit` / `kill` | x, y, side, id, i (soldier). Exclusive: a wound emits `hit`; a kill emits only `kill` | own side; the other if it sees the element |
| `suppression` | id, side, state (`worried`, `supp`, `pin`, ...) when the element's stress state changes | as above |
| `grenade_throw` / `grenade` | x, y (and t0) / x, y, r (the burst) | thrower's side and watchers / everyone |
| `javelin_launch` / `javelin_impact` | x, y, side, id, tgt, tx, ty, t1 / x, y, r, x0, y0, miss | launcher's side and watchers / everyone |
| `mortar_impact` / `gun_burst` | x, y, caliber (60, 120 / 30 for the Apache), r | everyone |
| `smoke` | x, y, t0, kind (`grenade` / `mortar`) | everyone |
| `contact` | side (of the element spotted), name, id, x, y. First sighting only | the side that saw it |
| `sighted` / `lost_contact` | side, id (x, y): back in view / out of view | the side that saw it |
| `garrison_enter` / `garrison_leave` | id, side, building | own side and watchers |
| `morale_break` / `rally` / `withdraw` / `destroyed` | id, side | own side and watchers |
| `support_arrive` | key, side, x, y | the requesting side |
| `radio` | text, kind (colour class), to (side). Also the enemy AI's intent ("Enemy … shifting to …"), only about elements `to` sees | `to` only |
| `objective` | id, holder (when it changes, end of turn) | everyone |
| `turn` / `end` | turn / the result (winner, casualties) | everyone |

### Per-side views

`viewFor(S, side, events)` is all a player may know, and all a server should send: its own elements in full (minus
what the enemy knows about them); enemy elements it sees now (positions, soldiers, state), or has seen before (only
the last-seen position and turn), never any it has not seen; smoke; casualties it saw; its own missions, rounds and
missiles; objective holders (public, as in the single-player game); and the events it may see. A Node test checks
that a hidden enemy's position never appears in the other side's view.

### Replays (issue #8)

Every resolved turn can be replayed from one side's point of view. `src/sim/record.js` records it; `src/client/replay.js`
plays it back. Playback never re-runs the simulation: it interpolates recorded keyframes, so a client without the game
state (the multiplayer client) can play it.

- **Recording (sim).** `resolveTurnRecorded(S, orders, sides?)` is `resolveTurn` plus `replay: { blue, red }`; the local
  client uses `startTurnRecorded` and `rec.tick(S)` after every `tickTurn`, then `rec.finish(S)`. Recording only reads
  the state and subscribes to events: the state hash is unchanged (tested). A side's replay matches `viewFor`: own
  elements in full at keyframes every 0.5 s (element and soldier positions, soldier status, state, suppression,
  morale, ammo, garrison, smoke and Javelins left); enemy elements only at the keyframes where the side saw them,
  otherwise their last-seen position; enemies never spotted are absent; the side's events (`filterEvents`), in order,
  with their tick; smoke clouds; casualties it saw; objective holders.
- **Format (v 1).** Plain JSON. Positions quantized to 0.1 m, times to the 0.1 s tick; keyframe values delta-encoded
  per element and packed as varint strings (zigzag, base 32 in URL-safe characters, `.` + length for a run of
  zeros); shots (most of a turn's events) packed in one varint stream (shooter as element and soldier index, position
  and aim as deltas); other events as small objects. Field list at the top of `record.js`. Sizes (three squads
  rushing the village, seed 101): 12-22 KB a side for a turn with 550-800 shots, ~4-6 KB gzipped. `decodeReplay` and
  `sampleReplay(decoded, t)` (also in `record.js`) turn it back into frames and an interpolated snapshot.
- **Playback (client).** After each turn a **Replay** button (under the top bar, right) opens the last turn; the replay
  bar takes the tray's place: scrub bar with event marks (kills red, contacts yellow, breaks orange, big bursts),
  Play/Pause, speed 1x/2x/4x (game seconds per second; default 4x), time, **Log** (the turn's radio lines, tap one to
  jump a second before it; the kept turns to switch between) and **Exit** (back to planning). The last 3 turns are
  kept. Fog of war is drawn from the side's own soldiers' sight at that moment.
- **Integration.** `playReplay(replay, { onEvent, onDone, speed, autoplay, t })` opens replay mode with any replay
  object (multiplayer: the server's `turn_result.replay` for that player), swapping the shown state `app.S` for a
  stand-in built from the replay; `exitReplay()` restores it. `onDone` fires at the end (`{ exited: false }`) or on
  exit. While playing forward, the recorded events are re-emitted (with `replay: true`) through the client's own
  event path in `main.js` (`shownEvent`: radio log, tracers and bursts; and `audioEvent`: sound; a shot from an unseen
  enemy has no position and plays as distant) and to `onReplayEvent(fn)` subscribers. Scrubbing and jumping are
  silent.

## Roadmap

1. Prototype: movement, line of sight, fog of war. **Done.**
2. Infantry combat: full IBCT platoon (3 rifle squads, weapons squad with 2 M240 and 2 Javelin teams, PL and PSG), all orders. **Done** (weapons squad: PR for #2/#3; garrisons: PR for #4).
3. Multiplayer: server, WEGO turns, live and async play, invite links. Server-ready simulation (#9) done. Turn replays (#8) done.
4. Command points and support. **Prototype done** (player side; the enemy does not spend points yet).
5. Vehicles (SBCT Strykers, ABCT Bradleys) and brigade choice with perks.
6. Maps, polish, app stores.

## Open questions

Turn length; lethality tuning; match length; visual style; command range model; command point costs; accounts and matchmaking; the game's name.

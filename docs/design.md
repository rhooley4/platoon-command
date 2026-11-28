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
| Architecture (target) | Authoritative server runs the deterministic simulation and sends each player only what their units see. |

## Current prototype (Phase 2, single player)

The player commands an IBCT rifle platoon (ATP 3-21.8) as four elements, defined as data
(`PLATOON` and `ELEMENT_TYPES` in `src/03-units.js`): 1st, 2nd and 3rd Squad, 9 soldiers each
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
- **Orders (presets, `ORDERS` in `src/00-config.js`):** Advance (normal, halt at first new contact, fire at will), Sneak (careful, halt at contact, hold fire beyond 100 m), Rush (rush, keep going, return fire only), Assault (rush, fire on the move, hard to pin, rapid fire, grenades), Hold (clears the route, fire at will, aimed fire).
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
- **Weapons squad, Javelin (`JAV`):** 2 missiles per team (4), 65 m minimum, 2,000 m maximum (FM 3-22.37), ~140 m/s flight shown as a smoke trail. A team fires on its own once the squad has been still 4 s, is not pinned and may fire (not on Sneak/hold fire), at a seen enemy in range that has heavy cover from the squad; the enemy the player taps is the priority target regardless of cover or posture. One missile in the air per target, 20 s reload, 90% hit. Burst: 90% casualty chance at the impact falling to 30% at 8 m, ignoring cover; heavy suppression within 25 m. Any surviving team member takes over the launcher.
- **Garrisons (buildings):** a route that ends on a building (tap or drag onto it) goes to the building's door and in (ENTER on the map). Inside: heavy cover from every direction (x0.3 hits), soldiers at the windows along the walls, and the squad sees and fires from (and is seen at) the wall facing each target; spotting range as for building cover (220 m unless it fired). One squad per building (`BUILDING_CAP`); planning refuses a building a friendly squad holds or is ordered into, or a known enemy holds; a squad that finds an unknown enemy inside waits at the door. Any new route (or retreat) leaves by the door. Selecting a squad in planning shows each building's room (0/1 green, 1/1 red); held buildings are outlined in blue or red with a house badge. Counters: grenades (a garrison is in heavy cover, so assaulting squads within 30 m throw them), Javelins (eligible targets), suppression (unaffected by cover), and approaching where the building's walls cannot see. The enemy rifle squad E5 garrisons the village south house.
- **Command points (`CP_*`, `OBJECTIVES`):** start with 2; at the end of every turn +2, +1 per objective held, +1 while the platoon leader is alive. Objectives: A Kalden (village centre) and B Treeline (east treeline, enemy-held at the start); held by the side with more unbroken soldiers within 50 m (a tie holds nothing), shown as a ring and flag in the holder's colour. The enemy does not use points yet.
- **Support (`SUPPORT` in `src/00-config.js`):** the **Support** button sits in the default tray next to END TURN and shows the points (the top bar has no room at 390 px). It opens a sheet of assets by tier, each with cost, arrival and uses left; this turn's requests can be cancelled for a refund. Choose one, then tap the map (a squad for resupply and casevac; two taps for the Apache line). Planned strikes show a crosshair, spread ring, name and ETA.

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
- **Win/loss:** win when every enemy element is destroyed or has withdrawn; lose when every friendly element is destroyed or broken.
- **Balance guards (seeded tests):** a three-squad frontal rush on the village fails (not cleared, at least 25% killed; 10–21 of 27 KIA with the weapons squad's Javelins engaging from the assembly area and E5 garrisoning the village south house); suppressing the village wall position from the west woods while a second squad works onto its open west flank destroys it at low cost.

## Roadmap

1. Prototype: movement, line of sight, fog of war. **Done.**
2. Infantry combat: full IBCT platoon (3 rifle squads, weapons squad with 2 M240 and 2 Javelin teams, PL and PSG), all orders. **Done** (weapons squad: PR for #2/#3; garrisons: PR for #4).
3. Multiplayer: server, WEGO turns, live and async play, invite links.
4. Command points and support. **Prototype done** (player side; the enemy does not spend points yet).
5. Vehicles (SBCT Strykers, ABCT Bradleys) and brigade choice with perks.
6. Maps, polish, app stores.

## Open questions

Turn length; lethality tuning; match length; visual style; command range model; command point costs; accounts and matchmaking; the game's name.

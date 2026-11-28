# Platoon Command: design

Living copy for agents. The owner edits the shared design doc on claude.ai
(https://claude.ai/artifact/HCuSbUNYTewQo1ChfAd8cp); when the two disagree, ask the owner.

## Pitch

A phone-first online tactics game. Each player commands one modern US Army platoon
(2010 to today) against a friend. Players order squads and teams, never individual soldiers,
then watch both plans play out at once.

## Pillars

- **Command, not control.** Orders go to elements (squads, fire teams, weapon teams, vehicles). Soldiers act on their own inside them. Orders can go wrong.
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
| Architecture (target) | Authoritative server runs the deterministic simulation and sends each player only what their units see. |

## Current prototype (Phase 2, single player)

The player commands an IBCT rifle platoon (ATP 3-21.8), defined as data (`PLATOON` and
`ELEMENT_TYPES` in `src/03-units.js`): 1st, 2nd and 3rd rifle squads, each as Alpha and Bravo
fire teams (4 soldiers: TL, grenadier, AR, rifleman; M4, M4, M249, M4), plus PL + RTO and
PSG + medic (2 soldiers each, M4s). Squad leaders are not modelled as separate soldiers yet; each
squad fights as its two fire teams. The weapons squad (M240, Javelin) is still to come. The
platoon starts spread across the southwest. Six hidden enemy elements hold Kalden village and the
ground around it: rifle teams behind the village SW-corner wall and the village south wall, an
MG team in the east treeline, a rifle team in the north woods, a rifle team behind a field wall
at the east houses, and a 3-man outpost at the west wall.

Implemented:

- **Movement:** drag a route, tap waypoints, A* around buildings and walls. Pace: careful 0.8 m/s, normal 1.6, rush 3.0.
- **Queued legs:** each route point carries its leg's pace and movement mode; Pace and Movement buttons set the last leg.
- **Movement modes:** Move (keep going), To contact (halt at the first *new* contact), Assault (fire on the move, hard to pin).
- **Sight:** 350 m range; buildings block; woods block after 60 m of depth; smoke blocks. Spotting ranges depend on target cover, pace and whether it fired recently. Fog of war: never seen / seen before / in view.
- **Combat:** per-soldier fire with weapon range, rate and base hit chance; hit chance falls with range; wounded or killed; suppression (worried 20, suppressed 40, pinned 75); morale (breaks at 20, rallies at 45). Enemy teams that break twice, or break at half strength, withdraw.
- **Directional cover:** a wall or building within 10 m between target and shooter = heavy (x0.3 hits), woods = light (x0.6), else none. Cover shields on the map rate cover vs the nearest known enemy.
- **Fire controls:** posture (fire at will / return fire / hold fire within 100 m), rate (sustained / rapid / aimed), ammo basic load (M4 210, M249 600), sector of fire (press-and-hold a route end or team, 90° arc), smoke (2 per team, 40 m throw, ~90 s).
- **Suppress order:** stay and fire on an area; suppresses anything within 35 m.
- **Retreat:** sprint to the rally point, half as likely to be hit, cannot fire or be pinned; arriving resets stress.
- **Line-of-sight preview:** press and hold empty ground.
- **Command tray:** a sideways-scrolling strip of element chips grouped by squad (1st, 2nd, 3rd, HQ) shows each element's strength, stress and whether it has orders; the selected element's card below it shows status, route summary, ammo and morale.
- **Map markers:** tagged 1/A … 3/B, PL, PSG. Overlapping markers are spread apart with a leader line; a tap picks the nearest marker.
- **Win/loss:** win when every enemy element is destroyed or has withdrawn; lose when every friendly element is destroyed or broken.

## Roadmap

1. Prototype: movement, line of sight, fog of war. **Done.**
2. Infantry combat: full IBCT platoon (3 rifle squads, weapons squad with 2 M240 and 2 Javelin teams, PL and PSG), all orders. **In progress: rifle squads, PL and PSG done; weapons squad next.**
3. Multiplayer: server, WEGO turns, live and async play, invite links.
4. Command points and support.
5. Vehicles (SBCT Strykers, ABCT Bradleys) and brigade choice with perks.
6. Maps, polish, app stores.

## Open questions

Turn length; lethality tuning; match length; visual style; command range model; command point costs; accounts and matchmaking; the game's name.

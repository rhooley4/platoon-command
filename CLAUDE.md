# Platoon Command

Phone-first WEGO tactics game: each player commands a modern US Army platoon. Read
`docs/design.md` before any gameplay change; it holds the settled design decisions.

## Commands

- `npm install` once, then `npx playwright install chromium` if no browser is present.
- `npm run build` writes `dist/index.html`, the whole game as one self-contained page (esbuild bundles
  `src/client/main.js` and everything it imports into one inline script).
- `npm test` runs the Node tests in `tests/node/` (`node --test`), builds, then runs the Playwright suite in
  `tests/` (phone viewport, 390x780).

Run `npm test` before every commit. Do not open a pull request with failing tests.

## Code layout

Two layers of real ES modules (`import`/`export`). The simulation never imports the client.

**`src/sim/`: the simulation.** Pure, deterministic, DOM-free; runs the same in the browser and in Node (the
multiplayer server). Everything takes the game state `S` as its first argument. `index.js` re-exports it all.

| File | Owns |
| --- | --- |
| `config.js` | Constants, weapon stats (`WPN`), rates, ammo loads, orders (`ORDERS`), support menu (`SUPPORT`) |
| `rng.js` | `rand(S)`, the seeded RNG kept in the state; `gauss` |
| `dmath.js` | Deterministic `sin`, `cos`, `atan2`, `log`, `exp`, `pow`, `hypot` (use these as `dm.*`) |
| `terrain.js` | Map data (buildings, woods, walls, roads, objectives, RP), terrain grid, cover, garrison slots |
| `path.js` | `blocked`, `astar`, `snapOpen`, building doors, `routeFrom` |
| `units.js` | Formations, element types (MTOE data), platoon, enemy, `mkEl`, read-only element helpers |
| `state.js` | The game state (`newGame`), sides, events (`emit`, `on`, `say`), JSON, `hashState` |
| `sight.js` | Smoke, visibility polygons, `los`, `sees`, spotting (`spot`) |
| `combat.js` | Firing, hits, suppression, morale, movement, garrisons, smoke, grenades, Javelins, `step` |
| `support.js` | Command points, objectives, support missions |
| `orders.js` | Planning helpers, the order format (`extractOrders`, `applyOrders` with validation) |
| `ai.js` | The computer opponent: `aiOrders(S, side)` (order sets from that side's view only), `DEFENCE` positions, difficulty (`AI_LEVELS`, `setDifficulty`) |
| `turn.js` | The turn resolver (`resolveTurn`; `startTurn`/`tickTurn`/`finishTurn`), win/loss, `advance` |
| `view.js` | Per-side views (`viewFor`, `filterEvents`): what one side may see |
| `record.js` | Turn replays: per-side recording (`resolveTurnRecorded`, `startTurnRecorded`), the compact format, `decodeReplay`, `sampleReplay` |

**`src/client/`: the browser.** `app.js` (client state: the shown game `app.S`, selection, tools), `render.js`
(camera, canvases, drawing, effects from events), `ui.js` (tray, sheets, radio log, toasts, end card), `input.js`
(pointer and gestures), `replay.js` (turn replay playback: `playReplay`, the replay bar), `main.js` (startup, the real-time turn loop, event wiring, `window.__pc` test hooks).

`src/template.html` holds the markup; `src/styles.css` the styles. The architecture, the order format and the event
list are in `docs/design.md` ("Architecture").

## Rules

- **Phone first.** Every control must work by touch at 390 px wide: 44 px targets, no hover-only
  behavior, no text under 11 px. Check the layout at 390x780.
- **The sim stays DOM-free and deterministic.** In `src/sim`: no `document`, `window`, canvas, `performance`,
  `Date`, timers, `Math.random`, and no `Math.sin/cos/atan2/log/exp/pow/hypot` (engine-dependent in the last bit;
  use `dm.*` from `dmath.js`). Randomness only through `rand(S)`; time only from `S.clock`. All game state lives in
  `S` as plain JSON (refer to other elements by id, never by object). A Node test enforces the forbidden names.
- **Events are the sim's only output to presentation.** The sim never draws, logs or plays sound: it calls
  `emit(S, type, payload, vis)` (or `say` for the radio log) and the client subscribes with `on(S, fn)`. Event names
  are a stable contract (the sound layer and the server use them): add new ones, document them in
  `docs/design.md`, don't rename. Set `vis` so a side never gets events about enemies it cannot see.
- **Orders are data.** Anything a player decides must be part of the order set (`src/sim/orders.js`): extracted
  from the draft, round-tripped as JSON and validated by `applyOrders`. Never trust the client's data.
- **Adding a feature across sim and client:** put the rule in the `src/sim` module that owns the concern; if the
  player orders it, add it to the order format (extract, validate, apply) and a planning helper; emit an event for
  anything the client should show or play; draw it in `render.js` / wire the button in `ui.js` or `input.js`; add a
  `window.__pc` hook if tests need one; test it (Playwright for the feature, `tests/node` for sim-only rules).
- **Randomness:** gameplay randomness must use `rand(S)`, never `Math.random()`, so tests can seed it. Visual-only
  jitter in the client may use `Math.random()`.
- **Test hooks:** `window.__pc` is used by the tests. Add hooks; don't rename or remove existing ones.
- **Every gameplay feature gets a test** in `tests/`. Use `window.__pc.sim(seconds)` to run the
  simulation headlessly and `place()` from `tests/helpers.mjs` to set up scenarios.
- **Balance tests** (e.g. "frontal rush on the village fails") are seeded and deterministic. If your
  change flips one, say so in the PR and explain why the new balance is intended. Don't just loosen the threshold.
  `tests/match.mjs` pins the scripted match's state hash (`MATCH_HASH`): a deliberate gameplay change moves it;
  update it and say so in the PR.
- **Realism:** numbers (ranges, loads, speeds, organization) should follow public US Army sources
  (ATP 3-21.8, FM 3-21.71). Note the source in a comment when adding a new number.
- **Units are data.** New unit types go in data tables, not special-case code, where possible.
- The game must remain one self-contained page after build: no runtime network requests other
  than Google Fonts.

## Workflow

1. Branch from `main`: `feature/<short-name>`.
2. Make the change, add or update tests, run `npm test`.
3. Open a PR describing what changed for the player, what you tested, and anything that needs a
   human playtest (feel, readability on a phone). Link the issue it closes.
4. The owner playtests and merges. `main` deploys to GitHub Pages automatically.

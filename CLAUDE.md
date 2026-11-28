# Platoon Command

Phone-first WEGO tactics game: each player commands a modern US Army platoon. Read
`docs/design.md` before any gameplay change; it holds the settled design decisions.

## Commands

- `npm install` once, then `npx playwright install chromium` if no browser is present.
- `npm run build` writes `dist/index.html`, the whole game as one self-contained page.
- `npm test` builds, then runs the Playwright suite in `tests/` (phone viewport, 390x780).

Run `npm test` before every commit. Do not open a pull request with failing tests.

## Code layout

`src/NN-name.js` files are **concatenated in filename order into one shared block scope**
by `build.mjs`. They are not ES modules: no `import`/`export`; a later file can use any
name an earlier file declared. Put new code in the file that owns that concern:

| File | Owns |
| --- | --- |
| `00-config.js` | Constants, weapon stats (`WPN`), rates, ammo loads, seedable `rand` |
| `01-terrain.js` | Map data (buildings, woods, walls, roads), terrain grid, cover (`coverAt`, `coverFrom`) |
| `02-pathfinding.js` | `blocked`, `astar`, `snapOpen` |
| `03-units.js` | Unit factory, enemy definitions, game state, `reset`, terrain painting |
| `04-sight.js` | Visibility polygons, `los`, `sees`, fog of war, spotting |
| `05-combat.js` | Firing, hits, suppression, morale, movement step, `step`, win/loss |
| `06-render.js` | Camera and all canvas drawing |
| `07-ui.js` | Command tray, buttons, radio log, hints |
| `08-input.js` | Pointer, touch and gesture handling |
| `09-main.js` | Frame loop, startup, `window.__pc` test hooks |

`src/template.html` holds the markup; `src/styles.css` the styles.

## Rules

- **Phone first.** Every control must work by touch at 390 px wide: 44 px targets, no hover-only
  behavior, no text under 11 px. Check the layout at 390x780.
- **Randomness:** gameplay randomness must use `rand()`, never `Math.random()`, so tests can seed it.
- **Test hooks:** `window.__pc` is used by the tests. Add hooks; don't rename or remove existing ones.
- **Every gameplay feature gets a test** in `tests/`. Use `window.__pc.sim(seconds)` to run the
  simulation headlessly and `place()` from `tests/helpers.mjs` to set up scenarios.
- **Balance tests** (e.g. "frontal rush on the village fails") are seeded and deterministic. If your
  change flips one, say so in the PR and explain why the new balance is intended. Don't just loosen the threshold.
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

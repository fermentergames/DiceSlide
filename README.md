# DiceSlide

A friendly, portrait-first dice merging grid defense prototype: **2048-style merging meets lane-free tower defense**.

**Play in the browser:** https://fermentergames.github.io/DiceSlide/

Place dice into the mint zone around your Core, swipe equal dice together to merge them, move them into empty cells, or swipe them into enemies to attack. Hold off three telegraphed waves of number-bearing enemies — the arena grows before Wave 3.

Pushes to `main` automatically test, build, and deploy the app to GitHub Pages via [.github/workflows/deploy.yml](./.github/workflows/deploy.yml).

## Run it

```bash
npm install
npm run dev        # Vite dev server (open the printed local URL)
```

Other scripts:

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and build the production bundle to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the Vitest suite (rules, pathing, and balance harness) |
| `npm run typecheck` | Run `tsc --noEmit` |

The layout is portrait-first for phones: a centered column on desktop, board filling the middle, thumb-sized controls at the bottom. It works in mobile browsers and desktop.

## How to play

- **Place:** The **Place** button previews the next die (values 1–3). Press it (costs 2 energy), then tap any highlighted mint cell to drop that die. Placing completes your turn. While placing, the button becomes **Cancel**; tapping it backs out, refunds the energy, and leaves the same die previewed.
- **Move:** Drag/swipe a die one cell toward an **empty** orthogonally adjacent cell, anywhere on the board (not just the place zone). A die can also **jump over an adjacent die** in a straight line, landing in the empty cell directly beyond it (two cells from its start). You cannot land on the Core, an enemy, or another die. Moving or jumping costs one turn and earns 1 energy.
- **Merge:** Drag/swipe a die in a cardinal direction toward an **equal** die anywhere in the same row or column. The nearest equal die in that direction is selected, even across empty spaces or other pieces; the destination die doubles in value (two 2s become a 4; two 6s become a 12) and the source cell empties. Swiping toward an unequal, diagonal, unaligned, or out-of-bounds target does nothing. A valid merge in a direction takes priority over moving, jumping, or attacking in that direction.
- **Attack:** Drag/swipe a die one cell into an orthogonally adjacent **enemy** to attack it. Values clash (see Combat). A winning die advances into the enemy's cell with the remaining value; a losing die is removed and the enemy holds its cell with the difference; ties remove both. Attacking costs one turn and earns 1 energy.
- **Wait:** Skip your turn to gain 1 energy.
- **Energy:** Start at 4, cap at 5, and gain +1 after every completed action (merge, move, attack, placement, or wait). Energy is shown inside the Place button.
- **Enemy clock:** Every merge, move, attack, placement, or wait increments the turn counter. Each enemy has a countdown chip; it ticks down by 1 on each turn and the enemy acts when it hits 0. Multi-turn enemies start with staggered countdowns (some begin at `1`), so their first moves don't all land together. Arrows preview each enemy's next move, and enemies with a pulsing coral chip (`1`) will act after your next turn. The preview accounts for the full upcoming enemy phase.
- **Combat:** Enemies walk toward the Core via the cheapest route. Empty cells cost 1, cells with a player die cost 4, so enemies prefer open detours but will push through dice when that is cheaper or the only way. Clashes happen when an enemy steps into a die, or when you swipe a die into an enemy:

  | Situation | Result |
  | --- | --- |
  | Higher die | Enemy is removed; die survives with the difference. If the die attacked, it advances into the enemy's cell; if the enemy attacked, the die holds its cell. |
  | Equal values | Both are removed |
  | Higher enemy | Die is removed; enemy survives with the difference. If the enemy attacked, it advances into the die's cell; if the die attacked, the enemy holds its cell. |
  | Enemy reaches the Core | Core loses HP equal to the enemy's current value; enemy is removed |

- **Win / lose:** Clear all three waves to win. If the Core's HP reaches 0, the run ends. An end card shows results and **Play again** starts a fresh run.

### Battlefield

- **Wave 1:** 3×5 grid, Core at bottom-center, place zone is the bottom two rows minus the Core (5 cells).
- **Wave 2:** clearing Wave 1 grows the arena to 5×6 (adds a column on each side and one row on top), expanding the place zone to 9 cells. Existing dice and the Core keep their relative positions.
- **Wave 3:** clearing Wave 2 grows the arena again to 7×8 (adds a column on each side and two rows on top), expanding the place zone to 13 cells. Existing dice and the Core keep their relative positions.
- **Expansion animation:** the old board and tokens first zoom out into their new framing; once the camera settles, the new outer cells pop in with a slight stagger, followed by the next wave's enemies.
- Enemies spawn on edge cells outside the place zone, from the top and upper sides.

### Enemy roster and waves

| Enemy | Speed (turns between moves) | Value | Behavior | Look |
| --- | --- | --- | --- | --- |
| Grunt | 2 | 2 | Hunts weaker dice (currently value 1) before heading to the Core | Coral round blob |
| Runner | 1 | 1 | Core-focused | Blue egg |
| Brute | 3 | 6 | Hunts any weaker die before heading to the Core | Purple square with ears |

Hunters (Grunts and Brutes) choose the nearest player die they would **strictly beat** (enemy value > die value) and path directly toward it, even when the Core is closer. If no beatable die exists, they fall back to their Core route. Enemy and die values change through combat, so what each hunter can beat updates dynamically. Runners ignore prey and beeline for the Core.

**Locked intents:** each enemy picks and stores its next target cell when it spawns and again immediately after it acts. Intent arrows and the exact next-action previews read that stored target, so moving or merging dice between turns does not reroll an enemy's plan — it still steps into (or attacks whatever is in) its locked cell. Once it acts, it chooses a fresh intent from the updated board.

- **Wave 1 (3×5):** 3 Grunts. Clearing it triggers the expansion to 5×6.
- **Wave 2 (5×6):** 4 Grunts + 2 Runners. Clearing it triggers the expansion to 7×8.
- **Wave 3 (7×8):** 4 Grunts + 2 Runners + 1 Brute.

The wave layouts live in [src/game/waves.ts](./src/game/waves.ts); every spawn must be an edge cell outside the place zone (a test enforces this).

## Tuning

All numbers are in [src/game/balance.ts](./src/game/balance.ts):

| Knob | Current value |
| --- | --- |
| Starting energy / cap / gain per action | 4 / 5 / +1 |
| Place cost | 2 |
| Die values | 1, 2, 3 |
| Core HP | 10 |
| Enemy path cost through a die | 4 (empty cell = 1) |
| Place zone rows | bottom 2 |

`npm test` includes [src/game/balance.test.ts](./src/game/balance.test.ts): a deterministic scripted bot plays a fixed seed to victory (all three waves) and sweeps 80 seeds to make sure the run stays broadly winnable. Re-run it after changing constants, waves, or enemy stats.

## Architecture

- **Stack:** Vite + TypeScript (strict), Canvas 2D for the board, DOM for HUD/controls/modals, Vitest for logic tests. No game engine or framework.
- **Rules core:** a pure reducer `dispatch(state, action) -> { state, events, changed }` in [src/game/rules.ts](./src/game/rules.ts). Seeded RNG ([rng.ts](./src/game/rng.ts)) makes next-die previews, tests, and replays deterministic.
- **Modules:**
  - [grid.ts](./src/game/grid.ts) — geometry, place-zone cells, Core placement, expansion transform.
  - [pathing.ts](./src/game/pathing.ts) — weighted Dijkstra for Core routes plus multi-goal hunter fields; deterministic next-step tie-breaks.
  - [merging.ts](./src/game/merging.ts) — row/column swipe-merge validation and nearest-target lookup.
  - [movement.ts](./src/game/movement.ts) — one-step swipe moves, jumps over adjacent dice, and valid move targets.
  - [combat.ts](./src/game/combat.ts) — player-initiated attack validation and adjacent enemy targets.
  - [supply.ts](./src/game/supply.ts) — next-die preview, placement validity, empty place-zone cells, energy gating.
  - [selectors.ts](./src/game/selectors.ts) — derived UI info, including exact next-enemy-phase intent previews.
  - [waves.ts](./src/game/waves.ts) — wave data and stage labels.
- **View:** [boardRenderer.ts](./src/view/boardRenderer.ts) draws cells, dice, enemies, Core, arrows, countdown chips, ghosts, particles, and floaters from state + events. Grid expansion is a two-phase canvas animation: zoom the old framing out first, then pop in new outer cells on a short stagger. [hud.ts](./src/view/hud.ts) owns the DOM HUD, banners, help, restart confirm, and end modal. [input.ts](./src/view/input.ts) handles pointer drag/swipe and placement taps. [sfx.ts](./src/audio/sfx.ts) synthesizes small WebAudio sounds with a mute toggle.
- **Events & playback:** reducers return a flat event list (`diePlaced`, `diceMerged`, `enemyMoved`, `battle`, `coreDamaged`, `arenaExpanded`, `victory`, etc.). The controller locks input briefly while events animate, then unlocks (or shows the end card).
- **Accessibility & motion:** real `<button>` controls with focus styles and labels; `prefers-reduced-motion` shortens CSS transitions and makes canvas motion/ghosts/particles instant.

## Project layout

```text
index.html
src/
  main.ts              controller: wiring, dispatch, animation lock, banners
  styles.css
  game/                pure rules + tests
  view/                canvas renderer, HUD, input, theme, tweens
  audio/sfx.ts         procedural WebAudio SFX
```

## Future modes (seams left, not built)

- **Full-board 2048 swipe:** add a `slide(direction)` action and board-shift resolver alongside `swipeMerge` / `moveDie`; input already produces a direction intent, and collision/wave/render event flow can stay the same.
- **Queued dice rack:** reuse placement validation and place-zone cells; a new rack mode can add preview slots, cooldowns, and `placeFromRack(slot, cell)` with drag/drop from the rack.
- **More growth / roguelite:** expansion is already a grid-preset transform triggered by wave data; wave-clear events are a natural hook for rewards, upgrades, or more stages.
- **Additional enemies:** extend `EnemyKind`, `ENEMY_STATS`, and `waves.ts`; the intent preview automatically includes new enemies' next actions.

## Credits

UI font: [Fredoka](https://fonts.google.com/specimen/Fredoka) bundled locally via `@fontsource-variable/fredoka` (SIL Open Font License). All art is drawn procedurally on canvas; all sounds are synthesized in the browser.

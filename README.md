# DiceSlide

A friendly, portrait-first dice merging grid defense prototype: **2048-style merging meets lane-free tower defense**.

**Play in the browser:** https://fermentergames.github.io/DiceSlide/

Place dice into the mint zone around your Core, merge equal dice, and dive into the fight. A die's level is both its attack and maximum HP; enemies have separate attack and HP; and attacking on the turn an enemy is *not* acting keeps your die safe. Hold off five telegraphed waves of monsters, gunners, projectiles, fire, and poison — the arena grows before Wave 2 and again before Wave 3.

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
| `npm test` | Run the Vitest suite (rules, pathing, and balance simulation) |
| `npm run typecheck` | Run `tsc --noEmit` |

The layout is portrait-first for phones: a centered column on desktop, board filling the middle, thumb-sized controls at the bottom. It works in mobile browsers and desktop.

## How to play

- **Place:** The **Place** button previews the next die (levels 1–3). Press it (costs 3 energy), then tap any highlighted mint cell to drop that die at full HP. Placing completes your turn. While placing, the button becomes **Cancel**; tapping it backs out, refunds the energy, and leaves the same die previewed. You cannot place on dice, enemies, hazards, or projectiles.
- **Swipe:** Swipe a die toward an equal die anywhere in the same row or column to **merge** (the destination doubles and repairs to full HP, so two wounded 2s make a healthy 4). Swipe one cell into an empty cell to **move**, over an adjacent die or the Core into the empty cell beyond to **jump** (level 2+), or two cells through a clear path to **stride** (level 8+). Dice with longer reach (jump, stride, or pierce) let the drag travel farther so you can hover and release on a further target cell. A valid merge in a direction takes priority over a move or attack in that direction.
- **Tap to target:** Tap a die to show every legal target, then tap a highlighted cell. Tap-to-target is needed for diagonal strikes and piercing attacks at range. Merge targets are outlined in sunny yellow, move targets in sky blue, safe attacks in mint, and attacks that will take return damage in coral. Tap the selected die again to deselect it.
- **Inspect:** Tap any enemy or die for a concise tooltip — enemy stats/gimmick or that die's cumulative unlocks. Only one tooltip stays open at a time.
- **Attack timing:** Player-initiated attacks get **+1 attack (initiative)**. If the target enemy's countdown is 2+, the **safe window** applies and it deals no return damage during your attack. If its countdown is 1 (its chip is pulsing), it returns its full attack even if the hit kills it; if it survives, it still acts in the enemy phase. Enemy-initiated attacks have no safe window and no initiative: the die always counters at full attack.
- **Stats and damage:** A die's level is its attack and maximum HP. Damage dims pips (or shortens the HP bar on level 7+ dice) but never lowers its attack. An enemy's sword badge is its attack; the small bar above the badge is its HP. Wounded enemies still hit at their full attack. Merging a die repairs it to full HP.
- **Clash resolution:** Attack damage is subtracted from the defender's HP, and the defender's attack is subtracted from the attacker's HP in return. If the enemy dies and the attacking die survives, a melee die advances into the enemy's cell. A piercing die advances to the chosen target cell if that enemy dies and the die survives; otherwise it stays put. Equal dice still merge normally.
- **Energy and clock:** Start at 4 energy, cap at 5, and gain +1 after every completed action (merge, move, attack, placement, or wait). Every one of those actions increments the turn counter. Enemy counters tick down each turn; at 0 the enemy acts. Multi-turn enemies start staggered, so their first moves don't all land together.
- **Win / lose:** Clear all five waves to win. If the Core's HP reaches 0, the run ends. An end card shows results and **Play again** starts a fresh run.
- **Debug mode:** The topbar bug button toggles a sandbox mode. Clearing all enemies does not advance waves or trigger victory, and a spawn menu appears above the controls: pick any enemy type, then tap an empty board cell to place it. **Clear enemies** wipes the field. The panel's **🛡 Can't lose** toggle is persistent (saved in `localStorage` across reloads and new runs): while on in debug mode, the Core floors at 1 HP instead of being defeated; turn it off to allow defeat. Toggling, spawning, clearing, and changing Can't lose do not cost energy or advance the turn.

### Dice tier upgrades

Fixed, cumulative unlocks by die level (see [src/game/upgrades.ts](./src/game/upgrades.ts)):

| Level | Unlock | Effect |
| --- | --- | --- |
| 2+ | Jump | Move two cells in a straight line over an adjacent die or the Core into the empty landing cell. |
| 3+ | Diagonal strike | Attack enemies on diagonal neighbors (swipe diagonally or tap-to-target). |
| 4+ | Pierce | Cardinal attacks hit every enemy in the next 3 cells of that line; the die advances to the chosen target if that enemy dies. |
| 6+ | Armor 1 | Each incoming hit (counterattack, shot, projectile, fire, poison) is reduced by 1, minimum 0. |
| 8+ | Stride | Move two cells in a straight line when the intermediate cell is clear of dice, enemies, the Core, and projectiles. |

### Enemies and hazards

| Enemy | Speed (turns between actions) | HP | Attack | Behavior | Look |
| --- | --- | --- | --- | --- | --- |
| Grunt | 2 | 2 | 2 | Hunts dice it can kill and survive countering; otherwise heads for the Core | Coral round blob |
| Runner | 1 | 1 | 1 | Core-focused | Blue egg |
| Brute | 3 | 6 | 6 | Slow hunter of dice it can kill and survive countering | Purple square with ears |
| Dasher | 2 | 2 | 2 | Moves up to 2 path cells in one action; stops at blockers, dice, or the Core | Yellow teardrop |
| Striker | 2 | 3 | 2 | Locks a diagonal strike on a die it can kill; otherwise paths toward the Core | Pink diamond |
| Gunner | 3 | 2 | 2 | Fires a line shot at the first die or the Core in its cardinal lane; other enemies do not block the shot | Teal square with barrel |
| Launcher | 3 | 3 | 2 | Launches a straight projectile down its lane; enemies do not block it | Orange round cannon |
| Torch | 2 | 3 | 2 | Leaves a fire hazard in every cell it vacates | Red blob with flame |
| Toxic | 2 | 3 | 2 | Leaves a poison hazard in a radius-1 cloud around its death cell | Green bubbling blob |

- **Hunters:** Grunt and Brute target the nearest die they **strictly beat** — their attack (after the die's armor) is at least the die's HP, and the die's counterattack would not kill them. If no such die exists, they fall back to the Core route. Runners ignore prey.
- **Gunner shots:** A gunner aims along a cardinal lane at the first die or the Core (ignoring other enemies) and deals its attack with no counterattack. If no lane has a target, it moves toward the Core instead. A die standing in the lane blocks the shot from reaching the Core.
- **Launcher projectiles:** A launcher fires a projectile into the next cell in its lane. Projectiles advance one cell per enemy phase, never turn, and are removed on the first die, Core, or wall they touch. A die must block them; the projectile deals its stored damage to that die (armor applies) and dies on contact. Projectiles also block placement.
- **Fire:** A torch leaves fire in the cell it leaves behind. Fire lasts 2 turns and hurts a die that **enters** the cell for 1 damage (armor applies). Hazards never hurt enemies.
- **Poison:** When a Toxic dies, it creates poison cells on the death cell and its four orthogonal neighbors (clipped to the board). Poison lasts 2 turns and hurts dice standing in it for 1 damage at the end of each enemy phase. Poison clouds include the cell a melee die advances into, so killing a Toxic up close can expose that die to the cloud.
- **Hazard cleanup:** Hazards and projectiles remain on the board after they are created, show a small remaining-turns chip, and are cleared when a wave is beaten. You cannot deploy onto a hazard or projectile.

**Locked plans:** Each enemy locks its next plan when it spawns and again immediately after it acts: a path (up to two cells for a Dasher), a diagonal target, or a shot/launch direction. Arrows, rays, lanes, and the turn-resolution preview read that stored plan, so moving or merging dice does not reroll it. A committed Striker keeps its locked diagonal target even if the die moves away — it waits rather than re-aiming until it lands that strike; a committed gunner still fires down its locked lane, hitting whatever is first there when it acts. Any space an enemy intends to attack — melee destination, diagonal target, or the first die/Core in a gunner or launcher lane — is highlighted with pulsing red danger stripes.

### Battlefield and waves

- **Wave 1 (3×5):** 3 Grunts; Core at bottom-center; the bottom two rows minus the Core are the 5-cell place zone.
- **Wave 2 (5×6):** 4 Grunts + 2 Runners. Clearing Wave 1 grows the arena to 5×6 (a column on each side, one row on top) and expands the place zone to 9 cells.
- **Wave 3 (7×8):** 2 Grunts + 1 Dasher + 1 Striker + 2 Runners + 1 Brute. Clearing Wave 2 grows the arena to 7×8 (a column on each side, two rows on top) and expands the place zone to 13 cells.
- **Wave 4 (7×8):** 2 Grunts + 1 Runner + 1 Dasher + 1 Gunner + 1 Launcher.
- **Wave 5 (7×8):** 2 Runners + 1 Brute + 1 Gunner + 1 Torch + 1 Toxic.

Existing dice and the Core keep their relative positions through expansion; hazards and projectiles are cleared when a wave ends. During expansion, the old board and tokens zoom out into their new framing, then new outer cells pop in with a slight stagger before the next wave's enemies appear. Enemy spawns live in [src/game/waves.ts](./src/game/waves.ts); a test enforces that every spawn is an edge cell outside the place zone and unique.

### Enemy lab (dev only)

In `npm run dev`, open `http://localhost:5173/?lab=gunner` (or `grunt`, `runner`, `brute`, `dasher`, `striker`, `launcher`, `torch`, `toxic`) to start on the 7×8 arena with three of that enemy. Clearing the lab counts as a run victory. Lab mode is disabled in production builds.

## Tuning

All numbers are in [src/game/balance.ts](./src/game/balance.ts) and [src/game/upgrades.ts](./src/game/upgrades.ts):

| Knob | Current value |
| --- | --- |
| Starting energy / cap / gain per action | 4 / 5 / +1 |
| Place cost | 3 |
| Die roll values | 1, 2, 3 |
| Core HP | 10 |
| Enemy path cost through a die | 4 (empty cell = 1) |
| Place zone rows | bottom 2 |
| Player attack initiative bonus | +1 (`COMBAT_TUNING.initiativeBonus`) |
| Safe window | on (`COMBAT_TUNING.safeWindow`: non-due enemies deal no return damage) |
| Pierce length | 3 cells |
| Stride distance | 2 cells |
| Fire / poison duration | 2 turns each |
| Fire / poison damage | 1 each |
| Launcher projectile speed | 1 cell per enemy phase |
| Die unlock thresholds | Jump 2, Diagonal 3, Pierce 4, Armor 1 at 6, Stride 8 |

`npm test` includes [src/game/balance.test.ts](./src/game/balance.test.ts) and the deterministic scripted bots in [src/game/simulation.ts](./src/game/simulation.ts). The harness drives full runs through the real reducer and supports two policies: `active` (merges, intercepts firing lanes, attacks safe targets, rolls, and chases enemies) and `bunker` (rolls and merges only, never attacks or chases).

Default-tuning measurements during implementation (3-energy deploy):

- **Active policy:** wins 80/80 seeds, averaging about 92 turns, 24 attacks, 23 attack kills, and 10 dice lost.
- **Combat incentives:** with safe window + initiative on versus both off over seeds 1–20, the active policy wins 20/20 (about 90 turns and 10 dice lost) versus 11/20 (about 97 turns, 13 dice lost, ending around Wave 4).
- **Never-attack bunker:** wins 0/5 probe seeds, ending around Wave 4 with the Core destroyed.

Re-run the harness after changing constants, waves, enemy stats, or tier thresholds.

## Architecture

- **Stack:** Vite + TypeScript (strict), Canvas 2D for the board, DOM for HUD/controls/modals, Vitest for logic tests. No game engine or framework.
- **Rules core:** a pure reducer `dispatch(state, action) -> { state, events, changed }` in [src/game/rules.ts](./src/game/rules.ts). Player-stage actions are also exposed through `dispatchPlayerAction` so the view can show movement/attacks before resolving the enemy phase. Seeded RNG ([rng.ts](./src/game/rng.ts)) makes next-die previews, tests, and replays deterministic.
- **Modules:**
  - [types.ts](./src/game/types.ts) — states, actions, enemy/projectile/hazard shapes, plans, and the full event union.
  - [grid.ts](./src/game/grid.ts) — geometry, place-zone cells, Core placement, rays, Manhattan clouds, expansion transform.
  - [pathing.ts](./src/game/pathing.ts) — weighted Dijkstra for Core routes, multi-goal hunter fields, and locked enemy plan generation (move paths, diagonal strikes, gunner/launcher lanes).
  - [merging.ts](./src/game/merging.ts) — row/column swipe-merge validation and nearest-target lookup.
  - [movement.ts](./src/game/movement.ts) — one-step moves, earned jump/stride targets, projectile blocking, and valid move targets.
  - [combat.ts](./src/game/combat.ts) — pure attack previews (safe window, initiative, diagonal gate, pierce rays, armor), incoming damage, line targets, and attack-target statuses.
  - [upgrades.ts](./src/game/upgrades.ts) — fixed cumulative die-level abilities.
  - [supply.ts](./src/game/supply.ts) — next-die preview, placement validity, empty place-zone cells, energy gating.
  - [selectors.ts](./src/game/selectors.ts) — derived UI info, including exact next-enemy-phase plans and previews.
  - [waves.ts](./src/game/waves.ts) — five wave definitions plus the dev enemy lab presets.
  - [simulation.ts](./src/game/simulation.ts) — deterministic bot policies and run metrics for balance checks.
- **View:** [boardRenderer.ts](./src/view/boardRenderer.ts) draws cells, hazards, pulsing red danger highlights on enemy attack targets, projectiles and lanes, dice with hp-dimmed pips / numbered HP bars, enemy attack badges + hp bars, Core, plan arrows/rays, countdown chips, selection outlines, ghosts, short-lived gunner shot beams/impacts, particles, and longer-lasting damage floaters. [hud.ts](./src/view/hud.ts) owns the DOM HUD, banners, updated help, restart confirm, and end modal. [input.ts](./src/view/input.ts) handles drag/swipe (including diagonal swipes), tap-to-select exact targets, placement taps, enemy/die inspection taps, and debug spawn taps. [debugPanel.ts](./src/view/debugPanel.ts) owns the debug spawn menu (enemy picker, selection state, persistent Can't lose toggle, Clear enemies button). [tooltip.ts](./src/view/tooltip.ts) renders the single compact tooltip overlay (enemy stats/gimmick or die cumulative unlocks) and dismisses it on outside taps or actions. [sfx.ts](./src/audio/sfx.ts) synthesizes small WebAudio sounds (including shot, launch, block, and hazard cues) with a mute toggle.
- **Events & playback:** reducers return a flat event list (`diePlaced`, `diceMerged`, `dieMoved`, `battle`, `pierce`, `enemyShot`, `projectileLaunched`, `projectileMoved`, `projectileHit`, `hazardCreated`, `hazardTriggered`, `hazardExpired`, `coreDamaged`, `arenaExpanded`, `victory`, etc.). The controller locks input briefly while events animate, then unlocks (or shows the end card).
- **Accessibility & motion:** real `<button>` controls with focus styles and labels; `prefers-reduced-motion` shortens CSS transitions and makes canvas motion/ghosts/particles instant.

## Project layout

```text
index.html
src/
  main.ts              controller: wiring, dispatch, staged turn playback, animation lock, banners
  styles.css
  game/                pure rules + tests + simulation
  view/                canvas renderer, HUD, input, theme, tweens
  audio/sfx.ts         procedural WebAudio SFX
```

## Future modes (seams left, not built)

- **Roguelite upgrades:** tier unlocks are centralized in [upgrades.ts](./src/game/upgrades.ts). Replacing the fixed thresholds with a per-run unlock table and presenting choices from `waveCleared` events would add roguelite build variety without touching movement/combat callers.
- **Full-board 2048 swipe:** add a `slide(direction)` action and board-shift resolver alongside `swipeMerge` / `moveDie`; input already produces a direction intent, and collision/wave/render event flow can stay the same.
- **Queued dice rack:** reuse placement validation and place-zone cells; a new rack mode can add preview slots, cooldowns, and `placeFromRack(slot, cell)` with drag/drop from the rack.
- **More enemies and hazards:** extend `EnemyKind`, `ENEMY_STATS`, `planEnemyIntent`, and `waves.ts`. Plan previews, execution, and the renderer's per-kind looks localize most additions.
- **More growth / stages:** expansion is already a grid-preset transform triggered by wave data; wave-clear events are a natural hook for rewards, upgrades, or additional stages.

## Credits

UI font: [Fredoka](https://fonts.google.com/specimen/Fredoka) bundled locally via `@fontsource-variable/fredoka` (SIL Open Font License). All art is drawn procedurally on canvas; all sounds are synthesized in the browser.

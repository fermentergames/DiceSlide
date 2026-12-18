# DiceSlide

A friendly, portrait-first dice merging grid defense prototype: **2048-style merging meets lane-free tower defense**.

**Play in the browser:** https://fermentergames.github.io/DiceSlide/

Place dice into the mint zone around your Core, merge equal dice, and dive into the fight. A die's level is both its attack and maximum HP; enemies have separate attack and HP; and attacking an enemy from outside its locked attack direction keeps your die safe. Survive an endless seeded roguelite run of monsters, gunners, projectiles, fire, and poison — clearing each wave opens a pick-3 temporary tactic draft, new enemy types unlock gradually, every third wave is a boss spike, and later waves add randomized twists. The arena grows before Wave 5 and again before Wave 9. Use the topbar modes menu to switch to compact Core-defense puzzles.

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

- **Dice rack:** Each run starts with two ready dice and one empty slot. Three rack slots fill with dice (levels 1–3) over time. Each completed action advances the empty slot closest to completion one step toward its 3-turn fill (leftmost on ties), so existing progress is preserved. Empty slots show only their fill progress — never the future die value. When a slot is ready, **drag its die onto a highlighted mint cell** to place it at full HP, or tap the slot and then tap a mint cell. The dragged die lifts from the rack and follows the pointer; the hovered cell is highlighted before release. Placing completes your turn and empties that slot, which restarts filling. You cannot place on dice, enemies, hazards, or projectiles.
- **Swipe:** Swipe a die toward an equal die anywhere in the same row or column to **merge** (the destination rises by 1 level and repairs to full HP, so two wounded 2s make a healthy 3, and two 3s make a 4). A **short drag** moves one cell into an empty cell or attacks an adjacent enemy, even when an equal die is further along that row or column; drag **beyond the die's movement reach** in a direction to merge with an equal die that way (or swipe directly into a blocked/equal cell when no move or attack is possible). When several equal dice line up in one direction, dragging to the nearer or farther die chooses which one you merge into; in endless every die can leapfrog an adjacent die or the Core by default, so you can drag past a nearer equal die to merge with a farther one. Diagonal drags target diagonal strikes only and never trigger row/column merges. A **Wind Step** stride charge allows moving up to three cells through a clear path, and **Long Reach**/**Piercing Tips** supply diagonal/pierce charges; in endless these abilities come from drafted tactics, while puzzles and the lab keep fixed level tiers. Dice with longer reach (jump, stride, or pierce) let the drag travel farther so you can hover and release on a further target cell. Dragging past an equal-level die all the way to the landing cell beyond selects the jump; a short drag into the equal die still merges.
- **Tap to target:** Tap a die to show every legal target, then tap a highlighted cell. Tap-to-target is needed for diagonal strikes and piercing attacks at range. Merge targets are outlined in sunny yellow, move targets in sky blue, safe attacks in mint, and attacks that will take return damage in coral. Tap the selected die again to deselect it.
- **Inspect:** Tap any enemy or die for a concise tooltip — enemy stats/gimmick, or a die's temporary buffs, Block/Ward, attack buffs, and ability charges (fixed unlocks in puzzles and the lab). Only one tooltip stays open at a time. Inline SVG buff icons with numeric counts are also overlaid directly on board dice; the ✦ button in the wave HUD lists the run's catalysts.
- **Attack timing:** A player attack deals the die's level (no +1 initiative bonus). If the target enemy's countdown is 2+, the **safe window** applies and it deals no return damage. If its countdown is 1 (pulsing), it only counterattacks when your die stands inside its locked attack path, diagonal target, or firing lane; attacking from outside that direction lets you sidestep its attack and strike safely. A due enemy that survives still acts in the enemy phase. Enemy-initiated attacks have no safe window.
- **Stats and damage:** A die's level is its attack and maximum HP. Damage dims pips (or shortens the HP bar on level 7+ dice) but never lowers its attack. An enemy's sword badge is its attack; the small bar above the badge is its HP. Wounded enemies still hit at their full attack. Merging a die repairs it to full HP.
- **Clash resolution:** Attack damage is subtracted from the defender's HP, and the defender's attack is subtracted from the attacker's HP in return. A non-lethal hit leaves the attacking die in place with a quick tackle/bump animation. If the enemy dies and the attacking die survives, a melee die advances into the enemy's cell. A piercing die advances to the chosen target cell if that enemy dies and the die survives; otherwise it stays put. Equal dice still merge normally.
- **Turn order:** Your action animates and settles for a beat before the enemy phase resolves and animates. If you move into an enemy's planned destination, your move lands first and the enemy then acts against the updated board.
- **Clock:** Every completed action (merge, move, attack, placement, or wait) increments the turn counter and fills the rack one step. Enemy counters tick down each turn; at 0 the enemy acts. Multi-turn enemies start staggered, so their first moves don't all land together.
- **Undo:** Press **Undo** beside Wait or **Ctrl/Cmd+Z** to rewind the last full turn — your action and the enemy response, including rack progress and RNG. Up to 100 turns are kept per run, and history clears when you restart or switch modes. Undo also cancels a turn that is still resolving, and is available from the end card after a puzzle failure/victory or endless defeat. The tactic pick belongs to the wave-clearing turn: undoing while the pick-3 modal is open or after choosing returns to before that turn and discards the pending or chosen tactic. Debug spawns and toggles are not undo steps.
- **Win / lose:** Endless runs continue until the Core's HP reaches 0. The end card shows waves cleared, turns, Core HP, and biggest die; **Play again** starts a fresh seeded run. (The dev enemy lab still ends in a lab-clear result.)
- **Debug mode:** The topbar bug button toggles a sandbox mode. Clearing all enemies does not advance waves or trigger victory, and a spawn menu appears above the controls: pick any enemy type, then tap an empty board cell to place it. **Clear enemies** wipes the field. The panel's **🛡 Can't lose** toggle is persistent (saved in `localStorage` across reloads and new runs): while on in debug mode, the Core floors at 1 HP instead of being defeated; turn it off to allow defeat. Toggling, spawning, clearing, and changing Can't lose do not advance the turn or the rack.

### Modes and puzzles

- **Modes menu:** the topbar menu button opens **Modes & puzzles**, where you can switch between the endless run and pick any of the ten puzzles. Each entry shows its tier, board size, Core position, and a short hint.
- **Puzzle mode:** each puzzle starts from fixed conditions on a compact 3×3–4×4 board, with the Core placed anywhere on that board. Clear every enemy while keeping the Core untouched; any Core damage fails the puzzle immediately. Dice may be wounded or die — sacrifices are allowed, and clearing with no dice lost earns a **Perfect** note on the result card. Puzzle racks are fixed and do not refill, and there is no wave progression. Puzzles and the lab keep the fixed level-tier unlocks; endless tactic drafts do not appear there. A solved puzzle can be replayed or you can return to the puzzle list.
- **Generated puzzles:** the catalog combines deterministically seeded generation with hand-built mechanic motifs for ten puzzles across easy, medium, and hard tiers. Candidates must be solvable, must not be solvable by waiting, must offer real pressure (most legal first moves lose), must be compact with every row and column in play, and must require every starting die in every winning line — no idle dice. Theme puzzles enforce their mechanic: Merge Lesson requires merging, Sidestep requires moving, Long Merge requires a merge across at least two cells, Leapfrog requires a level-2 die to jump over a level-1 die, Heart Hop requires jumping over the Core, Chain Reaction requires multiple merges (chain to level 4 and pierce two Brutes), and Sacrifice requires losing a die. Medium puzzles narrow the winning openings; hard puzzles require exactly one winning first move and immediately punish waiting. Puzzle enemies always use the normal enemy cast's HP, attack, and speed (only the starting action timer is puzzle-timed). Hand-designed puzzles can replace or extend the catalog later.

### Endless tactics (pick-3)

Clearing a wave in **endless** opens a pick-3 temporary tactic draft instead of immediately spawning the next wave. Hazards and projectiles clear when the wave ends; choosing a tactic is not a turn, and then applies the card, handles arena expansion if needed, and spawns the next wave. Automatic level-based unlocks do **not** apply in endless.

Cards mix four families:

- **Catalysts** are unique for the run and are persistent trigger rules.
- **Commands** are repeatable one-time buffs applied to dice currently on the field.
- **Abilities** are repeatable one-time movement/attack charges applied to current dice.
- **Field cards** are repeatable non-dice utility such as rack or Core help.

Temporary buffs stay on dice until consumed. Most triggered attack bonuses are **next-attack** buffs that persist until that die attacks; Merge Pulse's bonus applies only on the immediately following player turn, then expires. Block reduces the next damaging hit and Ward fully negates it; both are consumed by any enemy attack, projectile, or hazard. Ability charges are spent only when the special move/attack is used. Every endless die has **Leapfrog** by default (no charge needed), and a drag can pass a nearer equal die to merge with a farther equal die in the same line. Stacking and merging are uncapped, and newly placed rack dice start with empty buffs. Commands and abilities are applied only to dice currently on the field.

The ✦ button in the wave HUD lists owned catalysts, die tooltips list current temporary buffs and charges, and the board overlays compact inline SVG buff icons with numeric counts over dice. See [src/game/tactics.ts](./src/game/tactics.ts) for definitions and tuning.

#### Catalysts

| Catalyst | Trigger | Effect |
| --- | --- | --- |
| **Leapfrog Momentum** | A die jumps | Jumper gains +4 power on its next attack |
| **Leapfrog Shockwave** | A die jumps over a friendly die | Hopped-over die gains +4 power on its next attack |
| **Leapfrog Vitality** | A die jumps | Heal jumper 2 HP and hopped-over friendly die 2 HP; jumping over the Core heals only the jumper |
| **High Ground** | Player-initiated attack against an enemy below the attacker (larger row index) | +2 damage per target |
| **Plunge** | Attack an enemy from above | Heal the attacker 2 HP after the attack if it survives |
| **Executioner's Chain** | Player-initiated attack kills an enemy | Killer gains +3 power on its next attack per kill |
| **Bloodied Fury** | A die takes damage and survives | +4 power on its next attack |
| **Merge Pulse** | Two dice merge | Merged die gains +3 power on its next-turn attack |
| **Rampage** | Player-initiated attack survives | +3 power on its next attack |
| **Counterweight** | A die's Block or Ward absorbs a hit | +4 power on its next attack |
| **Soul Harvest** | Any enemy dies | Dice on the 8 adjacent cells gain +3 power on their next attack |
| **Death Throes** | Any friendly die dies | Dice on the 8 adjacent cells gain +4 power on their next attack |
| **Vengeance** | Any friendly die dies | All remaining dice gain +3 power on their next attack |
| **Placement Guard** | A die is placed from the rack | Block 2 on its next damaging hit |
| **Opportunist** | Attack from outside the target enemy's locked attack path | +3 power on the die's next attack |
| **Keen Edge** | A die at full HP attacks | +3 power on its next attack |
| **Core Plating** | Wave cleared | Core max HP +1 and heals 3 HP |

#### Commands

| Command | Effect |
| --- | --- |
| **Battle Cry** | All live dice gain +4 power on their next attack |
| **Bulwark** | All live dice gain Block 4 on their next damaging hit |
| **Aegis** | All live dice gain Ward 1: negate their next damaging hit once |
| **Field Mending** | Heal all live dice to full HP |
| **Staggering Blow** | Each die's next attack adds +2 countdown to every enemy it hits |
| **Leeching Strike** | Each die's next attack heals the attacker 4 HP if it deals damage (once per attack, if it survives) |
| **Backstab** | Each die's next attack gets +5 power if made from outside the target's locked attack path; consumed on the next attack regardless |
| **Fresh Edge** | Full-health live dice gain +5 power on their next attack |
| **Sharpened Pips** | Live dice with power 3+ gain +5 power on their next attack |
| **Rally** | Live dice with power 1–2 gain +5 power on their next attack |

#### Abilities

| Ability | Effect |
| --- | --- |
| **Wind Step** | All live dice gain 1 Stride charge: move up to 3 cells in a straight line through a clear path |
| **Long Reach** | All live dice gain 1 diagonal-attack charge; usable by dice with power 2+ |
| **Piercing Tips** | All live dice gain 1 Pierce-attack charge; usable by dice with power 3+ |

Every endless die already has **Leapfrog** by default and can jump over an adjacent die or the Core into the empty cell beyond (or onto a farther equal die to merge).

#### Field cards

| Field card | Effect |
| --- | --- |
| **Rack Surge** | Advance every empty rack slot by 1 fill step; completed slots roll normally |
| **Loaded Dice** | Immediately fill the first empty rack slot with a 3 |
| **Core Ward** | Core negates its next damaging hit once |
| **Field Repair** | Heal the Core 4 HP; only offered while the Core is damaged |
| **Hazard Purge** | Remove all hazards immediately; only offered while hazards exist |

Catalysts are excluded once owned. Field Repair, Hazard Purge, Rack Surge, Loaded Dice, and Field Mending are filtered when their utility has no valid target. Damage bonuses apply to player-initiated attacks only, not enemy-initiated counterattacks. "Above" means the attacker's row is strictly smaller than the target's; Backstab checks whether the pre-attack cell lies inside the target enemy's locked attack path. Old persistent upgrades were converted into catalysts and one-time tactics (Wind Step, Long Reach, Piercing Tips, Bulwark/Aegis, Backstab, Fresh Edge, Sharpened Pips, Rally, Rack Surge, Loaded Dice, Core Plating, and Field Repair), while Leapfrog became a default endless ability.

### Puzzle & lab fixed tiers

Puzzles and the lab keep the original fixed, cumulative unlocks by die level (see [src/game/upgrades.ts](./src/game/upgrades.ts)):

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
| Grunt | 2 | 3 | 2 | Hunts dice it can kill and survive countering; otherwise heads for the Core | Coral round blob |
| Runner | 1 | 1 | 1 | Core-focused | Blue egg |
| Brute | 3 | 6 | 6 | Slow hunter of dice it can kill and survive countering | Purple square with ears |
| Dasher | 2 | 2 | 2 | Moves up to 2 path cells in one action; stops at blockers, dice, or the Core | Yellow teardrop |
| Striker | 2 | 3 | 2 | Diagonal walker: moves and attacks only diagonally; can bypass adjacent units | Pink diamond |
| Gunner | 3 | 2 | 2 | Fires a line shot at the first die or the Core in its cardinal lane; other enemies do not block the shot | Teal square with barrel |
| Launcher | 3 | 3 | 2 | Launches a straight projectile down its lane; enemies do not block it | Orange round cannon |
| Torch | 2 | 3 | 2 | Leaves a fire hazard in every cell it vacates | Red blob with flame |
| Toxic | 2 | 3 | 2 | Leaves a poison hazard in a radius-1 cloud around its death cell | Green bubbling blob |
| Bomb Dropper | 2 | 3 | 2 | On death leaves a timed bomb that explodes in a radius-2 cross after 3 turns | Orange bomb carrier with a fuse |
| Flame Thrower | 3 | 3 | 2 | Shoots the first die/Core in its lane, then ignites every passable cell along that lane for 2 turns | Red-orange square with a flame nozzle |
| Trident | 2 | 3 | 2 | Attacks the front row: the cell ahead plus the two forward diagonals | Blue circle with a trident mark |
| Cross | 2 | 3 | 2 | Attacks all four orthogonal adjacent cells at once | Violet circle with a cross mark |
| Mother | 3 | 5 | 3 | On death spawns a Runner in each free orthogonal neighbor | Purple blob with baby spots |

- **Hunters:** Grunt and Brute target the nearest die they **strictly beat** — their attack (after the die's armor) is at least the die's HP, and the die's counterattack would not kill them. If no such die exists, they fall back to the Core route. Runners ignore prey.
- **Gunner shots:** A gunner aims along a cardinal lane at the first die or the Core (ignoring other enemies) and deals its attack with no counterattack. If no lane has a target, it moves toward the Core instead. A die standing in the lane blocks the shot from reaching the Core.
- **Launcher projectiles:** A launcher fires a projectile into the next cell in its lane. Projectiles advance one cell per enemy phase, never turn, and are removed on the first die, Core, or wall they touch. A die must block them; the projectile deals its stored damage to that die (armor applies) and dies on contact. Projectiles also block placement.
- **Fire:** A torch leaves fire in the cell it leaves behind. Fire lasts 2 turns and hurts a die that **enters** the cell for 1 damage (armor applies). Hazards never hurt enemies.
- **Poison:** When a Toxic dies, it creates poison cells on the death cell and its four orthogonal neighbors (clipped to the board). Poison lasts 4 turns and hurts dice standing in it for 1 damage at the end of each enemy phase. Poison clouds include the cell a melee die advances into, so killing a Toxic up close can expose that die to the cloud.
- **Hazard cleanup:** Hazards and projectiles remain on the board after they are created, show a small remaining-turns chip, and are cleared when a wave is beaten. You cannot deploy onto a hazard or projectile.
- **Bombs:** A Bomb Dropper's death places a bomb hazard on its death cell. The bomb has a 3-turn fuse, blocks movement and placement, and visually marks its radius-2 orthogonal cross with red diagonal danger stripes. When the fuse runs out, every die and the Core in the cross takes 2 damage (die armor applies); walls stop blast arms, while void does not.
- **Flame Thrower:** Uses the Gunner lane shot to hit the first die or Core, then creates 2-turn fire hazards on every passable cell in the lane (void cells are skipped, walls stop the lane).
- **Trident and Cross:** Multi-target attacks resolve all listed cells simultaneously. Each die hit takes the enemy's attack and returns its level once; the Core can be hit; the attacker stays in place. Trident hits the cell directly ahead plus the two forward diagonals in its chosen cardinal facing; Cross hits all four orthogonal neighbors.
- **Mother:** On death, spawns a Runner in each free orthogonal neighbor (not Core, dice, enemies, terrain, hazards, or projectiles). Newborns start with a full countdown and planned intent, so they do not act immediately.
- **Diagonal walker:** Strikers step only along diagonal edges, one step per action. Diagonal steps bypass adjacent units (units do not block the corners), but terrain cannot be cut across, and diagonal walkers are placed only on edge cells with matching checkerboard parity to the Core so they can reach it.
- **Terrain:** Void tiles block dice/enemy movement, placement, jumps/landings, and Mother spawns, but projectiles, line shots, flame, pierce, and bomb blasts pass over them. Walls additionally block projectiles, line shots, flame ignition, pierce, and bomb blast arms.

**Locked plans:** Each enemy locks its next plan when it spawns and again immediately after it acts: a path (up to two cells for a Dasher), a diagonal target, a shot/launch/flame direction, a trident facing, or a cross attack. Arrows, rays, lanes, and the turn-resolution preview read that stored plan, so moving or merging dice does not reroll it. A committed Striker keeps its locked diagonal target even if the die moves away — it waits rather than re-aiming until it lands that strike; a committed gunner still fires down its locked lane, hitting whatever is first there when it acts. Any space an enemy intends to attack — melee destination, diagonal target, trident front row, cross neighbors, flame lane, or the first die/Core in a gunner or launcher lane — is highlighted with pulsing red danger stripes.

### Endless waves

Waves are deterministic for a run seed. The intro is stretched out so complexity arrives gradually: new enemy types unlock roughly every couple of waves, every third wave is a boss wave with an elite crowned leader, and generated waves from Wave 28 onward are seeded randomized compositions with periodic twists.

| Waves | Arena | Introduction / spike |
| --- | --- | --- |
| 1–4 | 3×5 (tiny) | Grunts only through Wave 3 (Wave 3 is a Boss elite Grunt); Wave 4 introduces Runner. Clearing Wave 4 grows the arena to 5×6 |
| 5–8 | 5×6 (small) | Wave 6 is a Boss elite Brute; Wave 8 introduces Dasher. Clearing Wave 8 grows the arena to 7×8 |
| 9–18 | 7×8 (large) | Wave 9 Boss elite Dasher, Wave 10 Striker, Wave 12 Boss elite Gunner, Wave 14 Launcher, Wave 16 Torch, Wave 18 Boss elite Toxic |
| 19–27 | 7×8 (large) | Wave 19 Bomb Dropper, Wave 21 Boss elite Trident, Wave 22 Flame Thrower, Wave 24 Boss elite Cross, Wave 25 Mother, Wave 27 Boss elite Mother |
| 28+ | 7×8 (large) | Seeded randomized waves, all enemy types, boss every third wave, twists every couple of non-boss waves |

- **Boss waves:** every third wave is a difficulty spike with one elite leader (crowned, extra HP/attack, shown as **👑 Boss** in its tooltip) plus support.
- **Twists:** later even non-boss waves bias the composition toward a signaled flavor: Ranged lanes, Swarm rush, Hazardous ground, or Heavy column.
- **Fairness:** generated waves place unique spawns on edge cells outside the place zone, leave at least two edge cells free, cap simultaneous enemies, keep spawns far enough from the Core for an opening action, and stay within a threat budget. See [src/game/waveDirector.ts](./src/game/waveDirector.ts); tests validate generated waves across many seeds and verify introduction order, boss cadence, and twist cadence.

Existing dice and the Core keep their relative positions through expansion; hazards and projectiles are cleared when a wave ends. During expansion, the old board and tokens zoom out into their new framing, then new outer cells pop in with a slight stagger before the next wave's enemies appear.

### Enemy lab (dev only)

In `npm run dev`, open `http://localhost:5173/?lab=gunner` (or `grunt`, `runner`, `brute`, `dasher`, `striker`, `launcher`, `torch`, `toxic`, `bombDropper`, `flameThrower`, `trident`, `cross`, `mother`) to start on the 7×8 arena with three of that enemy. Clearing the lab counts as a run victory. Lab mode is disabled in production builds.

## Tuning

All numbers are in [src/game/balance.ts](./src/game/balance.ts), [src/game/tactics.ts](./src/game/tactics.ts), and the legacy thresholds in [src/game/upgrades.ts](./src/game/upgrades.ts):

| Knob | Current value |
| --- | --- |
| Rack slots | 3 |
| Rack fill time per slot | 3 completed actions |
| Starting ready dice | 2 (third rack slot starts empty) |
| Die roll values | 1, 2, 3 (Loaded Dice tactic immediately fills the first empty slot with a 3) |
| Core HP | 10 (Core Plating catalyst: +1 max HP and heal 3 per wave clear; Field Repair heals 4) |
| Enemy path cost through a die | 4 (empty cell = 1) |
| Place zone rows | bottom 2 |
| Safe window | on (`COMBAT_TUNING.safeWindow`: return damage only when the enemy is due and its locked attack targets the attacking die) |
| Player initiative bonus | none |
| Pierce length | 3 cells |
| Stride distance | 2 cells legacy / 3 cells temporary Wind Step charge |
| Fire / poison duration | 2 turns / 4 turns |
| Fire / poison damage | 1 each |
| Bomb fuse / damage / radius | 3 turns / 2 damage / 2-cell orthogonal cross |
| Launcher projectile speed | 1 cell per enemy phase |
| Endless tactic offers | 3 per cleared wave, every wave |
| Catalyst tuning | Momentum/Shockwave 4, Vitality 2, High Ground/Plunge 2, Executioner/Bloodied/Death Throes/Counterweight/Shockwave 3–4, Merge Pulse/Opportunist/Keen Edge/Vengeance 3, Soul Harvest 3, Placement Guard Block 2, Core Plating +1 max/3 heal; all triggered attack bonuses are next-attack except Merge Pulse's next-turn bonus |
| Command tuning | Battle Cry 4, Bulwark Block 4, Aegis Ward 1, Staggering Blow +2 countdown, Leeching Strike 4 HP, Backstab/Fresh Edge/Sharpened Pips/Rally 5, Field Mending full heal |
| Ability/Field tuning | Default endless Leapfrog, Wind Step 3-cell stride, Long Reach power 2+, Piercing Tips power 3+, Field Repair 4 HP, Core Ward 1 negated hit |
| Puzzle / lab unlock thresholds | Jump 2, Diagonal 3, Pierce 4, Armor 1 at 6, Stride 8 |

`npm test` includes [src/game/balance.test.ts](./src/game/balance.test.ts), [src/game/waveDirector.test.ts](./src/game/waveDirector.test.ts), [src/game/tactics.test.ts](./src/game/tactics.test.ts), and the deterministic scripted bots in [src/game/simulation.ts](./src/game/simulation.ts). The harness drives seeded endless runs through the real reducer and supports two policies: `active` (merges, intercepts firing lanes, avoids threatened cells, attacks safe targets, places rack dice, and chases enemies) and `bunker` (places and merges only, never attacks or chases). When a wave clears it auto-picks an offered tactic: the active bot scores cards against the current dice/Core/rack state, while the bunker uses a fixed defensive priority list; tactic picks are not counted as turns. Tests assert that active play reliably clears the intro wave sequence across a seed sweep, that a passive bunker falls early, that the active policy can continue into the endless tail, and that generated waves satisfy the fairness invariants.

Re-run the harness after changing constants, waves, enemy stats, rack pacing, tactic tuning, or the offer pool.

## Architecture

- **Stack:** Vite + TypeScript (strict), Canvas 2D for the board, DOM for HUD/controls/modals, Vitest for logic tests. No game engine or framework.
- **Rules core:** a pure reducer `dispatch(state, action) -> { state, events, changed }` in [src/game/rules.ts](./src/game/rules.ts). Player-stage actions are also exposed through `dispatchPlayerAction` so the view can show movement/attacks before resolving the enemy phase. Seeded RNG ([rng.ts](./src/game/rng.ts)) makes rack die rolls, tests, and replays deterministic.
- **Modules:**
  - [types.ts](./src/game/types.ts) — states, actions, enemy/projectile/hazard shapes, plans, and the full event union.
  - [grid.ts](./src/game/grid.ts) — geometry, place-zone cells, Core placement, rays, wall-aware rays, terrain/void/wall helpers, bomb blast shape, trident/cross shapes, Manhattan clouds, expansion transform.
  - [pathing.ts](./src/game/pathing.ts) — weighted Dijkstra for Core routes (orthogonal and diagonal-only), terrain/bomb blocking, multi-goal hunter fields, and locked enemy plan generation (move paths, diagonal strikes, gunner/launcher/flame lanes, trident facings, cross attacks).
  - [merging.ts](./src/game/merging.ts) — row/column swipe-merge validation and nearest-target lookup.
  - [movement.ts](./src/game/movement.ts) — one-step moves, charge-gated temporary jump and stride distance, projectile blocking, and valid move targets.
  - [combat.ts](./src/game/combat.ts) — pure attack previews (temporary next-attack/next-turn power, High Ground and Backstab conditions, Block/Ward and legacy armor, per-target Pierce damage), incoming damage helpers, line targets, and attack-target statuses.
  - [upgrades.ts](./src/game/upgrades.ts) — fixed legacy level tiers retained for puzzles and the lab.
  - [tactics.ts](./src/game/tactics.ts) — temporary tactic card definitions (catalysts, commands, abilities, field cards), deterministic pick-3 offers, buff/charge helpers, catalyst ownership, and selected-die ability resolution.
  - [supply.ts](./src/game/supply.ts) — rack readiness and availability, placement validity, empty place-zone cells.
  - [selectors.ts](./src/game/selectors.ts) — derived UI info, including exact next-enemy-phase plans and previews.
  - [waveDirector.ts](./src/game/waveDirector.ts) — seeded intro/endless wave generation, boss waves, twists, and fairness validation.
  - [waves.ts](./src/game/waves.ts) — dev enemy lab presets.
  - [puzzles.ts](./src/game/puzzles.ts) — fixed puzzle states, custom boards/Core positions, deterministic candidate generation, curated catalog, and the bounded Core-safe solver/validator (die deaths allowed).
  - [history.ts](./src/game/history.ts) — bounded LIFO stack of full-turn `GameState` snapshots for undo (100 turns per run).
  - [simulation.ts](./src/game/simulation.ts) — deterministic bot policies and run metrics for balance checks.
- **View:** [boardRenderer.ts](./src/view/boardRenderer.ts) draws cells, hazards, pulsing red danger highlights on enemy attack targets, projectiles and lanes, dice with hp-dimmed pips / numbered HP bars, enemy attack badges + hp bars, Core, plan arrows/rays, countdown chips, selection outlines, ghosts, short-lived gunner shot beams/impacts, particles, per-target damage floaters, and heal floaters. [buffOverlay.ts](./src/view/buffOverlay.ts) layers inline SVG buff icons with numeric counts over board dice in a pointer-events-none DOM overlay, synchronizing positions from the renderer each frame. [hud.ts](./src/view/hud.ts) owns the DOM HUD, undo button state, banners, updated help, the pick-3 tactic modal, current-catalysts modal, restart confirm for endless runs, and end modal. [rackUi.ts](./src/view/rackUi.ts) owns the three rack slots, fill progress display, and tap/drag interaction. The renderer draws the lifted placement die and hovered-cell highlight. [input.ts](./src/view/input.ts) handles drag/swipe (including diagonal swipes), tap-to-select exact targets, empty-cell placement taps, enemy/die inspection taps, and debug spawn taps. [debugPanel.ts](./src/view/debugPanel.ts) owns the debug spawn menu (enemy picker, selection state, persistent Can't lose toggle, Clear enemies button). [tooltip.ts](./src/view/tooltip.ts) renders the single compact tooltip overlay (enemy stats/gimmick, or the die's temporary buffs/charges or fixed tier unlocks) and dismisses it on outside taps or actions. [sfx.ts](./src/audio/sfx.ts) synthesizes small WebAudio sounds (including shot, launch, block, and hazard cues) with a mute toggle.
- **Events & playback:** reducers return a flat event list (`rackSlotFilled`, `diePlaced`, `diceMerged`, `dieMoved`, `battle`, `pierce`, `enemyShot`, `enemyFlame`, `enemyMultiAttack`, `bombExploded`, `projectileLaunched`, `projectileMoved`, `projectileHit`, `hazardCreated`, `hazardTriggered`, `hazardExpired`, `coreDamaged`, `dieHealed`, `coreHealed`, `tacticChosen`, `arenaExpanded`, `victory`, etc.). The controller locks input briefly while events animate, then unlocks (or shows the end card).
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

- **More endless tactics and relics:** pick-3 offers, catalyst ownership, per-die temporary buffs/charges, undo, HUD/catalyst modal, buff SVG overlay, damage hooks, and simulation auto-pick are in place. Add new `TacticDef` entries in [tactics.ts](./src/game/tactics.ts), their effect hooks in movement/combat/rules, and scoring entries for simulator bots. Persistent stat unlocks are intentionally held back for a future relic/artifact seam.
- **Full-board 2048 swipe:** add a `slide(direction)` action and board-shift resolver alongside `swipeMerge` / `moveDie`; input already produces a direction intent, and collision/wave/render event flow can stay the same.
- **More enemies and hazards:** extend `EnemyKind`, `ENEMY_STATS`, `planEnemyIntent`, and the wave director's intro/unlock pools. Plan previews, execution, and the renderer's per-kind looks localize most additions.
- **Hand-designed puzzles:** replace or supplement the generated puzzle catalog in [puzzles.ts](./src/game/puzzles.ts); every puzzle should continue to pass the Core-safe solver validation test (dice deaths are allowed).
- **More growth / stages:** expansion is already a grid-preset transform triggered by wave data; wave-clear events now gate the pick-3 tactic draft, so reuse that transition for additional stages.

## Credits

UI font: [Fredoka](https://fonts.google.com/specimen/Fredoka) bundled locally via `@fontsource-variable/fredoka` (SIL Open Font License). All art is drawn procedurally on canvas; all sounds are synthesized in the browser.

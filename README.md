# DiceSlide

A friendly, portrait-first dice merging grid defense prototype: **2048-style merging meets lane-free tower defense**.

**Play in the browser:** https://fermentergames.github.io/DiceSlide/

Place dice into the mint zone around your Core, merge equal dice, and dive into the fight. A die's level is its maximum HP and merge tier; in endless every die deals **1 base damage** before buffs and catalysts add power (puzzles, the lab, and Classic keep attack equal to level), enemies have separate attack and HP, and attacking an enemy from outside its locked attack direction keeps your die safe. Survive an endless seeded roguelite run of monsters, gunners, projectiles, fire, and poison — clearing each wave opens a pick-1 temporary tactic draft shown as three cards side by side, new enemy types unlock in a different seeded order each run, every third wave is a boss spike, and later waves add randomized twists. The arena grows before Wave 5 and again before Wave 13. For a pared-down run, switch to **Classic**: no drafts or builds, die level is HP *and* power, and surges arrive on a steady spawn clock. Use the topbar modes menu to switch between Endless and Classic. (Puzzle mode is hidden from the menu while it is deferred.)

Pushes to `main` automatically test, build, and deploy the app to GitHub Pages via [.github/workflows/deploy.yml](./.github/workflows/deploy.yml).

The current run auto-saves in browser storage after each completed turn or choice. Refreshing resumes that run, including an open reward, care-package, or end-of-run screen; restarting, choosing Play again, or switching modes replaces the save, and undo history starts fresh after a reload.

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
| `npm test` | Run the Vitest suite (rules, pathing, balance simulation, and playtest diagnostics) |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run playtest -- ...` | Run headless seeded tactic, enemy, natural-run, and late-build experiments |

### Playtest simulations

The headless playtest harness runs the real reducer with the seeded scripted bots and reports where balance currently stands. It is diagnostic only and does not change gameplay or balance values.

```bash
# Enemy pressure on the standard lab board (three copies of each tested kind)
npm run playtest -- enemies --seeds 16 --actions 600

# Marginal value of each tactic pick at captured reward checkpoints
npm run playtest -- tactics --seeds 12 --reference-actions 500 --continuation-actions 300 --checkpoints 5

# Natural full-draft runs, including 10+ catalyst coverage and per-catalyst usage
npm run playtest -- runs --policy tactician --seeds 12 --actions 1000

# Deterministic 10+ catalyst builds comparing active vs tactician
npm run playtest -- late --seeds 4 --actions 400 --build leapfrog,merge,formation,mixed

# Save reproducible JSON reports for before/after tuning comparisons
npm run playtest -- tactics --seeds 12 --out playtest-tactics-baseline.json
npm run playtest -- enemies --seeds 16 --out playtest-enemies-baseline.json
npm run playtest -- runs --policy tactician --seeds 12 --out playtest-runs-tactician.json
npm run playtest -- late --seeds 4 --out playtest-late-builds.json
```

- **Policies:** `active` is the original combat baseline, `bunker` places and merges only, and `tactician` keeps active survival priorities while scoring legal placements, merges, moves, attacks, and waits against owned catalysts. `tactician` deliberately seeks leapfrog, merge, formation, stride, wait, and positional attack triggers. Draft-pick synergy is intentionally deferred; drafting still uses the existing active picker.
- **Tactics:** a no-draft reference run captures reward snapshots. For each tactic, each seed is evaluated at the first captured reward where `isTacticAvailable` is true. Two branches start from that exact board: skip the pick, or force-pick the tactic through the normal reward transition. `N` is the sampled seed count; `Hit%` is the share with at least one trigger; `Trig/s` is mean observed triggers per sample; `FirstAct` is mean actions to first trigger among triggered samples; `dWaves`/`dCore`/`dActs`/`DiceSaved` are paired treatment-minus-control deltas (positive is better; DiceSaved is control losses minus treatment losses and can be negative when the treatment reaches harder waves in the same action horizon); `Effects total` sums game effect amounts by effect kind across samples and units vary by kind.
- **Enemies:** every `EnemyKind` is run through `createLabState(kind, seed)`, which places three copies on the standard large lab board. Lower `Clear%` and higher `CoreDmg`, `DiceDmg`, `DiceLost`, or enemy lifetime/attack counts indicate more pressure. `Mix P/M/Mv/A/W` is average place/merge/move/attack/wait actions per trial; `Safe/Exp` is average safe versus exposed player attacks.
- **Runs:** normal full drafting through the real reward picker over a configurable action horizon (default 1000). `MaxCats` is the peak owned catalyst count, `10+` marks runs reaching 10+ catalysts, `First10W`/`First10A` are the first wave/action where 10+ was owned, `Act10+` counts actions taken while owning 10+, and `Mix P/M/Mv/A/W` is the per-run action mix. The catalyst usage table aggregates trigger totals and while-owned hit rates (`Hit%` is owned runs with at least one trigger) and effect amounts. JSON includes per-run catalyst lists and trigger breakdowns.
- **Late-build:** deterministic fixtures start from a no-draft reward snapshot, inject a fixed 11-catalyst build (leapfrog/stride, merge/defensive, formation/positioning, or mixed), and skip later rewards so `active` and `tactician` are compared on identical 10+ catalyst states. Setup trigger events are excluded. `TargetTrig` is the mean total trigger count from build catalysts per trial, `Cov%` is the share of catalyst-trial pairs triggered at least once, and `Top triggers` lists the four highest-trigger build catalysts; JSON includes all per-catalyst details.
- **Filters/options:** `--policy active|bunker|tactician`, `--seed-start`, `--actions`, `--reference-actions`, `--checkpoints`, `--category catalyst|tempCatalyst|command|field`, `--tactic id,id`, `--enemy kind,kind`, `--build leapfrog|merge|formation|mixed`, `--sort ...`, `--json`, and `--out <file>`. Run `npm run playtest -- --help` for the full list.
- **Caveats:** results reflect the selected scripted bot policy, not optimal play. Tactic experiments measure value when a legal tactic is available and picked, not offer probability or competition with other picks. Enemy experiments measure raw lab pressure, not spawn-cost-adjusted threat or Classic-specific stat overrides. Late-build fixtures are synthetic diagnostics for 10+ catalyst behavior, not evidence of natural progression or balance; natural-run coverage is reported separately.

The layout is portrait-first for phones: a centered column on desktop, board filling the middle, thumb-sized controls at the bottom. It works in mobile browsers and desktop.

## How to play

- **Dice rack:** Each run starts with two ready dice and one empty slot. Three rack slots fill with dice (levels 1–3) over time. Each completed action advances the empty slot closest to completion one step toward its 3-turn fill (leftmost on ties), so existing progress is preserved. Empty slots show only their fill progress — never the future die value. When a slot is ready, **drag its die onto a highlighted mint cell** to place it at full HP, or tap the slot and then tap a mint cell. The dragged die lifts from the rack and follows the pointer; the hovered cell is highlighted before release. Placing completes your turn and empties that slot, which restarts filling. You cannot place on dice, enemies, hazards, or projectiles.
- **Swipe:** Swipe a die toward an equal die anywhere in the same row or column to **merge** (the destination rises by 1 level and repairs to full HP, so two wounded 2s make a healthy 3, and two 3s make a 4). A **short drag** moves one cell into an empty cell or attacks an adjacent enemy, even when an equal die is further along that row or column; drag **beyond the die's movement reach** in a direction to merge with an equal die that way (or swipe directly into a blocked/equal cell when no move or attack is possible). When several equal dice line up in one direction, dragging to the nearer or farther die chooses which one you merge into; in endless and Classic every die can leapfrog an adjacent die or the Core by default, so you can drag past a nearer equal die to merge with a farther one. Diagonal drags target diagonal strikes, never row/column merges. A Stride move travels in a straight line up to its distance with a free landing cell; only walls block its path, so enemies, dice, the Core, void, bombs, and projectiles can be crossed. Crossing friendly dice or the Core triggers Leapfrog, and every crossed friendly die counts as hopped; crossing enemies normally does not, though **Giant Leap** lets a 2-cell jump hop an enemy and count as a Leapfrog. The free 2-cell default Leapfrog handles hops over a die or the Core; every other multi-cell Stride move spends a pre-existing Stride charge, and Step's newly granted charge cannot pay for the same move. A **Wind Step** charge grants 3-cell Stride; **Core Stride** and **Corner Stride** grant Stride 5 while a die stands next to the Core or in a grid corner, and **Corner Cut** lets corner dice move one cell diagonally. **Long Reach**/**Piercing Tips** supply diagonal/pierce charges; in endless these charges come from drafted commands, while puzzles and the lab keep fixed level tiers. Dice with longer reach (jump, stride, or pierce) let the drag travel farther so you can hover and release on a further target cell. Dragging past an equal-level die all the way to the landing cell beyond selects the jump; a short drag into the equal die still merges.
- **Tap to target:** Tap a die to show every legal target, then tap a highlighted cell. Tap-to-target is needed for diagonal strikes and piercing attacks at range. Merge targets are outlined in sunny yellow, move targets in sky blue, safe attacks in mint, and attacks that will take return damage in coral. Tap the selected die again to deselect it.
- **Inspect:** Tap any enemy or die for a concise tooltip — enemy stats/gimmick, or a die's temporary buffs, Armor/Resist/Deflect, attack buffs, and move/attack charges (fixed unlocks in puzzles and the lab). Only one tooltip stays open at a time. Inline SVG buff icons with numeric counts are also overlaid directly on board dice; a persistent catalyst strip under the wave HUD shows owned catalysts plus active temporary catalysts as rounded icons, followed by used Field card and Command picks as category-tinted square-history stamps; all chips have hover/tap details, and the ✦ button opens the full catalyst list.
- **Attack timing:** A player attack deals your die's base power plus attack buffs (no +1 initiative bonus). In endless the base is 1; Heavy Pips gives level 3+ dice +1 base power, Reinforced Pips gives level 4+ dice +1, Titan Pips gives level 5+ dice +1, Last Stand gives a 1-HP die +2 power, Wounded Pips gives +1 power per 2 missing HP (rounded up), and temporary buffs/catalysts add more. In puzzles, the lab, and Classic the base is the die's level (Classic caps at Lv6). If the target enemy's countdown is 2+, the **safe window** applies and it deals no return damage. If its countdown is 1 (pulsing), it only counterattacks when your die stands inside its locked attack path, diagonal target, or firing lane; attacking from outside that direction lets you sidestep its attack and strike safely. A due enemy that survives still acts in the enemy phase. Enemy-initiated attacks have no safe window. When the counterattack toggle is off, the Thorns upgrade line can appear: Barbed Shell damages direct attackers, Spiked Plating adds damage when the attacked die had Armor, Bramble Burst splashes adjacent enemies, and Barbed Parry grants charges that spend on direct attacks to deal Thorns damage. Buff-scaling catalysts resolve at attack time (Plated Edge reads current total Armor, and Brutality checks for a stunned target), while Battle Focus grants Resist 1 whenever the die holds next-attack power.
- **Stats and damage:** A die's level is its maximum HP (and its attack in puzzles, the lab, and Classic; in endless every die deals 1 base damage before buffs). Classic caps dice at level 6; merging two Lv6 dice leaves one Lv6 die at full HP. Damage dims pips (or shortens the HP bar on level 7+ dice) but never lowers its attack. An enemy's sword badge is its attack; the small bar above the badge is its HP. Wounded enemies still hit at their full attack. Merging a die repairs it to full HP.
- **Clash resolution:** Attack damage is subtracted from the defender's HP, and the defender's attack is subtracted from the attacker's HP in return. A non-lethal hit leaves the attacking die in place with a quick tackle/bump animation. If the enemy dies and the attacking die survives, a melee die advances into the enemy's cell. A piercing die advances to the chosen target cell if that enemy dies and the die survives; otherwise it stays put. Equal dice still merge normally.
- **Turn order:** Your action animates and settles for a beat before the enemy phase resolves and animates. If you move into an enemy's planned destination, your move lands first and the enemy then acts against the updated board.
- **Clock:** Every completed action (merge, move, attack, placement, or wait) increments the turn counter and fills the rack one step. Enemy counters tick down each turn; at 0 the enemy acts. Multi-turn enemies start staggered, so their first moves don't all land together. A Stunned enemy (swirl eyes) skips its action, shows no countdown, intent, or danger preview, and wakes with a fresh countdown and plan after its stun turns expire. Player-applied stuns survive the immediate enemy phase and then count down, so player-applied Stun N skips N+1 enemy phases; Rhino self-stuns keep their normal duration. Mass-stun effects (Head Start, Core Surge, Renewal, Into the Breach, and Tactical Reserve) stun every enemy, stack additively with existing stun turns, and trigger Concussive Shock when owned. Kill Chain instead stuns only enemies 8-adjacent to each killed enemy per player-initiated kill. Recursive Kill Chain/Concussive Shock chains are allowed; every recursive shock kill removes an enemy, so the chain terminates.
- **Undo:** Press **Undo** beside Wait or **Ctrl/Cmd+Z** to rewind the last full turn — your action and the enemy response, including rack progress and RNG. Up to 100 turns are kept per run, and history clears when you restart or switch modes. Undo also cancels a turn that is still resolving, and is available from the end card after a puzzle failure/victory or endless defeat. The tactic pick belongs to the wave-clearing turn: undoing while the pick-3 modal is open or after choosing returns to before that turn and discards the pending or chosen tactic. Debug spawns and toggles are not undo steps.
- **Win / lose:** Endless runs continue until the Core's HP reaches 0. The end card shows waves cleared, turns, Core HP, and biggest die; **Play again** starts a fresh seeded run. (The dev enemy lab still ends in a lab-clear result.)
- **Debug mode:** The topbar bug button toggles a sandbox mode. Clearing all enemies does not advance waves or trigger victory, and a debug panel appears above the controls. **Choose upgrade…** opens the full tactic catalog (catalysts are granted permanently; temporary catalysts activate until the current wave ends; commands affect live dice only; commands and field cards apply immediately) without advancing the wave. The die palette offers levels 1–6: tap a level then tap any free non-wall, non-Core cell, or drag a level chip onto the board. Pick any enemy type and tap a free cell to spawn it, and use **Clear enemies** to wipe the field. The panel's **🛡 Can't lose** toggle is persistent (saved in `localStorage` across reloads and new runs): while on in debug mode, the Core floors at 1 HP instead of being defeated; turn it off to allow defeat. Debug placement and toggles do not advance the turn or the rack, and debug die placement does not trigger placement catalysts.

### Modes and puzzle mode (deferred)

- **Modes menu:** the topbar menu button opens **Modes**, where you can switch between Endless and Classic.
- **Puzzle mode (deferred):** Puzzle mode is intentionally hidden from the modes menu and deferred until much later. The existing puzzle catalog, solver, and UI remain in the repo for a future pass; do not re-expose or change puzzle mode unless explicitly requested.
- **Puzzle mode reference:** each puzzle starts from fixed conditions on a compact 3×3–4×4 board, with the Core placed anywhere on that board. Clear every enemy while keeping the Core untouched; any Core damage fails the puzzle immediately. Dice may be wounded or die — sacrifices are allowed, and clearing with no dice lost earns a **Perfect** note on the result card. Puzzle racks are fixed and do not refill, and there is no wave progression. Puzzles and the lab keep the fixed level-tier unlocks; endless tactic drafts do not appear there. A solved puzzle can be replayed or you can return to the puzzle list.
- **Generated puzzles:** the catalog combines deterministically seeded generation with hand-built mechanic motifs for ten puzzles across easy, medium, and hard tiers. Candidates must be solvable, must not be solvable by waiting, must offer real pressure (most legal first moves lose), must be compact with every row and column in play, and must require every starting die in every winning line — no idle dice. Theme puzzles enforce their mechanic: Merge Lesson requires merging, Sidestep requires moving, Long Merge requires a merge across at least two cells, Leapfrog requires a level-2 die to jump over a level-1 die, Heart Hop requires jumping over the Core, Chain Reaction requires multiple merges (chain to level 4 and pierce two Brutes), and Sacrifice requires losing a die. Medium puzzles narrow the winning openings; hard puzzles require exactly one winning first move and immediately punish waiting. Puzzle enemies always use the base enemy stats (HP, attack, and speed) before Endless major-threat bonuses (only the starting action timer is puzzle-timed). Hand-designed puzzles can replace or extend the catalog later.

### Classic mode

**Classic** is the pared-down survival mode: no tactics, drafts, catalysts, commands, field cards, buffs, bosses, twists, hazards, or terrain. Every decision is on the board.

- **Pips are everything:** a die's level is both its maximum HP and attack power, capped at **Lv6**. Merging two Lv6 dice consumes one and leaves a single Lv6 die at full HP (no Lv7).
- **Fixed unlock ladder (no choices):** all dice Leapfrog; Lv3 unlocks Diagonal strike; Lv4 unlocks Stride 2; Lv5 unlocks Resist 1; Lv6 unlocks Pierce 3.
- **Continuous surges, no waves:** Surge 1 opens with one Grunt and one Runner. A spawn clock starts at 4 turns and ticks at the end of each completed turn; at 0 the next surge spawns on edge cells inside the top third of the board (never the row directly above the deploy zone). The clock tightens to 3 turns from Surge 13. If the board is empty at the end of a turn, the clock fast-forwards to at most 1 turn, so clearing quickly brings the next surge sooner. Live caps are 5 / 8 / 10 enemies on 3×5 / 5×6 / 7×8; the clock waits at 0 while the cap is full. The HUD shows `Surge` with its number and a `⏱` countdown pill.
- **Growing board:** the arena starts at **3×5**, grows to **5×6** before Surge 5, and to **7×8 (max)** before Surge 13. Existing dice, enemies, and the Core shift with the expansion.
- **Simple seven-enemy roster:** Grunt, Runner, Dasher, Striker, Gunner, Launcher, and Brute. Brute uses **5 HP / 4 attack** in Classic (applied through spawn bonuses; Endless and the lab apply the major-threat bonus to an effective 8 HP / 7 attack, while puzzles use the base 6/6). Stat scaling adds +1 HP per 15 cycles and +1 attack per 30 cycles, and group budgets grow slowly to a cap of 4 points / 3 enemies per surge. Unlock schedule: Dasher at cycle 3, Striker at 6, Gunner at 8, Launcher at 10, Brute at 16.
- **Core and scoring:** the Core starts at **15 HP** and never heals. Classic has no victory state; the run ends when the Core reaches 0. The end card shows the surge reached, turns taken, Core HP, and biggest die. Undo rewinds the full state, including the spawn timer, cycle, and arena size.
- **No build UI:** the catalyst strip and ✦ button stay hidden in Classic, and no reward modal appears between surges.

### Endless tactics (pick-3)

Clearing a wave in **endless** opens a pick-1 temporary tactic draft, displayed as three cards side by side on every screen size, including mobile. The modal shows `Wave N Cleared!` / `Pick 1 upgrade`; a `?` button toggles the catalyst-versus-repeatable explainer, and holding **Peek** reveals the board beneath the modal until released. Each card shows its icon, name, small type label, rarity pips, and description, tinted by type (catalyst, temporary catalyst, command, or field) and reusing the board's buff SVG icons for matching tactics and terms like power, Stride, Armor, Resist, and Deflect. The modal's Undo action is intentionally quiet, while the normal footer Undo stays prominent. Projectiles clear when the wave ends; hazards persist across waves. Choosing a tactic is not a turn, and then applies the card, handles arena expansion if needed, and spawns the next wave. Automatic level-based unlocks do **not** apply in endless. Every endless die deals 1 base damage before buffs; Heavy Pips gives level 3+ dice +1 power, Reinforced Pips gives level 4+ dice +1, Titan Pips gives level 5+ dice +1, Last Stand gives a die at 1 HP +2 power, and Wounded Pips gives +1 power per 2 missing HP (rounded up).

Cards mix four families:

- **Catalysts** are unique for the run and are persistent trigger rules.
- **Temporary catalysts** are repeatable wave-scoped rules that affect every current and later-placed die until the wave is cleared.
- **Commands** are repeatable one-time buffs and movement/attack charges applied to **live dice currently on the field** only.
- **Field cards** are repeatable non-dice utility such as rack or Core help.

Endless starts with a cap of **6 live dice on the field**. Rack placement is blocked at the cap until a die is merged, cleared, or lost, or until a Field card raises the limit. **Field Expansion** is a repeatable Common Field card with 3× Common offer weight; each pick raises the cap by 1.

Every tactic has a rarity shown as 1–3 small pips: **Common** (60 weight), **Rare** (30), or **Epic** (10), with a subtle Epic glow. Offers are deterministic and guaranteed to include at least one catalyst and one non-catalyst (temporary catalyst, command, or field) whenever those pools have cards, plus one rarity-weighted wildcard; the three slots are shuffled so the guarantee is not telegraphed. A seeded expansion slot can swap in newer expansion tactics, including temporary catalysts, at a 15% chance. If one family is exhausted (for example, all catalysts are owned), offers fill from the other family. There is no one-Epic-per-offer cap.

Temporary buffs stay on dice until consumed. Most triggered attack bonuses are **next-attack** buffs that persist until that die attacks; Merge Pulse's bonus applies only on the immediately following player turn, then expires. Rampage is a per-die streak on level 1 dice: +1 power for each consecutive attack, reset on any turn that die does not attack, on merge, or on leveling up. Defense resolves in order **Deflect ? Armor ? Resist**: Deflect fully negates the next damaging hit per charge without consuming other defenses; Armor is a depleting pool that absorbs damage one-for-one and keeps its remainder (refreshed formation and Shoulder to Shoulder Armor count toward it); and Resist reduces every incoming hit without depleting. Enemy attacks, projectiles, and hazards all use this order, and the Core has Deflect only. Formation Armor and next-attack power charges refresh at the end of each real enemy phase while the qualifying shape stands and vanish when the shape breaks; they appear in die tooltips and badges alongside other temporary buffs. Stride moves along a straight line up to its distance and spends a pre-existing Stride charge except for the free 2-cell default Leapfrog. Only walls block Stride, the landing cell must be free, and crossing friendly dice or the Core triggers Leapfrog while crossing enemies does not; every crossed friendly die is hopped. Diagonal and Pierce charges are spent only when those attacks are used. Every endless die has **Leapfrog** by default (no charge needed), and a drag can pass a nearer equal die to merge with a farther equal die in the same line. Mass-stun effects (Head Start at wave start, Core Surge per damaging Core hit, Renewal every third heal, Into the Breach once per wave, and Tactical Reserve for the next wave) stun all enemies for 1–2 turns; Kill Chain instead stuns enemies 8-adjacent to each killed enemy for 1 turn per player-initiated kill. Mass-stun turns stack additively, and recursive Kill Chain/Concussive Shock chains terminate because each recursive shock kill removes an enemy. Stacking and merging are uncapped, and newly placed rack dice start with empty buffs. Commands affect only live dice currently on the field; temporary catalysts are the wave-wide exception and also apply to dice placed or created later in the same wave.

A catalyst strip under the wave HUD shows owned permanent catalysts and active temporary catalysts (temporary chips are marked and expire when the wave ends) with hover/tap details, followed by the run's Field card and Command pick history as muted square stamps with category tints; the ✦ button lists active catalysts with rarity pips. die tooltips list current temporary buffs and charges, and the board overlays compact inline SVG buff icons with numeric counts over dice. Always-on base-power catalysts (Heavy Pips, Reinforced Pips, Titan Pips, Last Stand, Wounded Pips, Corner Pocket, Formation, Lone Wolves, Pack Tactics, and Warpath while active) show their contribution as a power badge on the die itself and simply flash their catalyst chip when used, without a board callout or extra beat. Conditional formation Armor/power charges also appear as Armor/next-attack power badges while their shape stands and disappear when it breaks. Other triggered catalysts, temporary catalysts, commands, and tier abilities each get a brief resolution beat with a source icon bubble, effect-colored particles, target/tile highlights, and a matching strip pulse or status caption so causes and effects stay legible. See [src/game/tactics.ts](./src/game/tactics.ts) for definitions and tuning.

#### Rarity tiers

| Rarity | Catalysts | Temporary Catalysts | Commands | Field cards |
| --- | --- | --- | --- | --- |
| **Common** | Leapfrog Momentum, Leapfrog Step, Leapfrog Relay, Leapfrog Attack, High Ground, High Guard, Bloodied Fury, Merge Pulse, Rampage, Placement Guard, Opportunist, Keen Edge, Reinforced Pips, Titan Pips, Recovery Stride, Corner Pocket, Brawler, Concussive Merge, Shoulder to Shoulder, Concussive Shock, Fresh Roll, Mending Edge, Battle Focus | — | Battle Cry, Bulwark, Staggering Blow, Leeching Strike, Backstab, Fresh Edge, Sharpened Pips, Rally, Wind Step, Long Reach, Phalanx | Rack Surge, Loaded Dice, Field Repair, Rack Tune, Field Expansion |
| **Rare** | Leapfrog Shockwave, Leapfrog Vitality, Formation Doctrine, Leapfrog Mastery, Merge Mastery, Reaper's Doctrine, Inspiring Orders, Reinforcements, Six-Shooter, Lone Wolves, Pack Tactics, Scattered Steps, Executioner's Chain, Counterweight, Soul Harvest, Death Throes, Vengeance, Heavy Pips, Last Stand, Wounded Pips, Wave Runner, Core Surge, Core Stride, Corner Stride, Corner Cut, Sidestep Guard, Merge Deflect, Merge Blast, Killer's Stride, Core Sentinel, Toe to Toe, Press Forward, Siege Tower, Shield Wall, Battle Square, Encircle, Ember Trail, Giant Leap, Air Mail, Leapfrog Rhythm, Core Boost, Tempering, Toppling, Centerpiece, Roll Call, Core Cannon, Leapfrog Gambit, Cauterizing Pulse, Renewal, Plated Edge, Slipstream, Brutality, Shatterplate, Thornplate, Double Trouble, War Drums, Razor Plate | Ironhide, Sanguine Rite | Aegis, Field Mending, Field Promotion, Piercing Tips, Hold the Line, Last Push, Clean Slate, Dirty Slate, Air Drop, Wild Merge, Cornered Fury | Core Deflect, Tactical Reserve |
| **Epic** | Core Plating, Head Start, Kill Chain, Intimidating Kill, Into the Breach, Corner Bastion, Corner Might, Linked Pips, Drill Sergeant | Warpath | — | — |

#### Catalysts

| Catalyst | Effect |
| --- | --- |
| **Leapfrog Momentum** | On Leapfrog: jumper gains +2 next-attack power |
| **Leapfrog Shockwave** | On Leapfrog over a friendly die: each hopped die gains +2 next-attack power |
| **Leapfrog Vitality** | On Leapfrog: heal jumper and hopped dice 3 HP; Core Leapfrogs heal only jumper |
| **Leapfrog Step** | On Leapfrog: jumper gains 1 Stride charge |
| **Leapfrog Relay** | On Leapfrog over a friendly die: each hopped die gains 1 Stride charge |
| **High Ground** | Attacks from above: +3 damage per target |
| **High Guard** | On attack from above: gain Armor 1 |
| **Formation** | Friendly die in same row, column, or diagonal cell: +2 power |
| **Formation Doctrine** | Formation catalysts are twice as effective |
| **Leapfrog Mastery** | Leapfrog catalysts are twice as effective |
| **Merge Mastery** | Merge catalysts are twice as effective |
| **Reaper's Doctrine** | Kill and death catalysts are twice as effective |
| **Inspiring Orders** | Commands grant +1 to each combat buff and ability charge they give |
| **Reinforcements** | Wave start: if below the field-dice cap, place a level 1 die on a random free deploy tile |
| **Supply Drop** | Wave start: care package on a random free tile; reach it for a 3-Command pick |
| **Six-Shooter** | Level 6+ dice: after moving, fire a 2-damage shot 4 cells in the move direction; stops at first enemy or wall |
| **Lone Wolves** | 3 or fewer dice on the field: every die gets +1 power |
| **Pack Tactics** | 6 or more dice on the field: every die gets +1 power |
| **Scattered Steps** | 3 or fewer dice on the field: every die can move and attack diagonally |
| **Executioner's Chain** | On kill: killer gains +2 next-attack power |
| **Bloodied Fury** | On damage taken: +2 next-attack power |
| **Merge Pulse** | On merge: merged die gains +3 power on its next-turn attack |
| **Merge Blast** | On merge: deal 3 damage to enemies in the 8 adjacent cells |
| **Rampage** | Level 1 dice: +1 power per consecutive attack; resets on a turn without attacking |
| **Combat Experience** | Level 1 dice: first direct kill promotes to level 2 and heals to full |
| **Counterweight** | When Armor or Deflect prevents damage: +2 next-attack power |
| **Soul Harvest** | On enemy death: dice 8-adjacent to it gain +2 next-attack power |
| **Death Throes** | On friendly die death: dice 8-adjacent to it gain +2 next-attack power |
| **Vengeance** | On friendly die death: other dice gain +2 next-attack power |
| **Placement Guard** | On rack placement: Armor 1 |
| **Opportunist** | Attack from outside the target's path: +2 next-attack power |
| **Keen Edge** | On attack at full HP: +2 next-attack power |
| **Core Plating** | On wave clear: Core max HP +1 and heals 3 HP |
| **Heavy Pips** | Level 3+ dice get +1 power |
| **Reinforced Pips** | Level 4+ dice get +1 power |
| **Titan Pips** | Level 5+ dice get +1 power |
| **Last Stand** | At 1 HP: +2 power on attacks |
| **Wounded Pips** | Missing HP: +1 power per 2 missing HP (rounded up) |
| **Wave Runner** | Wave start: all dice gain 1 Stride charge |
| **Recovery Stride** | On damage taken: gain 1 Stride charge |
| **Head Start** | Wave start: stun all enemies for 1 turn |
| **Kill Chain** | On kill: stun 8-adjacent enemies for 1 turn (Reaper's Doctrine: 2) |
| **Core Surge** | On Core damage: stun all enemies for 2 turns |
| **Core Stride** | Dice adjacent to the Core have Stride 5 |
| **Corner Stride** | Corner spaces give dice Stride 5 while on them; it ends when they leave |
| **Corner Cut** | Corner dice can move 1 cell diagonally |
| **Sidestep Guard** | Attack from outside the target's path: gain Armor 1 |
| **Merge Deflect** | On merge: merged die gains Deflect 1 |
| **Corner Pocket** | Corner dice get +1 power on attacks |
| **Killer's Stride** | On kill: killer gains 1 Stride charge (once per attack) |
| **Intimidating Kill** | On kill: enemies on the 8 adjacent cells gain Stun 2 |
| **Core Sentinel** | Wave start: dice adjacent to the Core gain Armor 1 |
| **Core Retribution** | On Core damage: deal 2 damage to 8-adjacent enemies |
| **Brawler** | Attack from inside the target's path: +2 next-attack power |
| **Toe to Toe** | Attack from inside the target's path: gain Armor 1 |
| **Press Forward** | Attack from inside the target's path: gain 1 Stride charge |
| **Into the Breach** | Attack from inside the target's path: once per wave, stun all enemies for 1 turn |
| **Siege Tower** | While 3+ dice form a vertical tower: at enemy-phase start, deal 2 damage to orthogonally adjacent enemies |
| **Shield Wall** | While 3+ dice form a horizontal wall: members gain Armor 2, refreshed each turn while intact |
| **Battle Square** | While 4 dice fill a 2x2 square: members gain +3 next-attack power, refreshed each turn while intact |
| **Encircle** | Enemy surrounded on all 4 sides: takes 4 damage each enemy phase, or immediately if it enters a surround during the enemy phase |
| **Corner Bastion** | Once per wave, the first time all 4 corners hold a die: every die gains Armor 3. Persists, capped at 10 total from Corner Bastion |
| **Corner Might** | While all 4 corners hold a die: every die gains +4 next-attack power, refreshed each turn |
| **Leapfrog Quake** | On Leapfrog: deal 2 damage in the landing row (sideways) or column (vertical), both ways from the landing cell; walls block |
| **Merge Fault** | On merge: deal 2 damage along the merge row or column; walls block |
| **Stride-By** | On a Stride move: deal 3 damage to each enemy crossed |
| **Chain Reaction** | Enemy with max HP 3+ dies: deal 2 damage to 8-adjacent enemies; can chain |
| **Patient Edge** | On wait: one random bottom-row die gains +2 next-attack power |
| **Sky Dive** | On wait: one random top-row die gains 1 Stride charge (Stride 3) |
| **Rack Salvage** | On friendly die death: advance the rack by 3 fill steps |
| **Ember Trail** | Level 2+ dice leave 1-damage fire for 2 turns on spaces they leave or cross (not landing); hurts enemies, not dice |
| **Giant Leap** | Dice can Leapfrog over enemies |
| **Air Mail** | Once per wave, first Leapfrog: drop a care package on the origin tile |
| **Leapfrog Rhythm** | Every 3rd Leapfrog: a random live die gains 1 Stride charge (Stride 3) |
| **Core Boost** | Once per wave, first Core Leapfrog: jumper +1 level and HP set to new level |
| **Leapfrog Gambit** | On Leapfrog: jumper's level becomes random 1-6 and HP is set to the new level |
| **Leapfrog Attack** | Leap over an adjacent die or the Core to attack an enemy 2 cells away: +1 power; a kill takes its space, otherwise the die returns |
| **Concussive Merge** | On merge: stun enemies in the 4 cardinal cells for 1 turn |
| **Tempering** | Every 3rd merge: a random live die gains Armor 2 |
| **Linked Pips** | Level 3+ dice in a row or column with no wall between form a beam: enemies between take 1 damage on entry or each enemy phase |
| **Toppling** | Direct attacks splash half of damage dealt (min 1) to 8-adjacent enemies; no chaining |
| **Shoulder to Shoulder** | While 4-adjacent to another die: Armor 1, refreshed each enemy phase |
| **Centerpiece** | Grid center: each player turn, a die there gains stacking +1 next-attack power and +1 Armor; clears on leaving |
| **Concussive Shock** | Player-caused stuns also deal 1 damage (re-stuns and teleporter stuns count; Rhino self-stuns do not) |
| **Roll Call** | When no dice remain: place a level 1 die on a free deploy tile |
| **Core Cannon** | On Wait: the Core fires up its column for 2 damage to the first enemy; walls stop it |
| **Fresh Roll** | Rack slot filled: a random live die gains +1 next-attack power |
| **Drill Sergeant** | Commands granting next-attack power, Armor, or Stride charges give +ceil(die level / 2) per affected die |
| **Mending Edge** | On healing a die: each healed die gains +1 next-attack power |
| **Cauterizing Pulse** | On healing a die: deal 1 damage to each enemy 8-adjacent to a healed die (once per heal) |
| **Renewal** | Every 3rd heal: stun all enemies for 1 turn |
| **Plated Edge** | Attacks gain +1 power for every 2 Armor on the die (rounded down); counts formation Armor |
| **Slipstream** | When a Stride charge is spent: gain +2 next-attack power |
| **Brutality** | Attacks against stunned enemies gain +2 power |
| **Battle Focus** | While the die has next-attack power, it has Resist 1 |
| **Shatterplate** | When a die's Armor drops to 0 from a hit: gain +3 next-attack power |
| **Thornplate** | When Armor absorbs a hit: deal 1 damage to each enemy 8-adjacent to the die |
| **Double Trouble** | Merges also trigger Leapfrog catalysts and Leapfrogs also trigger Merge catalysts; each advances both counters |
| **War Drums** | After any player-caused enemy death: dice within 2 tiles of the killed enemy gain +2 power on the next turn |
| **Razor Plate** | Whenever a die gains Armor: deal 1 damage to each enemy 8-adjacent to that die |

Formation catalysts are conditional on the current board: their Armor and next-attack power charges are granted as soon as a qualifying shape completes, refresh at the end of each real enemy phase while the shape survives, and lose unused formation Armor and charges immediately when the shape breaks. Siege Tower and Encircle are automatic once-per-turn effects rather than per-die charges; all four tower-adjacent sides use cardinal adjacency, and Encircle requires all four in-bounds neighbor cells to hold player dice. Corner Might is a refreshed formation charge whose corner check uses the current arena size, including after expansion. Corner Bastion is different: it triggers only once per wave, the first time all 4 corners hold dice, and grants persistent Armor to every die (capped at 10 total from Corner Bastion; breaking the corners does not remove it; a new wave re-arms it).

#### Temporary catalysts

Temporary catalysts are repeatable wave-scoped rules. They apply to every current and later-placed die for the rest of the wave and expire when the wave is cleared. They enter the draft through the seeded expansion slot and are marked on the catalyst strip with an expiry indicator.

| Temporary catalyst | Rarity | Effect |
| --- | --- | --- |
| **Warpath** | Epic | All dice gain +2 power on every attack until the wave ends |
| **Ironhide** | Rare | All dice gain Resist 1 until the wave ends |
| **Sanguine Rite** | Rare | On attack: the attacker heals 2 HP if damage is dealt, until the wave ends |

#### Commands

Commands only affect **live dice currently on the field**; dice placed or created later do not receive their buffs.

| Command | Effect |
| --- | --- |
| **Battle Cry** | All live dice gain +2 power on their next attack |
| **Bulwark** | All live dice gain Armor 3 |
| **Aegis** | All live dice gain Deflect 1 |
| **Field Mending** | Heal all live dice to full |
| **Staggering Blow** | Each live die's next attack applies Stun 2 to enemies hit |
| **Leeching Strike** | All live dice heal 4 HP on their next attack |
| **Backstab** | Each live die's next attack only: +2 power from outside the target's path |
| **Fresh Edge** | Full-HP live dice gain +2 power on their next attack |
| **Sharpened Pips** | Level 3+ live dice gain +2 power on their next attack |
| **Rally** | Level 1–2 live dice gain +2 power on their next attack |
| **Field Promotion** | Live dice below level 3 gain 1 level and heal to full |
| **Wind Step** | All live dice gain 1 Stride charge: move up to 3 cells in a line; only walls block |
| **Long Reach** | All live dice gain 1 diagonal-attack charge; usable at level 2+ |
| **Piercing Tips** | All live dice gain 1 Pierce charge; usable at level 3+ |
| **Hold the Line** | Live dice adjacent to the Core gain Armor 2 and Deflect 1 |
| **Last Push** | Live dice at 1 HP: +5 power on their next attack and Armor 1 |
| **Clean Slate** | Destroy all live dice; every rack slot becomes a level 4 die |
| **Dirty Slate** | Clear all ready rack dice; all lowest-level live dice gain +1 next-attack power per cleared die |
| **Air Drop** | Drop a care package on a random free tile; a die that reaches it opens a 3-Command pick |
| **Wild Merge** | The lowest-level live die gains one Wild Merge: its next merge can combine any two levels and raises the higher level by 1 |
| **Cornered Fury** | Only offered while 3 or fewer dice are on the field; all live dice gain +1 power on their next attack and Deflect 1 |
| **Phalanx** | Only offered while 6 or more dice are on the field; all live dice gain Armor 1 |

Family mastery catalysts double every numeric effect of their family while leaving conditions and thresholds unchanged: Formation Doctrine covers Formation, Siege Tower, Shield Wall, Battle Square, Encircle, Corner Bastion, Corner Might, Linked Pips, and Shoulder to Shoulder; Leapfrog Mastery covers Momentum, Shockwave, Vitality, Step, Relay, Quake, Rhythm, and Attack; Merge Mastery covers Pulse, Blast, Fault, Deflect, Tempering, and Concussive Merge; Reaper's Doctrine covers Executioner's Chain, Soul Harvest, Death Throes, Vengeance, Killer's Stride, Intimidating Kill, Chain Reaction, and Kill Chain. **Double Trouble** makes merges and leapfrogs interchangeable: either event then runs all owned leapfrog and merge catalysts and advances both run counters. Leapfrog Gambit, Double Trouble, War Drums, Razor Plate, and the healing catalysts (Mending Edge, Cauterizing Pulse, and Renewal) are outside the mastery families. The buff-scaling catalysts (Plated Edge, Slipstream, Brutality, Battle Focus, Shatterplate, and Thornplate) are also outside the mastery families. Scattered Steps supplies diagonal movement and diagonal strikes without spending stored diagonal charges while active. Six-Shooter resolves its projectile immediately after any legal move, including diagonal, leapfrog, and Stride moves; it passes friendly dice and does not consume attack buffs or provoke return damage. Inspiring Orders also boosts Commands offered by care packages, and applies only to dice that actually receive the Command's buff.

Commands target only dice currently on the field; temporary catalysts are the explicit wave-wide exception.

Every endless die already has **Leapfrog** by default and can jump over an adjacent die or the Core into the empty cell beyond (or onto a farther equal die to merge).

#### Field cards

| Field card | Effect |
| --- | --- |
| **Rack Surge** | Fill all empty rack slots |
| **Loaded Dice** | Fill the first empty rack slot with a 4 |
| **Core Deflect** | The Core gains Deflect 1 |
| **Field Repair** | Heal the Core 4 HP |
| **Tactical Reserve** | Next wave starts with all enemies stunned for 1 turn |
| **Rack Tune** | Upgrade the first ready rack die below 3 to 3 |
| **Field Expansion** | Raise the max live dice on the field by 1 (repeatable; starts at 6, offered until the current deploy zone's cell count is reached) |

Catalysts are excluded once owned. Routine catalyst power bonuses stay at +2 or less per trigger unless a family mastery doubles them; harder setup payoffs can exceed that (High Ground +3 damage, Merge Blast 3 splash damage, Corner Might +4 power), alongside Merge Pulse's next-turn +3 and Rampage's level 1 consecutive-attack growth. Multiple catalysts can still stack with each other. Field Repair, Rack Surge, Loaded Dice, Rack Tune, and Field Mending are filtered when their utility has no valid target; Field Expansion is filtered once the cap reaches the current deploy zone's cell count. Most damage bonuses apply to player-initiated attacks only, not enemy-initiated counterattacks; Heavy Pips, Reinforced Pips, Titan Pips, Last Stand, Wounded Pips, Corner Pocket, Lone Wolves, and Pack Tactics modify the die's base power. "Above" means the attacker's row is strictly smaller than the target's; Backstab and Sidestep Guard check whether the pre-attack cell lies outside the target enemy's locked attack path, while Brawler, Toe to Toe, Press Forward, and Into the Breach reward attacking inside it. Positional Stride/Cut/Pocket catalysts are evaluated dynamically from the die's current position and end when it leaves that spot. Formation catalysts are derived from live board geometry: Siege Tower pulses adjacent damage each enemy phase, Encircle crushes surrounded enemies, Shield Wall/Battle Square/Corner Might grant refreshed Armor or next-attack power charges that are stripped as soon as the qualifying shape breaks, and Corner Bastion grants a persistent once-per-wave Armor bonus the first time all 4 corners hold a die. Old persistent upgrades were converted into catalysts and one-time tactics (Wind Step, Long Reach, Piercing Tips, Bulwark/Aegis, Backstab, Fresh Edge, Sharpened Pips, Rally, Rack Surge, Loaded Dice, Core Plating, and Field Repair), while Leapfrog became a default endless ability.

### Puzzle & lab fixed tiers

Puzzles and the lab keep the original fixed, cumulative unlocks by die level (see [src/game/upgrades.ts](./src/game/upgrades.ts)):

| Level | Unlock | Effect |
| --- | --- | --- |
| 2+ | Jump | Move two cells in a straight line over an adjacent die or the Core into the empty landing cell. |
| 3+ | Diagonal strike | Attack enemies on diagonal neighbors (swipe diagonally or tap-to-target). |
| 4+ | Pierce | Cardinal attacks hit every enemy in the next 3 cells of that line; the die advances to the chosen target if that enemy dies. |
| 6+ | Resist 1 | Each incoming hit (counterattack, shot, projectile, fire, poison) is reduced by 1, minimum 0. |
| 8+ | Stride | Move two cells in a straight line; only walls block, the landing cell must be free, and enemies can be crossed. |

### Enemies and hazards

| Enemy | Speed (turns between actions) | HP | Attack | Behavior | Look |
| --- | --- | --- | --- | --- | --- |
| Grunt | 2 | 3 | 2 | Attacks nearby dice closer than the Core (within 2 path steps); otherwise hunts dice it can kill and survive countering, then heads for the Core | Coral round blob |
| Runner | 1 | 1 | 1 | Attacks any die within 2 path steps when it is closer than the Core; otherwise Core-focused | Blue egg |
| Brute | 3 | 6 | 6 | Slow hunter of nearby dice closer than the Core and dice it can kill and survive countering | Purple square with ears |
| Dasher | 2 | 2 | 2 | Moves up to 2 path cells in one action; stops at blockers, dice, or the Core | Yellow teardrop |
| Striker | 2 | 3 | 2 | Diagonal walker: moves and attacks only diagonally; can bypass adjacent units | Pink diamond |
| Gunner | 3 | 2 | 2 | Fires a line shot at the first die or the Core in its cardinal lane; other enemies do not block the shot | Teal square with barrel |
| Launcher | 3 | 3 | 2 | Launches a straight projectile down its lane; enemies do not block it | Orange round cannon |
| Torch | 2 | 3 | 2 | Leaves a fire hazard in every cell it vacates | Red blob with flame |
| Toxic | 2 | 3 | 2 | Leaves a poison hazard in a radius-1 cloud around its death cell and a poison trail on cells it vacates | Green bubbling blob |
| Bomb Dropper | 2 | 3 | 2 | On death leaves a timed bomb that explodes in a radius-2 cross after 3 turns | Orange bomb carrier with a fuse |
| Flame Thrower | 3 | 3 | 2 | Shoots the first die/Core in its lane, then ignites every passable cell along that lane for 2 turns | Red-orange square with a flame nozzle |
| Trident | 2 | 3 | 2 | Attacks the front row: the cell ahead plus the two forward diagonals | Blue circle with a trident mark |
| Cross | 2 | 3 | 2 | Attacks all four orthogonal adjacent cells at once | Violet circle with a cross mark |
| Mother | 3 | 5 | 3 | On death spawns a Runner in each free orthogonal neighbor | Purple blob with baby spots |
| Teleporter | 2 | 3 | 2 | When hit by a player attack for damage and it survives, teleports to a random free cell in the top two rows (rows 0–1) | Sky-blue ringed orb |
| Rhino | 2 | 5 | 3 | Moves 1 cell straight per action in its heading; hitting a wall/edge makes it rest 1–2 turns, then turn to a new heading | Tan horned beast |

- **Endless and lab major-threat bonus:** Endless waves and the lab apply an extra bonus on top of the base table: Brute +2 HP / +1 attack (8 HP, 7 attack), Gunner +1 HP (3 HP, 2 attack), Launcher +1 HP (4 HP, 2 attack), Flame Thrower +1 HP (4 HP, 2 attack), Mother +2 HP / +1 attack (7 HP, 4 attack), and Rhino +1 HP / +1 attack (6 HP, 4 attack). Classic and puzzles use the base table.
- **Walker aggression:** Grunt, Brute, Runner, Crawler, Dasher, Torch, Toxic, Bomb Dropper, Mother, and Teleporter pursue and attack any die within 2 path steps (using their own movement mode), regardless of whether they can kill it or survive its counterattack, when that die is strictly closer than the Core. If the Core is the same path distance or closer, the enemy goes for the Core instead. A closer nearby die takes priority over a hunter's distant prey. Special attackers (Striker, Gunner, Launcher, Flame Thrower, Trident, Cross) and Rhino keep their own targeting rules.
- **Hunters:** When no die is within 2 path steps, Grunt and Brute target the nearest die they **strictly beat** — their attack (after the die's Resist) is at least the die's HP, and the die's counterattack would not kill them. If no such die exists, they fall back to the Core route. Runners otherwise head for the Core. In Classic, Brute is rebalanced to 5 HP / 4 attack through its spawn definition only; Endless and the lab add the major-threat bonus above, and puzzles keep 6/6.
- **Gunner shots:** A gunner aims along a cardinal lane at the first die or the Core (ignoring other enemies) and deals its attack with no counterattack. If no lane has a target, it moves toward the Core instead. A die standing in the lane blocks the shot from reaching the Core.
- **Launcher projectiles:** A launcher fires a projectile into the next cell in its lane. Projectiles advance one cell per enemy phase, never turn, and are removed on the first die, Core, or wall they touch. A die must block them; the projectile deals its stored damage to that die (Resist applies) and dies on contact. Projectiles also block placement.
- **Fire:** A torch leaves fire in the cell it leaves behind. Fire lasts 2 turns and hurts a die that **enters** the cell for 1 damage (Resist applies). Hazards never hurt enemies.
- **Poison:** When a Toxic dies, it creates poison cells on the death cell and its four orthogonal neighbors (clipped to the board); a moving Toxic also leaves poison on each cell it vacates. Poison lasts 4 turns (clouds and trail alike) and hurts dice standing in it for 1 damage at the end of each enemy phase. Poison clouds include the cell a melee die advances into, so killing a Toxic up close can expose that die to the cloud. Hazards persist across waves.
- **Hazard cleanup:** Hazards and projectiles remain on the board after they are created, show a small remaining-turns chip, and are cleared when a wave is beaten. You cannot deploy onto a hazard or projectile.
- **Bombs:** A Bomb Dropper's death places a bomb hazard on its death cell. The bomb has a 3-turn fuse, blocks movement and placement, and visually marks its radius-2 orthogonal cross with red diagonal danger stripes. When the fuse runs out, every die and the Core in the cross takes 2 damage (die Resist applies); walls stop blast arms, while void does not.
- **Flame Thrower:** Uses the Gunner lane shot to hit the first die or Core, then creates 2-turn fire hazards on every passable cell in the lane (void cells are skipped, walls stop the lane).
- **Trident and Cross:** Multi-target attacks resolve all listed cells simultaneously. Each die hit takes the enemy's attack and returns its base power once (1 in endless before buffs/power catalysts, or its level in puzzles, the lab, and Classic); the Core can be hit; the attacker stays in place. Trident hits the cell directly ahead plus the two forward diagonals in its chosen cardinal facing; Cross hits all four orthogonal neighbors.
- **Mother:** On death, spawns a Runner in each free orthogonal neighbor (not Core, dice, enemies, terrain, hazards, or projectiles). Newborns start with a full countdown and planned intent, so they do not act immediately.
- **Teleporter:** A player-initiated attack that deals damage and leaves a Teleporter alive immediately teleports it to a random free cell in the top two rows (rows 0–1), avoiding dice, the Core, enemies, terrain, hazards, and projectiles. It then replans its intent from the new spot; if no upper cell is free it stays put.
- **Rhino:** Each action it moves one cell straight along its cardinal heading. A die or the Core directly ahead is attacked normally; a wall, edge, terrain, bomb, or other blocker stops it, rests it for 1–2 turns, and then gives it a new heading. It never overlaps units.
- **Spawn safety:** New wave enemies, Mother spawns, and Teleporter landings never overlap player dice or other blockers. Wave and surge spawns enter on edge cells inside the top third of the board and never on the row directly above the deploy zone; if a wave spawn's desired cell is occupied by a player die, the game tries free cells above it first, then beside it, and only below when that die is on the top row, keeping the spawn in the top third. When the whole top third is blocked, the spawn spills into the next free row below (never the row above the deploy zone); diagonal-walker checkerboard parity is preserved.
- **Diagonal walker:** Strikers step only along diagonal edges, one step per action. Diagonal steps bypass adjacent units (units do not block the corners), but terrain cannot be cut across, and diagonal walkers are placed only on edge cells with matching checkerboard parity to the Core so they can reach it.
- **Terrain:** Void tiles block dice/enemy movement, placement, jumps/landings, and Mother spawns, but projectiles, line shots, flame, pierce, and bomb blasts pass over them. Walls additionally block projectiles, line shots, flame ignition, pierce, and bomb blast arms.

**Locked plans:** Each enemy locks its next plan when it spawns and again immediately after it acts: a path (up to two cells for a Dasher), a diagonal target, a shot/launch/flame direction, a trident facing, or a cross attack. Arrows, rays, lanes, and the turn-resolution preview read that stored plan, so moving or merging dice does not reroll it. A committed Striker keeps its locked diagonal target even if the die moves away — it waits rather than re-aiming until it lands that strike; a committed gunner still fires down its locked lane, hitting whatever is first there when it acts. A mover whose next cell is held by an ally waits at countdown 1 and retries, but if a loop of enemies all wait on one another the blocked mover replans a path around its allies so the pack cannot deadlock. Any space an enemy intends to attack — melee destination, diagonal target, trident front row, cross neighbors, flame lane, or the first die/Core in a gunner or launcher lane — is highlighted with pulsing red danger stripes.

### Endless waves

Waves are deterministic for a run seed. The first three waves are a fixed gentle opening; Waves 4–23 use a seeded intro plan where the debut calendar and enemy order vary per run, with 8–11 of the 16 enemy kinds typically appearing by Wave 23 (some kinds are intentionally held back for the generated tail). Every third wave is a boss wave with an elite leader drawn per seed from a tier-appropriate pool. Generated waves from Wave 24 onward are seeded randomized compositions with periodic twists.

| Waves | Arena | Introduction / spike |
| --- | --- | --- |
| 1–3 | 3×5 (tiny) | Fixed opening: Wave 1 opens with 1 Grunt and 1 Runner; Wave 2 is 3 Grunts; Wave 3 is a Boss elite Grunt |
| 4 | 3×5 (tiny) | Seeded intro begins; one new kind may debut. Clearing Wave 4 grows the arena to 5×6 |
| 5–12 | 5×6 (small) | Randomized intro compositions with weighted debuts; bosses on Waves 6, 9, and 12. Clearing the Wave 12 boss grows the arena to 7×8 |
| 13–23 | 7×8 (large) | Randomized intro continues; bosses on Waves 15, 18, and 21; kinds not yet introduced stay held back for the generated tail |
| 24+ | 7×8 (large) | Seeded randomized waves using all enemy types, boss every third wave, twists every couple of non-boss waves |

- **Boss waves:** every third wave is a focused difficulty spike with one elite leader (crowned, extra HP/attack, shown as **👑 Boss** in its tooltip). Intro boss leaders are drawn per seed from tier-appropriate pools (early leaders from Grunt, Dasher, Striker, and light kinds; later pools widen to Brutes, gunners, hazards, Tridents/Crosses, Mothers, and Rhinos). Intro elite bonuses rise by wave: Wave 6 +2 HP / +1 attack, Wave 9 +3 / +1, Wave 12 +3 / +2, Waves 15, 18, and 21 +4 / +2; support is capped at 0–1 fodder early and 1–2 later. Endless boss waves keep randomized support, start at +2 HP / +1 attack above their base kind, and scale +2 HP per 6-wave tier and +1 attack per two tiers, capped at +16 HP / +5 attack.
- **Twists:** later even non-boss waves bias the composition toward a signaled flavor: Ranged lanes, Swarm rush, Hazardous ground, or Heavy column.
- **Fairness:** generated waves place unique spawns on edge cells inside the top third of the board (never the row directly above the deploy zone) and outside the place zone, leave at least two top-third edge cells free, cap simultaneous enemies, keep spawns far enough from the Core for an opening action, and stay within a threat budget. At runtime a spawn that would overlap a player die relocates above it first, then beside it, and only below when that die is on the top row, staying in the top third; if the top third is full it spills into the next free row below but never the deploy-adjacent row. See [src/game/waveDirector.ts](./src/game/waveDirector.ts); tests validate generated waves across many seeds and verify seeded intro debut variation, boss cadence and spikes, twist cadence, arena growth, and spawn relocation.

Existing dice and the Core keep their relative positions through expansion; hazards and projectiles are cleared when a wave ends. During expansion, the old board and tokens zoom out into their new framing, then new outer cells pop in with a slight stagger before the next wave's enemies appear.

### Enemy lab (dev only)

In `npm run dev`, open `http://localhost:5173/?lab=gunner` (or `grunt`, `runner`, `brute`, `dasher`, `striker`, `launcher`, `torch`, `toxic`, `bombDropper`, `flameThrower`, `trident`, `cross`, `mother`, `teleporter`, `rhino`) to start on the 7×8 arena with three of that enemy. Clearing the lab counts as a run victory. Lab enemies use the Endless major-threat bonuses above; lab mode is disabled in production builds.

## Tuning

All numbers are in [src/game/balance.ts](./src/game/balance.ts), [src/game/tactics.ts](./src/game/tactics.ts), and the legacy thresholds in [src/game/upgrades.ts](./src/game/upgrades.ts):

| Knob | Current value |
| --- | --- |
| Rack slots | 3 |
| Rack fill time per slot | 3 completed actions |
| Starting ready dice | 2 (third rack slot starts empty) |
| Die roll values | 1, 2, 3 (Loaded Dice tactic immediately fills the first empty slot with a 4) |
| Endless die base damage | 1 (Heavy Pips: level 3+ dice +1 power; Reinforced Pips: level 4+ dice +1 power; Titan Pips: level 5+ dice +1 power; Last Stand: 1 HP die +2 power; Wounded Pips: +1 power per 2 missing HP (rounded up); puzzles/lab use `die.level`, and Classic uses `die.level` capped at 6) |
| Core HP | 10 in Endless, puzzles, and the lab (Core Plating catalyst: +1 max HP and heal 3 per wave clear; Field Repair heals 4); 15 in Classic with no healing |
| Enemy path cost through a die | 4 (empty cell = 1) |
| Place zone rows | bottom 2 |
| Safe window | on (`COMBAT_TUNING.safeWindow`: return damage only when the enemy is due and its locked attack targets the attacking die) |
| Player initiative bonus | none |
| Pierce length | 3 cells |
| Stride distance | 2 legacy / 3 temporary Wind Step / 5 positional Core or Corner Stride; only walls block, landing must be free |
| Fire / poison duration | 2 turns / 4 turns |
| Fire / poison damage | 1 each |
| Bomb fuse / damage / radius | 3 turns / 2 damage / 2-cell orthogonal cross |
| Launcher projectile speed | 1 cell per enemy phase |
| Endless tactic offers | 3 cards side by side per cleared wave, every wave |
| **Catalyst tuning** | Momentum/Shockwave 2, Vitality 3, Step/Relay/Wave Runner/Recovery Stride 1 charge, Head Start 1 stun turn, Kill Chain 1 stun turn, Core Surge 2 stun turns, Heavy Pips level 3+ +1, Reinforced Pips level 4+ +1, Titan Pips level 5+ +1, Last Stand 1 HP +2, Wounded Pips +1 per 2 missing HP (rounded up), High Ground +3 damage / High Guard Armor 1, family mastery ×2, Inspiring Orders +1 command buff, Reinforcements level 1 at wave start, Six-Shooter level 6+ 2 damage / 4 cells, Lone Wolves/Pack Tactics +1 power at ≤3/≥6 dice, Scattered Steps diagonal at ≤3 dice, Executioner/Bloodied/Death Throes/Counterweight/Opportunist/Keen Edge/Vengeance/Soul Harvest 2, Merge Pulse 3 (next-turn only), Rampage level 1 +1 per consecutive attack (resets on a turn without attacking), Merge Blast 3 splash damage, Merge Fault 2 line damage, Leapfrog Quake 2 line damage, Stride-By 3 per crossed enemy, Chain Reaction 2 blast damage, Patient Edge +2 power, Rack Salvage 3 rack steps, Shield Wall Armor 2, Battle Square +3 power, Siege Tower 2 pulse damage, Encircle 4 damage, Corner Bastion Armor 3 once per wave (cap 10), Corner Might +4 power, Placement Guard Armor 1, Core Plating +1 max/3 heal, Double Trouble makes merges and leapfrogs count as each other and advance both counters, Leapfrog Gambit random level 1-6 with HP set to that level, Leapfrog Attack +1 power (kill takes the enemy's space, otherwise the die returns), Mending Edge +1 power per healed die, Cauterizing Pulse 1 damage to 8-adjacent enemies once per heal source, Renewal every 3rd heal stun all enemies 1 turn, Plated Edge +1 power per 2 total Armor (floor), War Drums +2 next-turn power to dice within 2 tiles of a killed enemy, Razor Plate 1 damage to 8-adjacent enemies whenever a die gains Armor, Slipstream +2 power per Stride charge spent, Brutality +2 power vs stunned enemies, Battle Focus Resist 1 while holding next-attack power, Shatterplate +3 power when Armor drops to 0 from a hit, Thornplate 1 damage to 8-adjacent enemies when Armor absorbs a hit, Barbed Shell 1 Thorns damage to a direct attacker, Spiked Plating 2 Thorns damage if the attacked die had Armor, Bramble Burst 1 Thorns damage to the attacker plus 1 to 8-adjacent enemies; all triggered attack bonuses are next-attack except Merge Pulse's and War Drums' next-turn bonuses |
| Command tuning | Power commands scale by rarity: Common +2 (Battle Cry, Backstab, Fresh Edge, Sharpened Pips, Rally), Rare +5 (Last Push); Bulwark Armor 3, Aegis Deflect 1, Staggering Blow applies Stun 2, Leeching Strike 4 HP, Field Mending full heal, Clean Slate destroys all live dice and fills every rack slot with a level 4 die; Dirty Slate clears ready rack dice and gives all lowest-level live dice +1 next-attack power per cleared die. Cornered Fury (≤3 dice) grants all live dice +1 next-attack power and Deflect 1; Phalanx (≥6 dice) grants all live dice Armor 1; Barbed Parry grants all live dice Parry 2 (each direct enemy attack spends 1 charge to deal 1 Thorns damage, offered only while counterattack is off); Inspiring Orders adds +1 to each combat buff and ability charge they grant. Commands affect live dice currently on the field only. |
| Temporary catalyst tuning | Warpath (+2 power on every attack), Ironhide (Resist 1 until wave clear), Sanguine Rite (heal 2 HP on every damaging attack). Repeatable; affects all current and later dice; expires on wave clear. |
| Command/Field tuning | Default endless Leapfrog, Field Promotion cap level 3, Wind Step 3-cell stride, Long Reach power 2+, Piercing Tips power 3+, Field Repair 4 HP, Core Deflect 1 negated hit, Corner Cut one-cell diagonal move, Endless starts with 6 max live dice and Field Expansion adds 1 per pick (3× Common offer weight) |
| Mass-stun tuning | Player-applied Stun N skips N+1 enemy phases (Rhino self-stuns keep their normal duration). Head Start stuns all enemies 1 turn at wave start, Kill Chain stuns enemies 8-adjacent to each killed enemy 1 turn per player-initiated kill (Reaper's Doctrine doubles), Core Surge 2 turns per damaging Core hit, Renewal 1 turn every third heal, Into the Breach 1 turn once per wave, and Tactical Reserve 1 turn at the next wave start. Mass stuns stack additively and trigger Concussive Shock; recursive Kill Chain/Concussive Shock chains are allowed and terminate because each recursive shock kill removes an enemy. |
| Enemy additions | Crawler (1 HP, 1 attack, 2 countdown, walks to the Core; Endless and Classic fodder), Teleporter (HP 3, attack 2, speed 2; teleports to top rows when damaged and alive), Rhino (base HP 5, attack 3, speed 2; Endless/lab major-threat bonus makes it 6 HP / 4 attack; 1-cell straight charge, rests 1–2 turns on walls and turns) |
| Endless major-threat bonus | Brute +2 HP / +1 attack, Mother +2 HP / +1 attack, Rhino +1 HP / +1 attack, Gunner/Launcher/Flame Thrower +1 HP; applied to non-elite major spawns in Endless and all lab enemies |
| Endless boss scaling | Intro boss elites scale from +2 HP / +1 attack (Wave 6) through +4 HP / +2 attack (Waves 15–21), with leaders drawn from tiered seeded pools; generated bosses start at +2 HP / +1 attack above their base kind and scale +2 HP per 6-wave tier and +1 attack per two tiers, capped at +16 HP / +5 attack |
| Endless wave composition | Intro Waves 4–23: 8–11 kinds by Wave 23, threat budget `min(12, 2 + floor(0.5 × (wave − 4)))`, up to 7 spawns, tier-gated debuts; from Wave 7 non-boss waves fill to target count with fodder when budget runs out, and boss waves add 1–3 fodder supports. Generated tail support budget = min(16, 7 + floor(0.25 × wave offset)). Major-threat costs: Brute 5; Flame Thrower, Mother, Rhino 4; Gunner, Launcher 3; each major capped at 1 per wave. Fodder costs: Grunt/Runner/Crawler 1, Dasher 2; caps Grunt/Runner/Crawler 6, Dasher 4. Fodder weights favored over mid-tier and major kinds |
| Puzzle / lab unlock thresholds | Jump 2, Diagonal 3, Pierce 4, Resist 1 at 6, Stride 8 |
| Classic core / die cap | Core 15 HP (no healing); max die level 6; merging two Lv6 dice leaves one Lv6 at full HP |
| Classic unlock ladder | Leapfrog all; Lv3 Diagonal; Lv4 Stride 2; Lv5 Resist 1; Lv6 Pierce 3 |
| Classic spawn cadence | Opening surge = Grunt + Runner; 4-turn clock (3 turns from cycle 12 / Surge 13); empty board fast-forwards to 1 turn; live caps 5 / 8 / 10 on 3×5 / 5×6 / 7×8; clock holds at 0 when full |
| Classic arena growth | 3×5 → 5×6 before Surge 5 (cycle 4) → 7×8 max before Surge 13 (cycle 12) |
| Classic roster & scaling | Grunt, Runner, Dasher, Striker, Gunner, Launcher, Brute; Brute base 5 HP / 4 attack; unlock cycles Dasher 3, Striker 6, Gunner 8, Launcher 10, Brute 16; budget `min(4, 2 + floor(0.15 × cycle))` with max 3 enemies per group; +1 HP per 15 cycles, +1 attack per 30 cycles |

`npm test` includes [src/game/balance.test.ts](./src/game/balance.test.ts), [src/game/classicDirector.test.ts](./src/game/classicDirector.test.ts), [src/game/waveDirector.test.ts](./src/game/waveDirector.test.ts), [src/game/tactics.test.ts](./src/game/tactics.test.ts), [src/game/formations.test.ts](./src/game/formations.test.ts), [src/game/playtest.test.ts](./src/game/playtest.test.ts), [src/game/tactician.test.ts](./src/game/tactician.test.ts), and the deterministic scripted bots in [src/game/simulation.ts](./src/game/simulation.ts). The harness drives seeded endless runs through the real reducer and supports three policies: `active` (merges, intercepts firing lanes, avoids threatened cells, attacks safe targets, places rack dice, and chases enemies), `bunker` (places and merges only, never attacks or chases), and `tactician` (active survival/composition priorities plus catalyst-aware action scoring for leapfrog, merge, formation, stride, wait, and positional attack opportunities). When a wave clears it auto-picks an offered tactic: active and tactician score cards against the current dice/Core/rack state (synergy-aware drafting is deferred), while the bunker uses a fixed defensive priority list; tactic picks are not counted as turns. `runClassicSimulation` drives the active and bunker policies through Classic without tactics: the active policy must reach the large board and outlast the bunker across a seed sweep, occasionally maxing a Lv6 die, while the bunker's surge count stays bounded. Tests also assert that active endless play reliably clears the intro wave sequence across a seed sweep, that a passive bunker falls early, that the active policy can continue into the endless tail, and that generated waves satisfy the fairness invariants.

Re-run the harness after changing constants, waves, enemy stats, rack pacing, tactic tuning, or the offer pool.

## Architecture

- **Stack:** Vite + TypeScript (strict), Canvas 2D for the board, DOM for HUD/controls/modals, Vitest for logic tests. No game engine or framework.
- **Rules core:** a pure reducer `dispatch(state, action) -> { state, events, changed }` in [src/game/rules.ts](./src/game/rules.ts). Player-stage actions are also exposed through `dispatchPlayerAction` so the view can show movement/attacks before resolving the enemy phase. Seeded RNG ([rng.ts](./src/game/rng.ts)) makes rack die rolls, tests, and replays deterministic.
- **Modules:**
  - [types.ts](./src/game/types.ts) — states, actions, enemy/projectile/hazard shapes, plans, and the full event union (including mass stuns and enemy teleports).
  - [modes.ts](./src/game/modes.ts) — explicit `GameMode` (`endless` / `classic` / `puzzle` / `lab`) predicates, level-power and fixed-tier checks, and the Classic max die level.
  - [grid.ts](./src/game/grid.ts) — geometry, place-zone cells, Core placement, rays, wall-aware rays, terrain/void/wall helpers, bomb blast shape, trident/cross shapes, Manhattan clouds, expansion transform.
  - [pathing.ts](./src/game/pathing.ts) — weighted Dijkstra for Core routes (orthogonal and diagonal-only), terrain/bomb blocking, bounded nearby-dice aggro checks for walkers, multi-goal hunter fields, locked enemy plan generation (move paths, diagonal strikes, gunner/launcher/flame lanes, trident facings, cross attacks), and Rhino heading/rest planning.
  - [merging.ts](./src/game/merging.ts) — row/column swipe-merge validation and nearest-target lookup.
  - [movement.ts](./src/game/movement.ts) — one-step moves, default Leapfrog, charge-gated and positional Stride cross only walls with free landings, corner diagonal steps, projectile landing blocking, and valid move targets.
  - [combat.ts](./src/game/combat.ts) — base power (endless 1-damage rule plus Heavy Pips/Reinforced Pips/Titan Pips/Last Stand or legacy level), pure attack previews (temporary next-attack/next-turn power, High Ground and Backstab conditions, Deflect ? Armor ? Resist, fixed-tier Resist, per-target Pierce damage), incoming damage helpers, line targets, and attack-target statuses.
  - [upgrades.ts](./src/game/upgrades.ts) — fixed legacy level tiers for puzzles and the lab, plus the separate Classic unlock ladder and abilities.
  - [classicDirector.ts](./src/game/classicDirector.ts) — seeded Classic surge composition, grid-growth milestones, stat scaling, budget/caps, and edge-cell placement.
  - [tactics.ts](./src/game/tactics.ts) — temporary tactic card definitions (catalysts, temporary wave-scoped catalysts, commands, field cards), deterministic pick-3 offers, buff/charge helpers, catalyst ownership, and selected-die ability resolution.
  - [supply.ts](./src/game/supply.ts) — rack readiness and availability, placement validity, empty place-zone cells.
  - [selectors.ts](./src/game/selectors.ts) — derived UI info, including exact next-enemy-phase plans and previews.
  - [waveDirector.ts](./src/game/waveDirector.ts) — seeded intro/endless wave generation, boss waves, twists, and fairness validation.
  - [waves.ts](./src/game/waves.ts) — dev enemy lab presets.
  - [puzzles.ts](./src/game/puzzles.ts) — fixed puzzle states, custom boards/Core positions, deterministic candidate generation, curated catalog, and the bounded Core-safe solver/validator (die deaths allowed).
  - [history.ts](./src/game/history.ts) — bounded LIFO stack of full-turn `GameState` snapshots for undo (100 turns per run).
  - [simulation.ts](./src/game/simulation.ts) — deterministic bot policies and run metrics for balance checks, for both Endless and Classic.
  - [tactician.ts](./src/game/tactician.ts) — catalyst-aware action candidate scoring for the tactician policy, including leapfrog, merge, formation, stride, wait, and positional attack opportunities.
  - [playtest.ts](./src/game/playtest.ts) — paired tactic, enemy lab, natural full-draft run, and deterministic late-build fixture experiments plus trigger/coverage metrics.
  - [playtestReport.ts](./src/game/playtestReport.ts) — deterministic sorting and compact table formatting for playtest reports.
- **View:** [boardRenderer.ts](./src/view/boardRenderer.ts) draws cells, hazards, pulsing red danger highlights on enemy attack targets, projectiles and lanes, dice with hp-dimmed pips / numbered HP bars, enemy attack badges + hp bars, Core, plan arrows/rays, countdown chips, selection outlines, ghosts, short-lived gunner shot beams/impacts, particles, per-target damage floaters, and heal floaters. [buffOverlay.ts](./src/view/buffOverlay.ts) layers inline SVG buff icons with numeric counts over board dice in a pointer-events-none DOM overlay, synchronizing positions from the renderer each frame. [hud.ts](./src/view/hud.ts) owns the DOM HUD, undo button state, banners, the temporary rack onboarding tooltip, the transient status toast, updated help, the Classic surge countdown, the pick-3 tactic modal, the catalyst strip and pick-history tray, current-catalysts modal, restart confirm for endless/Classic runs, and end modal. [rackUi.ts](./src/view/rackUi.ts) owns the three rack slots, fill progress display, and tap/drag interaction. The renderer draws the lifted placement die and hovered-cell highlight. [input.ts](./src/view/input.ts) handles drag/swipe (including diagonal swipes), tap-to-select exact targets, empty-cell placement taps, enemy/die inspection taps, and debug spawn taps. [debugPanel.ts](./src/view/debugPanel.ts) owns the debug tools (full upgrade picker launcher, level 1–6 die palette with tap/drag placement, enemy picker, selection state, persistent Can't lose toggle, Clear enemies button). [tooltip.ts](./src/view/tooltip.ts) renders the single compact tooltip overlay (enemy stats/gimmick, or the die's temporary buffs/charges or fixed tier unlocks) and dismisses it on outside taps or actions. [sfx.ts](./src/audio/sfx.ts) synthesizes small WebAudio sounds (including shot, launch, block, and hazard cues) with a mute toggle.
- **Events & playback:** reducers return a flat event list (`rackSlotFilled`, `diePlaced`, `diceDestroyed`, `diceMerged`, `mergeBlast`, `dieMoved`, `battle`, `pierce`, `enemyShot`, `enemyFlame`, `enemyMultiAttack`, `enemyTeleported`, `bombExploded`, `projectileLaunched`, `projectileMoved`, `projectileHit`, `hazardCreated`, `hazardTriggered`, `hazardExpired`, `coreDamaged`, `dieHealed`, `coreHealed`, `tacticChosen`, `rackSlotCleared`, `arenaExpanded`, `victory`, etc.). Enemy movement interpolation starts a short `ENEMY_STRIKE_LEAD_MS` after enemy strike slashes so the FX lead the slide. The controller locks input briefly while events animate, then unlocks (or shows the end card).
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
- **Hand-designed puzzles:** deferred for now. The generated puzzle catalog remains in [puzzles.ts](./src/game/puzzles.ts) for a later pass; every puzzle should continue to pass the Core-safe solver validation test (dice deaths are allowed) when that work resumes.
- **More growth / stages:** expansion is already a grid-preset transform triggered by wave data; wave-clear events now gate the pick-3 tactic draft, so reuse that transition for additional stages.

## Credits

UI font: [Fredoka](https://fonts.google.com/specimen/Fredoka) bundled locally via `@fontsource-variable/fredoka` (SIL Open Font License). All art is drawn procedurally on canvas; all sounds are synthesized in the browser.

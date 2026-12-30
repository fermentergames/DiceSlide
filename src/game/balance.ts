import type { EnemyBehavior, EnemyKind, GridPresetName, GridSize } from './types';

export type ClassicEnemyKind =
  | 'grunt'
  | 'runner'
  | 'crawler'
  | 'dasher'
  | 'striker'
  | 'gunner'
  | 'launcher'
  | 'brute';

export const CLASSIC_BALANCE = {
  coreHp: 15,
  maxDieLevel: 6,
  startGrid: 'tiny' as GridPresetName,
  /** Grid growth milestones keyed by the 0-based cycle being spawned. */
  growth: [
    { cycle: 4, grid: 'small' as GridPresetName },
    { cycle: 12, grid: 'large' as GridPresetName },
  ],
  spawnInterval: 4,
  lateSpawnFromCycle: 12,
  lateSpawnInterval: 3,
  clearFastForwardTurns: 1,
  liveCap: { tiny: 5, small: 8, large: 10 } as Record<GridPresetName, number>,
  unlockCycle: {
    grunt: 0,
    runner: 0,
    crawler: 1,
    dasher: 3,
    striker: 6,
    gunner: 8,
    launcher: 10,
    brute: 16,
  } as Record<ClassicEnemyKind, number>,
  costs: {
    grunt: 2,
    runner: 1,
    crawler: 1,
    dasher: 2,
    striker: 2,
    gunner: 2,
    launcher: 2,
    brute: 4,
  } as Record<ClassicEnemyKind, number>,
  groupBudgetBase: 2,
  groupBudgetPerCycle: 0.15,
  groupBudgetMax: 4,
  groupSizeMax: 3,
  statHpEveryCycles: 15,
  statAttackEveryCycles: 30,
  bruteHpBonus: -1,
  bruteAttackBonus: -2,
} as const;

/** Highest die level offered by the debug placement palette. */
export const DEBUG_MAX_DIE_LEVEL = 6;

export const BALANCE = {
  /** Maximum live dice on the field at the start of an Endless run. */
  startingFieldDiceLimit: 6,
  /** Number of visible dice rack slots. */
  rackSlots: 3,
  /** Completed turns needed for an empty slot to produce a die; the closest slot fills first. */
  rackFillTurns: 3,
  /** Ready dice available in the rack when a run starts. */
  initialRackDice: 2,
  coreHp: 10,
  /** Dice only roll values 1, 2, or 3. */
  dieSides: 3,
  /** Base attack power of every die in endless mode; puzzles and the lab use die.level. */
  endlessDieBaseDamage: 1,
  /** Path cost for stepping into a cell with a player die: empty = 1. */
  diceStepCost: 4,
  /** Walker enemies pursue and attack any die within this many path steps, regardless of matchup. */
  nearbyDiceAggroSteps: 2,
  /** Bottom rows of the grid that form the deploy zone (Core excluded). */
  deployRows: 2,
  startingSeed: 0x51de2026,
  pierceLength: 3,
  strideDistance: 2,
  fireDuration: 2,
  fireDamage: 1,
  poisonDuration: 4,
  poisonDamage: 1,
  bombFuse: 3,
  bombDamage: 2,
  bombRadius: 2,
  /** Enemy phases skipped by a stun (contact, teleport, or tactic effect). */
  enemyStunTurns: 2,
} as const;

export interface CombatTuning {
  /** Return damage only applies when the enemy is due and its locked attack targets the attacking die. */
  safeWindow: boolean;
  /** Defenders retaliate: dice hit back when attacked, and enemies return damage when attacked. */
  counterattack: boolean;
}

export const COMBAT_TUNING: CombatTuning = {
  safeWindow: true,
  counterattack: false,
};

export interface EnemyStats {
  name: string;
  /** Turns between actions. */
  speed: number;
  hp: number;
  attack: number;
  /** Hunters pursue and attack any player die they would strictly beat, before heading to the Core. */
  huntsDice: boolean;
  /** Number of path cells traversed in one action. */
  moveSteps: number;
  behavior: EnemyBehavior;
  /** Projectile advance speed; 0 for enemies that do not launch projectiles. */
  projectileSpeed: number;
  /** Leaves fire in every cell it vacates. */
  leavesFire: boolean;
  /** Leaves a poison hazard in every cell it vacates. */
  leavesPoison: boolean;
  /** Creates a poison hazard in a Manhattan radius around its death cell; 0 for none. */
  deathPoisonRadius: number;
  /** Moves and attacks only along diagonal steps. */
  diagonalMovement: boolean;
  /** Fuse length of a bomb dropped on death; 0 for none. */
  deathBombFuse: number;
  /** Damage of a bomb dropped on death. */
  deathBombDamage: number;
  /** Enemy kind spawned in free orthogonal neighbors on death; null for none. */
  deathSpawnKind: EnemyKind | null;
  /** Teleports to a random free upper cell after surviving a player attack. */
  teleportsWhenHit?: boolean;
}

export const ENEMY_STATS: Record<EnemyKind, EnemyStats> = {
  grunt: {
    name: 'Grunt',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: true,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  runner: {
    name: 'Runner',
    speed: 1,
    hp: 1,
    attack: 1,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  crawler: {
    name: 'Crawler',
    speed: 2,
    hp: 1,
    attack: 1,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  brute: {
    name: 'Brute',
    speed: 3,
    hp: 6,
    attack: 6,
    huntsDice: true,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  dasher: {
    name: 'Dasher',
    speed: 2,
    hp: 2,
    attack: 2,
    huntsDice: false,
    moveSteps: 2,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  striker: {
    name: 'Striker',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'striker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: true,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  gunner: {
    name: 'Gunner',
    speed: 3,
    hp: 2,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'gunner',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  launcher: {
    name: 'Launcher',
    speed: 3,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'launcher',
    projectileSpeed: 1,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  torch: {
    name: 'Torch',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'torch',
    projectileSpeed: 0,
    leavesFire: true,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  toxic: {
    name: 'Toxic',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'toxic',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: true,
    deathPoisonRadius: 1,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  bombDropper: {
    name: 'Bomb Dropper',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: BALANCE.bombFuse,
    deathBombDamage: BALANCE.bombDamage,
    deathSpawnKind: null,
  },
  flameThrower: {
    name: 'Flame Thrower',
    speed: 3,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'flamer',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  trident: {
    name: 'Trident',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'trident',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  cross: {
    name: 'Cross',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'cross',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
  mother: {
    name: 'Mother',
    speed: 3,
    hp: 5,
    attack: 3,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: 'runner',
  },
  teleporter: {
    name: 'Teleporter',
    speed: 2,
    hp: 3,
    attack: 2,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
    teleportsWhenHit: true,
  },
  rhino: {
    name: 'Rhino',
    speed: 1,
    hp: 5,
    attack: 3,
    huntsDice: false,
    moveSteps: 1,
    behavior: 'rhino',
    projectileSpeed: 0,
    leavesFire: false,
    leavesPoison: false,
    deathPoisonRadius: 0,
    diagonalMovement: false,
    deathBombFuse: 0,
    deathBombDamage: 0,
    deathSpawnKind: null,
  },
};

export const FODDER_ENEMY_KINDS: readonly EnemyKind[] = [
  'grunt',
  'runner',
  'crawler',
  'dasher',
];

/** Walkers that attack any die within nearby aggro range, even when the matchup is unfavorable. */
export const NEARBY_DICE_AGGRO_ENEMY_KINDS: readonly EnemyKind[] = [
  'grunt',
  'runner',
  'crawler',
  'brute',
  'dasher',
  'torch',
  'toxic',
  'bombDropper',
  'mother',
  'teleporter',
];

export const MAJOR_ENEMY_KINDS: readonly EnemyKind[] = [
  'brute',
  'gunner',
  'launcher',
  'flameThrower',
  'mother',
  'rhino',
];

/** Extra Endless/lab stats on top of ENEMY_STATS; Classic and puzzles keep the base table. */
export const MAJOR_ENEMY_BONUS: Partial<Record<EnemyKind, { hpBonus: number; attackBonus: number }>> = {
  brute: { hpBonus: 2, attackBonus: 1 },
  gunner: { hpBonus: 1, attackBonus: 0 },
  launcher: { hpBonus: 1, attackBonus: 0 },
  flameThrower: { hpBonus: 1, attackBonus: 0 },
  mother: { hpBonus: 2, attackBonus: 1 },
  rhino: { hpBonus: 1, attackBonus: 1 },
};

export const GRID_PRESETS: Record<GridPresetName, GridSize> = {
  tiny: { cols: 3, rows: 5 },
  small: { cols: 5, rows: 6 },
  large: { cols: 7, rows: 8 },
};

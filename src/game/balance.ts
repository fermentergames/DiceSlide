import type { EnemyBehavior, EnemyKind, GridPresetName, GridSize } from './types';

export const BALANCE = {
  /** Number of visible dice rack slots. */
  rackSlots: 3,
  /** Completed turns needed for each empty slot to produce a die, one slot at a time. */
  rackFillTurns: 3,
  /** Ready dice available in the rack when a run starts. */
  initialRackDice: 1,
  coreHp: 10,
  /** Dice only roll values 1, 2, or 3. */
  dieSides: 3,
  /** Path cost for stepping into a cell with a player die: empty = 1. */
  diceStepCost: 4,
  /** Bottom rows of the grid that form the deploy zone (Core excluded). */
  deployRows: 2,
  startingSeed: 0x51de2026,
  pierceLength: 3,
  strideDistance: 2,
  fireDuration: 2,
  fireDamage: 1,
  poisonDuration: 2,
  poisonDamage: 1,
} as const;

export interface CombatTuning {
  /** Attacking an enemy that is not due this turn suppresses its return damage. */
  safeWindow: boolean;
  /** Extra effective attack on a player-initiated attack. */
  initiativeBonus: number;
}

export const COMBAT_TUNING: CombatTuning = {
  safeWindow: true,
  initiativeBonus: 1,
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
  /** Creates a poison hazard in a Manhattan radius around its death cell; 0 for none. */
  deathPoisonRadius: number;
}

export const ENEMY_STATS: Record<EnemyKind, EnemyStats> = {
  grunt: {
    name: 'Grunt',
    speed: 2,
    hp: 2,
    attack: 2,
    huntsDice: true,
    moveSteps: 1,
    behavior: 'walker',
    projectileSpeed: 0,
    leavesFire: false,
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 0,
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
    deathPoisonRadius: 1,
  },
};

export const GRID_PRESETS: Record<GridPresetName, GridSize> = {
  tiny: { cols: 3, rows: 5 },
  small: { cols: 5, rows: 6 },
  large: { cols: 7, rows: 8 },
};

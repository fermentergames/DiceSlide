import type { EnemyKind, GridPresetName, GridSize } from './types';

export const BALANCE = {
  startingEnergy: 4,
  maxEnergy: 5,
  energyPerAction: 1,
  deployCost: 2,
  coreHp: 10,
  /** Dice only roll values 1, 2, or 3. */
  dieSides: 3,
  /** Path cost for stepping into a cell with a player die: empty = 1. */
  diceStepCost: 4,
  /** Bottom rows of the grid that form the deploy zone (Core excluded). */
  deployRows: 2,
  startingSeed: 0x51de2026,
} as const;

export interface EnemyStats {
  name: string;
  speed: number;
  value: number;
  /** Hunters pursue and attack any player die they would strictly beat, before heading to the Core. */
  huntsDice: boolean;
}

export const ENEMY_STATS: Record<EnemyKind, EnemyStats> = {
  grunt: { name: 'Grunt', speed: 2, value: 2, huntsDice: true },
  runner: { name: 'Runner', speed: 1, value: 1, huntsDice: false },
  brute: { name: 'Brute', speed: 3, value: 6, huntsDice: true },
};

export const GRID_PRESETS: Record<GridPresetName, GridSize> = {
  tiny: { cols: 3, rows: 5 },
  small: { cols: 5, rows: 6 },
  large: { cols: 7, rows: 8 },
};

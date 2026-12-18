import { BALANCE } from './balance';
import { nextRandom } from './rng';
import type { GameState, PlayerDie } from './types';

export interface DieAbilities {
  jump: boolean;
  diagonal: boolean;
  pierce: boolean;
  armor: number;
  stride: boolean;
}

export interface TierUnlock {
  level: number;
  id: keyof DieAbilities;
  name: string;
  /** Compact glyph for the tooltip. */
  icon: string;
  /** Very short label for the tooltip. */
  short: string;
  description: string;
}

/** Fixed, cumulative upgrades at these die levels for puzzles and the lab. */
export const TIER_UNLOCKS: readonly TierUnlock[] = [
  {
    level: 2,
    id: 'jump',
    name: 'Jump',
    icon: '⤴',
    short: 'Jump',
    description: 'May jump over an adjacent die or the Core into the empty cell beyond it.',
  },
  {
    level: 3,
    id: 'diagonal',
    name: 'Diagonal strike',
    icon: '↗',
    short: 'Diag',
    description: 'May attack enemies on diagonal neighbors.',
  },
  {
    level: 4,
    id: 'pierce',
    name: 'Pierce',
    icon: '➤',
    short: `Pierce ${BALANCE.pierceLength}`,
    description: `Cardinal attacks hit every enemy in the next ${BALANCE.pierceLength} cells of the line; the die advances to the chosen target if that enemy dies.`,
  },
  {
    level: 6,
    id: 'armor',
    name: 'Armor 1',
    icon: '🛡',
    short: 'Armor 1',
    description: 'Reduces each incoming hit by 1 (minimum 0).',
  },
  {
    level: 8,
    id: 'stride',
    name: 'Stride',
    icon: '⇥',
    short: `Stride ${BALANCE.strideDistance}`,
    description: `May move ${BALANCE.strideDistance} cells in a straight line when the path is clear.`,
  },
];

export function getLegacyDieAbilities(level: number): DieAbilities {
  return {
    jump: level >= 2,
    diagonal: level >= 3,
    pierce: level >= 4,
    armor: level >= 6 ? 1 : 0,
    stride: level >= 8,
  };
}

export type UpgradeId =
  | 'leapfrog'
  | 'diagonalStrike'
  | 'pierce'
  | 'armor'
  | 'stride'
  | 'backstab'
  | 'freshEdge'
  | 'quickRack'
  | 'loadedDice'
  | 'corePlating'
  | 'fieldRepair'
  | 'sharpenedPips'
  | 'rally';

export type UpgradeStacks = Partial<Record<UpgradeId, number>>;

export type UpgradeCategory = 'movement' | 'combat' | 'rack' | 'core';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  icon: string;
  category: UpgradeCategory;
  description: string;
  repeatable?: boolean;
  maxStacks?: number;
  /** Only offered while the Core is below its maximum HP. */
  requiresDamagedCore?: boolean;
}

export const UPGRADE_TUNING = {
  offerCount: 3,
  diagonalMinLevel: 3,
  pierceMinLevel: 4,
  rallyMaxLevel: 2,
  backstabBonus: 1,
  freshEdgeBonus: 1,
  corePlatingMaxHp: 2,
  corePlatingHeal: 2,
  fieldRepairHeal: 2,
  quickRackFillTurns: 2,
  loadedDiceMinRoll: 2,
} as const;

export const UPGRADE_CATEGORY_LABELS: Record<UpgradeCategory, string> = {
  movement: 'Movement',
  combat: 'Combat',
  rack: 'Rack',
  core: 'Core',
};

export const UPGRADE_DEFS: readonly UpgradeDef[] = [
  {
    id: 'leapfrog',
    name: 'Leapfrog',
    icon: '⤴',
    category: 'movement',
    description: 'All dice may jump over an adjacent die or the Core into the empty cell beyond it.',
  },
  {
    id: 'diagonalStrike',
    name: 'Diagonal Strike',
    icon: '↗',
    category: 'combat',
    description: `Dice with power ${UPGRADE_TUNING.diagonalMinLevel}+ may attack enemies on diagonal neighbors.`,
  },
  {
    id: 'pierce',
    name: 'Pierce',
    icon: '➤',
    category: 'combat',
    description: `Dice with power ${UPGRADE_TUNING.pierceMinLevel}+ hit every enemy in the next ${BALANCE.pierceLength} cells of cardinal attacks; they advance to the chosen target if it dies.`,
  },
  {
    id: 'armor',
    name: 'Armor',
    icon: '🛡',
    category: 'combat',
    description: 'All dice take 1 less damage from each incoming hit (minimum 0).',
  },
  {
    id: 'stride',
    name: 'Stride',
    icon: '⇥',
    category: 'movement',
    description: `All dice may move ${BALANCE.strideDistance} cells in a straight line when the path is clear.`,
  },
  {
    id: 'backstab',
    name: 'Backstab',
    icon: '🗡️',
    category: 'combat',
    description:
      "Attacks from outside the target enemy's locked attack path deal +1 damage; applies per Pierce target.",
  },
  {
    id: 'freshEdge',
    name: 'Fresh Edge',
    icon: '✨',
    category: 'combat',
    description: 'Full-health dice deal +1 damage.',
  },
  {
    id: 'quickRack',
    name: 'Quick Rack',
    icon: '⚡',
    category: 'rack',
    description: `Empty rack slots fill in ${UPGRADE_TUNING.quickRackFillTurns} turns instead of ${BALANCE.rackFillTurns}.`,
  },
  {
    id: 'loadedDice',
    name: 'Loaded Dice',
    icon: '🎲',
    category: 'rack',
    description: `New rack dice roll ${UPGRADE_TUNING.loadedDiceMinRoll}–${BALANCE.dieSides} instead of 1–${BALANCE.dieSides}.`,
  },
  {
    id: 'corePlating',
    name: 'Core Plating',
    icon: '🧱',
    category: 'core',
    description: 'Core max HP +2 and heals 2 HP. Repeatable.',
    repeatable: true,
  },
  {
    id: 'fieldRepair',
    name: 'Field Repair',
    icon: '🩹',
    category: 'core',
    description: 'Core heals 2 HP. Repeatable; only offered while the Core is damaged.',
    repeatable: true,
    requiresDamagedCore: true,
  },
  {
    id: 'sharpenedPips',
    name: 'Sharpened Pips',
    icon: '✳',
    category: 'combat',
    description: 'All dice deal +1 damage per stack. Repeatable.',
    repeatable: true,
  },
  {
    id: 'rally',
    name: 'Rally',
    icon: '📣',
    category: 'combat',
    description: `Dice with power 1–${UPGRADE_TUNING.rallyMaxLevel} deal +1 damage per stack. Repeatable.`,
    repeatable: true,
  },
];

export function getUpgradeDef(id: UpgradeId): UpgradeDef {
  const def = UPGRADE_DEFS.find((candidate) => candidate.id === id);
  if (!def) {
    throw new Error(`Unknown upgrade: ${id}`);
  }
  return def;
}

export function getUpgradeStacks(state: Pick<GameState, 'upgradeStacks'>, id: UpgradeId): number {
  return state.upgradeStacks?.[id] ?? 0;
}

export function hasUpgrade(state: Pick<GameState, 'upgradeStacks'>, id: UpgradeId): boolean {
  return getUpgradeStacks(state, id) > 0;
}

export function isUpgradeAvailable(state: GameState, def: UpgradeDef): boolean {
  if (def.requiresDamagedCore && state.core.hp >= state.core.maxHp) {
    return false;
  }
  const stacks = getUpgradeStacks(state, def.id);
  if (def.maxStacks !== undefined && stacks >= def.maxStacks) {
    return false;
  }
  return def.repeatable === true || stacks === 0;
}

export function getAvailableUpgrades(state: GameState): UpgradeDef[] {
  return UPGRADE_DEFS.filter((def) => isUpgradeAvailable(state, def));
}

function getOfferRng(seed: number, waveIndex: number): () => number {
  let rngState = (seed ^ Math.imul(waveIndex + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  return () => {
    const step = nextRandom(rngState);
    rngState = step.state;
    return step.value;
  };
}

/**
 * Deterministic pick-3 offers for the just-cleared wave index.
 * Uses a local RNG so rack rolls are unaffected and undo reproduces the same offers.
 */
export function getUpgradeOffers(state: GameState): UpgradeId[] {
  const available = [...getAvailableUpgrades(state)];
  const next = getOfferRng(state.seed, state.waveIndex);
  for (let index = available.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(next() * (index + 1));
    const current = available[index];
    const other = available[swapIndex];
    if (current && other) {
      available[index] = other;
      available[swapIndex] = current;
    }
  }
  return available
    .slice(0, Math.min(UPGRADE_TUNING.offerCount, available.length))
    .map((def) => def.id);
}

/** Applies one drafted upgrade to an already-cloned state. */
export function applyUpgrade(state: GameState, upgradeId: UpgradeId): void {
  state.upgradeStacks[upgradeId] = getUpgradeStacks(state, upgradeId) + 1;
  switch (upgradeId) {
    case 'corePlating':
      state.core.maxHp += UPGRADE_TUNING.corePlatingMaxHp;
      state.core.hp = Math.min(state.core.maxHp, state.core.hp + UPGRADE_TUNING.corePlatingHeal);
      break;
    case 'fieldRepair':
      state.core.hp = Math.min(state.core.maxHp, state.core.hp + UPGRADE_TUNING.fieldRepairHeal);
      break;
    default:
      break;
  }
}

export function getRackFillTurns(state: Pick<GameState, 'upgradeStacks'>): number {
  return hasUpgrade(state, 'quickRack') ? UPGRADE_TUNING.quickRackFillTurns : BALANCE.rackFillTurns;
}

export function getRackMinRoll(state: Pick<GameState, 'upgradeStacks'>): number {
  return hasUpgrade(state, 'loadedDice') ? UPGRADE_TUNING.loadedDiceMinRoll : 1;
}

/** Abilities for a die: fixed level tiers in puzzles/lab, global upgrades in endless. */
export function getDieAbilities(state: GameState, die: Pick<PlayerDie, 'level'>): DieAbilities {
  if (state.puzzleId !== null || state.labMode) {
    return getLegacyDieAbilities(die.level);
  }
  return {
    jump: hasUpgrade(state, 'leapfrog'),
    diagonal:
      hasUpgrade(state, 'diagonalStrike') && die.level >= UPGRADE_TUNING.diagonalMinLevel,
    pierce: hasUpgrade(state, 'pierce') && die.level >= UPGRADE_TUNING.pierceMinLevel,
    armor: hasUpgrade(state, 'armor') ? 1 : 0,
    stride: hasUpgrade(state, 'stride'),
  };
}

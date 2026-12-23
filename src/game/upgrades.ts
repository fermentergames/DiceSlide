import { BALANCE } from './balance';

export interface DieAbilities {
  jump: boolean;
  diagonal: boolean;
  pierce: boolean;
  resist: number;
  stride: boolean;
  strideDistance: number;
}

export interface TierUnlock {
  level: number;
  id: 'jump' | 'diagonal' | 'pierce' | 'resist' | 'stride';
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
    description: 'Jump over an adjacent die or the Core.',
  },
  {
    level: 3,
    id: 'diagonal',
    name: 'Diagonal strike',
    icon: '↗',
    short: 'Diag',
    description: 'Attack diagonally.',
  },
  {
    level: 4,
    id: 'pierce',
    name: 'Pierce',
    icon: '➤',
    short: `Pierce ${BALANCE.pierceLength}`,
    description: `Cardinal attacks hit enemies in the next ${BALANCE.pierceLength} cells; advance to a killed target.`,
  },
  {
    level: 6,
    id: 'resist',
    name: 'Resist 1',
    icon: '⛨',
    short: 'Resist 1',
    description: 'Reduce each incoming hit by 1.',
  },
  {
    level: 8,
    id: 'stride',
    name: 'Stride',
    icon: '⇥',
    short: `Stride ${BALANCE.strideDistance}`,
    description: `Move ${BALANCE.strideDistance} cells in a line; only walls block; landing must be free.`,
  },
];

export function getLegacyDieAbilities(level: number): DieAbilities {
  const stride = level >= 8;
  return {
    jump: level >= 2,
    diagonal: level >= 3,
    pierce: level >= 4,
    resist: level >= 6 ? 1 : 0,
    stride,
    strideDistance: stride ? BALANCE.strideDistance : 0,
  };
}

/** Fixed, cumulative upgrades at these die levels for Classic mode. */
export const CLASSIC_UNLOCKS: readonly TierUnlock[] = [
  {
    level: 1,
    id: 'jump',
    name: 'Leapfrog',
    icon: '⤴',
    short: 'Leapfrog',
    description: 'Jump over an adjacent die or the Core.',
  },
  {
    level: 3,
    id: 'diagonal',
    name: 'Diagonal strike',
    icon: '↗',
    short: 'Diag',
    description: 'Attack diagonally.',
  },
  {
    level: 4,
    id: 'stride',
    name: 'Stride',
    icon: '⇥',
    short: `Stride ${BALANCE.strideDistance}`,
    description: `Move ${BALANCE.strideDistance} cells in a line; only walls block; landing must be free.`,
  },
  {
    level: 5,
    id: 'resist',
    name: 'Resist 1',
    icon: '⛨',
    short: 'Resist 1',
    description: 'Reduce each incoming hit by 1.',
  },
  {
    level: 6,
    id: 'pierce',
    name: 'Pierce',
    icon: '➤',
    short: `Pierce ${BALANCE.pierceLength}`,
    description: `Cardinal attacks hit enemies in the next ${BALANCE.pierceLength} cells; advance to a killed target.`,
  },
];

export function getClassicDieAbilities(level: number): DieAbilities {
  const stride = level >= 4;
  return {
    jump: true,
    diagonal: level >= 3,
    pierce: level >= 6,
    resist: level >= 5 ? 1 : 0,
    stride,
    strideDistance: stride ? BALANCE.strideDistance : 0,
  };
}

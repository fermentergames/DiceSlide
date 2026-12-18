import { BALANCE } from './balance';

export interface DieAbilities {
  jump: boolean;
  diagonal: boolean;
  pierce: boolean;
  armor: number;
  stride: boolean;
  strideDistance: number;
}

export interface TierUnlock {
  level: number;
  id: 'jump' | 'diagonal' | 'pierce' | 'armor' | 'stride';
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
  const stride = level >= 8;
  return {
    jump: level >= 2,
    diagonal: level >= 3,
    pierce: level >= 4,
    armor: level >= 6 ? 1 : 0,
    stride,
    strideDistance: stride ? BALANCE.strideDistance : 0,
  };
}

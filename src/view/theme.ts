export const COLORS = {
  ink: '#24324A',
  inkSoft: '#5D6B82',
  card: '#FFFDF8',
  board: '#EDF6F0',
  cell: '#DCECE4',
  deploy: '#BFE5D0',
  deployHighlight: '#9FE0C0',
  mint: '#2EC4B6',
  mintSoft: '#9FE0C0',
  sunny: '#FFC94A',
  sunnySoft: '#FFE9A8',
  coral: '#FF7F70',
  coralDark: '#E45F53',
  damageRed: '#FF2D2D',
  sky: '#6FBCF0',
  skyDark: '#3E9BDC',
  stride: '#0284C7',
  lilac: '#B59BF2',
  lilacDark: '#8A6CDD',
  dice: '#FFFDF8',
  diceTier2: '#FFE9A8',
  diceTier3: '#FFD0C6',
  defenseArmor: '#3E78B8',
  defenseArmorSoft: '#D9EBFF',
  defenseDeflect: '#0D9488',
  defenseDeflectSoft: '#D2F5EF',
  defenseResist: '#7C3AED',
  defenseResistSoft: '#EADFFF',
  powerBoostFill: '#FFE9A8',
  powerBoostBorder: '#B7791F',
  fire: '#FF9B54',
  fireSoft: '#FFE0C9',
  poison: '#63B86B',
  poisonSoft: '#D6F0D8',
  projectile: '#FFB703',
  projectileDark: '#B87400',
  bomb: '#FF5C5C',
  bombSoft: '#FFD6D6',
  bombBody: '#3B4252',
  void: '#C5D3DF',
  voidDark: '#8FA4BC',
  wall: '#9A8C7A',
  wallDark: '#6E6253',
  white: '#FFFFFF',
} as const;

export const DIE_LEVEL_TINTS = {
  1: '#D8F2CF',
  2: '#D3E8FF',
  3: '#FFEEB3',
  4: '#E7DBFF',
  5: '#FFD9B7',
  6: '#FFC9C4',
  highGold: '#F3C95E',
  highRed: '#EE9489',
} as const;

/** Light pastel tint per pip level (1-6); higher levels deepen to gold then red. */
export function getDieLevelTint(level: number): string {
  const clamped = Math.max(1, Math.floor(level));
  if (clamped <= 6) {
    return DIE_LEVEL_TINTS[clamped as 1 | 2 | 3 | 4 | 5 | 6];
  }
  return clamped <= 12 ? DIE_LEVEL_TINTS.highGold : DIE_LEVEL_TINTS.highRed;
}

export const ENEMY_LOOKS = {
  grunt: { fill: '#FF8A7A', dark: '#E45F53' },
  runner: { fill: '#7FC8F5', dark: '#3E9BDC' },
  crawler: { fill: '#9CCB86', dark: '#5C944A' },
  brute: { fill: '#B59BF2', dark: '#8A6CDD' },
  dasher: { fill: '#FFC94A', dark: '#C9982C' },
  striker: { fill: '#F78FB3', dark: '#C95C83' },
  gunner: { fill: '#7ED6C4', dark: '#2E9C8A' },
  launcher: { fill: '#FFA45C', dark: '#C9702C' },
  torch: { fill: '#FF6F59', dark: '#C23F2B' },
  toxic: { fill: '#9BD770', dark: '#5FA23B' },
  bombDropper: { fill: '#FF9E6E', dark: '#B85C33' },
  flameThrower: { fill: '#FF7B54', dark: '#C24A2C' },
  trident: { fill: '#79C7E8', dark: '#3E8FB8' },
  cross: { fill: '#E0A3F5', dark: '#A65DC1' },
  mother: { fill: '#D7A8FF', dark: '#8B5AC2' },
  teleporter: { fill: '#7FD6F0', dark: '#3995B5' },
  rhino: { fill: '#C9B8A6', dark: '#8B7763' },
} as const;

export const FONT = "'Fredoka Variable', 'Fredoka', 'Arial Rounded MT Bold', 'Segoe UI', system-ui, sans-serif";

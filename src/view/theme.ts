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
  sky: '#6FBCF0',
  skyDark: '#3E9BDC',
  lilac: '#B59BF2',
  lilacDark: '#8A6CDD',
  dice: '#FFFDF8',
  diceTier2: '#FFE9A8',
  diceTier3: '#FFD0C6',
  white: '#FFFFFF',
} as const;

export const ENEMY_LOOKS = {
  grunt: { fill: '#FF8A7A', dark: '#E45F53', shape: 'round' },
  runner: { fill: '#7FC8F5', dark: '#3E9BDC', shape: 'egg' },
  brute: { fill: '#B59BF2', dark: '#8A6CDD', shape: 'square' },
} as const;

export const FONT = "'Fredoka Variable', 'Fredoka', 'Arial Rounded MT Bold', 'Segoe UI', system-ui, sans-serif";

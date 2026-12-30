import { MAJOR_ENEMY_BONUS } from './balance';
import type { EnemyKind, WaveDef } from './types';

const LAB_SPAWNS: ReadonlyArray<{ c: number; r: number }> = [
  { c: 2, r: 0 },
  { c: 3, r: 0 },
  { c: 4, r: 0 },
];

function makeLabWave(kind: EnemyKind): WaveDef {
  const bonus = MAJOR_ENEMY_BONUS[kind];
  return {
    label: `Lab: ${kind}`,
    grid: 'large',
    expandAfterClear: false,
    spawns: LAB_SPAWNS.map((pos) => (bonus ? { kind, pos, ...bonus } : { kind, pos })),
  };
}

export const LAB_WAVES: Record<EnemyKind, WaveDef> = {
  grunt: makeLabWave('grunt'),
  runner: makeLabWave('runner'),
  crawler: makeLabWave('crawler'),
  brute: makeLabWave('brute'),
  dasher: makeLabWave('dasher'),
  striker: makeLabWave('striker'),
  gunner: makeLabWave('gunner'),
  launcher: makeLabWave('launcher'),
  torch: makeLabWave('torch'),
  toxic: makeLabWave('toxic'),
  bombDropper: makeLabWave('bombDropper'),
  flameThrower: makeLabWave('flameThrower'),
  trident: makeLabWave('trident'),
  cross: makeLabWave('cross'),
  mother: makeLabWave('mother'),
  teleporter: makeLabWave('teleporter'),
  rhino: makeLabWave('rhino'),
};

export function getLabWave(kind: EnemyKind): WaveDef {
  return LAB_WAVES[kind];
}

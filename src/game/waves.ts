import type { EnemyKind, WaveDef } from './types';

export const WAVES: WaveDef[] = [
  {
    label: 'Wave 1',
    grid: 'tiny',
    expandAfterClear: true,
    spawns: [
      { kind: 'grunt', pos: { c: 0, r: 0 } },
      { kind: 'grunt', pos: { c: 1, r: 0 } },
      { kind: 'grunt', pos: { c: 2, r: 0 } },
    ],
  },
  {
    label: 'Wave 2',
    grid: 'small',
    expandAfterClear: true,
    spawns: [
      { kind: 'grunt', pos: { c: 0, r: 0 } },
      { kind: 'grunt', pos: { c: 2, r: 0 } },
      { kind: 'grunt', pos: { c: 4, r: 0 } },
      { kind: 'grunt', pos: { c: 0, r: 2 } },
      { kind: 'runner', pos: { c: 4, r: 1 } },
      { kind: 'runner', pos: { c: 4, r: 3 } },
    ],
  },
  {
    label: 'Wave 3',
    grid: 'large',
    expandAfterClear: false,
    spawns: [
      { kind: 'grunt', pos: { c: 2, r: 0 } },
      { kind: 'brute', pos: { c: 4, r: 0 } },
      { kind: 'dasher', pos: { c: 0, r: 1 } },
      { kind: 'striker', pos: { c: 6, r: 1 } },
      { kind: 'runner', pos: { c: 6, r: 3 } },
      { kind: 'runner', pos: { c: 0, r: 4 } },
      { kind: 'grunt', pos: { c: 0, r: 3 } },
    ],
  },
  {
    label: 'Wave 4',
    grid: 'large',
    expandAfterClear: false,
    spawns: [
      { kind: 'gunner', pos: { c: 3, r: 0 } },
      { kind: 'launcher', pos: { c: 0, r: 2 } },
      { kind: 'dasher', pos: { c: 6, r: 1 } },
      { kind: 'runner', pos: { c: 6, r: 3 } },
      { kind: 'grunt', pos: { c: 1, r: 0 } },
      { kind: 'grunt', pos: { c: 5, r: 0 } },
    ],
  },
  {
    label: 'Wave 5',
    grid: 'large',
    expandAfterClear: false,
    spawns: [
      { kind: 'torch', pos: { c: 0, r: 2 } },
      { kind: 'toxic', pos: { c: 6, r: 2 } },
      { kind: 'brute', pos: { c: 3, r: 0 } },
      { kind: 'gunner', pos: { c: 5, r: 0 } },
      { kind: 'runner', pos: { c: 6, r: 1 } },
      { kind: 'runner', pos: { c: 0, r: 1 } },
    ],
  },
];

const LAB_SPAWNS: ReadonlyArray<{ c: number; r: number }> = [
  { c: 2, r: 0 },
  { c: 3, r: 0 },
  { c: 4, r: 0 },
];

function makeLabWave(kind: EnemyKind): WaveDef {
  return {
    label: `Lab: ${kind}`,
    grid: 'large',
    expandAfterClear: false,
    spawns: LAB_SPAWNS.map((pos) => ({ kind, pos })),
  };
}

export const LAB_WAVES: Record<EnemyKind, WaveDef> = {
  grunt: makeLabWave('grunt'),
  runner: makeLabWave('runner'),
  brute: makeLabWave('brute'),
  dasher: makeLabWave('dasher'),
  striker: makeLabWave('striker'),
  gunner: makeLabWave('gunner'),
  launcher: makeLabWave('launcher'),
  torch: makeLabWave('torch'),
  toxic: makeLabWave('toxic'),
};

export function getWave(index: number): WaveDef {
  const wave = WAVES[index];
  if (!wave) {
    throw new Error(`Unknown wave index: ${index}`);
  }
  return wave;
}

export function getLabWave(kind: EnemyKind): WaveDef {
  return LAB_WAVES[kind];
}

export function getFinalWaveIndex(): number {
  return WAVES.length - 1;
}

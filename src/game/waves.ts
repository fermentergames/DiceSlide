import type { WaveDef } from './types';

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
    expandAfterClear: false,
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
    grid: 'small',
    expandAfterClear: false,
    spawns: [
      { kind: 'grunt', pos: { c: 0, r: 0 } },
      { kind: 'brute', pos: { c: 2, r: 0 } },
      { kind: 'grunt', pos: { c: 4, r: 0 } },
      { kind: 'runner', pos: { c: 4, r: 1 } },
      { kind: 'grunt', pos: { c: 0, r: 2 } },
      { kind: 'runner', pos: { c: 0, r: 3 } },
      { kind: 'grunt', pos: { c: 4, r: 3 } },
    ],
  },
];

export function getWave(index: number): WaveDef {
  const wave = WAVES[index];
  if (!wave) {
    throw new Error(`Unknown wave index: ${index}`);
  }
  return wave;
}

export function getFinalWaveIndex(): number {
  return WAVES.length - 1;
}

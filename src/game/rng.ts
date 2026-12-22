import { BALANCE } from './balance';

export interface RngStep {
  state: number;
  value: number;
}

/** Mulberry32 step returning a float in [0, 1). */
export function nextRandom(rngState: number): RngStep {
  const state = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { state, value };
}

export interface DieRoll {
  state: number;
  value: number;
}

export function rollDie(rngState: number, sides: number = BALANCE.dieSides): DieRoll {
  const step = nextRandom(rngState);
  return {
    state: step.state,
    value: 1 + Math.floor(step.value * sides),
  };
}

/** Stable local RNG for deterministic choices that must not disturb the main rack rng. */
export function createLocalRng(seed: number, ...salts: number[]): () => number {
  let state = seed >>> 0;
  for (const salt of salts) {
    state = (state ^ Math.imul((salt >>> 0) + 0x9e3779b9, 0x85ebca6b)) >>> 0;
    state = (state ^ (state >>> 13)) >>> 0;
  }
  return () => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
}

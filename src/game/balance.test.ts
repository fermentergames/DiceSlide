import { beforeEach, describe, expect, it } from 'vitest';
import { COMBAT_TUNING } from './balance';
import {
  runClassicSimulation,
  runSimulation,
  type BotPolicy,
  type SimulationResult,
} from './simulation';
import { INTRO_WAVE_COUNT } from './waveDirector';

function runSeeds(
  seeds: number[],
  policy: BotPolicy,
  maxActions?: number,
  maxWave?: number,
): SimulationResult[] {
  return seeds.map((seed) => runSimulation(seed, policy, maxActions, maxWave));
}

// This harness encodes the legacy mutual-retaliation balance baseline.
beforeEach(() => {
  COMBAT_TUNING.counterattack = true;
});

describe('balance harness (scripted bots)', () => {
  it('clears the intro wave sequence with the active policy on a fixed seed', () => {
    const result = runSimulation(5, 'active', 2000, INTRO_WAVE_COUNT);
    expect(result.won).toBe(true);
    expect(result.wavesCleared).toBeGreaterThanOrEqual(INTRO_WAVE_COUNT);
    expect(result.attacks).toBeGreaterThan(0);
    expect(result.killsByAttack).toBeGreaterThan(0);
  });

  it('is broadly able to clear the intro waves with active play across 80 seeds', () => {
    const results = runSeeds(
      Array.from({ length: 80 }, (_, index) => index + 1),
      'active',
      2000,
      INTRO_WAVE_COUNT,
    );
    const clears = results.filter((result) => result.wavesCleared >= INTRO_WAVE_COUNT).length;
    // Endless starts with a 6-die field cap; active play still clears a meaningful share of seeds.
    expect(clears / results.length).toBeGreaterThanOrEqual(0.4);
  }, 60000);

  it('shows a never-attack bunker policy falls early while the active policy clears and continues', () => {
    // Seeds that still clear the extended intro under the 6-die field cap.
    const seeds = [1, 5, 9, 14, 21];
    for (const seed of seeds) {
      const bunker = runSimulation(seed, 'bunker', 400);
      const active = runSimulation(seed, 'active', 2000, INTRO_WAVE_COUNT + 6);
      expect(bunker.attacks).toBe(0);
      expect(bunker.won).toBe(false);
      expect(bunker.wavesCleared).toBeLessThan(INTRO_WAVE_COUNT);
      expect(active.won).toBe(true);
      expect(active.wavesCleared).toBeGreaterThanOrEqual(INTRO_WAVE_COUNT + 6);
      expect(active.killsByAttack).toBeGreaterThan(0);
    }
  }, 60000);

  it('lets active Classic play outlast the bunker, reach the large board, and occasionally max a die', () => {
    const seeds = Array.from({ length: 40 }, (_, index) => index + 1);
    const active = seeds.map((seed) => runClassicSimulation(seed, 'active', 1500));
    const bunker = seeds.map((seed) => runClassicSimulation(seed, 'bunker', 1500));
    for (let index = 0; index < seeds.length; index += 1) {
      const activeRun = active[index];
      const bunkerRun = bunker[index];
      expect(activeRun).toBeDefined();
      expect(bunkerRun).toBeDefined();
      if (!activeRun || !bunkerRun) {
        continue;
      }
      expect(activeRun.attacks).toBeGreaterThan(0);
      expect(activeRun.surgeReached).toBeGreaterThanOrEqual(18);
      expect(bunkerRun.attacks).toBe(0);
      expect(bunkerRun.defeated).toBe(true);
      expect(bunkerRun.surgeReached).toBeLessThan(activeRun.surgeReached);
    }
    const averageActiveSurge =
      active.reduce((total, result) => total + result.surgeReached, 0) / active.length;
    expect(averageActiveSurge).toBeGreaterThanOrEqual(30);
    const maxedDice = active.filter((result) => result.maxDieLevel >= 6).length;
    expect(maxedDice).toBeGreaterThanOrEqual(4);
    const maxBunkerSurge = Math.max(...bunker.map((result) => result.surgeReached));
    expect(maxBunkerSurge).toBeLessThanOrEqual(25);
  }, 60000);

  it('stops a Classic run once the requested target surge is reached', () => {
    const run = runClassicSimulation(2, 'active', 1000, 10);
    expect(run.reachedLimit).toBe(true);
    expect(run.defeated).toBe(false);
    expect(run.surgeReached).toBeGreaterThanOrEqual(10);
  });
});

import { describe, expect, it } from 'vitest';
import { runSimulation, type BotPolicy, type SimulationResult } from './simulation';
import { INTRO_WAVE_COUNT } from './waveDirector';

function runSeeds(
  seeds: number[],
  policy: BotPolicy,
  maxActions?: number,
  maxWave?: number,
): SimulationResult[] {
  return seeds.map((seed) => runSimulation(seed, policy, maxActions, maxWave));
}

describe('balance harness (scripted bots)', () => {
  it('clears the intro wave sequence with the active policy on a fixed seed', () => {
    const result = runSimulation(2, 'active', 2000, INTRO_WAVE_COUNT);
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
    expect(clears / results.length).toBeGreaterThanOrEqual(0.85);
  }, 60000);

  it('shows a never-attack bunker policy falls early while the active policy clears and continues', () => {
    const seeds = [1, 2, 3, 4, 5];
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
});

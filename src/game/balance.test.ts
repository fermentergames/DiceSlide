import { describe, expect, it } from 'vitest';
import { COMBAT_TUNING } from './balance';
import { runSimulation, type BotPolicy, type SimulationResult } from './simulation';

function average(results: SimulationResult[], pick: (result: SimulationResult) => number): number {
  return results.reduce((sum, result) => sum + pick(result), 0) / results.length;
}

function runSeeds(
  seeds: number[],
  policy: BotPolicy,
  maxActions?: number,
): SimulationResult[] {
  return seeds.map((seed) =>
    maxActions === undefined
      ? runSimulation(seed, policy)
      : runSimulation(seed, policy, maxActions),
  );
}

describe('balance harness (scripted bots)', () => {
  it('clears all five waves with the active policy on a fixed seed', () => {
    const result = runSimulation(2, 'active');
    expect(result.won).toBe(true);
    expect(result.attacks).toBeGreaterThan(0);
    expect(result.killsByAttack).toBeGreaterThan(0);
  });

  it('is broadly winnable with active play across 80 seeds', () => {
    const results = runSeeds(
      Array.from({ length: 80 }, (_, index) => index + 1),
      'active',
    );
    const wins = results.filter((result) => result.won).length;
    expect(wins / results.length).toBeGreaterThanOrEqual(0.75);
  }, 60000);

  it('makes safe-window attacks plus initiative more efficient than turning both off', () => {
    const seeds = Array.from({ length: 20 }, (_, index) => index + 1);
    const original = { ...COMBAT_TUNING };
    try {
      COMBAT_TUNING.safeWindow = true;
      COMBAT_TUNING.initiativeBonus = 1;
      const withIncentives = runSeeds(seeds, 'active');
      COMBAT_TUNING.safeWindow = false;
      COMBAT_TUNING.initiativeBonus = 0;
      const withoutIncentives = runSeeds(seeds, 'active');
      expect(average(withIncentives, (result) => result.actions)).toBeLessThan(
        average(withoutIncentives, (result) => result.actions),
      );
      expect(average(withIncentives, (result) => result.diceLost)).toBeLessThanOrEqual(
        average(withoutIncentives, (result) => result.diceLost),
      );
    } finally {
      COMBAT_TUNING.safeWindow = original.safeWindow;
      COMBAT_TUNING.initiativeBonus = original.initiativeBonus;
    }
  }, 60000);

  it('shows a never-attack bunker policy cannot clear while the active policy does', () => {
    const seeds = [1, 2, 3, 4, 5];
    for (const seed of seeds) {
      const bunker = runSimulation(seed, 'bunker', 400);
      const active = runSimulation(seed, 'active');
      expect(bunker.attacks).toBe(0);
      expect(bunker.won).toBe(false);
      expect(active.won).toBe(true);
      expect(active.killsByAttack).toBeGreaterThan(0);
    }
  }, 60000);
});

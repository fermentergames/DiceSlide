import { describe, expect, it } from 'vitest';
import { BALANCE, CLASSIC_BALANCE, ENEMY_STATS, GRID_PRESETS, type ClassicEnemyKind } from './balance';
import {
  getClassicGridForCycle,
  getClassicLiveCap,
  getClassicSpawnGroup,
  getClassicSpawnInterval,
} from './classicDirector';
import { getCorePos, getEnemySpawnMaxRow, manhattan } from './grid';
import { validateWave } from './waveDirector';

describe('classic spawn director', () => {
  it('is deterministic per seed and cycle', () => {
    expect(getClassicSpawnGroup(1234, 17)).toEqual(getClassicSpawnGroup(1234, 17));
    expect(getClassicSpawnGroup(1234, 0)).toEqual(getClassicSpawnGroup(1234, 0));
  });

  it('opens with one Grunt and one Runner on the tiny board', () => {
    const first = getClassicSpawnGroup(2, 0);
    expect(first.label).toBe('Surge 1');
    expect(first.grid).toBe('tiny');
    expect(first.spawns.filter((spawn) => spawn.kind === 'grunt')).toHaveLength(1);
    expect(first.spawns.filter((spawn) => spawn.kind === 'runner')).toHaveLength(1);
    expect(first.spawns.every((spawn) => spawn.hpBonus === 0 && spawn.attackBonus === 0)).toBe(true);
  });

  it('grows the grid at cycles 4 and 12 and never past large', () => {
    expect(getClassicGridForCycle(0)).toBe('tiny');
    expect(getClassicGridForCycle(3)).toBe('tiny');
    expect(getClassicGridForCycle(4)).toBe('small');
    expect(getClassicGridForCycle(11)).toBe('small');
    expect(getClassicGridForCycle(12)).toBe('large');
    expect(getClassicGridForCycle(99)).toBe('large');
    expect(getClassicSpawnGroup(7, 4).grid).toBe('small');
    expect(getClassicSpawnGroup(7, 12).grid).toBe('large');
  });

  it('unlocks one new enemy kind at a time across the first seventeen surges', () => {
    const first = getClassicSpawnGroup(2, 0);
    const seen = new Set(first.spawns.map((spawn) => spawn.kind));
    for (let cycle = 1; cycle <= 16; cycle += 1) {
      const group = getClassicSpawnGroup(2, cycle);
      const kinds = new Set(group.spawns.map((spawn) => spawn.kind));
      const added = [...kinds].filter((kind) => !seen.has(kind));
      expect(added.length).toBeLessThanOrEqual(1);
      for (const kind of kinds) {
        seen.add(kind);
      }
    }
    expect(seen.size).toBe(8);
    expect(seen.has('crawler')).toBe(true);
    expect(seen.has('brute')).toBe(true);
  });

  it('respects budgets, group caps, and live caps by grid', () => {
    for (const seed of [1, 2, 3, 17, 99, 2026]) {
      for (let cycle = 1; cycle <= 60; cycle += 1) {
        const group = getClassicSpawnGroup(seed, cycle);
        expect(group.spawns.length).toBeLessThanOrEqual(CLASSIC_BALANCE.groupSizeMax);
        const totalCost = group.spawns.reduce(
          (sum, spawn) => sum + CLASSIC_BALANCE.costs[spawn.kind as ClassicEnemyKind],
          0,
        );
        const budget = Math.min(
          CLASSIC_BALANCE.groupBudgetMax,
          Math.floor(CLASSIC_BALANCE.groupBudgetBase + cycle * CLASSIC_BALANCE.groupBudgetPerCycle),
        );
        expect(totalCost).toBeLessThanOrEqual(budget);
        expect(group.spawns.filter((spawn) => spawn.kind === 'brute').length).toBeLessThanOrEqual(1);
        expect(group.spawns.length).toBeGreaterThan(0);
        const kinds = new Set(group.spawns.map((spawn) => spawn.kind as ClassicEnemyKind));
        for (const kind of kinds) {
          expect(CLASSIC_BALANCE.unlockCycle[kind]).toBeLessThanOrEqual(cycle);
        }
      }
    }
    expect(getClassicLiveCap(GRID_PRESETS.tiny)).toBe(5);
    expect(getClassicLiveCap(GRID_PRESETS.small)).toBe(8);
    expect(getClassicLiveCap(GRID_PRESETS.large)).toBe(10);
  });

  it('keeps every generated surge valid and fair on its cycle board', () => {
    for (const seed of [1, 2, 3, 17, 99, 2026]) {
      for (let cycle = 0; cycle <= 60; cycle += 1) {
        const group = getClassicSpawnGroup(seed, cycle);
        const validation = validateWave(group);
        expect(validation, `seed ${seed} cycle ${cycle}: ${validation.reason}`).toMatchObject({
          ok: true,
        });
        const core = getCorePos(GRID_PRESETS[group.grid]);
        const size = GRID_PRESETS[group.grid];
        const forbiddenRow = size.rows - BALANCE.deployRows - 1;
        const topThirdMaxRow = getEnemySpawnMaxRow(size);
        for (const spawn of group.spawns) {
          expect(manhattan(spawn.pos, core)).toBeGreaterThanOrEqual(3);
          expect(spawn.pos.r).toBeLessThanOrEqual(topThirdMaxRow);
          expect(spawn.pos.r).toBeLessThan(forbiddenRow);
          if (ENEMY_STATS[spawn.kind].diagonalMovement) {
            expect((spawn.pos.c + spawn.pos.r) % 2).toBe((core.c + core.r) % 2);
          }
        }
      }
    }
  });

  it('scales HP every fifteen cycles and attack every thirty, with the Brute adjustment', () => {
    const cycleFifteen = getClassicSpawnGroup(3, 15);
    expect(
      cycleFifteen.spawns.every((spawn) => spawn.hpBonus === 1 && spawn.attackBonus === 0),
    ).toBe(true);
    const cycleThirty = getClassicSpawnGroup(3, 30);
    expect(
      cycleThirty.spawns.every((spawn) =>
        spawn.kind === 'brute'
          ? spawn.hpBonus === 1 && spawn.attackBonus === -1
          : spawn.hpBonus === 2 && spawn.attackBonus === 1,
      ),
    ).toBe(true);
    let foundBrute = false;
    for (let seed = 0; seed < 200 && !foundBrute; seed += 1) {
      const group = getClassicSpawnGroup(seed, 16);
      const brute = group.spawns.find((spawn) => spawn.kind === 'brute');
      if (brute) {
        foundBrute = true;
        expect(brute.hpBonus).toBe(0);
        expect(brute.attackBonus).toBe(-2);
      }
    }
    expect(foundBrute).toBe(true);
  });

  it('keeps the four-turn clock until cycle 12, then tightens to three turns', () => {
    expect(getClassicSpawnInterval(0)).toBe(4);
    expect(getClassicSpawnInterval(11)).toBe(4);
    expect(getClassicSpawnInterval(12)).toBe(3);
    expect(getClassicSpawnInterval(40)).toBe(3);
  });
});

import { describe, expect, it } from 'vitest';
import { BALANCE, GRID_PRESETS } from './balance';
import { getCorePos } from './grid';
import { chooseEnemyStep, computeDistanceField, distanceToCore, nextStep } from './pathing';
import { createInitialState } from './rules';
import type { Enemy, GameState, PlayerDie, Pos } from './types';

function makeEnemy(
  id: number,
  pos: Pos,
  value = 3,
  speed = 2,
  countdown = speed,
  kind: Enemy['kind'] = 'runner',
): Enemy {
  return { id, kind, pos, value, speed, countdown, intent: null };
}

function makeDie(id: number, pos: Pos, value: number): PlayerDie {
  return { id, pos, value };
}

function makeState(overrides: Partial<GameState>): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS.small };
  return {
    ...base,
    grid,
    core: { pos: getCorePos(grid), hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
    dice: [],
    enemies: [],
    pendingRoll: null,
    ...overrides,
  };
}

describe('pathfinding', () => {
  it('walks straight toward the Core on an empty board', () => {
    const state = makeState({});
    expect(nextStep(state, { c: 2, r: 0 })).toEqual({ c: 2, r: 1 });
    // Equal-cost ties prefer moving down first, then left, right, up.
    expect(nextStep(state, { c: 0, r: 0 })).toEqual({ c: 0, r: 1 });
    expect(distanceToCore(state, { c: 2, r: 0 })).toBe(5);
    expect(nextStep(state, state.core.pos)).toBeNull();
  });

  it('prefers an open detour around a lone die', () => {
    const state = makeState({ dice: [makeDie(1, { c: 2, r: 4 }, 5)] });
    const step = nextStep(state, { c: 2, r: 3 });
    expect(step).not.toEqual({ c: 2, r: 4 });
    expect(step).toEqual({ c: 1, r: 3 });
  });

  it('pushes through a dice wall when a detour would cost more', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 4 }, 4),
        makeDie(2, { c: 1, r: 4 }, 4),
        makeDie(3, { c: 2, r: 4 }, 4),
        makeDie(4, { c: 3, r: 4 }, 4),
      ],
    });
    expect(nextStep(state, { c: 2, r: 3 })).toEqual({ c: 2, r: 4 });
  });

  it('marks every cell finite even when the Core is surrounded by dice', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 1, r: 5 }, 9),
        makeDie(2, { c: 3, r: 5 }, 9),
        makeDie(3, { c: 2, r: 4 }, 9),
      ],
    });
    const field = computeDistanceField(state);
    expect(field.size).toBe(state.grid.cols * state.grid.rows);
    for (const value of field.values()) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(nextStep(state, { c: 2, r: 3 })).toEqual({ c: 2, r: 4 });
    expect(nextStep(state, { c: 2, r: 4 })).toEqual({ c: 2, r: 5 });
  });

  it('works on the tiny 3x5 starting grid', () => {
    const grid = { ...GRID_PRESETS.tiny };
    const core = getCorePos(grid);
    expect(core).toEqual({ c: 1, r: 4 });
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
      enemies: [makeEnemy(1, { c: 1, r: 0 }, 3, 2)],
    });
    expect(nextStep(state, { c: 1, r: 0 })).toEqual({ c: 1, r: 1 });
    expect(distanceToCore(state, { c: 1, r: 0 })).toBe(4);
  });

  it('works on the expanded 7x8 grid', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    expect(core).toEqual({ c: 3, r: 7 });
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
      enemies: [makeEnemy(1, { c: 3, r: 0 }, 3, 2)],
    });
    expect(nextStep(state, { c: 3, r: 0 })).toEqual({ c: 3, r: 1 });
  });

  it('lets hunter enemies step toward strictly weaker dice instead of the Core', () => {
    const state = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 1)] });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 2, 2, 2, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 1, r: 0 });
    const brute = makeEnemy(2, { c: 0, r: 0 }, 6, 3, 3, 'brute');
    expect(chooseEnemyStep(state, brute)).toEqual({ c: 1, r: 0 });
  });

  it('ignores equal or stronger dice and keeps non-hunters Core-focused', () => {
    const equalState = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 2)] });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 2, 2, 2, 'grunt');
    expect(chooseEnemyStep(equalState, grunt)).toEqual(nextStep(equalState, grunt.pos));

    const runnerState = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 1)] });
    const runner = makeEnemy(2, { c: 0, r: 0 }, 2, 1, 1, 'runner');
    expect(chooseEnemyStep(runnerState, runner)).toEqual(nextStep(runnerState, runner.pos));
  });

  it('picks the nearest beatable die when a hunter has several prey', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 3, r: 0 }, 1), makeDie(2, { c: 0, r: 2 }, 1)],
    });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 2, 2, 2, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 0, r: 1 });
  });
});

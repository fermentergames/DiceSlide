import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS, NEARBY_DICE_AGGRO_ENEMY_KINDS } from './balance';
import { getCorePos } from './grid';
import {
  chooseEnemyStep,
  chooseRhinoHeading,
  computeDistanceField,
  distanceToCore,
  nextStep,
  planEnemyIntent,
} from './pathing';
import { createInitialState } from './rules';
import { emptyDieBuffs } from './tactics';
import type { Enemy, EnemyKind, GameState, PlayerDie, Pos } from './types';

function makeEnemy(
  id: number,
  pos: Pos,
  kind: EnemyKind = 'runner',
  overrides: Partial<Enemy> = {},
): Enemy {
  const stats = ENEMY_STATS[kind];
  return {
    id,
    kind,
    pos,
    hp: stats.hp,
    maxHp: stats.hp,
    attack: stats.attack,
    speed: stats.speed,
    countdown: stats.speed,
    intent: null,
    ...overrides,
  };
}

function makeDie(id: number, pos: Pos, level: number, hp = level): PlayerDie {
  return { id, pos, level, hp, buffs: emptyDieBuffs() };
}

function makeState(overrides: Partial<GameState>): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS.small };
  return {
    ...base,
    grid,
    core: { pos: getCorePos(grid), hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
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

  it('treats wall and void terrain as impassable and can cut off the Core', () => {
    const state = makeState({
      terrain: [
        { pos: { c: 0, r: 4 }, kind: 'wall' },
        { pos: { c: 1, r: 4 }, kind: 'wall' },
        { pos: { c: 2, r: 4 }, kind: 'void' },
        { pos: { c: 3, r: 4 }, kind: 'wall' },
        { pos: { c: 4, r: 4 }, kind: 'wall' },
      ],
    });
    expect(distanceToCore(state, { c: 2, r: 3 })).toBe(Number.POSITIVE_INFINITY);
    expect(nextStep(state, { c: 2, r: 3 })).toBeNull();
  });

  it('works on the tiny 3x5 starting grid', () => {
    const grid = { ...GRID_PRESETS.tiny };
    const core = getCorePos(grid);
    expect(core).toEqual({ c: 1, r: 4 });
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [makeEnemy(1, { c: 1, r: 0 }, 'grunt')],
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
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [makeEnemy(1, { c: 3, r: 0 }, 'grunt')],
    });
    expect(nextStep(state, { c: 3, r: 0 })).toEqual({ c: 3, r: 1 });
  });

  it('lets hunter enemies step toward dice they kill while surviving the counterattack', () => {
    const state = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 1, 1)] });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 1, r: 0 });
    const brute = makeEnemy(2, { c: 0, r: 0 }, 'brute');
    expect(chooseEnemyStep(state, brute)).toEqual({ c: 1, r: 0 });
  });

  it('pursues any die within 2 path steps regardless of matchup', () => {
    const equalState = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 3, 3)] });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 'grunt');
    expect(chooseEnemyStep(equalState, grunt)).toEqual({ c: 1, r: 0 });

    const runnerState = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 5, 5)] });
    const runner = makeEnemy(2, { c: 0, r: 0 }, 'runner');
    expect(chooseEnemyStep(runnerState, runner)).toEqual({ c: 1, r: 0 });
  });

  it('keeps non-hunters Core-focused when dice are beyond 2 path steps', () => {
    const state = makeState({ dice: [makeDie(1, { c: 3, r: 0 }, 1, 1)] });
    const runner = makeEnemy(2, { c: 0, r: 0 }, 'runner');
    expect(chooseEnemyStep(state, runner)).toEqual(nextStep(state, runner.pos));
  });

  it('goes for the Core when it is the same path distance as a nearby die', () => {
    for (const kind of ['runner', 'grunt'] as const) {
      const enemy = makeEnemy(1, { c: 2, r: 3 }, kind);
      const state = makeState({
        enemies: [enemy],
        dice: [makeDie(1, { c: 0, r: 3 }, 1, 1)],
      });
      expect(chooseEnemyStep(state, enemy), kind).toEqual({ c: 2, r: 4 });
    }
  });

  it('goes for the Core when it is closer than a nearby die', () => {
    const enemy = makeEnemy(1, { c: 2, r: 4 }, 'runner');
    const state = makeState({
      enemies: [enemy],
      dice: [makeDie(1, { c: 0, r: 4 }, 5, 5)],
    });
    expect(chooseEnemyStep(state, enemy)).toEqual({ c: 2, r: 5 });
  });

  it('keeps puzzle-mode walkers on their legacy Core routes', () => {
    const state = makeState({
      mode: 'puzzle',
      dice: [makeDie(1, { c: 2, r: 0 }, 5, 5)],
    });
    const runner = makeEnemy(2, { c: 0, r: 0 }, 'runner');
    expect(chooseEnemyStep(state, runner)).toEqual(nextStep(state, runner.pos));
  });

  it('pursues a nearby die even when it would survive the counterattack', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 0 }, 4, 1)],
      catalysts: ['lastStand'],
    });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 1, r: 0 });
  });

  it('prioritizes a nearby die over a distant beatable die', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 0 }, 5, 5),
        makeDie(2, { c: 0, r: 3 }, 1, 1),
      ],
    });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 1, r: 0 });
  });

  it('does not count a die as nearby when the 2-step path is blocked', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 0 }, 1, 1)],
      terrain: [{ pos: { c: 1, r: 0 }, kind: 'wall' }],
    });
    const runner = makeEnemy(1, { c: 0, r: 0 }, 'runner');
    expect(chooseEnemyStep(state, runner)).toEqual(nextStep(state, runner.pos));
  });

  it('gives every walker kind nearby aggro, including Runner', () => {
    for (const kind of NEARBY_DICE_AGGRO_ENEMY_KINDS) {
      const enemy = makeEnemy(1, { c: 0, r: 0 }, kind);
      const state = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 5, 5)], enemies: [enemy] });
      expect(chooseEnemyStep(state, enemy), kind).toEqual({ c: 1, r: 0 });
    }
  });

  it('does not apply walker nearby aggro to excluded special attackers', () => {
    for (const kind of ['gunner', 'launcher', 'flameThrower', 'trident', 'cross', 'rhino'] as const) {
      const enemy = makeEnemy(1, { c: 0, r: 0 }, kind);
      const state = makeState({ dice: [makeDie(1, { c: 2, r: 0 }, 1, 1)], enemies: [enemy] });
      expect(chooseEnemyStep(state, enemy), kind).toEqual(nextStep(state, enemy.pos));
    }
  });

  it('picks the nearest beatable die when a hunter has several prey', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 3, r: 0 }, 1, 1), makeDie(2, { c: 0, r: 2 }, 1, 1)],
    });
    const grunt = makeEnemy(1, { c: 0, r: 0 }, 'grunt');
    expect(chooseEnemyStep(state, grunt)).toEqual({ c: 0, r: 1 });
  });
});

describe('enemy plans', () => {
  it('plans two path cells for a dasher', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const dasher = makeEnemy(1, { c: 0, r: 0 }, 'dasher');
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [dasher],
    });
    const plan = planEnemyIntent(state, dasher);
    expect(plan?.kind).toBe('move');
    if (plan?.kind === 'move') {
      expect(plan.path).toHaveLength(2);
      expect(plan.path[0]).toEqual({ c: 0, r: 1 });
      expect(plan.path[1]).toEqual({ c: 0, r: 2 });
    }
  });

  it('keeps a dasher path straight when its straight continuation is blocked', () => {
    const dasher = makeEnemy(1, { c: 2, r: 1 }, 'dasher');
    const state = makeState({
      enemies: [dasher],
      terrain: [{ pos: { c: 2, r: 3 }, kind: 'wall' }],
    });
    expect(planEnemyIntent(state, dasher)).toEqual({
      kind: 'move',
      path: [{ c: 2, r: 2 }],
    });
  });

  it('plans no intent for stunned enemies', () => {
    const grunt = makeEnemy(1, { c: 2, r: 3 }, 'grunt', {
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    const state = makeState({ enemies: [grunt] });
    expect(planEnemyIntent(state, grunt)).toBeNull();
  });

  it('plans a Runner into a nearby die before heading for the Core', () => {
    const runner = makeEnemy(1, { c: 1, r: 0 }, 'runner');
    const state = makeState({
      enemies: [runner],
      dice: [makeDie(1, { c: 2, r: 0 }, 5, 5)],
    });
    expect(planEnemyIntent(state, runner)).toEqual({
      kind: 'move',
      path: [{ c: 2, r: 0 }],
    });
  });

  it('sends a rhino toward the nearest die when tied with the Core', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 1 }, 1, 1)],
    });
    expect(chooseRhinoHeading(state, { c: 2, r: 2 })).toEqual({ c: -1, r: 0 });
  });

  it('avoids an immediate enemy collision when another heading is usable', () => {
    const rhino = makeEnemy(1, { c: 2, r: 2 }, 'rhino');
    const blocker = makeEnemy(2, { c: 2, r: 3 }, 'grunt');
    const state = makeState({ enemies: [rhino, blocker] });
    expect(chooseRhinoHeading(state, rhino.pos)).toEqual({ c: -1, r: 0 });
  });

  it('routes around an allied enemy when a blocked replan asks to avoid allies', () => {
    const enemy = makeEnemy(1, { c: 2, r: 3 }, 'runner');
    const ally = makeEnemy(2, { c: 2, r: 4 }, 'runner');
    const state = makeState({ enemies: [enemy, ally] });
    expect(chooseEnemyStep(state, enemy)).toEqual({ c: 2, r: 4 });
    expect(chooseEnemyStep(state, enemy, enemy.pos, true)).toEqual({ c: 1, r: 3 });
  });

  it('picks a diagonal strike only for a beatable diagonal die', () => {
    const striker = makeEnemy(1, { c: 1, r: 2 }, 'striker');
    const weakState = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 1, 1)],
      enemies: [striker],
    });
    const weakPlan = planEnemyIntent(weakState, striker);
    expect(weakPlan).toEqual({ kind: 'diagonal', target: { c: 2, r: 3 } });

    const strongState = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5, 5)],
      enemies: [striker],
    });
    const strongPlan = planEnemyIntent(strongState, striker);
    expect(strongPlan?.kind).toBe('move');
  });

  it('walks diagonally and bypasses adjacent units at the corner', () => {
    const state = makeState({
      enemies: [
        makeEnemy(1, { c: 0, r: 3 }, 'striker'),
        makeEnemy(2, { c: 1, r: 3 }, 'grunt'),
        makeEnemy(3, { c: 0, r: 4 }, 'grunt'),
      ],
    });
    const striker = state.enemies[0]!;
    expect(chooseEnemyStep(state, striker)).toEqual({ c: 1, r: 4 });
  });

  it('blocks diagonal corner-cutting through terrain', () => {
    const state = makeState({
      enemies: [makeEnemy(1, { c: 0, r: 3 }, 'striker')],
      terrain: [{ pos: { c: 1, r: 3 }, kind: 'wall' }],
    });
    const striker = state.enemies[0]!;
    const step = chooseEnemyStep(state, striker);
    expect(step).not.toEqual({ c: 1, r: 4 });
  });

  it('still takes a diagonal step when a diagonal walker has no Core path', () => {
    const state = makeState({});
    const offParity = makeEnemy(1, { c: 1, r: 1 }, 'striker');
    const step = chooseEnemyStep(state, offParity);
    expect(step).not.toBeNull();
    expect(Math.abs((step?.c ?? 1) - 1)).toBe(1);
    expect(Math.abs((step?.r ?? 1) - 1)).toBe(1);
  });

  it('gunners and launchers aim down the Core lane even through other enemies', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const gunner = makeEnemy(1, { c: 3, r: 0 }, 'gunner');
    const launcher = makeEnemy(2, { c: 3, r: 0 }, 'launcher');
    const blocker = makeEnemy(3, { c: 3, r: 3 }, 'grunt');
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [gunner, blocker],
    });
    expect(planEnemyIntent(state, gunner)).toEqual({
      kind: 'shoot',
      dir: { c: 0, r: 1 },
    });

    const launcherState = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [launcher, blocker],
    });
    expect(planEnemyIntent(launcherState, launcher)).toEqual({
      kind: 'launch',
      dir: { c: 0, r: 1 },
    });
  });

  it('ranged enemies move toward the Core when no lane target exists', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const gunner = makeEnemy(1, { c: 0, r: 0 }, 'gunner');
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [gunner],
    });
    const plan = planEnemyIntent(state, gunner);
    expect(plan?.kind).toBe('move');
  });
});

describe('gunner positioning', () => {
  it('sidesteps to line up on the nearest die before shooting', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const gunner = makeEnemy(1, { c: 0, r: 0 }, 'gunner');
    const die = makeDie(1, { c: 2, r: 1 }, 5);
    const state = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [gunner],
      dice: [die],
    });
    expect(planEnemyIntent(state, gunner)).toEqual({ kind: 'move', path: [{ c: 0, r: 1 }] });

    const lined = makeEnemy(1, { c: 0, r: 1 }, 'gunner');
    const linedState = makeState({
      grid,
      core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      enemies: [lined],
      dice: [die],
    });
    expect(planEnemyIntent(linedState, lined)).toEqual({
      kind: 'shoot',
      dir: { c: 1, r: 0 },
    });
  });
});

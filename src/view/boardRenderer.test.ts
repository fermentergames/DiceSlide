import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS } from '../game/balance';
import { getCorePos } from '../game/grid';
import { planEnemyIntent } from '../game/pathing';
import { createInitialState } from '../game/rules';
import { getEnemyIntents, type EnemyIntent } from '../game/selectors';
import type { Enemy, EnemyKind, GameState, Pos } from '../game/types';
import { resolveIntentArrow } from './boardRenderer';

function makeEnemy(
  kind: EnemyKind,
  id: number,
  pos: Pos,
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

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS.small };
  const corePos = getCorePos(grid);
  return {
    ...base,
    grid,
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, wardNext: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    ...overrides,
  };
}

describe('resolveIntentArrow', () => {
  it('keeps a blocked move intent arrow pointed at the blocked tile', () => {
    const runner = makeEnemy('runner', 1, { c: 2, r: 3 }, { countdown: 1 });
    const blocker = makeEnemy('grunt', 2, { c: 2, r: 4 }, { countdown: 2 });
    const state = makeState({ enemies: [runner, blocker] });
    runner.intent = planEnemyIntent(state, runner);
    expect(runner.intent).toEqual({ kind: 'move', path: [{ c: 2, r: 4 }] });

    const intent = getEnemyIntents(state).find((entry) => entry.enemyId === runner.id);
    expect(intent).toMatchObject({ actsNextAction: true, preview: { kind: 'wait' } });
    expect(resolveIntentArrow(state, runner.pos, intent!)).toEqual({
      target: { c: 2, r: 4 },
      spawnMarker: null,
    });
  });

  it('targets the planned destination for an unblocked move', () => {
    const runner = makeEnemy('runner', 1, { c: 2, r: 3 }, { countdown: 1 });
    const state = makeState({ enemies: [runner] });
    runner.intent = planEnemyIntent(state, runner);
    const intent = getEnemyIntents(state).find((entry) => entry.enemyId === runner.id);
    expect(intent).toMatchObject({
      actsNextAction: true,
      preview: { kind: 'move', to: { c: 2, r: 4 } },
    });
    expect(resolveIntentArrow(state, runner.pos, intent!)).toEqual({
      target: { c: 2, r: 4 },
      spawnMarker: null,
    });
  });

  it('reports stunned enemies with no countdown, intent, or arrow', () => {
    const rhino = makeEnemy('rhino', 1, { c: 2, r: 3 }, {
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    const state = makeState({ enemies: [rhino] });
    const intent = getEnemyIntents(state).find((entry) => entry.enemyId === 1);
    expect(intent).toMatchObject({
      countdown: 0,
      stunned: true,
      actsNextAction: false,
      plan: null,
      preview: null,
    });
    expect(resolveIntentArrow(state, rhino.pos, intent!).target).toBeNull();
  });

  it('still clears the arrow for non-move wait previews', () => {
    const state = makeState();
    const intent: EnemyIntent = {
      enemyId: 1,
      countdown: 1,
      stunned: false,
      actsNextAction: true,
      plan: { kind: 'shoot', dir: { c: 1, r: 0 } },
      preview: { kind: 'wait' },
    };
    expect(resolveIntentArrow(state, { c: 2, r: 3 }, intent).target).toBeNull();
  });
});

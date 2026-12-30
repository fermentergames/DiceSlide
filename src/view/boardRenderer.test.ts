import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS } from '../game/balance';
import { getCorePos } from '../game/grid';
import { planEnemyIntent } from '../game/pathing';
import { createInitialState } from '../game/rules';
import { getEnemyIntents, type EnemyIntent } from '../game/selectors';
import type { Enemy, EnemyKind, GameState, Pos } from '../game/types';
import { coreLinkFrame, enemyVisualScale, getCornerStrideCueCells, hpSegmentDividers, resolveIntentArrow, STUN_SPIN_PERIOD_MS, stunSpinAngle, triggerAreaFrame, triggerHighlightFrame } from './boardRenderer';
import { getDieLevelTint } from './theme';
import {
  CORE_LINK_BEAT_MS,
  CORE_LINK_TRAIL_MS,
  CORE_LINK_TRAVEL_MS,
} from './triggerPresentation';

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
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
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

describe('boss visual scaling', () => {
  it('draws boss enemies at 1.3x normal scale', () => {
    expect(enemyVisualScale(1, false)).toBe(1);
    expect(enemyVisualScale(1, true)).toBeCloseTo(1.3);
    expect(enemyVisualScale(0.5, true)).toBeCloseTo(0.65);
    expect(enemyVisualScale(1.25, false)).toBe(1.25);
  });
});

describe('getDieLevelTint', () => {
  it('uses a distinct light tint for each pip level 1-6', () => {
    const tints = [1, 2, 3, 4, 5, 6].map((level) => getDieLevelTint(level));
    expect(new Set(tints).size).toBe(6);
  });

  it('deepens to gold for Lv7-12 and red for Lv13+', () => {
    expect(getDieLevelTint(7)).toBe(getDieLevelTint(12));
    expect(getDieLevelTint(13)).toBe(getDieLevelTint(25));
    expect(getDieLevelTint(7)).not.toBe(getDieLevelTint(13));
    expect(getDieLevelTint(0)).toBe(getDieLevelTint(1));
  });
});

describe('hpSegmentDividers', () => {
  it('omits dividers when the bar holds a single HP segment', () => {
    expect(hpSegmentDividers(1, 10, 30)).toEqual([]);
    expect(hpSegmentDividers(0, 10, 30)).toEqual([]);
    expect(hpSegmentDividers(4, 10, 0)).toEqual([]);
  });

  it('places one divider per integer HP boundary', () => {
    expect(hpSegmentDividers(4, 10, 40)).toEqual([20, 30, 40]);
    expect(hpSegmentDividers(3, 0, 30)).toEqual([10, 20]);
  });

  it('steps dividers when single-HP segments would be too narrow to read', () => {
    // 10 HP across 15px is 1.5px per segment; only every 2nd boundary fits 2px spacing.
    expect(hpSegmentDividers(10, 0, 15)).toEqual([3, 6, 9, 12]);
    // Too narrow for even a stepped divider.
    expect(hpSegmentDividers(2, 0, 1)).toEqual([]);
  });
});

describe('stunSpinAngle', () => {
  it('holds the spiral still when reduced motion is enabled', () => {
    expect(stunSpinAngle(0, true)).toBe(0);
    expect(stunSpinAngle(700, true)).toBe(0);
  });

  it('advances through a full turn and wraps', () => {
    expect(stunSpinAngle(0, false)).toBe(0);
    expect(stunSpinAngle(STUN_SPIN_PERIOD_MS / 2, false)).toBeCloseTo(Math.PI);
    expect(stunSpinAngle(STUN_SPIN_PERIOD_MS, false)).toBeCloseTo(0);
    expect(stunSpinAngle(STUN_SPIN_PERIOD_MS * 2.25, false)).toBeCloseTo(Math.PI / 2);
    expect(stunSpinAngle(-STUN_SPIN_PERIOD_MS / 4, false)).toBeCloseTo(Math.PI * 1.5);
  });
});

describe('getCornerStrideCueCells', () => {
  it('returns all usable corners when Corner Stride is owned in endless', () => {
    const state = makeState({ mode: 'endless', catalysts: ['cornerStride'], terrain: [] });
    const { rows, cols } = state.grid;
    expect(getCornerStrideCueCells(state)).toEqual([
      { c: 0, r: 0 },
      { c: cols - 1, r: 0 },
      { c: 0, r: rows - 1 },
      { c: cols - 1, r: rows - 1 },
    ]);
  });

  it('skips terrain-blocked corners and ignores missing catalysts or other modes', () => {
    const blocked = makeState({
      mode: 'endless',
      catalysts: ['cornerStride'],
      terrain: [{ pos: { c: 0, r: 0 }, kind: 'wall' }],
    });
    const cells = getCornerStrideCueCells(blocked);
    expect(cells).not.toContainEqual({ c: 0, r: 0 });
    expect(cells).toHaveLength(3);

    expect(getCornerStrideCueCells(makeState({ mode: 'endless', catalysts: [] }))).toEqual([]);
    expect(
      getCornerStrideCueCells(makeState({ mode: 'classic', catalysts: ['cornerStride'] })),
    ).toEqual([]);
  });
});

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

describe('triggerAreaFrame', () => {
  it('holds the footprint readable for most of its life, then fades to zero', () => {
    const start = triggerAreaFrame(0);
    const held = triggerAreaFrame(0.6);
    const fading = triggerAreaFrame(0.85);
    const end = triggerAreaFrame(1);
    expect(start.tileFillAlpha).toBeGreaterThan(0);
    expect(held.tileFillAlpha).toBeGreaterThan(0);
    expect(fading.tileFillAlpha).toBeLessThan(held.tileFillAlpha);
    expect(end.tileFillAlpha).toBe(0);
    expect(end.tileStrokeAlpha).toBe(0);
  });
});

describe('triggerHighlightFrame', () => {
  it('fades all trigger highlight layers to zero without an alpha floor', () => {
    const start = triggerHighlightFrame(0);
    const mid = triggerHighlightFrame(0.5);
    const end = triggerHighlightFrame(1);
    expect(start.tileFillAlpha).toBeGreaterThan(0);
    expect(start.tileStrokeAlpha).toBeGreaterThan(0);
    expect(mid.tileFillAlpha).toBeLessThan(start.tileFillAlpha);
    expect(mid.tileStrokeAlpha).toBeLessThan(start.tileStrokeAlpha);
    expect(end.tileFillAlpha).toBe(0);
    expect(end.tileStrokeAlpha).toBe(0);
    expect(end.ringAlpha).toBe(0);
    expect(end.ringRadiusFactor).toBeGreaterThan(start.ringRadiusFactor);
  });

  it('does not keep a visible floor near the end even at the pulse peak', () => {
    const nearEnd = triggerHighlightFrame(0.99, 1);
    expect(nearEnd.tileStrokeAlpha).toBeGreaterThan(0);
    expect(nearEnd.tileStrokeAlpha).toBeLessThan(0.02);
    expect(nearEnd.tileFillAlpha).toBeLessThan(0.01);
    expect(triggerHighlightFrame(1, 1).tileStrokeAlpha).toBe(0);
  });
});

describe('coreLinkFrame', () => {
  it('reaches the die before the buff beat and fades out after it', () => {
    expect(coreLinkFrame(-1)).toBeNull();
    expect(coreLinkFrame(0)).toMatchObject({ travel: 0, alpha: 1, headAlpha: 1 });
    expect(coreLinkFrame(CORE_LINK_TRAVEL_MS)?.travel).toBe(1);
    const linked = coreLinkFrame(CORE_LINK_BEAT_MS);
    expect(linked?.travel).toBe(1);
    expect(linked?.alpha).toBe(1);
    expect(linked?.headAlpha).toBe(1);

    const fading = coreLinkFrame(CORE_LINK_BEAT_MS + 150);
    expect(fading?.alpha).toBeLessThan(1);
    expect(fading?.headAlpha).toBeLessThan(1);
    expect(coreLinkFrame(CORE_LINK_TRAIL_MS - 1)?.alpha).toBeLessThan(0.05);
    expect(coreLinkFrame(CORE_LINK_TRAIL_MS)).toBeNull();
  });
});

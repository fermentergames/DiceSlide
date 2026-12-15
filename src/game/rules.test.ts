import { describe, expect, it } from 'vitest';
import { BALANCE, GRID_PRESETS } from './balance';
import { getCorePos, getDeployCells } from './grid';
import { rollDie } from './rng';
import { createInitialState, dispatch, dispatchPlayerAction, resolveEnemyPhase } from './rules';
import {
  getEnemyIntents,
  getMergeHighlights,
  getValidAttackTargets,
  getValidMoveTargets,
} from './selectors';
import { getEmptyDeployCells, getNextDieValue, getRollAvailability } from './supply';
import type { Enemy, GameEvent, GameState, PlayerDie, Pos } from './types';
import { WAVES } from './waves';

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

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base = createInitialState(13579);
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

const idleEnemy = (id = 900): Enemy => makeEnemy(id, { c: 0, r: 0 }, 3, 3, 3);

function eventTypes(events: GameEvent[]): string[] {
  return events.map((event) => event.type);
}

describe('setup and RNG', () => {
  it('creates the tiny 3x5 starting board with Wave 1 ready', () => {
    const state = createInitialState(123);
    expect(state.grid).toEqual({ cols: 3, rows: 5 });
    expect(state.core).toEqual({ pos: { c: 1, r: 4 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp });
    expect(state.enemies).toHaveLength(3);
    for (const enemy of state.enemies) {
      expect(enemy.intent).not.toBeNull();
    }
    expect(state.energy).toBe(BALANCE.startingEnergy);
    expect(state.waveIndex).toBe(0);
    expect(state.phase).toBe('playing');
  });

  it('produces deterministic dice with values 1, 2, or 3', () => {
    const a = rollDie(12345);
    const b = rollDie(12345);
    expect(a).toEqual(b);
    expect(a.value).toBeGreaterThanOrEqual(1);
    expect(a.value).toBeLessThanOrEqual(3);
    const values = new Set<number>();
    let cursor = 12345;
    for (let i = 0; i < 200; i += 1) {
      const roll = rollDie(cursor);
      cursor = roll.state;
      values.add(roll.value);
    }
    expect([...values].sort()).toEqual([1, 2, 3]);
  });

  it('keeps every wave spawn on an edge outside the deploy zone and unique', () => {
    for (const wave of WAVES) {
      const grid = GRID_PRESETS[wave.grid];
      const core = getCorePos(grid);
      const deployKeys = new Set(getDeployCells(grid, core).map((pos) => `${pos.c},${pos.r}`));
      const spawnKeys = new Set<string>();
      for (const spawn of wave.spawns) {
        const { c, r } = spawn.pos;
        const edge = c === 0 || c === grid.cols - 1 || r === 0 || r === grid.rows - 1;
        expect(edge, `${wave.label} spawn ${c},${r} should be on an edge`).toBe(true);
        expect(deployKeys.has(`${c},${r}`), `${wave.label} spawn ${c},${r} in deploy zone`).toBe(false);
        expect(spawnKeys.has(`${c},${r}`), `${wave.label} duplicate spawn`).toBe(false);
        spawnKeys.add(`${c},${r}`);
      }
    }
  });
});

describe('placing and energy', () => {
  it('previews the next die, arms placement without ticking, then places it and ticks once', () => {
    const state = makeState({ enemies: [idleEnemy()] });
    const firstRoll = rollDie(state.rngState);
    const secondRoll = rollDie(firstRoll.state);
    const preview = getNextDieValue(state);
    expect(preview).toBe(firstRoll.value);
    expect(preview).toBeGreaterThanOrEqual(1);
    expect(preview).toBeLessThanOrEqual(3);
    expect(getNextDieValue(state)).toBe(preview);

    const armed = dispatch(state, { type: 'rollDie' });
    expect(armed.changed).toBe(true);
    expect(armed.events).toEqual([{ type: 'placementStarted', value: preview }]);
    expect(armed.state.energy).toBe(BALANCE.startingEnergy - BALANCE.deployCost);
    expect(armed.state.pendingRoll?.value).toBe(preview);
    expect(armed.state.rngState).toBe(state.rngState);
    expect(armed.state.actionsTaken).toBe(0);
    expect(armed.state.enemies[0]?.countdown).toBe(3);

    const placed = dispatch(armed.state, { type: 'placeRolledDie', pos: { c: 0, r: 4 } });
    expect(placed.changed).toBe(true);
    expect(placed.state.pendingRoll).toBeNull();
    expect(placed.state.dice).toHaveLength(1);
    expect(placed.state.dice[0]?.value).toBe(preview);
    expect(placed.state.energy).toBe(BALANCE.startingEnergy - BALANCE.deployCost + BALANCE.energyPerAction);
    expect(placed.state.actionsTaken).toBe(1);
    expect(placed.state.enemies[0]?.countdown).toBe(2);
    expect(placed.state.rngState).toBe(firstRoll.state);
    expect(getNextDieValue(placed.state)).toBe(secondRoll.value);
  });

  it('cancels placement, refunds energy, and keeps the same previewed die', () => {
    const state = makeState({ enemies: [idleEnemy()] });
    const preview = getNextDieValue(state);
    const armed = dispatch(state, { type: 'rollDie' });
    const cancelled = dispatch(armed.state, { type: 'cancelPlacement' });
    expect(cancelled.changed).toBe(true);
    expect(cancelled.events).toEqual([{ type: 'placementCancelled' }]);
    expect(cancelled.state.pendingRoll).toBeNull();
    expect(cancelled.state.energy).toBe(state.energy);
    expect(cancelled.state.rngState).toBe(state.rngState);
    expect(cancelled.state.actionsTaken).toBe(0);
    expect(cancelled.state.enemies[0]?.countdown).toBe(3);
    expect(getNextDieValue(cancelled.state)).toBe(preview);

    expect(dispatch(cancelled.state, { type: 'cancelPlacement' }).changed).toBe(false);
    const rearmed = dispatch(cancelled.state, { type: 'rollDie' });
    expect(rearmed.state.pendingRoll?.value).toBe(preview);

    const placed = dispatch(rearmed.state, { type: 'placeRolledDie', pos: { c: 0, r: 4 } });
    expect(placed.changed).toBe(true);
    expect(placed.state.dice[0]?.value).toBe(preview);
  });

  it('rejects bad placement cells and never ticks the clock for invalid input', () => {
    const armed = dispatch(makeState({ enemies: [idleEnemy()] }), { type: 'rollDie' });
    const before = structuredClone(armed.state);
    for (const pos of [
      { c: 2, r: 5 }, // Core
      { c: 0, r: 3 }, // outside deploy zone
      { c: 9, r: 9 }, // out of bounds
      { c: 0, r: 4 }, // occupied below
    ]) {
      if (pos.c === 0 && pos.r === 4) {
        armed.state.dice.push(makeDie(50, pos, 2));
      }
      const result = dispatch(armed.state, { type: 'placeRolledDie', pos });
      expect(result.changed).toBe(false);
      expect(result.state).toBe(armed.state);
      expect(result.state.actionsTaken).toBe(before.actionsTaken);
      expect(result.state.enemies[0]?.countdown).toBe(before.enemies[0]?.countdown);
    }
  });

  it('will not place onto a cell occupied by an enemy', () => {
    const state = makeState({
      enemies: [idleEnemy(1)],
      pendingRoll: { value: 4 },
    });
    state.enemies[0]!.pos = { c: 0, r: 4 };
    const result = dispatch(state, { type: 'placeRolledDie', pos: { c: 0, r: 4 } });
    expect(result.changed).toBe(false);
  });

  it('blocks starting placement without energy, with a pending die, or when the zone is full', () => {
    const lowEnergy = makeState({ energy: 1 });
    expect(getRollAvailability(lowEnergy)).toEqual({ ok: false, reason: 'energy' });
    expect(dispatch(lowEnergy, { type: 'rollDie' }).changed).toBe(false);

    const pending = makeState({ pendingRoll: { value: 3 } });
    expect(getRollAvailability(pending)).toEqual({ ok: false, reason: 'pendingRoll' });
    expect(dispatch(pending, { type: 'rollDie' }).changed).toBe(false);

    const full = makeState({});
    const emptyCells = getEmptyDeployCells(full);
    emptyCells.forEach((pos, index) => full.dice.push(makeDie(index + 1, pos, index + 1)));
    expect(getEmptyDeployCells(full)).toHaveLength(0);
    expect(getRollAvailability(full)).toEqual({ ok: false, reason: 'zoneFull' });
    const result = dispatch(full, { type: 'rollDie' });
    expect(result.changed).toBe(false);
    expect(result.state.energy).toBe(full.energy);
  });

  it('wait grants energy, caps at max, and ticks enemies', () => {
    const state = makeState({ energy: BALANCE.maxEnergy, enemies: [idleEnemy()] });
    const result = dispatch(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.energy).toBe(BALANCE.maxEnergy);
    expect(result.state.actionsTaken).toBe(1);
    expect(result.state.enemies[0]?.countdown).toBe(2);

    const blocked = makeState({ pendingRoll: { value: 3 } });
    expect(dispatch(blocked, { type: 'wait' }).changed).toBe(false);
  });
});

describe('targeted swipe-merge', () => {
  it('merges equal orthogonal neighbors by doubling (2 + 2 -> 4) and ticks the clock', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 4 }, 2), makeDie(2, { c: 2, r: 4 }, 2)],
      enemies: [idleEnemy()],
    });
    expect(getMergeHighlights(state, { c: 1, r: 4 })).toEqual([{ c: 2, r: 4 }]);
    const result = dispatch(state, { type: 'swipeMerge', from: { c: 1, r: 4 }, to: { c: 2, r: 4 } });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(1);
    expect(result.state.dice[0]).toMatchObject({ id: 2, pos: { c: 2, r: 4 }, value: 4 });
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(result.state.actionsTaken).toBe(1);
    expect(result.state.enemies[0]?.countdown).toBe(2);
    expect(eventTypes(result.events)).toContain('diceMerged');
  });

  it('merges vertically and lets the swipe direction choose the destination', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 4 }, 6), makeDie(2, { c: 1, r: 5 }, 6)],
      enemies: [idleEnemy()],
    });
    const result = dispatch(state, { type: 'swipeMerge', from: { c: 1, r: 4 }, to: { c: 1, r: 5 } });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toEqual([{ id: 2, pos: { c: 1, r: 5 }, value: 12 }]);
  });

  it('merges equal dice across multiple spaces in the same row or column', () => {
    const rowState = makeState({
      dice: [makeDie(1, { c: 0, r: 4 }, 2), makeDie(2, { c: 3, r: 4 }, 2)],
      enemies: [idleEnemy()],
    });
    expect(getMergeHighlights(rowState, { c: 0, r: 4 })).toEqual([{ c: 3, r: 4 }]);
    const rowResult = dispatch(rowState, {
      type: 'swipeMerge',
      from: { c: 0, r: 4 },
      to: { c: 3, r: 4 },
    });
    expect(rowResult.changed).toBe(true);
    expect(rowResult.state.dice).toEqual([{ id: 2, pos: { c: 3, r: 4 }, value: 4 }]);
    expect(rowResult.state.actionsTaken).toBe(1);
    expect(rowResult.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(rowResult.state.enemies[0]?.countdown).toBe(2);

    const colState = makeState({
      dice: [makeDie(1, { c: 2, r: 1 }, 5), makeDie(2, { c: 2, r: 4 }, 5)],
      enemies: [idleEnemy()],
    });
    expect(getMergeHighlights(colState, { c: 2, r: 1 })).toEqual([{ c: 2, r: 4 }]);
    const colResult = dispatch(colState, {
      type: 'swipeMerge',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 4 },
    });
    expect(colResult.changed).toBe(true);
    expect(colResult.state.dice).toEqual([{ id: 2, pos: { c: 2, r: 4 }, value: 10 }]);
  });

  it('targets the nearest equal die in a direction and can merge past other pieces', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 4 }, 2),
        makeDie(2, { c: 1, r: 4 }, 5),
        makeDie(3, { c: 3, r: 4 }, 2),
        makeDie(4, { c: 4, r: 4 }, 2),
      ],
      enemies: [idleEnemy()],
    });
    expect(getMergeHighlights(state, { c: 0, r: 4 })).toEqual([{ c: 3, r: 4 }]);
    const result = dispatch(state, {
      type: 'swipeMerge',
      from: { c: 0, r: 4 },
      to: { c: 3, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toEqual([
      { id: 2, pos: { c: 1, r: 4 }, value: 5 },
      { id: 3, pos: { c: 3, r: 4 }, value: 4 },
      { id: 4, pos: { c: 4, r: 4 }, value: 2 },
    ]);
  });

  it('rejects unequal, diagonal, unaligned, empty, and pending-roll merges without ticking', () => {
    const dice = [
      makeDie(1, { c: 0, r: 4 }, 2),
      makeDie(2, { c: 1, r: 4 }, 3),
      makeDie(3, { c: 1, r: 5 }, 2),
      makeDie(4, { c: 3, r: 4 }, 2),
      makeDie(5, { c: 3, r: 5 }, 2),
    ];
    const cases: Array<[Pos, Pos]> = [
      [{ c: 0, r: 4 }, { c: 1, r: 4 }], // unequal
      [{ c: 0, r: 4 }, { c: 1, r: 5 }], // diagonal
      [{ c: 0, r: 4 }, { c: 3, r: 5 }], // unaligned across spaces
      [{ c: 0, r: 4 }, { c: 0, r: 5 }], // empty target
      [{ c: 1, r: 4 }, { c: 2, r: 4 }], // empty target
      [{ c: 3, r: 4 }, { c: 3, r: 5 }], // valid pair, but pending roll below
    ];

    for (const [from, to] of cases) {
      const last = from.c === 3 && to.c === 3;
      const state = makeState({
        dice: structuredClone(dice),
        enemies: [idleEnemy()],
        pendingRoll: last ? { value: 4 } : null,
      });
      const result = dispatch(state, { type: 'swipeMerge', from, to });
      expect(result.changed, `${from.c},${from.r} -> ${to.c},${to.r}`).toBe(false);
      expect(result.state).toBe(state);
      expect(result.state.actionsTaken).toBe(0);
      expect(result.state.enemies[0]?.countdown).toBe(3);
    }
  });
});

describe('movement and jumping', () => {
  it('moves a die into an empty neighbor, earns energy, and ticks the clock', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3)],
      enemies: [idleEnemy()],
    });
    const result = dispatch(state, { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 2, r: 3 } });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toEqual([{ id: 1, pos: { c: 2, r: 3 }, value: 3 }]);
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(result.state.actionsTaken).toBe(1);
    expect(result.state.enemies[0]?.countdown).toBe(2);
    expect(result.events).toContainEqual({
      type: 'dieMoved',
      dieId: 1,
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
      value: 3,
    });
  });

  it('moves horizontally between empty cells', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 4 }, 2), makeDie(2, { c: 4, r: 4 }, 6)],
    });
    const result = dispatch(state, { type: 'moveDie', from: { c: 4, r: 4 }, to: { c: 3, r: 4 } });
    expect(result.changed).toBe(true);
    expect(result.state.dice.find((die) => die.id === 2)?.pos).toEqual({ c: 3, r: 4 });
    expect(result.state.dice).toHaveLength(2);
  });

  it('rejects occupied, enemy, Core, diagonal, distant, out-of-bounds, and pending-roll moves', () => {
    const dice = [
      makeDie(1, { c: 2, r: 4 }, 3),
      makeDie(2, { c: 3, r: 4 }, 5),
      makeDie(4, { c: 0, r: 4 }, 1),
    ];
    const enemies = [makeEnemy(3, { c: 1, r: 4 }, 2, 2, 2)];
    const cases: Array<[Pos, Pos, string]> = [
      [{ c: 2, r: 4 }, { c: 3, r: 4 }, 'occupied by a die'],
      [{ c: 2, r: 4 }, { c: 1, r: 4 }, 'occupied by an enemy'],
      [{ c: 2, r: 4 }, { c: 2, r: 5 }, 'the Core cell'],
      [{ c: 2, r: 4 }, { c: 3, r: 3 }, 'diagonal'],
      [{ c: 2, r: 4 }, { c: 2, r: 2 }, 'two cells with no adjacent die to jump'],
      [{ c: 0, r: 4 }, { c: -1, r: 4 }, 'out of bounds'],
      [{ c: 4, r: 5 }, { c: 4, r: 4 }, 'an empty source cell'],
    ];

    for (const [from, to, label] of cases) {
      const state = makeState({ dice: structuredClone(dice), enemies: structuredClone(enemies) });
      const result = dispatch(state, { type: 'moveDie', from, to });
      expect(result.changed, label).toBe(false);
      expect(result.state, label).toBe(state);
      expect(result.state.actionsTaken).toBe(0);
      expect(result.state.enemies[0]?.countdown).toBe(2);
    }

    const pending = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3)],
      pendingRoll: { value: 4 },
    });
    expect(
      dispatch(pending, { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 2, r: 3 } }).changed,
    ).toBe(false);
  });

  it('lists empty orthogonal neighbors and jump landings as move targets', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3), makeDie(2, { c: 3, r: 4 }, 3)],
      enemies: [makeEnemy(3, { c: 1, r: 4 }, 2, 2, 2)],
    });
    expect(getValidMoveTargets(state, { c: 2, r: 4 })).toEqual([
      { c: 4, r: 4 },
      { c: 2, r: 3 },
    ]);
    expect(getValidMoveTargets(state, { c: 3, r: 4 })).toEqual([
      { c: 3, r: 5 },
      { c: 4, r: 4 },
      { c: 3, r: 3 },
    ]);

    const pending = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3)],
      pendingRoll: { value: 4 },
    });
    expect(getValidMoveTargets(pending, { c: 2, r: 4 })).toEqual([]);
  });

  it('jumps over an adjacent die into an empty landing cell in one turn', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3), makeDie(2, { c: 3, r: 4 }, 5)],
      enemies: [idleEnemy()],
    });
    const result = dispatch(state, { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 4, r: 4 } });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toEqual([
      { id: 1, pos: { c: 4, r: 4 }, value: 3 },
      { id: 2, pos: { c: 3, r: 4 }, value: 5 },
    ]);
    expect(result.state.actionsTaken).toBe(1);
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(result.state.enemies[0]?.countdown).toBe(2);
  });

  it('rejects jumps with a blocked landing or without an adjacent die to jump', () => {
    const dice = [makeDie(1, { c: 2, r: 4 }, 3), makeDie(2, { c: 3, r: 4 }, 5)];
    const cases: GameState[] = [
      makeState({ dice: [...structuredClone(dice), makeDie(3, { c: 4, r: 4 }, 2)] }),
      makeState({ dice: structuredClone(dice), enemies: [makeEnemy(9, { c: 4, r: 4 }, 2, 2, 2)] }),
      makeState({
        dice: [makeDie(1, { c: 2, r: 4 }, 3)],
        enemies: [makeEnemy(9, { c: 3, r: 4 }, 2, 2, 2)],
      }),
    ];
    for (const state of cases) {
      const result = dispatch(state, { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 4, r: 4 } });
      expect(result.changed).toBe(false);
      expect(result.state).toBe(state);
      expect(result.state.actionsTaken).toBe(0);
    }
  });
});

describe('attacking enemies', () => {
  it('advances a winning die into the enemy cell with the difference', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5)],
      enemies: [makeEnemy(2, { c: 2, r: 2 }, 2, 2, 2), idleEnemy(3)],
    });
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toEqual([{ id: 1, pos: { c: 2, r: 2 }, value: 3 }]);
    expect(result.state.enemies.some((enemy) => enemy.id === 2)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.countdown).toBe(2);
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(result.state.actionsTaken).toBe(1);
    expect(result.events).toContainEqual({
      type: 'battle',
      attacker: 'die',
      enemyId: 2,
      enemyPos: { c: 2, r: 2 },
      enemyValue: 2,
      enemyAfter: 0,
      enemyTo: null,
      dieId: 1,
      diePos: { c: 2, r: 3 },
      dieValue: 5,
      dieAfter: 3,
      dieTo: { c: 2, r: 2 },
      outcome: 'dieWins',
    });
  });

  it('keeps a winning defending enemy in its cell with the difference', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 2)],
      enemies: [makeEnemy(2, { c: 2, r: 2 }, 5, 2, 2), idleEnemy(3)],
    });
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(0);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      pos: { c: 2, r: 2 },
      value: 3,
      countdown: 1,
    });
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'battle',
        attacker: 'die',
        outcome: 'enemyWins',
        enemyAfter: 3,
        enemyTo: null,
        dieAfter: 0,
        dieTo: null,
      }),
    );
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);
    expect(result.state.actionsTaken).toBe(1);
  });

  it('removes both on a tie', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3)],
      enemies: [makeEnemy(2, { c: 2, r: 2 }, 3, 2, 2), idleEnemy(3)],
    });
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(0);
    expect(result.state.enemies.some((enemy) => enemy.id === 2)).toBe(false);
    expect(result.state.enemies.some((enemy) => enemy.id === 3)).toBe(true);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'battle', attacker: 'die', outcome: 'tie' }),
    );
  });

  it('rejects diagonal, non-adjacent, empty-target, die-target, empty-source, and pending-roll attacks', () => {
    const base = () =>
      makeState({
        dice: [makeDie(1, { c: 2, r: 3 }, 5), makeDie(4, { c: 3, r: 3 }, 2)],
        enemies: [makeEnemy(2, { c: 2, r: 2 }, 3, 2, 2)],
      });
    const cases: Array<[Pos, Pos, string]> = [
      [{ c: 2, r: 3 }, { c: 3, r: 3 }, 'occupied by a die'],
      [{ c: 2, r: 3 }, { c: 2, r: 4 }, 'an empty cell'],
      [{ c: 2, r: 3 }, { c: 1, r: 2 }, 'diagonal'],
      [{ c: 2, r: 3 }, { c: 2, r: 1 }, 'more than one cell away'],
      [{ c: 2, r: 3 }, { c: 9, r: 9 }, 'out of bounds'],
    ];

    for (const [from, to, label] of cases) {
      const state = base();
      const result = dispatch(state, { type: 'attackEnemy', from, to });
      expect(result.changed, label).toBe(false);
      expect(result.state, label).toBe(state);
      expect(result.state.actionsTaken).toBe(0);
      expect(result.state.enemies[0]?.countdown).toBe(2);
    }

    const emptySource = makeState({
      dice: [],
      enemies: [makeEnemy(2, { c: 2, r: 2 }, 3, 2, 2)],
    });
    expect(
      dispatch(emptySource, {
        type: 'attackEnemy',
        from: { c: 2, r: 3 },
        to: { c: 2, r: 2 },
      }).changed,
    ).toBe(false);

    const pending = base();
    pending.pendingRoll = { value: 4 };
    expect(
      dispatch(pending, { type: 'attackEnemy', from: { c: 2, r: 3 }, to: { c: 2, r: 2 } }).changed,
    ).toBe(false);
  });

  it('lists adjacent enemies as attack targets', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5)],
      enemies: [
        makeEnemy(2, { c: 2, r: 2 }, 3, 2, 2),
        makeEnemy(3, { c: 1, r: 3 }, 2, 2, 2),
      ],
    });
    expect(getValidAttackTargets(state, { c: 2, r: 3 })).toEqual([
      { c: 1, r: 3 },
      { c: 2, r: 2 },
    ]);

    const pending = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5)],
      enemies: [makeEnemy(2, { c: 2, r: 2 }, 3, 2, 2)],
      pendingRoll: { value: 4 },
    });
    expect(getValidAttackTargets(pending, { c: 2, r: 3 })).toEqual([]);
  });

  it('triggers the next wave when an attack clears the wave', () => {
    const state = makeState({
      waveIndex: 0,
      dice: [makeDie(1, { c: 2, r: 2 }, 5)],
      enemies: [makeEnemy(2, { c: 2, r: 1 }, 3, 2, 2)],
    });
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 1 },
    });
    expect(result.state.waveIndex).toBe(1);
    expect(result.state.enemies).toHaveLength(WAVES[1]?.spawns.length ?? 0);
    expect(result.state.dice).toEqual([{ id: 1, pos: { c: 2, r: 1 }, value: 2 }]);
  });
});

describe('enemy clock and intents', () => {
  it('staggers initial countdowns so some multi-turn enemies start one turn from acting', () => {
    const state = createInitialState(123);
    const countdowns = state.enemies.map((enemy) => enemy.countdown);
    expect(countdowns).toContain(1);
    expect(new Set(countdowns).size).toBeGreaterThan(1);
  });

  it('keeps player movement separate from the enemy response until the enemy phase resolves', () => {
    const state = makeState({
      waveIndex: 2,
      dice: [makeDie(1, { c: 2, r: 2 }, 2)],
      enemies: [makeEnemy(2, { c: 1, r: 3 }, 1, 1, 1)],
    });
    state.enemies[0]!.intent = { c: 2, r: 3 };

    const player = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(player.changed).toBe(true);
    expect(player.events).toEqual([
      { type: 'dieMoved', dieId: 1, from: { c: 2, r: 2 }, to: { c: 2, r: 3 }, value: 2 },
    ]);
    expect(player.state.dice[0]?.pos).toEqual({ c: 2, r: 3 });
    expect(player.state.enemies[0]).toMatchObject({ pos: { c: 1, r: 3 }, countdown: 1 });
    expect(player.state.actionsTaken).toBe(1);

    const enemy = resolveEnemyPhase(player.state);
    expect(enemy.events).toContainEqual(
      expect.objectContaining({
        type: 'battle',
        attacker: 'enemy',
        diePos: { c: 2, r: 3 },
        outcome: 'dieWins',
      }),
    );
    expect(enemy.state.enemies).toHaveLength(0);
    expect(enemy.state.dice[0]).toMatchObject({ pos: { c: 2, r: 3 }, value: 1 });
  });

  it('moves a speed-2 enemy only after every second action', () => {
    const state = makeState({ enemies: [makeEnemy(1, { c: 2, r: 0 }, 3, 2, 2)] });

    const first = dispatch(state, { type: 'wait' });
    expect(first.state.enemies[0]).toMatchObject({ pos: { c: 2, r: 0 }, countdown: 1 });
    expect(eventTypes(first.events)).not.toContain('enemyMoved');

    const second = dispatch(first.state, { type: 'wait' });
    expect(second.state.enemies[0]).toMatchObject({ pos: { c: 2, r: 1 }, countdown: 2 });
    expect(second.events).toContainEqual({
      type: 'enemyMoved',
      enemyId: 1,
      from: { c: 2, r: 0 },
      to: { c: 2, r: 1 },
      value: 3,
    });
  });

  it('moves a speed-1 enemy after every action', () => {
    const state = makeState({ enemies: [makeEnemy(1, { c: 2, r: 0 }, 2, 1, 1)] });
    let current = state;
    for (let r = 1; r <= 3; r += 1) {
      current = dispatch(current, { type: 'wait' }).state;
      expect(current.enemies[0]).toMatchObject({ pos: { c: 2, r }, countdown: 1 });
    }
  });

  it('previews the exact next action and matches what actually happens', () => {
    const state = makeState({
      enemies: [
        makeEnemy(1, { c: 2, r: 0 }, 3, 2, 1),
        makeEnemy(2, { c: 0, r: 0 }, 3, 2, 2),
      ],
    });
    const intents = getEnemyIntents(state);
    const first = intents.find((intent) => intent.enemyId === 1);
    const second = intents.find((intent) => intent.enemyId === 2);
    expect(first?.actsNextAction).toBe(true);
    expect(first?.preview).toEqual({ kind: 'move', to: { c: 2, r: 1 }, value: 3 });
    expect(second?.actsNextAction).toBe(false);
    expect(second?.preview).toBeNull();

    const result = dispatch(state, { type: 'wait' });
    const moved = result.events.find((event) => event.type === 'enemyMoved');
    expect(moved).toMatchObject({ enemyId: 1, to: { c: 2, r: 1 } });
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.countdown).toBe(1);
  });

  it('lets a rear enemy wait when a front enemy occupies its next cell', () => {
    const state = makeState({
      enemies: [
        makeEnemy(1, { c: 2, r: 4 }, 3, 2, 2),
        makeEnemy(2, { c: 2, r: 3 }, 3, 1, 1),
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.pos).toEqual({ c: 2, r: 4 });
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.pos).toEqual({ c: 2, r: 3 });
    expect(result.events).toContainEqual({
      type: 'enemyWaited',
      enemyId: 2,
      pos: { c: 2, r: 3 },
    });
  });
});

describe('collisions and the Core', () => {
  const wall = (): PlayerDie[] => [
    makeDie(10, { c: 1, r: 4 }, 4),
    makeDie(11, { c: 2, r: 4 }, 5),
    makeDie(12, { c: 3, r: 4 }, 4),
  ];

  it('higher die survives with the difference and the enemy is removed', () => {
    const state = makeState({
      dice: wall(),
      enemies: [
        makeEnemy(1, { c: 2, r: 3 }, 3, 1, 1),
        makeEnemy(2, { c: 0, r: 0 }, 3, 3, 3),
      ],
    });
    const intent = getEnemyIntents(state).find((entry) => entry.enemyId === 1);
    expect(intent?.preview).toMatchObject({ kind: 'battle', outcome: 'dieWins', enemyAfter: 0, dieAfter: 2 });

    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice.find((die) => die.id === 11)?.value).toBe(2);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.events).toContainEqual({
      type: 'battle',
      attacker: 'enemy',
      enemyId: 1,
      enemyPos: { c: 2, r: 3 },
      enemyValue: 3,
      enemyAfter: 0,
      enemyTo: null,
      dieId: 11,
      diePos: { c: 2, r: 4 },
      dieValue: 5,
      dieAfter: 2,
      dieTo: null,
      outcome: 'dieWins',
    });
  });

  it('higher enemy survives with the difference and moves into the die cell', () => {
    const dice = [
      makeDie(10, { c: 1, r: 4 }, 4),
      makeDie(11, { c: 2, r: 4 }, 2),
      makeDie(12, { c: 3, r: 4 }, 4),
    ];
    const state = makeState({
      dice,
      enemies: [
        makeEnemy(1, { c: 2, r: 3 }, 5, 2, 1),
        makeEnemy(2, { c: 0, r: 0 }, 3, 3, 3),
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice.some((die) => die.id === 11)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)).toMatchObject({
      pos: { c: 2, r: 4 },
      value: 3,
      countdown: 2,
    });
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'battle',
        outcome: 'enemyWins',
        enemyAfter: 3,
        enemyTo: { c: 2, r: 4 },
        dieAfter: 0,
      }),
    );
  });

  it('removes both dice and enemy on a tie', () => {
    const dice = [
      makeDie(10, { c: 1, r: 4 }, 4),
      makeDie(11, { c: 2, r: 4 }, 3),
      makeDie(12, { c: 3, r: 4 }, 4),
    ];
    const state = makeState({
      dice,
      enemies: [
        makeEnemy(1, { c: 2, r: 3 }, 3, 1, 1),
        makeEnemy(2, { c: 0, r: 0 }, 3, 3, 3),
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice.some((die) => die.id === 11)).toBe(false);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'battle', outcome: 'tie' }));
  });

  it('damages the Core by the enemy value when it reaches the Core', () => {
    const state = makeState({
      enemies: [makeEnemy(1, { c: 2, r: 4 }, 4, 1, 1), idleEnemy(2)],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.core.hp).toBe(BALANCE.coreHp - 4);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.events).toContainEqual({
      type: 'coreDamaged',
      enemyId: 1,
      enemyPos: { c: 2, r: 4 },
      amount: 4,
      hp: BALANCE.coreHp - 4,
    });
    expect(result.state.phase).toBe('playing');
  });

  it('loses immediately when Core HP reaches zero', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 3, maxHp: BALANCE.coreHp },
      enemies: [makeEnemy(1, { c: 2, r: 4 }, 4, 1, 1)],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.core.hp).toBe(0);
    expect(result.state.phase).toBe('defeat');
    expect(eventTypes(result.events)).toContain('defeat');
    expect(dispatch(result.state, { type: 'wait' }).changed).toBe(false);
  });
});

describe('hunter enemy behavior', () => {
  it('pursues and attacks a weaker die instead of heading to the Core', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 0 }, 1)],
      enemies: [makeEnemy(1, { c: 1, r: 0 }, 2, 1, 1, 'grunt')],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice).toHaveLength(0);
    expect(result.state.enemies[0]).toMatchObject({ pos: { c: 2, r: 0 }, value: 1 });
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'battle', attacker: 'enemy', outcome: 'enemyWins' }),
    );
  });

  it('points hunter intent arrows at prey even before the enemy acts', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 0 }, 1)],
      enemies: [makeEnemy(1, { c: 1, r: 0 }, 2, 1, 2, 'grunt')],
    });
    const intents = getEnemyIntents(state);
    expect(intents[0]?.nextStep).toEqual({ c: 2, r: 0 });
    expect(intents[0]?.preview).toBeNull();
  });

  it('keeps a displayed intent locked until the enemy acts', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1)],
      enemies: [makeEnemy(1, { c: 0, r: 2 }, 2, 2, 3, 'grunt')],
    });
    state.enemies[0]!.intent = { c: 0, r: 3 };

    const first = dispatch(state, { type: 'wait' });
    expect(first.state.enemies[0]?.countdown).toBe(2);
    expect(first.state.enemies[0]?.intent).toEqual({ c: 0, r: 3 });
    expect(getEnemyIntents(first.state)[0]?.nextStep).toEqual({ c: 0, r: 3 });

    const second = dispatch(first.state, { type: 'wait' });
    expect(second.state.enemies[0]?.countdown).toBe(1);
    expect(second.state.enemies[0]?.intent).toEqual({ c: 0, r: 3 });
    expect(getEnemyIntents(second.state)[0]?.preview).toEqual({
      kind: 'move',
      to: { c: 0, r: 3 },
      value: 2,
    });

    const third = dispatch(second.state, { type: 'wait' });
    expect(third.state.enemies[0]?.pos).toEqual({ c: 0, r: 3 });
    expect(third.state.enemies[0]?.intent).not.toBeNull();
    expect(third.events).toContainEqual(
      expect.objectContaining({ type: 'enemyMoved', enemyId: 1, to: { c: 0, r: 3 } }),
    );
  });

  it('does not change an enemy intent when the player moves a die', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1)],
      enemies: [makeEnemy(1, { c: 0, r: 2 }, 2, 2, 2, 'grunt')],
    });
    state.enemies[0]!.intent = { c: 1, r: 2 };

    const moved = dispatch(state, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 1 },
    });
    expect(moved.changed).toBe(true);
    expect(moved.state.enemies[0]?.intent).toEqual({ c: 1, r: 2 });
    const intent = getEnemyIntents(moved.state)[0];
    expect(intent?.nextStep).toEqual({ c: 1, r: 2 });
    expect(intent?.preview).toEqual({ kind: 'move', to: { c: 1, r: 2 }, value: 2 });
  });
});

describe('waves, expansion, and victory', () => {
  it('expands from 3x5 to 5x6 after Wave 1 and shifts friendly pieces', () => {
    const tiny = { ...GRID_PRESETS.tiny };
    const state = makeState({
      waveIndex: 0,
      grid: tiny,
      core: { pos: getCorePos(tiny), hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
      dice: [
        makeDie(1, { c: 0, r: 3 }, 4),
        makeDie(2, { c: 1, r: 3 }, 5),
        makeDie(3, { c: 2, r: 3 }, 4),
        makeDie(4, { c: 0, r: 4 }, 2),
      ],
      enemies: [makeEnemy(1, { c: 1, r: 2 }, 3, 1, 1)],
    });

    const result = dispatch(state, { type: 'wait' });
    const types = eventTypes(result.events);
    expect(types).toEqual(
      expect.arrayContaining([
        'battle',
        'waveCleared',
        'arenaExpanded',
        'waveSpawned',
        'enemySpawned',
      ]),
    );
    expect(types.indexOf('waveCleared')).toBeLessThan(types.indexOf('arenaExpanded'));
    expect(types.indexOf('arenaExpanded')).toBeLessThan(types.indexOf('waveSpawned'));

    expect(result.state.phase).toBe('playing');
    expect(result.state.grid).toEqual({ cols: 5, rows: 6 });
    expect(result.state.core.pos).toEqual({ c: 2, r: 5 });
    expect(result.state.waveIndex).toBe(1);
    expect(result.state.dice).toEqual([
      { id: 1, pos: { c: 1, r: 4 }, value: 4 },
      { id: 2, pos: { c: 2, r: 4 }, value: 2 },
      { id: 3, pos: { c: 3, r: 4 }, value: 4 },
      { id: 4, pos: { c: 1, r: 5 }, value: 2 },
    ]);
    expect(result.state.enemies).toHaveLength(WAVES[1]?.spawns.length ?? 0);
    const wave2GruntCountdowns = result.state.enemies
      .filter((enemy) => enemy.kind === 'grunt')
      .map((enemy) => enemy.countdown);
    expect(wave2GruntCountdowns).toContain(1);
    expect(new Set(wave2GruntCountdowns).size).toBeGreaterThan(1);
    expect(result.state.core.hp).toBe(BALANCE.coreHp);
    expect(result.state.energy).toBe(BALANCE.startingEnergy + BALANCE.energyPerAction);

    // Deploy zone expands with the arena: 5 * 2 - 1.
    const deployCells = getDeployCells(result.state.grid, result.state.core.pos);
    expect(deployCells).toHaveLength(9);
    for (const pos of deployCells) {
      expect(pos.r).toBeGreaterThanOrEqual(4);
    }
  });

  it('wins after the final wave is cleared on the 7x8 board', () => {
    const state = makeState({
      waveIndex: 2,
      grid: { ...GRID_PRESETS.large },
      core: { pos: { c: 3, r: 7 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
      dice: [
        makeDie(1, { c: 2, r: 6 }, 4),
        makeDie(2, { c: 3, r: 6 }, 5),
        makeDie(3, { c: 4, r: 6 }, 4),
      ],
      enemies: [makeEnemy(1, { c: 3, r: 5 }, 3, 1, 1)],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.enemies).toHaveLength(0);
    expect(result.state.phase).toBe('victory');
    expect(eventTypes(result.events)).toContain('waveCleared');
    expect(eventTypes(result.events)).toContain('victory');
    expect(eventTypes(result.events)).not.toContain('arenaExpanded');
    expect(dispatch(result.state, { type: 'rollDie' }).changed).toBe(false);
  });

  it('expands from 5x6 to 7x8 after Wave 2 and shifts friendly pieces', () => {
    const state = makeState({
      waveIndex: 1,
      dice: [
        makeDie(1, { c: 1, r: 4 }, 4),
        makeDie(2, { c: 2, r: 4 }, 5),
        makeDie(3, { c: 3, r: 4 }, 4),
      ],
      enemies: [makeEnemy(1, { c: 2, r: 3 }, 3, 1, 1)],
    });
    const result = dispatch(state, { type: 'wait' });
    const types = eventTypes(result.events);
    expect(types).toEqual(
      expect.arrayContaining([
        'battle',
        'waveCleared',
        'arenaExpanded',
        'waveSpawned',
        'enemySpawned',
      ]),
    );
    expect(types.indexOf('waveCleared')).toBeLessThan(types.indexOf('arenaExpanded'));
    expect(types.indexOf('arenaExpanded')).toBeLessThan(types.indexOf('waveSpawned'));
    expect(result.state.grid).toEqual({ cols: 7, rows: 8 });
    expect(result.state.core.pos).toEqual({ c: 3, r: 7 });
    expect(result.state.waveIndex).toBe(2);
    expect(result.state.dice).toEqual([
      { id: 1, pos: { c: 2, r: 6 }, value: 4 },
      { id: 2, pos: { c: 3, r: 6 }, value: 2 },
      { id: 3, pos: { c: 4, r: 6 }, value: 4 },
    ]);
    expect(result.state.enemies).toHaveLength(WAVES[2]?.spawns.length ?? 0);
    expect(result.state.enemies.some((enemy) => enemy.kind === 'brute')).toBe(true);

    // Deploy zone expands with the arena: 7 * 2 - 1.
    const deployCells = getDeployCells(result.state.grid, result.state.core.pos);
    expect(deployCells).toHaveLength(13);
    for (const pos of deployCells) {
      expect(pos.r).toBeGreaterThanOrEqual(6);
    }
  });
});

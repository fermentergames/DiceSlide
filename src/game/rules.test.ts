import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE, COMBAT_TUNING, DEBUG_MAX_DIE_LEVEL, ENEMY_STATS, GRID_PRESETS } from './balance';
import {
  enemyIntentThreatensPos,
  findLineTarget,
  getIncomingDamage,
  previewPlayerAttack,
} from './combat';
import { expandArena, getBombBlastCells, getCorePos, getEnemySpawnMaxRow, isDeployCell } from './grid';
import { findMergeTargetsInDirection, getValidMergeTargets } from './merging';
import { canMoveDie, findMoveTargetInDirection, getValidMoveTargets } from './movement';
import { planEnemyIntent } from './pathing';
import {
  actionEndsTurn,
  chooseTacticStages,
  createClassicState,
  createInitialState,
  createLabState,
  dispatch,
  dispatchPlayerAction,
  findSafeEnemySpawnPos,
  resolveEnemyPhase,
  resolveEnemyPhaseStages,
  runEnemyPhase,
} from './rules';
import { getEnemyIntents } from './selectors';
import { getRackAvailability, isValidPlacementCell } from './supply';
import {
  applyTactic,
  emptyDieBuffs,
  getDieAbilities,
  getDieBasePower,
  TACTIC_TUNING,

  type DieBuffs,

} from './tactics';
import type {
  Enemy,
  EnemyKind,
  GameEvent,
  GameState,
  GridPresetName,
  PlayerDie,
  Pos,
  ReducerResult,
} from './types';
import { getLegacyDieAbilities } from './upgrades';
import { INTRO_WAVE_COUNT, getWaveForRun, validateWave } from './waveDirector';
import { LAB_WAVES } from './waves';

function makeDie(id: number, pos: Pos, level = 1, hp = level, buffs: Partial<DieBuffs> = {}): PlayerDie {
  return { id, pos, level, hp, buffs: { ...emptyDieBuffs(), ...buffs } };
}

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

function makeState(
  overrides: Partial<GameState> = {},
  preset: GridPresetName = 'small',
): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS[preset] };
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

function dummyEnemy(pos: Pos = { c: 0, r: 0 }): Enemy {
  return makeEnemy('grunt', 999, pos, { countdown: 5 });
}

function chooseFirstTactic(state: GameState): ReducerResult {
  const offer = state.pendingTacticOffers?.[0];
  if (!offer) {
    throw new Error('Expected pending tactic offers');
  }
  return dispatchPlayerAction(state, { type: 'chooseTactic', tacticId: offer });
}

beforeEach(() => {
  COMBAT_TUNING.safeWindow = true;
  COMBAT_TUNING.counterattack = true;
});

describe('setup and rolls', () => {
  it('creates a deterministic tiny Wave 1 with a Grunt, a Runner, and empty effect lists', () => {
    const state = createInitialState(2);
    expect(state.grid).toEqual(GRID_PRESETS.tiny);
    expect(state.core.pos).toEqual({ c: 1, r: 4 });
    expect(state.projectiles).toEqual([]);
    expect(state.hazards).toEqual([]);
    expect(state.enemies).toHaveLength(2);
    expect(state.enemies.map((enemy) => enemy.kind).sort()).toEqual(['grunt', 'runner']);
    for (const enemy of state.enemies) {
      const stats = ENEMY_STATS[enemy.kind];
      expect(enemy.hp).toBe(stats.hp);
      expect(enemy.maxHp).toBe(stats.hp);
      expect(enemy.attack).toBe(stats.attack);
    }
    expect(createInitialState(2)).toEqual(state);
  });

  it('keeps every generated wave and lab spawn on an edge outside the deploy zone and unique', () => {
    const generated = [2, 7, 41].flatMap((seed) =>
      Array.from({ length: 30 }, (_, waveIndex) => getWaveForRun(seed, waveIndex)),
    );
    const allWaves = [...generated, ...Object.values(LAB_WAVES)];
    for (const wave of allWaves) {
      const grid = GRID_PRESETS[wave.grid];
      const corePos = getCorePos(grid);
      const topThirdMaxRow = getEnemySpawnMaxRow(grid);
      const forbiddenRow = grid.rows - BALANCE.deployRows - 1;
      const seen = new Set<string>();
      for (const spawn of wave.spawns) {
        const { c, r } = spawn.pos;
        const key = `${c},${r}`;
        expect(c >= 0 && c < grid.cols && r >= 0 && r < grid.rows).toBe(true);
        expect(c === 0 || c === grid.cols - 1 || r === 0 || r === grid.rows - 1).toBe(true);
        expect(r, `${wave.label} spawn at row ${r}`).toBeLessThanOrEqual(topThirdMaxRow);
        expect(r, `${wave.label} spawn on the row above the deploy zone`).toBeLessThan(forbiddenRow);
        expect(isDeployCell(grid, corePos, spawn.pos)).toBe(false);
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  it('starts with two ready rack dice and one empty slot', () => {
    const state = createInitialState(2);
    expect(state.rack).toHaveLength(BALANCE.rackSlots);
    for (const index of [0, 1]) {
      expect(state.rack[index]?.die).toBeGreaterThanOrEqual(1);
      expect(state.rack[index]?.die).toBeLessThanOrEqual(BALANCE.dieSides);
      expect(state.rack[index]?.fillTurns).toBe(0);
    }
    expect(state.rack[2]).toEqual({ die: null, fillTurns: 0 });
  });

  it('places a ready rack die, spends a turn, and starts refilling its slot', () => {
    const state = makeState({
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    const placed = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 0, r: 4 },
    });
    expect(placed.changed).toBe(true);
    const die = placed.state.dice[0];
    expect(die).toMatchObject({ level: 2, hp: 2, pos: { c: 0, r: 4 } });
    expect(placed.state.actionsTaken).toBe(1);
    expect(placed.state.rack[0]).toEqual({ die: null, fillTurns: 1 });
    expect(placed.state.rack[1]).toEqual({ die: null, fillTurns: 0 });
    expect(placed.events[0]).toMatchObject({ type: 'diePlaced', level: 2, hp: 2 });
  });

  it('fills empty rack slots one at a time, left to right, after 3 turns each', () => {
    let state = makeState({
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    const wait = () => {
      const result = dispatchPlayerAction(state, { type: 'wait' });
      expect(result.changed).toBe(true);
      state = result.state;
      return result;
    };
    wait();
    expect(state.rack[1]).toEqual({ die: null, fillTurns: 1 });
    expect(state.rack[2]).toEqual({ die: null, fillTurns: 0 });
    wait();
    expect(state.rack[1]).toEqual({ die: null, fillTurns: 2 });
    expect(state.rack[2]).toEqual({ die: null, fillTurns: 0 });
    const filled = wait();
    expect(state.rack[1]?.die).toBeGreaterThanOrEqual(1);
    expect(state.rack[1]?.die).toBeLessThanOrEqual(BALANCE.dieSides);
    expect(state.rack[1]?.fillTurns).toBe(0);
    expect(state.rack[2]).toEqual({ die: null, fillTurns: 0 });
    expect(filled.events).toContainEqual({
      type: 'rackSlotFilled',
      slot: 1,
      value: state.rack[1]?.die,
    });
    wait();
    expect(state.rack[2]).toEqual({ die: null, fillTurns: 1 });
    wait();
    wait();
    expect(state.rack[2]?.die).toBeGreaterThanOrEqual(1);
    expect(state.rack[2]?.die).toBeLessThanOrEqual(BALANCE.dieSides);
  });

  it('fills the empty slot closest to completion instead of leftmost', () => {
    const state = makeState({
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 1 },
        { die: null, fillTurns: 2 },
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.rack[1]).toEqual({ die: null, fillTurns: 1 });
    expect(result.state.rack[2]?.die).toBeGreaterThanOrEqual(1);
    expect(result.state.rack[2]?.die).toBeLessThanOrEqual(BALANCE.dieSides);
    expect(result.state.rack[2]?.fillTurns).toBe(0);
    expect(result.events).toContainEqual({
      type: 'rackSlotFilled',
      slot: 2,
      value: result.state.rack[2]?.die,
    });
  });

  it('preserves other slot progress when placing an earlier rack die', () => {
    const state = makeState({
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 2 },
        { die: null, fillTurns: 0 },
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 0, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.rack[0]).toEqual({ die: null, fillTurns: 0 });
    expect(result.state.rack[1]?.die).toBeGreaterThanOrEqual(1);
    expect(result.state.rack[1]?.die).toBeLessThanOrEqual(BALANCE.dieSides);
    expect(result.state.rack[1]?.fillTurns).toBe(0);
    expect(result.state.rack[2]).toEqual({ die: null, fillTurns: 0 });
  });

  it('rejects placement from empty rack slots and invalid placement cells', () => {
    const state = makeState({
      rack: [
        { die: null, fillTurns: 1 },
        { die: 2, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
      ],
      dice: [makeDie(1, { c: 0, r: 4 }, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 4 })],
      hazards: [
        { id: 20, kind: 'fire', pos: { c: 0, r: 5 }, turnsLeft: 2, damage: 1, createdAtAction: 0 },
      ],
      projectiles: [{ id: 21, pos: { c: 1, r: 5 }, dir: { c: 0, r: 1 }, damage: 2, speed: 1 }],
    });
    expect(
      dispatchPlayerAction(state, { type: 'placeRackDie', slot: 0, pos: { c: 0, r: 4 } }).changed,
    ).toBe(false);
    for (const pos of [
      { c: 0, r: 0 },
      { c: 0, r: 4 },
      { c: 1, r: 4 },
      { c: 0, r: 5 },
      { c: 1, r: 5 },
    ]) {
      expect(dispatchPlayerAction(state, { type: 'placeRackDie', slot: 1, pos }).changed).toBe(
        false,
      );
    }
  });
});

describe('Endless field dice limit', () => {
  it('starts at six and rejects a seventh rack placement until room opens', () => {
    expect(createInitialState(2).maxFieldDice).toBe(BALANCE.startingFieldDiceLimit);
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 4 }, 2, 2),
        makeDie(2, { c: 2, r: 3 }, 2, 2),
        makeDie(3, { c: 0, r: 4 }, 1, 1),
        makeDie(4, { c: 0, r: 5 }, 1, 1),
        makeDie(5, { c: 1, r: 3 }, 1, 1),
        makeDie(6, { c: 1, r: 4 }, 1, 1),
      ],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    expect(getRackAvailability(state)).toEqual({ ok: false, reason: 'fieldFull' });
    expect(
      dispatchPlayerAction(state, { type: 'placeRackDie', slot: 0, pos: { c: 3, r: 4 } }).changed,
    ).toBe(false);

    const merged = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(merged.changed).toBe(true);
    expect(merged.state.dice).toHaveLength(5);
    expect(getRackAvailability(merged.state).ok).toBe(true);
    const placed = dispatchPlayerAction(merged.state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 3, r: 4 },
    });
    expect(placed.changed).toBe(true);
    expect(placed.state.dice).toHaveLength(6);
  });

  it('raises the cap with repeatable Field Expansion and allows a fourth die', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 4 }, 2, 2),
        makeDie(2, { c: 2, r: 3 }, 2, 2),
        makeDie(3, { c: 0, r: 4 }, 1, 1),
      ],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'fieldExpansion', events);
    applyTactic(state, 'fieldExpansion', events);
    expect(state.maxFieldDice).toBe(BALANCE.startingFieldDiceLimit + 2);

    const placed = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 1, r: 4 },
    });
    expect(placed.changed).toBe(true);
    expect(placed.state.dice).toHaveLength(4);
    expect(placed.state.maxFieldDice).toBe(BALANCE.startingFieldDiceLimit + 2);
  });

  it('leaves non-Endless modes uncapped', () => {
    const state = makeState({
      mode: 'classic',
      maxFieldDice: 1,
      dice: [
        makeDie(1, { c: 0, r: 4 }),
        makeDie(2, { c: 0, r: 5 }),
        makeDie(3, { c: 1, r: 4 }),
      ],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    expect(getRackAvailability(state).reason).toBeNull();
    const placed = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 3, r: 4 },
    });
    expect(placed.changed).toBe(true);
    expect(placed.state.dice).toHaveLength(4);
  });
});

describe('merging and movement tiers', () => {
  it('raises level by 1 and fully repairs the destination die', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 4 }, 2, 1),
        makeDie(2, { c: 2, r: 3 }, 2, 2),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(1);
    expect(result.state.dice[0]).toMatchObject({ level: 3, hp: 3, pos: { c: 2, r: 3 } });
    expect(result.state.actionsTaken).toBe(1);
    expect(result.events[0]).toMatchObject({ type: 'diceMerged', level: 3, hp: 3 });

    const threes = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 2), makeDie(2, { c: 2, r: 3 }, 3, 3)],
    });
    const raised = dispatchPlayerAction(threes, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(raised.state.dice[0]).toMatchObject({ level: 4, hp: 4 });
  });

  it('accepts cross-board aligned merges and rejects unequal or diagonal merges', () => {
    const aligned = makeState({
      dice: [
        makeDie(1, { c: 0, r: 3 }, 2, 1),
        makeDie(2, { c: 4, r: 3 }, 2, 1),
      ],
    });
    expect(
      dispatchPlayerAction(aligned, {
        type: 'swipeMerge',
        from: { c: 0, r: 3 },
        to: { c: 4, r: 3 },
      }).changed,
    ).toBe(true);

    const unequal = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2), makeDie(2, { c: 2, r: 3 }, 3)],
    });
    expect(
      dispatchPlayerAction(unequal, {
        type: 'swipeMerge',
        from: { c: 1, r: 3 },
        to: { c: 2, r: 3 },
      }).changed,
    ).toBe(false);

    const diagonal = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2), makeDie(2, { c: 2, r: 4 }, 2)],
    });
    expect(
      dispatchPlayerAction(diagonal, {
        type: 'swipeMerge',
        from: { c: 1, r: 3 },
        to: { c: 2, r: 4 },
      }).changed,
    ).toBe(false);
  });

  it('moves one orthogonal step and rejects enemies, dice, the Core, diagonals, and projectiles', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 })],
      projectiles: [{ id: 2, pos: { c: 0, r: 3 }, dir: { c: 1, r: 0 }, damage: 2, speed: 1 }],
    });
    const moved = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 3 },
      to: { c: 1, r: 4 },
    });
    expect(moved.changed).toBe(true);
    expect(moved.state.dice[0]?.pos).toEqual({ c: 1, r: 4 });

    for (const to of [
      { c: 2, r: 3 },
      { c: 0, r: 3 },
      { c: 1, r: 5 },
      { c: 0, r: 4 },
    ]) {
      expect(canMoveDie(state, { c: 1, r: 3 }, to)).toBe(false);
    }
    expect(canMoveDie(makeState({ dice: [makeDie(1, { c: 2, r: 4 }, 1)] }), { c: 2, r: 4 }, { c: 2, r: 5 })).toBe(false);
  });

  it('gives all endless dice default Leapfrog while stride stays charged and legacy tiers stay fixed', () => {
    const jumpState = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 1), makeDie(2, { c: 1, r: 4 }, 1)],
    });
    expect(canMoveDie(jumpState, { c: 1, r: 3 }, { c: 1, r: 5 })).toBe(true);

    const empty = makeState({ dice: [makeDie(1, { c: 0, r: 2 }, 8)] });
    expect(canMoveDie(empty, { c: 0, r: 2 }, { c: 0, r: 4 })).toBe(false);
    const strider = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 1, 1, { strideCharges: 1 })],
    });
    expect(canMoveDie(strider, { c: 0, r: 2 }, { c: 0, r: 4 })).toBe(true);

    expect(getLegacyDieAbilities(1)).toEqual({
      jump: false,
      diagonal: false,
      pierce: false,
      resist: 0,
      stride: false,
      strideDistance: 0,
    });
    expect(getLegacyDieAbilities(2).jump).toBe(true);
    expect(getLegacyDieAbilities(3).diagonal).toBe(true);
    expect(getLegacyDieAbilities(4).pierce).toBe(true);
    expect(getLegacyDieAbilities(6).resist).toBe(1);
    expect(getLegacyDieAbilities(8).stride).toBe(true);

    expect(getDieAbilities(empty, makeDie(1, { c: 0, r: 2 }, 8))).toEqual({
      jump: true,
      diagonal: false,
      pierce: false,
      resist: 0,
      stride: false,
      strideDistance: 0,
    });
    const charged = makeState({
      dice: [
        makeDie(1, { c: 0, r: 2 }, 4, 4, {
          diagonalCharges: 1,
          pierceCharges: 1,
          strideCharges: 1,
        }),
      ],
    });
    expect(getDieAbilities(charged, charged.dice[0] as PlayerDie)).toEqual({
      jump: true,
      diagonal: true,
      pierce: true,
      resist: 0,
      stride: true,
      strideDistance: TACTIC_TUNING.tempStrideDistance,
    });
    const lowDie = makeDie(2, { c: 0, r: 2 }, 2, 2, {
      diagonalCharges: 1,
      pierceCharges: 1,
    });
    expect(getDieAbilities(charged, lowDie)).toMatchObject({
      jump: true,
      diagonal: true,
      pierce: false,
    });
  });

  it('lets any endless die leapfrog over the Core without a charge', () => {
    const leaper = makeState({ dice: [makeDie(1, { c: 1, r: 5 }, 1)] });
    expect(canMoveDie(leaper, { c: 1, r: 5 }, { c: 3, r: 5 })).toBe(true);
    expect(findMoveTargetInDirection(leaper, { c: 1, r: 5 }, { c: 1, r: 0 })).toEqual({
      c: 3,
      r: 5,
    });
    const moved = dispatchPlayerAction(leaper, {
      type: 'moveDie',
      from: { c: 1, r: 5 },
      to: { c: 3, r: 5 },
    });
    expect(moved.changed).toBe(true);
    expect(moved.state.dice[0]?.pos).toEqual({ c: 3, r: 5 });
  });

  it('lets Stride cross anything except walls and still requires a free landing cell', () => {
    const overThings = makeState(
      {
        dice: [
          makeDie(1, { c: 0, r: 0 }, 3, 3),
          makeDie(2, { c: 0, r: 1 }, 3, 3),
        ],
        enemies: [makeEnemy('grunt', 1, { c: 0, r: 2 }, { countdown: 5 })],
        hazards: [
          {
            id: 30,
            kind: 'bomb',
            pos: { c: 0, r: 3 },
            turnsLeft: 3,
            damage: BALANCE.bombDamage,
            createdAtAction: 0,
          },
        ],
        projectiles: [
          { id: 31, pos: { c: 0, r: 4 }, dir: { c: 0, r: 1 }, damage: 2, speed: 1 },
        ],
        terrain: [{ pos: { c: 0, r: 3 }, kind: 'void' }],
        catalysts: ['cornerStride'],
      },
      'large',
    );
    expect(canMoveDie(overThings, { c: 0, r: 0 }, { c: 0, r: 5 })).toBe(true);
    expect(getValidMoveTargets(overThings, { c: 0, r: 0 })).toContainEqual({ c: 0, r: 5 });
    expect(canMoveDie(overThings, { c: 0, r: 0 }, { c: 0, r: 0 })).toBe(false);
    for (const blockedLanding of [
      { c: 0, r: 1 },
      { c: 0, r: 2 },
      { c: 0, r: 3 },
      { c: 0, r: 4 },
    ]) {
      expect(canMoveDie(overThings, { c: 0, r: 0 }, blockedLanding)).toBe(false);
    }

    const walled = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 0 }, 3, 3)],
        terrain: [{ pos: { c: 0, r: 3 }, kind: 'wall' }],
        catalysts: ['cornerStride'],
      },
      'large',
    );
    expect(canMoveDie(walled, { c: 0, r: 0 }, { c: 0, r: 5 })).toBe(false);

    const voidLanding = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 0 }, 3, 3)],
        terrain: [{ pos: { c: 0, r: 5 }, kind: 'void' }],
        catalysts: ['cornerStride'],
      },
      'large',
    );
    expect(canMoveDie(voidLanding, { c: 0, r: 0 }, { c: 0, r: 5 })).toBe(false);

    const noStride = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 2 }, { countdown: 5 })],
      core: { pos: { c: 2, r: 5 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
    });
    expect(canMoveDie(noStride, { c: 0, r: 2 }, { c: 2, r: 2 })).toBe(false);
  });

  it('supports temporary 3-cell and positional 5-cell Stride, but rejects farther moves', () => {
    const temporary = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 0 }, 3, 3, { strideCharges: 1 })],
        core: { pos: { c: 3, r: 7 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      },
      'large',
    );
    expect(canMoveDie(temporary, { c: 0, r: 0 }, { c: 0, r: 3 })).toBe(true);
    expect(canMoveDie(temporary, { c: 0, r: 0 }, { c: 0, r: 4 })).toBe(false);

    const corner = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 0 }, 3, 3)],
        catalysts: ['cornerStride'],
      },
      'large',
    );
    expect(canMoveDie(corner, { c: 0, r: 0 }, { c: 0, r: 5 })).toBe(true);
    expect(canMoveDie(corner, { c: 0, r: 0 }, { c: 0, r: 6 })).toBe(false);

    const core = makeState(
      {
        dice: [makeDie(1, { c: 3, r: 6 }, 3, 3)],
        catalysts: ['coreStride'],
      },
      'large',
    );
    expect(canMoveDie(core, { c: 3, r: 6 }, { c: 3, r: 1 })).toBe(true);
    expect(canMoveDie(core, { c: 3, r: 6 }, { c: 3, r: 0 })).toBe(false);
  });

  it('lets legacy Stride cross enemies as well', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 8, 8)],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 2 }, { countdown: 5 })],
      mode: 'puzzle',
      puzzleId: 'stride-test',
    });
    expect(canMoveDie(state, { c: 0, r: 2 }, { c: 2, r: 2 })).toBe(true);
  });

  it('offers farther equal dice as merge targets so a drag can leapfrog the middle die', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 4 }, 3),
        makeDie(2, { c: 2, r: 3 }, 3),
        makeDie(3, { c: 2, r: 2 }, 3),
      ],
    });
    expect(findMergeTargetsInDirection(state, { c: 2, r: 4 }, { c: 0, r: -1 })).toEqual([
      { c: 2, r: 3 },
      { c: 2, r: 2 },
    ]);
    expect(getValidMergeTargets(state, { c: 2, r: 4 })).toEqual(
      expect.arrayContaining([
        { c: 2, r: 3 },
        { c: 2, r: 2 },
      ]),
    );
    const mergedFar = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(mergedFar.changed).toBe(true);
    expect(mergedFar.state.dice).toHaveLength(2);
    expect(mergedFar.state.dice.find((die) => die.id === 3)?.level).toBe(4);
  });
});

describe('combat model and timing', () => {
  it('keeps attack power when injured', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, { hp: 6, maxHp: 6, attack: 2, countdown: 2 }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 2, r: 3 }, { c: 2, r: 4 });
    expect(preview).toMatchObject({
      kind: 'melee',
      dieAttack: 1,
      returnDamage: 0,
      dieHpAfter: 1,
      enemyHpAfter: 5,
      enemyRemoved: false,
      dieAdvances: false,
      safeWindow: true,
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]).toMatchObject({ level: 3, hp: 1, pos: { c: 2, r: 3 } });
    expect(result.state.enemies[0]).toMatchObject({ hp: 5, attack: 2 });
    expect(result.events[0]).toMatchObject({
      type: 'battle',
      attacker: 'die',
      dieAttack: 1,
      enemyAttack: 0,
      safeWindow: true,
      outcome: 'bothSurvive',
    });
  });

  it('uses the safe window for non-due enemies and full return damage for due aimed enemies', () => {
    const safe = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, { hp: 5, maxHp: 5, attack: 2, countdown: 2 }),
      ],
    });
    expect(previewPlayerAttack(safe, { c: 2, r: 3 }, { c: 2, r: 4 })).toMatchObject({
      dieAttack: 1,
      returnDamage: 0,
      dieHpAfter: 3,
      enemyHpAfter: 4,
      safeWindow: true,
    });

    const risky = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
    });
    expect(previewPlayerAttack(risky, { c: 2, r: 3 }, { c: 2, r: 4 })).toMatchObject({
      dieAttack: 1,
      returnDamage: 2,
      dieHpAfter: 1,
      enemyHpAfter: 4,
      safeWindow: false,
    });

    const result = dispatchPlayerAction(risky, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.state.dice[0]?.hp).toBe(1);
    expect(result.state.enemies[0]?.hp).toBe(4);
  });

  it('lets a die flank a due enemy from outside its locked attack direction', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 4 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
    });
    expect(previewPlayerAttack(state, { c: 1, r: 4 }, { c: 2, r: 4 })).toMatchObject({
      dieAttack: 1,
      returnDamage: 0,
      dieHpAfter: 3,
      enemyHpAfter: 4,
      safeWindow: true,
    });
  });

  it('checks diagonal, shot, and launcher intent directions', () => {
    const diagonal = makeEnemy('striker', 1, { c: 2, r: 2 }, {
      intent: { kind: 'diagonal', target: { c: 3, r: 3 } },
    });
    expect(enemyIntentThreatensPos(diagonal, { c: 3, r: 3 })).toBe(true);
    expect(enemyIntentThreatensPos(diagonal, { c: 1, r: 3 })).toBe(false);

    const gunner = makeEnemy('gunner', 2, { c: 2, r: 2 }, {
      intent: { kind: 'shoot', dir: { c: 1, r: 0 } },
    });
    expect(enemyIntentThreatensPos(gunner, { c: 4, r: 2 })).toBe(true);
    expect(enemyIntentThreatensPos(gunner, { c: 0, r: 2 })).toBe(false);
    expect(enemyIntentThreatensPos(gunner, { c: 2, r: 3 })).toBe(false);

    const launcher = makeEnemy('launcher', 3, { c: 2, r: 2 }, {
      intent: { kind: 'launch', dir: { c: 0, r: 1 } },
    });
    expect(enemyIntentThreatensPos(launcher, { c: 2, r: 5 })).toBe(true);
    expect(enemyIntentThreatensPos(launcher, { c: 3, r: 3 })).toBe(false);
  });

  it('respects the safe-window tuning flag', () => {
    COMBAT_TUNING.safeWindow = false;
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
    });
    expect(previewPlayerAttack(state, { c: 2, r: 3 }, { c: 2, r: 4 })).toMatchObject({
      dieAttack: 1,
      returnDamage: 2,
      dieHpAfter: 1,
      enemyHpAfter: 4,
      safeWindow: false,
    });
    COMBAT_TUNING.safeWindow = true;
  });

  it('gates diagonal and pierce charges by level and consumes temporary Armor on incoming hits', () => {
    const low = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1, { diagonalCharges: 1 })],
      enemies: [makeEnemy('grunt', 1, { c: 3, r: 3 }, { countdown: 2 })],
    });
    expect(previewPlayerAttack(low, { c: 2, r: 2 }, { c: 3, r: 3 })).toBeNull();

    const high = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2, { diagonalCharges: 1 })],
      enemies: [makeEnemy('grunt', 1, { c: 3, r: 3 }, { countdown: 2 })],
    });
    expect(previewPlayerAttack(high, { c: 2, r: 2 }, { c: 3, r: 3 })).toMatchObject({
      kind: 'diagonal',
    });

    const armored = makeDie(1, { c: 2, r: 3 }, 6, 6, { armor: 1, pierceCharges: 1 });
    const armorState = makeState({
      dice: [armored],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 20,
          maxHp: 20,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
    });
    expect(getIncomingDamage(armorState, armored, 2)).toBe(1);
    expect(previewPlayerAttack(armorState, { c: 2, r: 3 }, { c: 2, r: 4 })).toMatchObject({
      kind: 'pierce',
      dieAttack: 1,
      totalReturnDamage: 1,
      dieHpAfter: 5,
    });
  });

  it('makes power 3+ dice with a Pierce charge hit the next 3 cells and advance to a killed target', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3, { pierceCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 1, maxHp: 1, countdown: 2 }),
        makeEnemy('grunt', 2, { c: 3, r: 2 }, { hp: 1, maxHp: 1, countdown: 2 }),
        makeEnemy('grunt', 3, { c: 4, r: 2 }, { hp: 1, maxHp: 1, countdown: 2 }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 0, r: 2 }, { c: 3, r: 2 });
    expect(preview?.kind).toBe('pierce');
    if (preview?.kind === 'pierce') {
      expect(preview.targets.map((target) => target.enemyId)).toEqual([1, 2]);
      expect(preview.totalReturnDamage).toBe(0);
      expect(preview.dieAdvances).toBe(true);
      expect(preview.dieTo).toEqual({ c: 3, r: 2 });
    }
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.map((enemy) => enemy.id)).toEqual([3]);
    expect(result.state.dice[0]?.pos).toEqual({ c: 3, r: 2 });
    expect(result.state.dice[0]?.buffs.pierceCharges).toBe(0);
    expect(result.events[0]).toMatchObject({ type: 'pierce', dieTo: { c: 3, r: 2 } });
  });

  it('does not advance a piercing die when the chosen target survives', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3, { pierceCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 1, maxHp: 1, countdown: 2 }),
        makeEnemy('grunt', 2, { c: 3, r: 2 }, { hp: 20, maxHp: 20, countdown: 2 }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 0, r: 2 }, { c: 3, r: 2 });
    expect(preview).toMatchObject({ kind: 'pierce', dieAdvances: false, dieTo: null });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.pos).toEqual({ c: 0, r: 2 });
    expect(result.state.enemies.find((enemy) => enemy.id === 1)).toBeUndefined();
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(19);
    expect(result.events[0]).toMatchObject({ type: 'pierce', dieTo: null });
  });
});

describe('enemy phase, projectiles, hazards, and enemy types', () => {
  it('exchanges attack against HP for enemy-initiated clashes', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 4,
          maxHp: 4,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]).toMatchObject({ level: 3, hp: 1 });
    expect(state.enemies[0]).toMatchObject({ hp: 3, attack: 2, pos: { c: 2, r: 3 } });
    const battle = events.find((event) => event.type === 'battle');
    expect(battle).toMatchObject({
      attacker: 'enemy',
      enemyAttack: 2,
      dieAttack: 1,
      outcome: 'bothSurvive',
    });
  });

  it('damages the Core with a wounded enemy full attack and removes it', () => {
    const state = makeState({
      enemies: [
        makeEnemy('brute', 1, { c: 2, r: 4 }, {
          hp: 1,
          maxHp: 6,
          attack: 6,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 5 }] },
        }),
        dummyEnemy(),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.core.hp).toBe(BALANCE.coreHp - 6);
    expect(state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(events.find((event) => event.type === 'coreDamaged')).toMatchObject({
      enemyId: 1,
      amount: 6,
    });
  });

  it('lets a dasher move two cells and preview it exactly', () => {
    const dasher = makeEnemy('dasher', 1, { c: 0, r: 0 }, { countdown: 1 });
    const state = makeState({ enemies: [dasher] }, 'large');
    const intent = getEnemyIntents(state).find((entry) => entry.enemyId === 1);
    expect(intent?.actsNextAction).toBe(true);
    expect(intent?.plan).toEqual({ kind: 'move', path: [{ c: 0, r: 1 }, { c: 0, r: 2 }] });
    expect(intent?.preview).toMatchObject({ kind: 'move', to: { c: 0, r: 2 } });

    const resolved = resolveEnemyPhase(state);
    const moved = resolved.state.enemies.find((enemy) => enemy.id === 1);
    expect(moved?.pos).toEqual({ c: 0, r: 2 });
  });

  it('replans a non-collinear dasher intent into a straight move', () => {
    const dasher = makeEnemy('dasher', 1, { c: 2, r: 1 }, {
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 2, r: 2 }, { c: 1, r: 2 }] },
    });
    const state = makeState(
      {
        enemies: [dasher],
        terrain: [{ pos: { c: 2, r: 3 }, kind: 'wall' }],
      },
      'small',
    );
    runEnemyPhase(state, []);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 2, r: 2 },
      countdown: ENEMY_STATS.dasher.speed,
    });
  });

  it('holds a fully blocked enemy ready at countdown 1 and retries when the blocker clears', () => {
    const blocked = makeEnemy('grunt', 1, { c: 2, r: 0 }, {
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 2, r: 1 }] },
    });
    const blocker = makeEnemy('grunt', 2, { c: 2, r: 1 }, { countdown: 2 });
    const state = makeState({ enemies: [blocked, blocker] });
    const events: Parameters<typeof runEnemyPhase>[1] = [];

    expect(getEnemyIntents(state).find((entry) => entry.enemyId === 1)).toMatchObject({
      countdown: 1,
      actsNextAction: true,
      preview: { kind: 'wait' },
    });

    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)).toMatchObject({
      pos: { c: 2, r: 0 },
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 2, r: 1 }] },
    });
    expect(events.some((event) => event.type === 'enemyWaited' && event.enemyId === 1)).toBe(true);

    expect(getEnemyIntents(state).find((entry) => entry.enemyId === 1)).toMatchObject({
      countdown: 1,
      actsNextAction: true,
      preview: { kind: 'move', to: { c: 2, r: 1 } },
    });

    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.pos).toEqual({ c: 2, r: 1 });
  });

  it('breaks a mutual move deadlock by replanning the blocked mover around its ally', () => {
    const first = makeEnemy('grunt', 1, { c: 2, r: 3 }, {
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 2, r: 2 }] },
    });
    const second = makeEnemy('grunt', 2, { c: 2, r: 2 }, {
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
    });
    const state = makeState({ enemies: [first, second] });
    const events: Parameters<typeof runEnemyPhase>[1] = [];

    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.intent).toEqual({
      kind: 'move',
      path: [{ c: 2, r: 4 }],
    });

    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.pos).toEqual({ c: 2, r: 4 });
    expect(state.enemies.find((enemy) => enemy.id === 2)?.pos).toEqual({ c: 2, r: 3 });
  });

  it('treats a move blocked by an ally after a partial move as completed', () => {
    const dasher = makeEnemy('dasher', 1, { c: 0, r: 0 }, {
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 0, r: 1 }, { c: 0, r: 2 }] },
    });
    const blocker = makeEnemy('grunt', 2, { c: 0, r: 2 }, { countdown: 99 });
    const state = makeState({ enemies: [dasher, blocker] });
    const events: Parameters<typeof runEnemyPhase>[1] = [];

    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)).toMatchObject({
      pos: { c: 0, r: 1 },
      countdown: ENEMY_STATS.dasher.speed,
    });
    expect(state.enemies.find((enemy) => enemy.id === 2)?.pos).toEqual({ c: 0, r: 2 });
    expect(events.find((event) => event.type === 'enemyMoved' && event.enemyId === 1)).toMatchObject({
      to: { c: 0, r: 1 },
      path: [{ c: 0, r: 1 }],
    });
    expect(events.some((event) => event.type === 'enemyWaited' && event.enemyId === 1)).toBe(false);
  });

  it('draws a movement strike into the cell a grunt enters with no die target', () => {
    const state = makeState({
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { countdown: 1 })],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies[0]?.pos).toEqual({ c: 2, r: 4 });
    expect(events.find((event) => event.type === 'enemyStrike')).toMatchObject({
      enemyId: 1,
      enemyKind: 'grunt',
      enemyPos: { c: 2, r: 3 },
      attackKind: 'melee',
      cells: [{ c: 2, r: 4 }],
    });
    expect(events.some((event) => event.type === 'enemyMoved' && event.enemyId === 1)).toBe(true);
  });

  it('draws a melee strike into the Core cell when a grunt reaches it', () => {
    const state = makeState({
      debugMode: true,
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 4 }, { countdown: 1 })],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies).toEqual([]);
    expect(state.core.hp).toBe(BALANCE.coreHp - ENEMY_STATS.grunt.attack);
    expect(events.find((event) => event.type === 'enemyStrike')).toMatchObject({
      enemyId: 1,
      enemyKind: 'grunt',
      enemyPos: { c: 2, r: 4 },
      attackKind: 'melee',
      cells: [{ c: 2, r: 5 }],
    });
    expect(events.some((event) => event.type === 'coreDamaged')).toBe(true);
  });

  it('lets a diagonal striker hit from a diagonal and stay in place', () => {
    const striker = makeEnemy('striker', 1, { c: 1, r: 1 }, { countdown: 1 });
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [striker],
    });
    expect(planEnemyIntent(state, striker)).toEqual({
      kind: 'diagonal',
      target: { c: 2, r: 2 },
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]).toMatchObject({ id: 1, hp: 2, pos: { c: 1, r: 1 } });
    expect(events.find((event) => event.type === 'battle')).toMatchObject({
      attackKind: 'diagonal',
      enemyTo: null,
      outcome: 'enemyWins',
    });
  });

  it('replans a stale diagonal striker intent and moves diagonally', () => {
    const lockedIntent = { kind: 'diagonal' as const, target: { c: 2, r: 3 } };
    const striker = makeEnemy('striker', 1, { c: 1, r: 2 }, {
      countdown: 1,
      intent: lockedIntent,
    });
    const state = makeState({
      dice: [makeDie(1, { c: 3, r: 3 }, 1, 1)],
      enemies: [striker],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.pos).toEqual({ c: 3, r: 3 });
    expect(state.enemies[0]).toMatchObject({
      id: 1,
      pos: { c: 2, r: 3 },
      countdown: ENEMY_STATS.striker.speed,
    });
    expect(state.enemies[0]?.intent?.kind).toBe('move');
    expect(events.some((event) => event.type === 'enemyMoved' && event.enemyId === 1)).toBe(true);
    expect(events.some((event) => event.type === 'enemyWaited' && event.enemyId === 1)).toBe(false);
  });

  it('lets a striker move diagonally again after killing a die', () => {
    const striker = makeEnemy('striker', 1, { c: 1, r: 2 }, { countdown: 1 });
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 1, 1)],
      enemies: [striker],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]).toMatchObject({
      id: 1,
      pos: { c: 1, r: 2 },
      countdown: ENEMY_STATS.striker.speed,
    });
    expect(state.enemies[0]?.intent).toEqual({ kind: 'move', path: [{ c: 2, r: 3 }] });

    const survivor = state.enemies[0];
    if (!survivor) {
      throw new Error('Expected striker to survive');
    }
    survivor.countdown = 1;
    runEnemyPhase(state, events);
    expect(state.enemies[0]?.pos).toEqual({ c: 2, r: 3 });
  });

  it('spawns lab strikers on the Core parity with diagonal move intents', () => {
    const state = createLabState('striker', 4242);
    const coreParity = (state.core.pos.c + state.core.pos.r) % 2;
    const strikers = state.enemies.filter((enemy) => enemy.kind === 'striker');
    expect(strikers).toHaveLength(3);
    expect(
      strikers.every((enemy) => (enemy.pos.c + enemy.pos.r) % 2 === coreParity),
    ).toBe(true);
    expect(strikers.every((enemy) => enemy.intent?.kind === 'move')).toBe(true);
  });

  it('lets a gunner shoot the Core or the first die in its line without a counterattack', () => {
    const open = makeState(
      { enemies: [makeEnemy('gunner', 1, { c: 3, r: 0 }, { countdown: 1 })] },
      'large',
    );
    const openEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(open, openEvents);
    expect(open.core.hp).toBe(BALANCE.coreHp - ENEMY_STATS.gunner.attack);
    expect(open.enemies[0]?.pos).toEqual({ c: 3, r: 0 });
    expect(openEvents.find((event) => event.type === 'enemyShot')).toMatchObject({
      target: 'core',
      enemyId: 1,
    });

    const blocked = makeState(
      {
        dice: [makeDie(1, { c: 3, r: 4 }, 4, 4)],
        enemies: [makeEnemy('gunner', 2, { c: 3, r: 0 }, { countdown: 1 })],
      },
      'large',
    );
    const blockedEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(blocked, blockedEvents);
    expect(blocked.core.hp).toBe(BALANCE.coreHp);
    expect(blocked.dice[0]?.hp).toBe(2);
    expect(blockedEvents.find((event) => event.type === 'enemyShot')).toMatchObject({
      target: 'die',
      dieHpAfter: 2,
    });
    expect(blockedEvents.some((event) => event.type === 'battle')).toBe(false);
  });

  it('launches a straight projectile that must be blocked and dies on contact', () => {
    const launched = makeState(
      { enemies: [makeEnemy('launcher', 1, { c: 3, r: 0 }, { countdown: 1 })] },
      'large',
    );
    const launchEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(launched, launchEvents);
    expect(launched.projectiles).toHaveLength(1);
    const projectile = launched.projectiles[0];
    expect(projectile).toMatchObject({
      pos: { c: 3, r: 1 },
      dir: { c: 0, r: 1 },
      damage: ENEMY_STATS.launcher.attack,
      speed: ENEMY_STATS.launcher.projectileSpeed,
    });
    expect(launchEvents.find((event) => event.type === 'projectileLaunched')).toMatchObject({
      enemyId: 1,
    });

    const blocked = makeState(
      {
        dice: [makeDie(1, { c: 3, r: 4 }, 3, 3)],
        enemies: [dummyEnemy()],
        projectiles: [{ id: 40, pos: { c: 3, r: 1 }, dir: { c: 0, r: 1 }, damage: 2, speed: 3 }],
      },
      'large',
    );
    const blockEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(blocked, blockEvents);
    expect(blocked.projectiles).toEqual([]);
    expect(blocked.dice[0]).toMatchObject({ level: 3, hp: 1 });
    expect(blockEvents.find((event) => event.type === 'projectileHit')).toMatchObject({
      target: 'die',
      damage: 2,
      dieHpAfter: 1,
    });
  });

  it('leaves a fire trail where a torch moves and burns a die that enters it', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const torch = makeEnemy('torch', 1, { c: 0, r: 6 }, { countdown: 1 });
    const state = makeState(
      {
        grid,
        core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [torch],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies[0]?.pos).not.toEqual({ c: 0, r: 6 });
    const fire = state.hazards.find(
      (hazard) => hazard.kind === 'fire' && hazard.pos.c === 0 && hazard.pos.r === 6,
    );
    expect(fire).toMatchObject({ kind: 'fire', turnsLeft: BALANCE.fireDuration });

    const burnState = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2)],
      hazards: [
        {
          id: 30,
          kind: 'fire',
          pos: { c: 1, r: 4 },
          turnsLeft: BALANCE.fireDuration,
          damage: BALANCE.fireDamage,
          createdAtAction: 0,
        },
      ],
    });
    const burn = dispatchPlayerAction(burnState, {
      type: 'moveDie',
      from: { c: 1, r: 3 },
      to: { c: 1, r: 4 },
    });
    expect(burn.changed).toBe(true);
    expect(burn.state.dice[0]?.hp).toBe(1);
    expect(burn.events.find((event) => event.type === 'hazardTriggered')).toMatchObject({
      kind: 'fire',
      amount: 1,
    });
  });

  it('leaves a poison cloud on toxic death and ticks it at the end of the enemy phase', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 2, 2)],
      enemies: [
        makeEnemy('toxic', 1, { c: 2, r: 4 }, { hp: 1, maxHp: 3, attack: 2, countdown: 2 }),
        dummyEnemy(),
      ],
    });
    const struck = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(struck.changed).toBe(true);
    expect(struck.state.dice[0]?.pos).toEqual({ c: 2, r: 4 });
    const poisons = struck.state.hazards.filter((hazard) => hazard.kind === 'poison');
    expect(poisons).toHaveLength(5);
    expect(poisons.every((hazard) => hazard.turnsLeft === BALANCE.poisonDuration)).toBe(true);

    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(struck.state, events);
    expect(struck.state.dice[0]?.hp).toBe(1);
    expect(events.find((event) => event.type === 'hazardTriggered')).toMatchObject({
      kind: 'poison',
      amount: 1,
      dieId: 1,
    });
    expect(struck.state.hazards.every((hazard) => hazard.turnsLeft === BALANCE.poisonDuration)).toBe(
      true,
    );
  });

  it('leaves a poison trail in the cells a toxic vacates when it moves', () => {
    const grid = { ...GRID_PRESETS.large };
    const core = getCorePos(grid);
    const toxic = makeEnemy('toxic', 1, { c: 0, r: 6 }, { countdown: 1 });
    const state = makeState(
      {
        grid,
        core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [toxic],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies[0]?.pos).not.toEqual({ c: 0, r: 6 });
    const poison = state.hazards.find(
      (hazard) => hazard.kind === 'poison' && hazard.pos.c === 0 && hazard.pos.r === 6,
    );
    expect(poison).toMatchObject({ kind: 'poison', turnsLeft: BALANCE.poisonDuration });
  });

  it('ages fire for 2 turns and poison for 4 turns', () => {
    const makeAged = (kind: 'fire' | 'poison', duration: number): GameState =>
      makeState({
        hazards: [
          {
            id: 90,
            kind,
            pos: { c: 0, r: 4 },
            turnsLeft: duration,
            damage: 1,
            createdAtAction: 0,
          },
        ],
        enemies: [makeEnemy('grunt', 1, { c: 4, r: 0 }, { countdown: 99 })],
      });
    let fire = makeAged('fire', BALANCE.fireDuration);
    fire = dispatch(fire, { type: 'wait' }).state;
    expect(fire.hazards[0]?.turnsLeft).toBe(1);
    fire = dispatch(fire, { type: 'wait' }).state;
    expect(fire.hazards).toHaveLength(0);

    let poison = makeAged('poison', BALANCE.poisonDuration);
    for (let turn = 1; turn <= BALANCE.poisonDuration; turn += 1) {
      poison = dispatch(poison, { type: 'wait' }).state;
      if (turn < BALANCE.poisonDuration) {
        expect(poison.hazards[0]?.turnsLeft).toBe(BALANCE.poisonDuration - turn);
      }
    }
    expect(poison.hazards).toHaveLength(0);
  });

  it('lets a player move into an enemy planned destination before the enemy attacks', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 4 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const result = dispatch(state, {
      type: 'moveDie',
      from: { c: 1, r: 4 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]).toMatchObject({ pos: { c: 2, r: 4 }, hp: 1 });
    expect(result.state.enemies[0]).toMatchObject({ pos: { c: 2, r: 3 }, hp: 4 });
    const moveIndex = result.events.findIndex((event) => event.type === 'dieMoved');
    const battleIndex = result.events.findIndex(
      (event) => event.type === 'battle' && event.attacker === 'enemy',
    );
    expect(moveIndex).toBeGreaterThanOrEqual(0);
    expect(battleIndex).toBeGreaterThan(moveIndex);
  });
});

describe('terrain and new enemy types', () => {
  it('blocks placement and movement on terrain and shifts terrain when the arena grows', () => {
    const state = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 4 }, 1)],
        terrain: [
          { pos: { c: 1, r: 4 }, kind: 'wall' },
          { pos: { c: 0, r: 5 }, kind: 'void' },
        ],
      },
      'small',
    );
    expect(canMoveDie(state, { c: 0, r: 4 }, { c: 1, r: 4 })).toBe(false);
    expect(isValidPlacementCell(state, { c: 1, r: 4 })).toBe(false);
    expect(isValidPlacementCell(state, { c: 0, r: 5 })).toBe(false);

    const clone = structuredClone(state);
    const { dc, dr } = expandArena(clone, GRID_PRESETS.large);
    expect(clone.terrain).toContainEqual({
      pos: { c: 1 + dc, r: 4 + dr },
      kind: 'wall',
    });
    expect(clone.terrain).toContainEqual({
      pos: { c: 0 + dc, r: 5 + dr },
      kind: 'void',
    });
  });

  it('blocks pierce lines with walls while void lets them pass', () => {
    const wallState = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 2 }, 4, 4, { pierceCharges: 1 })],
        enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { countdown: 2 })],
        terrain: [{ pos: { c: 1, r: 2 }, kind: 'wall' }],
      },
      'small',
    );
    expect(previewPlayerAttack(wallState, { c: 0, r: 2 }, { c: 2, r: 2 })).toBeNull();

    const voidState = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 2 }, 4, 4, { pierceCharges: 1 })],
        enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { countdown: 2 })],
        terrain: [{ pos: { c: 1, r: 2 }, kind: 'void' }],
      },
      'small',
    );
    expect(previewPlayerAttack(voidState, { c: 0, r: 2 }, { c: 2, r: 2 })).toMatchObject({
      kind: 'pierce',
    });
  });

  it('lets launcher projectiles fly over void but stops them at walls', () => {
    const wallState = makeState(
      {
        enemies: [dummyEnemy()],
        terrain: [{ pos: { c: 3, r: 2 }, kind: 'wall' }],
        projectiles: [
          { id: 40, pos: { c: 3, r: 0 }, dir: { c: 0, r: 1 }, damage: 2, speed: 2 },
        ],
      },
      'large',
    );
    const wallEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(wallState, wallEvents);
    expect(wallState.projectiles).toEqual([]);
    expect(wallEvents.find((event) => event.type === 'projectileHit')).toMatchObject({
      target: 'wall',
      pos: { c: 3, r: 2 },
    });

    const voidState = makeState(
      {
        enemies: [dummyEnemy()],
        terrain: [{ pos: { c: 3, r: 2 }, kind: 'void' }],
        projectiles: [
          { id: 41, pos: { c: 3, r: 0 }, dir: { c: 0, r: 1 }, damage: 2, speed: 3 },
        ],
      },
      'large',
    );
    const voidEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(voidState, voidEvents);
    expect(voidState.projectiles[0]?.pos).toEqual({ c: 3, r: 3 });
    expect(voidEvents.some((event) => event.type === 'projectileMoved')).toBe(true);
  });

  it('stops gunner lanes at walls and lets them cross void', () => {
    const core = getCorePos(GRID_PRESETS.large);
    const open = makeState(
      {
        grid: { ...GRID_PRESETS.large },
        core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [makeEnemy('gunner', 1, { c: 3, r: 1 }, { countdown: 2 })],
        terrain: [{ pos: { c: 3, r: 2 }, kind: 'void' }],
      },
      'large',
    );
    expect(findLineTarget(open, { c: 3, r: 1 }, { c: 0, r: 1 })?.target).toBe('core');

    const walled = makeState(
      {
        grid: { ...GRID_PRESETS.large },
        core: { pos: core, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [makeEnemy('gunner', 1, { c: 3, r: 1 }, { countdown: 2 })],
        terrain: [{ pos: { c: 3, r: 2 }, kind: 'wall' }],
      },
      'large',
    );
    expect(findLineTarget(walled, { c: 3, r: 1 }, { c: 0, r: 1 })).toBeNull();
  });

  it('leaves a timed bomb when a Bomb Dropper dies, and the blast hits a radius-2 cross', () => {
    const state = makeState(
      {
        dice: [makeDie(1, { c: 2, r: 3 }, 4, 4)],
        enemies: [
          makeEnemy('bombDropper', 1, { c: 2, r: 4 }, { hp: 1, maxHp: 3, countdown: 2 }),
          dummyEnemy(),
        ],
      },
      'small',
    );
    const struck = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(struck.changed).toBe(true);
    expect(struck.state.hazards.find((hazard) => hazard.kind === 'bomb')).toMatchObject({
      pos: { c: 2, r: 4 },
      turnsLeft: BALANCE.bombFuse,
      damage: BALANCE.bombDamage,
    });

    const armed = makeState(
      {
        dice: [
          makeDie(1, { c: 2, r: 4 }, 5, 5),
          makeDie(2, { c: 3, r: 4 }, 1, 1),
        ],
        enemies: [dummyEnemy()],
        hazards: [
          {
            id: 20,
            kind: 'bomb',
            pos: { c: 2, r: 4 },
            turnsLeft: 1,
            damage: BALANCE.bombDamage,
            createdAtAction: 0,
          },
        ],
      },
      'small',
    );
    const boom = dispatch(armed, { type: 'wait' });
    expect(boom.state.hazards).toEqual([]);
    expect(boom.state.dice.find((die) => die.id === 1)?.hp).toBe(3);
    expect(boom.state.dice.find((die) => die.id === 2)).toBeUndefined();
    expect(boom.state.core.hp).toBe(BALANCE.coreHp - BALANCE.bombDamage);
    const boomEvent = boom.events.find((event) => event.type === 'bombExploded');
    expect(boomEvent).toMatchObject({ pos: { c: 2, r: 4 }, damage: BALANCE.bombDamage });
    if (boomEvent?.type === 'bombExploded') {
      expect(boomEvent.hits).toHaveLength(3);
    }

    const walled = makeState(
      {
        terrain: [{ pos: { c: 3, r: 4 }, kind: 'wall' }],
      },
      'small',
    );
    const blast = getBombBlastCells(walled.grid, walled.terrain, { c: 2, r: 4 });
    expect(blast).not.toContainEqual({ c: 3, r: 4 });
    expect(blast).not.toContainEqual({ c: 4, r: 4 });

    const blockedMove = makeState(
      {
        dice: [makeDie(1, { c: 0, r: 4 }, 1)],
        hazards: [
          {
            id: 21,
            kind: 'bomb',
            pos: { c: 1, r: 4 },
            turnsLeft: 2,
            damage: BALANCE.bombDamage,
            createdAtAction: 0,
          },
        ],
      },
      'small',
    );
    expect(canMoveDie(blockedMove, { c: 0, r: 4 }, { c: 1, r: 4 })).toBe(false);
  });

  it('flame throwers shoot the first target and set their whole lane on fire for two turns', () => {
    const state = makeState(
      {
        enemies: [makeEnemy('flameThrower', 1, { c: 3, r: 0 }, { countdown: 1 })],
        dice: [makeDie(1, { c: 3, r: 3 }, 5, 5)],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.hp).toBe(3);
    const flame = events.find((event) => event.type === 'enemyFlame');
    expect(flame).toMatchObject({
      target: 'die',
      targetPos: { c: 3, r: 3 },
      damage: ENEMY_STATS.flameThrower.attack,
    });
    if (flame?.type === 'enemyFlame') {
      expect(flame.fireCells).toContainEqual({ c: 3, r: 1 });
      expect(flame.fireCells).toContainEqual({ c: 3, r: 5 });
    }
    const fires = state.hazards.filter((hazard) => hazard.kind === 'fire');
    expect(fires.some((hazard) => hazard.pos.c === 3 && hazard.pos.r === 1)).toBe(true);
    expect(fires.every((hazard) => hazard.turnsLeft === BALANCE.fireDuration)).toBe(true);

    const walled = makeState(
      {
        enemies: [makeEnemy('flameThrower', 1, { c: 3, r: 0 }, { countdown: 1 })],
        dice: [makeDie(1, { c: 3, r: 1 }, 5, 5)],
        terrain: [{ pos: { c: 3, r: 3 }, kind: 'wall' }],
      },
      'large',
    );
    const wallEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(walled, wallEvents);
    const wallFlame = wallEvents.find((event) => event.type === 'enemyFlame');
    expect(wallFlame).toMatchObject({ target: 'die', targetPos: { c: 3, r: 1 } });
    if (wallFlame?.type === 'enemyFlame') {
      expect(wallFlame.fireCells).toEqual([
        { c: 3, r: 1 },
        { c: 3, r: 2 },
      ]);
    }
  });

  it('trident hits all three front-row cells at once and takes return damage once per die', () => {
    const state = makeState(
      {
        enemies: [makeEnemy('trident', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, countdown: 1 })],
        dice: [
          makeDie(1, { c: 2, r: 4 }, 2, 2),
          makeDie(2, { c: 1, r: 4 }, 1, 1),
          makeDie(3, { c: 3, r: 4 }, 1, 1),
        ],
      },
      'large',
    );
    const trident = state.enemies[0]!;
    expect(planEnemyIntent(state, trident)).toEqual({
      kind: 'trident',
      dir: { c: 0, r: 1 },
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]).toMatchObject({ hp: 7, pos: { c: 2, r: 3 } });
    const multi = events.find((event) => event.type === 'enemyMultiAttack');
    expect(multi).toMatchObject({ attackKind: 'trident', enemyRemoved: false, enemyHpAfter: 7 });
    if (multi?.type === 'enemyMultiAttack') {
      expect(multi.hits).toHaveLength(3);
    }
  });

  it('whiffs once and re-plans a move when trident and cross have no target', () => {
    const tridentState = makeState({
      enemies: [
        makeEnemy('trident', 1, { c: 2, r: 2 }, {
          countdown: 1,
          intent: { kind: 'trident', dir: { c: 0, r: 1 } },
        }),
      ],
    });
    const tridentEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(tridentState, tridentEvents);
    expect(tridentEvents.find((event) => event.type === 'enemyStrike')).toMatchObject({
      enemyId: 1,
      enemyKind: 'trident',
      enemyPos: { c: 2, r: 2 },
      attackKind: 'trident',
      cells: [
        { c: 2, r: 3 },
        { c: 1, r: 3 },
        { c: 3, r: 3 },
      ],
    });
    expect(tridentEvents.some((event) => event.type === 'enemyWaited' && event.enemyId === 1)).toBe(true);
    expect(tridentState.enemies[0]).toMatchObject({
      countdown: ENEMY_STATS.trident.speed,
      intent: { kind: 'move' },
    });

    const crossState = makeState({
      enemies: [
        makeEnemy('cross', 2, { c: 2, r: 3 }, {
          countdown: 1,
          intent: { kind: 'cross' },
        }),
      ],
    });
    const crossEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(crossState, crossEvents);
    expect(crossEvents.find((event) => event.type === 'enemyStrike')).toMatchObject({
      enemyId: 2,
      enemyKind: 'cross',
      enemyPos: { c: 2, r: 3 },
      attackKind: 'cross',
      cells: [
        { c: 2, r: 4 },
        { c: 1, r: 3 },
        { c: 3, r: 3 },
        { c: 2, r: 2 },
      ],
    });
    expect(crossEvents.some((event) => event.type === 'enemyWaited' && event.enemyId === 2)).toBe(true);
    expect(crossState.enemies[0]).toMatchObject({
      countdown: ENEMY_STATS.cross.speed,
      intent: { kind: 'move' },
    });
  });

  it('cross hits all four orthogonal neighbors at once', () => {
    const state = makeState(
      {
        enemies: [makeEnemy('cross', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, countdown: 1 })],
        dice: [
          makeDie(1, { c: 2, r: 2 }, 1, 1),
          makeDie(2, { c: 1, r: 3 }, 1, 1),
          makeDie(3, { c: 3, r: 3 }, 1, 1),
          makeDie(4, { c: 2, r: 4 }, 1, 1),
        ],
      },
      'large',
    );
    const cross = state.enemies[0]!;
    expect(planEnemyIntent(state, cross)).toEqual({ kind: 'cross' });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]?.hp).toBe(6);
    const multi = events.find((event) => event.type === 'enemyMultiAttack');
    expect(multi).toMatchObject({ attackKind: 'cross', enemyRemoved: false });
    if (multi?.type === 'enemyMultiAttack') {
      expect(multi.hits).toHaveLength(4);
    }
  });

  it('mother spawns runners in free orthogonal neighbors only', () => {
    const state = makeState(
      {
        dice: [makeDie(1, { c: 2, r: 3 }, 2, 2)],
        enemies: [
          makeEnemy('mother', 1, { c: 2, r: 4 }, { hp: 1, maxHp: 5, attack: 3, countdown: 2 }),
          dummyEnemy(),
        ],
        terrain: [{ pos: { c: 1, r: 4 }, kind: 'wall' }],
      },
      'small',
    );
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    const runners = result.state.enemies.filter((enemy) => enemy.kind === 'runner');
    expect(runners.map((enemy) => enemy.pos)).toEqual(
      expect.arrayContaining([
        { c: 2, r: 3 },
        { c: 3, r: 4 },
      ]),
    );
    expect(runners).toHaveLength(2);
    expect(runners.every((enemy) => enemy.countdown === ENEMY_STATS.runner.speed)).toBe(true);
    expect(runners.every((enemy) => enemy.intent !== null)).toBe(true);
    expect(result.events.filter((event) => event.type === 'enemySpawned')).toHaveLength(2);
  });

  it('converted Striker walks diagonally instead of orthogonally', () => {
    const state = makeState(
      {
        enemies: [makeEnemy('striker', 1, { c: 0, r: 3 }, { countdown: 1 })],
      },
      'small',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies[0]?.pos).toEqual({ c: 1, r: 4 });
    expect(events.find((event) => event.type === 'enemyMoved')).toMatchObject({
      from: { c: 0, r: 3 },
      to: { c: 1, r: 4 },
      path: [{ c: 1, r: 4 }],
    });
  });

  it('checks trident, cross, and flame intent threats', () => {
    const trident = makeEnemy('trident', 1, { c: 2, r: 2 }, {
      intent: { kind: 'trident', dir: { c: 0, r: 1 } },
    });
    expect(enemyIntentThreatensPos(trident, { c: 2, r: 3 })).toBe(true);
    expect(enemyIntentThreatensPos(trident, { c: 1, r: 3 })).toBe(true);
    expect(enemyIntentThreatensPos(trident, { c: 3, r: 3 })).toBe(true);
    expect(enemyIntentThreatensPos(trident, { c: 2, r: 2 })).toBe(false);

    const cross = makeEnemy('cross', 2, { c: 2, r: 2 }, { intent: { kind: 'cross' } });
    expect(enemyIntentThreatensPos(cross, { c: 2, r: 3 })).toBe(true);
    expect(enemyIntentThreatensPos(cross, { c: 1, r: 2 })).toBe(true);
    expect(enemyIntentThreatensPos(cross, { c: 3, r: 3 })).toBe(false);

    const flame = makeEnemy('flameThrower', 3, { c: 2, r: 2 }, {
      intent: { kind: 'flame', dir: { c: 1, r: 0 } },
    });
    expect(enemyIntentThreatensPos(flame, { c: 4, r: 2 })).toBe(true);
    expect(enemyIntentThreatensPos(flame, { c: 2, r: 3 })).toBe(false);
  });
});

describe('waves, expansion, and endless progression', () => {
  it('keeps the tiny arena through Wave 4 then expands to 5x6 after the tactic pick', () => {
    const state = makeState(
      {
        waveIndex: 3,
        dice: [makeDie(1, { c: 0, r: 3 }, 3, 3)],
        enemies: [],
      },
      'tiny',
    );
    const reward = resolveEnemyPhase(state);
    expect(reward.state.phase).toBe('reward');
    expect(reward.state.waveIndex).toBe(3);
    expect(reward.state.grid).toEqual(GRID_PRESETS.tiny);
    expect(reward.state.pendingTacticOffers).toHaveLength(3);
    expect(reward.state.enemies).toEqual([]);

    const resolved = chooseFirstTactic(reward.state);
    expect(resolved.changed).toBe(true);
    expect(resolved.state.phase).toBe('playing');
    expect(resolved.state.grid).toEqual(GRID_PRESETS.small);
    expect(resolved.state.core.pos).toEqual({ c: 2, r: 5 });
    expect(resolved.state.dice[0]?.pos).toEqual({ c: 1, r: 4 });
    expect(resolved.state.waveIndex).toBe(4);
    expect(resolved.state.enemies).toHaveLength(getWaveForRun(state.seed, 4).spawns.length);
    expect(resolved.events.some((event) => event.type === 'arenaExpanded')).toBe(true);
  });

  it('keeps the small arena through Wave 12 then expands to 7x8 after the tactic pick', () => {
    const state = makeState(
      {
        waveIndex: 11,
        dice: [makeDie(1, { c: 0, r: 3 }, 3, 3)],
        enemies: [],
      },
      'small',
    );
    const reward = resolveEnemyPhase(state);
    expect(reward.state.phase).toBe('reward');
    expect(reward.state.grid).toEqual(GRID_PRESETS.small);
    const resolved = chooseFirstTactic(reward.state);
    expect(resolved.state.phase).toBe('playing');
    expect(resolved.state.grid).toEqual(GRID_PRESETS.large);
    expect(resolved.state.waveIndex).toBe(12);
    expect(resolved.state.enemies).toHaveLength(getWaveForRun(state.seed, 12).spawns.length);
    expect(resolved.events.some((event) => event.type === 'arenaExpanded')).toBe(true);
  });

  it('stages Aegis upgrade, arena growth, and wave spawn as separate beats', () => {
    const state = makeState(
      {
        phase: 'reward',
        pendingTacticOffers: ['aegis'],
        waveIndex: 11,
        dice: [makeDie(1, { c: 0, r: 3 }, 3, 3)],
      },
      'small',
    );
    const stages = chooseTacticStages(state, 'aegis');
    expect(stages).toHaveLength(3);

    const upgrade = stages[0]!;
    expect(upgrade.state.grid).toEqual(GRID_PRESETS.small);
    expect(upgrade.state.phase).toBe('transition');
    expect(upgrade.state.enemies).toEqual([]);
    expect(upgrade.state.dice[0]?.pos).toEqual({ c: 0, r: 3 });
    expect(upgrade.events[0]).toEqual({ type: 'tacticChosen', tacticId: 'aegis' });
    const trigger = upgrade.events.find(
      (event): event is Extract<GameEvent, { type: 'tacticTriggered' }> =>
        event.type === 'tacticTriggered',
    );
    const deflectTargets =
      trigger?.effects.find((effect) => effect.kind === 'deflect')?.targets ?? [];
    expect(deflectTargets.map((target) => target.pos)).toEqual([{ c: 0, r: 3 }]);

    const expansion = stages[1]!;
    expect(expansion.state.grid).toEqual(GRID_PRESETS.large);
    expect(expansion.state.phase).toBe('transition');
    expect(expansion.state.enemies).toEqual([]);
    expect(expansion.state.dice[0]?.pos).toEqual({ c: 1, r: 5 });
    expect(expansion.events).toHaveLength(1);
    expect(expansion.events[0]).toMatchObject({
      type: 'arenaExpanded',
      grid: GRID_PRESETS.large,
      shiftCols: 1,
      shiftRows: 2,
    });

    const spawn = stages[2]!;
    expect(spawn.state.phase).toBe('playing');
    expect(spawn.state.waveIndex).toBe(12);
    expect(spawn.state.enemies).toHaveLength(getWaveForRun(state.seed, 12).spawns.length);
    expect(spawn.events.some((event) => event.type === 'waveSpawned')).toBe(true);
    expect(spawn.events.some((event) => event.type === 'enemySpawned')).toBe(true);

    const combined = dispatchPlayerAction(state, { type: 'chooseTactic', tacticId: 'aegis' });
    expect(spawn.state).toEqual(combined.state);
    expect([...upgrade.events, ...expansion.events, ...spawn.events]).toEqual(combined.events);
  });

  it('stages reward upgrade and enemy spawn even when no arena growth is due', () => {
    const state = makeState(
      {
        phase: 'reward',
        pendingTacticOffers: ['aegis'],
        waveIndex: 0,
        dice: [makeDie(1, { c: 1, r: 3 }, 3, 3)],
      },
      'small',
    );
    const stages = chooseTacticStages(state, 'aegis');
    expect(stages).toHaveLength(2);
    expect(stages[0]!.state.phase).toBe('transition');
    expect(stages[0]!.state.dice[0]?.pos).toEqual({ c: 1, r: 3 });
    expect(stages[0]!.events.some((event) => event.type === 'tacticTriggered')).toBe(true);
    expect(
      stages.every((stage) => !stage.events.some((event) => event.type === 'arenaExpanded')),
    ).toBe(true);
    expect(stages[1]!.state.phase).toBe('playing');
    expect(stages[1]!.state.waveIndex).toBe(1);
    expect(stages[1]!.events.some((event) => event.type === 'waveSpawned')).toBe(true);
  });

  it('shifts the Air Drop package with the board when expansion follows the upgrade beat', () => {
    const state = makeState(
      {
        phase: 'reward',
        pendingTacticOffers: ['airDrop'],
        waveIndex: 11,
      },
      'small',
    );
    const stages = chooseTacticStages(state, 'airDrop');
    expect(stages).toHaveLength(3);
    const dropped = stages[0]!.events.find(
      (event): event is Extract<GameEvent, { type: 'carePackageDropped' }> =>
        event.type === 'carePackageDropped',
    );
    expect(dropped).toBeDefined();
    expect(stages[0]!.state.carePackages).toEqual([
      { id: dropped!.packageId, pos: dropped!.pos },
    ]);
    expect(stages[1]!.state.carePackages).toEqual([
      { id: dropped!.packageId, pos: { c: dropped!.pos.c + 1, r: dropped!.pos.r + 2 } },
    ]);
  });

  it('keeps hazards while clearing projectiles before the tactic pick and continues endlessly', () => {
    const state = makeState(
      {
        waveIndex: INTRO_WAVE_COUNT + 3,
        enemies: [],
        hazards: [
          { id: 60, kind: 'fire', pos: { c: 0, r: 4 }, turnsLeft: 2, damage: 1, createdAtAction: 0 },
        ],
        projectiles: [{ id: 61, pos: { c: 0, r: 2 }, dir: { c: 0, r: 1 }, damage: 2, speed: 1 }],
        tempCatalysts: ['warpath'],
      },
      'large',
    );
    const reward = resolveEnemyPhase(state);
    expect(reward.state.phase).toBe('reward');
    expect(reward.state.hazards).toHaveLength(1);
    expect(reward.state.hazards[0]?.kind).toBe('fire');
    expect(reward.state.projectiles).toEqual([]);
    expect(reward.state.tempCatalysts).toEqual([]);
    expect(reward.events.some((event) => event.type === 'victory')).toBe(false);
    expect(reward.events.some((event) => event.type === 'waveCleared')).toBe(true);
    expect(reward.state.waveIndex).toBe(INTRO_WAVE_COUNT + 3);

    const resolved = chooseFirstTactic(reward.state);
    expect(resolved.state.phase).toBe('playing');
    expect(resolved.state.waveIndex).toBe(INTRO_WAVE_COUNT + 4);
    expect(resolved.state.enemies.length).toBeGreaterThan(0);
    expect(validateWave(getWaveForRun(state.seed, INTRO_WAVE_COUNT + 4)).ok).toBe(true);
  });

  it('pauses for a tactic after a player attack kills the last enemy', () => {
    const initial = createInitialState(2);
    const state: GameState = {
      ...initial,
      // Remove the opening wave and place one killable enemy on the tiny arena.
      enemies: [makeEnemy('grunt', 2, { c: 1, r: 0 }, { hp: 1, maxHp: 2, countdown: 2 })],
      dice: [makeDie(1, { c: 1, r: 1 }, 6, 6)],
    };
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 1, r: 1 },
      to: { c: 1, r: 0 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.phase).toBe('reward');
    expect(result.state.waveIndex).toBe(0);
    expect(result.state.grid).toEqual(GRID_PRESETS.tiny);
    expect(result.state.enemies).toEqual([]);
    expect(result.state.pendingTacticOffers).toHaveLength(3);
    expect(result.events.some((event) => event.type === 'waveCleared')).toBe(true);

    const advanced = chooseFirstTactic(result.state);
    expect(advanced.changed).toBe(true);
    expect(advanced.state.phase).toBe('playing');
    expect(advanced.state.grid).toEqual(GRID_PRESETS.tiny);
    expect(advanced.state.waveIndex).toBe(1);
    expect(advanced.state.enemies).toHaveLength(getWaveForRun(2, 1).spawns.length);
    expect(advanced.events.some((event) => event.type === 'arenaExpanded')).toBe(false);
    expect(advanced.events.some((event) => event.type === 'waveSpawned')).toBe(true);
  });
});

describe('debug mode', () => {
  it('toggles debug mode and places chosen enemies without spending a turn or changing the rack', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 2, 2)],
      enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 })],
    });
    const enabled = dispatchPlayerAction(state, { type: 'debugSetEnabled', enabled: true });
    expect(enabled.changed).toBe(true);
    expect(enabled.state.debugMode).toBe(true);
    expect(enabled.state.actionsTaken).toBe(state.actionsTaken);
    expect(enabled.state.rack).toEqual(state.rack);

    const placed = dispatchPlayerAction(enabled.state, {
      type: 'debugPlaceEnemy',
      kind: 'toxic',
      pos: { c: 1, r: 2 },
    });
    expect(placed.changed).toBe(true);
    expect(placed.state.actionsTaken).toBe(0);
    expect(placed.state.rack).toEqual(enabled.state.rack);
    expect(placed.state.enemies.find((enemy) => enemy.kind === 'toxic')).toMatchObject({
      kind: 'toxic',
      pos: { c: 1, r: 2 },
      hp: ENEMY_STATS.toxic.hp,
      maxHp: ENEMY_STATS.toxic.hp,
      attack: ENEMY_STATS.toxic.attack,
    });
    expect(placed.events[0]).toMatchObject({ type: 'enemySpawned', kind: 'toxic' });

    expect(
      dispatchPlayerAction(placed.state, {
        type: 'debugPlaceEnemy',
        kind: 'brute',
        pos: { c: 2, r: 4 },
      }).changed,
    ).toBe(false);
    expect(
      dispatchPlayerAction(placed.state, {
        type: 'debugPlaceEnemy',
        kind: 'brute',
        pos: { c: 2, r: 5 },
      }).changed,
    ).toBe(false);
    expect(
      dispatchPlayerAction(state, { type: 'debugPlaceEnemy', kind: 'brute', pos: { c: 1, r: 2 } })
        .changed,
    ).toBe(false);
  });

  it('suppresses defeat, wave advance, and victory in debug mode', () => {
    const coreState = makeState(
      {
        debugMode: true,
        core: { pos: { c: 3, r: 7 }, hp: 1, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [makeEnemy('gunner', 1, { c: 3, r: 0 }, { countdown: 1 })],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(coreState, events);
    expect(coreState.core.hp).toBe(1);
    expect(coreState.phase).toBe('playing');
    expect(events.some((event) => event.type === 'defeat')).toBe(false);

    const clearState = makeState({
      debugMode: true,
      dice: [makeDie(1, { c: 0, r: 2 }, 4, 4)],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 1, maxHp: 1, countdown: 2 })],
    });
    const cleared = dispatch(clearState, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(cleared.changed).toBe(true);
    expect(cleared.state.enemies).toEqual([]);
    expect(cleared.state.phase).toBe('playing');
    expect(cleared.state.waveIndex).toBe(0);
    expect(cleared.events.some((event) => event.type === 'victory')).toBe(false);
    expect(cleared.events.some((event) => event.type === 'waveCleared')).toBe(false);

    const clearedAction = dispatchPlayerAction(
      makeState({
        debugMode: true,
        enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 })],
      }),
      { type: 'debugClearEnemies' },
    );
    expect(clearedAction.changed).toBe(true);
    expect(clearedAction.state.enemies).toEqual([]);
  });

  it('only prevents Core defeat in debug mode while Can\'t lose is enabled', () => {
    const debugState = makeState(
      {
        debugMode: true,
        cantLose: true,
        core: { pos: { c: 3, r: 7 }, hp: 1, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [makeEnemy('gunner', 1, { c: 3, r: 0 }, { countdown: 1 })],
      },
      'large',
    );
    const disabled = dispatchPlayerAction(debugState, {
      type: 'debugSetCantLose',
      enabled: false,
    });
    expect(disabled.changed).toBe(true);
    expect(disabled.state.cantLose).toBe(false);
    expect(disabled.state.actionsTaken).toBe(0);

    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(disabled.state, events);
    expect(disabled.state.core.hp).toBe(0);
    expect(disabled.state.phase).toBe('defeat');
    expect(events.some((event) => event.type === 'defeat')).toBe(true);

    expect(
      dispatchPlayerAction(makeState({ debugMode: false }), {
        type: 'debugSetCantLose',
        enabled: false,
      }).changed,
    ).toBe(false);

    const normal = makeState(
      {
        debugMode: false,
        cantLose: true,
        core: { pos: { c: 3, r: 7 }, hp: 1, maxHp: BALANCE.coreHp, deflectCharges: 0 },
        enemies: [makeEnemy('gunner', 1, { c: 3, r: 0 }, { countdown: 1 })],
      },
      'large',
    );
    runEnemyPhase(normal, []);
    expect(normal.phase).toBe('defeat');
  });

  it('grants any catalyst and applies commands/fields immediately without advancing the wave', () => {
    const base = makeState({
      debugMode: true,
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 }, { countdown: 2 })],
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 1 },
        { die: null, fillTurns: 0 },
      ],
    });

    const granted = dispatchPlayerAction(base, {
      type: 'debugApplyTactic',
      tacticId: 'heavyPips',
    });
    expect(granted.changed).toBe(true);
    expect(granted.state.catalysts).toContain('heavyPips');
    expect(granted.state.actionsTaken).toBe(base.actionsTaken);
    expect(granted.state.rack).toEqual(base.rack);
    expect(granted.state.dice).toEqual(base.dice);
    expect(granted.state.enemies).toEqual(base.enemies);
    expect(granted.state.waveIndex).toBe(base.waveIndex);
    expect(granted.state.phase).toBe('playing');
    expect(
      dispatchPlayerAction(granted.state, { type: 'debugApplyTactic', tacticId: 'heavyPips' })
        .changed,
    ).toBe(false);

    const activated = dispatchPlayerAction(base, {
      type: 'debugApplyTactic',
      tacticId: 'warpath',
    });
    expect(activated.changed).toBe(true);
    expect(activated.state.tempCatalysts).toEqual(['warpath']);
    expect(activated.state.actionsTaken).toBe(base.actionsTaken);
    expect(
      dispatchPlayerAction(activated.state, { type: 'debugApplyTactic', tacticId: 'warpath' })
        .changed,
    ).toBe(false);

    const cried = dispatchPlayerAction(base, {
      type: 'debugApplyTactic',
      tacticId: 'battleCry',
    });
    expect(cried.changed).toBe(true);
    expect(cried.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.battleCryPower);
    expect(cried.state.actionsTaken).toBe(base.actionsTaken);
    expect(cried.events.some((event) => event.type === 'tacticTriggered')).toBe(true);

    const damaged = {
      ...base,
      core: { ...base.core, hp: 4 },
    };
    const repaired = dispatchPlayerAction(damaged, {
      type: 'debugApplyTactic',
      tacticId: 'fieldRepair',
    });
    expect(repaired.changed).toBe(true);
    expect(repaired.state.core.hp).toBe(Math.min(damaged.core.maxHp, 4 + TACTIC_TUNING.fieldRepairHeal));
    expect(repaired.state.actionsTaken).toBe(damaged.actionsTaken);
    expect(repaired.events.some((event) => event.type === 'tacticTriggered')).toBe(true);

    expect(
      dispatchPlayerAction(makeState({ debugMode: false }), {
        type: 'debugApplyTactic',
        tacticId: 'battleCry',
      }).changed,
    ).toBe(false);
    expect(
      dispatchPlayerAction(makeState({ debugMode: true, phase: 'reward' }), {
        type: 'debugApplyTactic',
        tacticId: 'battleCry',
      }).changed,
    ).toBe(false);
    expect(actionEndsTurn({ type: 'debugApplyTactic', tacticId: 'battleCry' })).toBe(false);
  });

  it('places debug dice of levels 1-6 on any free non-Core cell without spending a turn', () => {
    const pos = { c: 1, r: 1 };
    for (let level = 1; level <= DEBUG_MAX_DIE_LEVEL; level += 1) {
      const base = makeState({
        debugMode: true,
        enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 }, { countdown: 2 })],
        rack: [
          { die: 1, fillTurns: 0 },
          { die: 2, fillTurns: 0 },
          { die: null, fillTurns: 2 },
        ],
        catalysts: ['placementGuard'],
      });
      expect(isValidPlacementCell(base, pos)).toBe(false);

      const placed = dispatchPlayerAction(base, { type: 'debugPlaceDie', level, pos });
      expect(placed.changed).toBe(true);
      expect(placed.state.actionsTaken).toBe(base.actionsTaken);
      expect(placed.state.rack).toEqual(base.rack);
      expect(placed.state.enemies).toEqual(base.enemies);
      expect(placed.state.nextId).toBe(base.nextId + 1);
      expect(placed.events).toEqual([
        {
          type: 'diePlaced',
          dieId: base.nextId,
          pos,
          level,
          hp: level,
        },
      ]);
      expect(placed.state.dice).toHaveLength(1);
      expect(placed.state.dice[0]).toMatchObject({
        id: base.nextId,
        pos,
        level,
        hp: level,
      });
      expect(placed.state.dice[0]?.buffs).toEqual(emptyDieBuffs());
      expect(placed.events.some((event) => event.type === 'tacticTriggered')).toBe(false);
    }
    expect(actionEndsTurn({ type: 'debugPlaceDie', level: 2, pos })).toBe(false);
  });

  it('rejects invalid debug die placements and non-debug use', () => {
    const base = makeState({
      debugMode: true,
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      enemies: [makeEnemy('grunt', 2, { c: 3, r: 1 })],
      terrain: [{ pos: { c: 1, r: 2 }, kind: 'wall' }],
      hazards: [
        {
          id: 99,
          kind: 'fire',
          pos: { c: 2, r: 1 },
          turnsLeft: 2,
          damage: 1,
          createdAtAction: 0,
        },
      ],
    });
    const invalidAttempts = [
      { level: 0, pos: { c: 1, r: 1 } },
      { level: DEBUG_MAX_DIE_LEVEL + 1, pos: { c: 1, r: 1 } },
      { level: 2.5, pos: { c: 1, r: 1 } },
      { level: 2, pos: base.core.pos },
      { level: 2, pos: { c: 2, r: 2 } },
      { level: 2, pos: { c: 3, r: 1 } },
      { level: 2, pos: { c: 1, r: 2 } },
      { level: 2, pos: { c: 2, r: 1 } },
      { level: 2, pos: { c: -1, r: 0 } },
    ];
    for (const attempt of invalidAttempts) {
      expect(
        dispatchPlayerAction(base, {
          type: 'debugPlaceDie',
          level: attempt.level,
          pos: attempt.pos,
        }).changed,
      ).toBe(false);
    }
    expect(
      dispatchPlayerAction(makeState({ debugMode: false }), {
        type: 'debugPlaceDie',
        level: 2,
        pos: { c: 1, r: 1 },
      }).changed,
    ).toBe(false);
    expect(
      dispatchPlayerAction(makeState({ debugMode: true, phase: 'reward' }), {
        type: 'debugPlaceDie',
        level: 2,
        pos: { c: 1, r: 1 },
      }).changed,
    ).toBe(false);
  });
});

describe('teleporter, rhino, and safe enemy spawns', () => {
  it('teleporter jumps, becomes stunned, and wakes after three skipped enemy phases', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [makeEnemy('teleporter', 1, { c: 2, r: 3 }, { hp: 5, maxHp: 5, countdown: 2 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const enemy = result.state.enemies.find((candidate) => candidate.id === 1);
    expect(enemy).toBeDefined();
    expect(enemy?.hp).toBe(4);
    expect(enemy?.pos.r).toBeLessThan(2);
    expect(enemy?.pos).not.toEqual({ c: 2, r: 3 });
    expect(enemy).toMatchObject({ countdown: 0, intent: null, stunTurns: 2, stunFresh: true });
    expect(result.events.find((event) => event.type === 'enemyTeleported')).toMatchObject({
      enemyId: 1,
      enemyKind: 'teleporter',
      from: { c: 2, r: 3 },
    });
    expect(getEnemyIntents(result.state).find((entry) => entry.enemyId === 1)).toMatchObject({
      stunned: true,
      countdown: 0,
      actsNextAction: false,
      plan: null,
      preview: null,
    });

    runEnemyPhase(result.state, []);
    expect(result.state.enemies.find((candidate) => candidate.id === 1)).toMatchObject({
      countdown: 0,
      intent: null,
      stunTurns: 2,
      stunFresh: false,
    });

    runEnemyPhase(result.state, []);
    expect(result.state.enemies.find((candidate) => candidate.id === 1)).toMatchObject({
      countdown: 0,
      intent: null,
      stunTurns: 1,
    });

    runEnemyPhase(result.state, []);
    expect(result.state.enemies.find((candidate) => candidate.id === 1)).toMatchObject({
      countdown: ENEMY_STATS.teleporter.speed,
      stunTurns: 0,
    });
    expect(result.state.enemies.find((candidate) => candidate.id === 1)?.intent).not.toBeNull();
  });

  it('rhino charges one cell every enemy phase in a fixed heading', () => {
    const state = makeState(
      {
        enemies: [
          makeEnemy('rhino', 1, { c: 2, r: 1 }, { countdown: 1, heading: { c: 1, r: 0 } }),
        ],
      },
      'small',
    );
    runEnemyPhase(state, []);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 3, r: 1 },
      heading: { c: 1, r: 0 },
      countdown: 1,
      intent: { kind: 'move', path: [{ c: 4, r: 1 }] },
    });
    runEnemyPhase(state, []);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 4, r: 1 },
      heading: { c: 1, r: 0 },
      countdown: 1,
    });
  });

  it('stuns a rhino on wall contact, idles for two phases, then wakes and re-aims', () => {
    const state = makeState(
      {
        enemies: [
          makeEnemy('rhino', 1, { c: 4, r: 1 }, { countdown: 1, heading: { c: 1, r: 0 } }),
        ],
      },
      'small',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 4, r: 1 },
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    expect(events.some((event) => event.type === 'enemyWaited')).toBe(true);
    expect(getEnemyIntents(state).find((entry) => entry.enemyId === 1)).toMatchObject({
      stunned: true,
      countdown: 0,
      actsNextAction: false,
      plan: null,
      preview: null,
    });

    runEnemyPhase(state, []);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 4, r: 1 },
      countdown: 0,
      intent: null,
      stunTurns: 1,
    });

    runEnemyPhase(state, []);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 4, r: 1 },
      heading: { c: 0, r: 1 },
      countdown: 1,
      stunTurns: 0,
    });
    expect(state.enemies[0]?.intent).toEqual({ kind: 'move', path: [{ c: 4, r: 2 }] });

    runEnemyPhase(state, []);
    expect(state.enemies[0]?.pos).toEqual({ c: 4, r: 2 });
  });

  it('attacks a die, enters its vacated cell, and then stuns a rhino', () => {
    const state = makeState(
      {
        dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
        enemies: [
          makeEnemy('rhino', 1, { c: 1, r: 2 }, { countdown: 1, heading: { c: 1, r: 0 } }),
        ],
      },
      'small',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 2, r: 2 },
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    expect(events.find((event) => event.type === 'battle')).toMatchObject({
      attacker: 'enemy',
      attackKind: 'melee',
      enemyTo: { c: 2, r: 2 },
    });
  });

  it('damages the Core and remains stunned in place on Core contact', () => {
    const state = makeState(
      {
        enemies: [
          makeEnemy('rhino', 1, { c: 2, r: 4 }, { countdown: 1, heading: { c: 0, r: 1 } }),
        ],
      },
      'small',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.core.hp).toBe(BALANCE.coreHp - ENEMY_STATS.rhino.attack);
    expect(state.enemies[0]).toMatchObject({
      pos: { c: 2, r: 4 },
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    expect(events.some((event) => event.type === 'coreDamaged')).toBe(true);
  });

  it('stuns a rhino that runs into another enemy without damaging it', () => {
    const state = makeState(
      {
        enemies: [
          makeEnemy('rhino', 1, { c: 2, r: 2 }, { countdown: 1, heading: { c: 1, r: 0 } }),
          makeEnemy('grunt', 2, { c: 3, r: 2 }, { countdown: 2 }),
        ],
      },
      'small',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)).toMatchObject({
      pos: { c: 2, r: 2 },
      countdown: 0,
      intent: null,
      stunTurns: 2,
    });
    expect(state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(ENEMY_STATS.grunt.hp);
    expect(events.some((event) => event.type === 'enemyWaited' && event.enemyId === 1)).toBe(true);
  });

  it('relocates free diagonal-mover spawns to the Core parity', () => {
    const state = makeState({}, 'small');
    const safe = findSafeEnemySpawnPos(state, { c: 2, r: 0 }, true);
    expect(safe).toEqual({ c: 1, r: 0 });
  });

  it('keeps relocated enemy spawns in the top third and never on the row above the deploy zone', () => {
    const aboveState = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
    });
    expect(findSafeEnemySpawnPos(aboveState, { c: 2, r: 3 })).toEqual({ c: 2, r: 1 });

    const topRow = makeState({
      grid: GRID_PRESETS.tiny,
      core: { pos: getCorePos(GRID_PRESETS.tiny), hp: 10, maxHp: 10, deflectCharges: 0 },
      dice: [
        makeDie(1, { c: 0, r: 0 }, 1, 1),
        makeDie(2, { c: 1, r: 0 }, 1, 1),
        makeDie(3, { c: 2, r: 0 }, 1, 1),
      ],
    });
    expect(findSafeEnemySpawnPos(topRow, { c: 1, r: 0 })).toEqual({ c: 1, r: 1 });

    const fillRows = (preset: GridPresetName, throughRow: number): GameState => {
      const grid = GRID_PRESETS[preset];
      const dice: PlayerDie[] = [];
      let id = 1;
      for (let r = 0; r <= throughRow; r += 1) {
        for (let c = 0; c < grid.cols; c += 1) {
          dice.push(makeDie(id, { c, r }, 1, 1));
          id += 1;
        }
      }
      return makeState({
        grid,
        core: { pos: getCorePos(grid), hp: 10, maxHp: 10, deflectCharges: 0 },
        dice,
      });
    };

    const tinyFull = fillRows('tiny', 1);
    expect(findSafeEnemySpawnPos(tinyFull, { c: 1, r: 1 })).toBeNull();

    const smallFull = fillRows('small', 1);
    expect(findSafeEnemySpawnPos(smallFull, { c: 2, r: 1 })).toEqual({ c: 2, r: 2 });
    expect(findSafeEnemySpawnPos(smallFull, { c: 2, r: 0 }, true)).toEqual({ c: 1, r: 2 });

    const smallBlockedToForbidden = fillRows('small', 2);
    expect(findSafeEnemySpawnPos(smallBlockedToForbidden, { c: 2, r: 1 })).toBeNull();
  });
});

describe('Classic mode', () => {
  it('creates a tiny 3x5 run with 15 HP, no build layer, and the opening surge', () => {
    const state = createClassicState(2);
    expect(state.mode).toBe('classic');
    expect(state.labMode).toBe(false);
    expect(state.puzzleId).toBeNull();
    expect(state.grid).toEqual(GRID_PRESETS.tiny);
    expect(state.core).toMatchObject({ hp: 15, maxHp: 15 });
    expect(state.spawnTurnsRemaining).toBe(4);
    expect(state.waveIndex).toBe(0);
    expect(state.catalysts).toEqual([]);
    expect(state.pendingTacticOffers).toBeNull();
    expect(state.enemies.map((enemy) => enemy.kind).sort()).toEqual(['grunt', 'runner']);
  });

  it('uses die level as attack and the Classic tier ladder', () => {
    const state = createClassicState(2);
    const dieAt = (level: number): PlayerDie => makeDie(1, { c: 0, r: 0 }, level, level);
    expect(getDieBasePower(state, dieAt(4))).toBe(4);

    expect(getDieAbilities(state, dieAt(1))).toMatchObject({
      jump: true,
      diagonal: false,
      stride: false,
      resist: 0,
      pierce: false,
    });
    expect(getDieAbilities(state, dieAt(3)).diagonal).toBe(true);
    expect(getDieAbilities(state, dieAt(4)).stride).toBe(true);
    expect(getDieAbilities(state, dieAt(4)).strideDistance).toBe(BALANCE.strideDistance);
    expect(getDieAbilities(state, dieAt(5)).resist).toBe(1);
    expect(getDieAbilities(state, dieAt(6)).pierce).toBe(true);

    expect(getIncomingDamage(state, dieAt(4), 3)).toBe(3);
    expect(getIncomingDamage(state, dieAt(5), 3)).toBe(2);
  });

  it('caps merging at level 6 and repairs the survivor to full HP', () => {
    const state = createClassicState(2);
    state.enemies = [];
    state.dice = [makeDie(1, { c: 0, r: 0 }, 6, 2), makeDie(2, { c: 1, r: 0 }, 6, 1)];
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(1);
    expect(result.state.dice[0]).toMatchObject({ level: 6, hp: 6 });
    expect(result.events.find((event) => event.type === 'diceMerged')).toMatchObject({
      level: 6,
      hp: 6,
    });

    const lower = createClassicState(2);
    lower.enemies = [];
    lower.dice = [makeDie(3, { c: 0, r: 0 }, 5, 2), makeDie(4, { c: 1, r: 0 }, 5, 1)];
    const leveled = dispatchPlayerAction(lower, {
      type: 'swipeMerge',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(leveled.state.dice[0]).toMatchObject({ level: 6, hp: 6 });
  });

  it('ticks the spawn clock and fast-forwards it when the board is empty', () => {
    const withEnemy = {
      ...createClassicState(2),
      enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 }, { countdown: 99, attack: 0 })],
      spawnTurnsRemaining: 4,
    };
    const ticked = resolveEnemyPhase(withEnemy);
    expect(ticked.state.spawnTurnsRemaining).toBe(3);

    const empty = { ...createClassicState(2), enemies: [], spawnTurnsRemaining: 4 };
    const fastForwarded = resolveEnemyPhase(empty);
    expect(fastForwarded.state.spawnTurnsRemaining).toBe(1);
    expect(fastForwarded.state.waveIndex).toBe(0);
    expect(fastForwarded.events.some((event) => event.type === 'waveSpawned')).toBe(false);

    const spawned = resolveEnemyPhase(fastForwarded.state);
    expect(spawned.state.waveIndex).toBe(1);
    expect(spawned.state.spawnTurnsRemaining).toBe(4);
    expect(spawned.state.enemies.length).toBeGreaterThan(0);
    expect(spawned.events).toContainEqual(
      expect.objectContaining({ type: 'waveSpawned', label: 'Surge 2' }),
    );
  });

  it('holds the spawn at zero while the live cap is full, then refills when room opens', () => {
    const enemies = Array.from({ length: 5 }, (_, index) =>
      makeEnemy('grunt', 100 + index, { c: index % 3, r: 0 }, { countdown: 99, attack: 0 }),
    );
    const state = {
      ...createClassicState(2),
      enemies,
      spawnTurnsRemaining: 1,
    };
    const capped = resolveEnemyPhase(state);
    expect(capped.state.spawnTurnsRemaining).toBe(0);
    expect(capped.state.waveIndex).toBe(0);
    expect(capped.events.some((event) => event.type === 'waveSpawned')).toBe(false);

    const room = { ...capped.state, enemies: capped.state.enemies.slice(0, 4) };
    const refilled = resolveEnemyPhase(room);
    expect(refilled.state.waveIndex).toBe(1);
    expect(refilled.state.spawnTurnsRemaining).toBe(4);
    expect(refilled.state.enemies).toHaveLength(5);
  });

  it('grows the arena at Surge 5 and Surge 13, then caps at large', () => {
    const growSmall = {
      ...createClassicState(2),
      enemies: [],
      dice: [makeDie(1, { c: 0, r: 0 }, 2, 2)],
      waveIndex: 3,
      spawnTurnsRemaining: 1,
    };
    const first = resolveEnemyPhase(growSmall);
    expect(first.state.grid).toEqual(GRID_PRESETS.small);
    expect(first.state.core.pos).toEqual(getCorePos(GRID_PRESETS.small));
    expect(first.state.dice[0]?.pos).toEqual({ c: 1, r: 1 });
    expect(first.state.waveIndex).toBe(4);
    expect(first.state.spawnTurnsRemaining).toBe(4);
    expect(first.events).toContainEqual(
      expect.objectContaining({ type: 'arenaExpanded', grid: GRID_PRESETS.small }),
    );
    expect(first.events).toContainEqual(
      expect.objectContaining({ type: 'waveSpawned', label: 'Surge 5' }),
    );

    const growLarge = {
      ...first.state,
      enemies: [],
      dice: [makeDie(2, { c: 0, r: 0 }, 2, 2)],
      waveIndex: 11,
      spawnTurnsRemaining: 1,
    };
    const second = resolveEnemyPhase(growLarge);
    expect(second.state.grid).toEqual(GRID_PRESETS.large);
    expect(second.state.core.pos).toEqual(getCorePos(GRID_PRESETS.large));
    expect(second.state.dice[0]?.pos).toEqual({ c: 1, r: 2 });
    expect(second.state.waveIndex).toBe(12);
    expect(second.state.spawnTurnsRemaining).toBe(3);
    expect(second.events).toContainEqual(
      expect.objectContaining({ type: 'arenaExpanded', grid: GRID_PRESETS.large }),
    );
    expect(second.events).toContainEqual(
      expect.objectContaining({ type: 'waveSpawned', label: 'Surge 13' }),
    );

    const noMoreGrowth = {
      ...second.state,
      enemies: [],
      waveIndex: 12,
      spawnTurnsRemaining: 1,
    };
    const third = resolveEnemyPhase(noMoreGrowth);
    expect(third.state.grid).toEqual(GRID_PRESETS.large);
    expect(third.events.some((event) => event.type === 'arenaExpanded')).toBe(false);
    expect(third.state.waveIndex).toBe(13);
  });

  it('stages Classic arena growth before the surge spawn', () => {
    const state = {
      ...createClassicState(2),
      enemies: [],
      dice: [makeDie(1, { c: 0, r: 0 }, 2, 2)],
      waveIndex: 3,
      spawnTurnsRemaining: 1,
    };
    const stages = resolveEnemyPhaseStages(state);
    expect(stages).toHaveLength(2);
    const expansion = stages[0]!;
    expect(expansion.state.grid).toEqual(GRID_PRESETS.small);
    expect(expansion.state.phase).toBe('transition');
    expect(expansion.state.enemies).toEqual([]);
    expect(expansion.state.dice[0]?.pos).toEqual({ c: 1, r: 1 });
    expect(expansion.events).toHaveLength(1);
    expect(expansion.events[0]).toMatchObject({
      type: 'arenaExpanded',
      grid: GRID_PRESETS.small,
      shiftCols: 1,
      shiftRows: 1,
    });

    const spawn = stages[1]!;
    expect(spawn.state.phase).toBe('playing');
    expect(spawn.state.waveIndex).toBe(4);
    expect(spawn.state.enemies.length).toBeGreaterThan(0);
    expect(spawn.state.spawnTurnsRemaining).toBe(4);
    expect(spawn.events.some((event) => event.type === 'waveSpawned')).toBe(true);

    const combined = resolveEnemyPhase(state);
    expect(spawn.state).toEqual(combined.state);
    expect([...expansion.events, ...spawn.events]).toEqual(combined.events);
  });

  it('never enters a reward or victory phase when the board is cleared', () => {
    const state = { ...createClassicState(2), enemies: [], spawnTurnsRemaining: 4 };
    const result = resolveEnemyPhase(state);
    expect(result.state.phase).toBe('playing');
    expect(result.state.pendingTacticOffers).toBeNull();
    expect(
      result.events.some((event) => event.type === 'waveCleared' || event.type === 'victory'),
    ).toBe(false);
  });

  it('pauses the Classic spawn clock while debug mode is active', () => {
    const state = {
      ...createClassicState(2),
      enemies: [],
      spawnTurnsRemaining: 4,
      debugMode: true,
    };
    const result = resolveEnemyPhase(state);
    expect(result.state.spawnTurnsRemaining).toBe(4);
  });

  it('ends the run when Core HP reaches zero in Classic', () => {
    const state = createClassicState(2);
    const core = state.core.pos;
    const runner = makeEnemy('runner', 99, { c: core.c, r: core.r - 1 }, { countdown: 1 });
    state.enemies = [runner];
    state.core.hp = 1;
    runner.intent = planEnemyIntent(state, runner);
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.phase).toBe('defeat');
    expect(result.events.some((event) => event.type === 'defeat')).toBe(true);
  });
});

describe('counterattack tuning', () => {
  it('does not let a die damage an enemy that attacks it when counterattacks are off', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 1,
          maxHp: 1,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]).toMatchObject({ level: 5, hp: 3 });
    expect(state.enemies[0]).toMatchObject({ id: 1, hp: 1 });
    expect(events.find((event) => event.type === 'battle')).toMatchObject({
      attacker: 'enemy',
      dieAttack: 0,
      enemyHpAfter: 1,
      outcome: 'bothSurvive',
    });
  });

  it('keeps a trident at full HP after its multi-attack when counterattacks are off', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState(
      {
        enemies: [makeEnemy('trident', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, countdown: 1 })],
        dice: [
          makeDie(1, { c: 2, r: 4 }, 2, 2),
          makeDie(2, { c: 1, r: 4 }, 1, 1),
          makeDie(3, { c: 3, r: 4 }, 1, 1),
        ],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies[0]).toMatchObject({ hp: 10, pos: { c: 2, r: 3 } });
    const multi = events.find((event) => event.type === 'enemyMultiAttack');
    expect(multi).toMatchObject({ enemyHpAfter: 10, enemyRemoved: false });
    if (multi?.type === 'enemyMultiAttack') {
      expect(multi.hits.every((hit) => hit.returnDamage === 0)).toBe(true);
    }
  });

  it('prevents enemy return damage when a die attacks with counterattacks off', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 2, r: 3 }, { c: 2, r: 4 });
    expect(preview).toMatchObject({
      dieAttack: 1,
      returnDamage: 0,
      dieHpAfter: 3,
      enemyHpAfter: 4,
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.hp).toBe(3);
    expect(result.state.enemies[0]?.hp).toBe(4);
    expect(result.events[0]).toMatchObject({
      type: 'battle',
      attacker: 'die',
      enemyAttack: 0,
      dieHpAfter: 3,
    });
  });

  it('restores automatic counterattacks when the toggle is turned back on', () => {
    COMBAT_TUNING.counterattack = true;
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 1,
          maxHp: 1,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies).toHaveLength(0);
    expect(state.dice[0]?.hp).toBe(3);
  });

  it('keeps legacy counterattacks in puzzle mode while the toggle is off', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      mode: 'puzzle',
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 1,
          maxHp: 1,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.enemies).toHaveLength(0);
    expect(state.dice[0]?.hp).toBe(3);
  });
});

describe('thorns upgrades', () => {
  it('deals barbed shell and parry damage to a direct attacker and spends one parry charge', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      catalysts: ['barbedShell'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { parryCharges: 2 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 6,
          maxHp: 6,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);

    expect(state.dice[0]).toMatchObject({ hp: 3, buffs: { parryCharges: 1 } });
    expect(state.enemies[0]).toMatchObject({ hp: 4, pos: { c: 2, r: 3 } });
    expect(events.find((event) => event.type === 'battle')).toMatchObject({
      attacker: 'enemy',
      enemyHpAfter: 4,
      outcome: 'bothSurvive',
    });
    expect(
      events.filter((event) => event.type === 'enemyDamaged').map((event) => event.cause),
    ).toEqual(['barbedParry', 'barbedShell']);
  });

  it('removes an enemy killed by thorns instead of letting it advance', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      catalysts: ['barbedShell'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 1,
          maxHp: 1,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);

    expect(state.enemies).toHaveLength(0);
    expect(state.dice[0]).toMatchObject({ hp: 3, pos: { c: 2, r: 4 } });
  });

  it('checks Armor before the hit for Spiked Plating', () => {
    COMBAT_TUNING.counterattack = false;
    const makeSpikedState = (armor: number): GameState =>
      makeState({
        catalysts: ['spikedPlating'],
        dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor })],
        enemies: [
          makeEnemy('grunt', 1, { c: 2, r: 3 }, {
            hp: 5,
            maxHp: 5,
            attack: 2,
            countdown: 1,
            intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
          }),
        ],
      });

    const armored = makeSpikedState(1);
    const armoredEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(armored, armoredEvents);
    expect(armored.dice[0]).toMatchObject({ hp: 4, buffs: { armor: 0 } });
    expect(armored.enemies[0]?.hp).toBe(3);
    expect(
      armoredEvents.some(
        (event) => event.type === 'enemyDamaged' && event.cause === 'spikedPlating',
      ),
    ).toBe(true);

    const unarmored = makeSpikedState(0);
    const unarmoredEvents: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(unarmored, unarmoredEvents);
    expect(unarmored.enemies[0]?.hp).toBe(5);
    expect(unarmoredEvents.some((event) => event.type === 'enemyDamaged')).toBe(false);
  });

  it('splashes Bramble Burst damage to enemies adjacent to the attacker', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      catalysts: ['brambleBurst'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
        makeEnemy('grunt', 2, { c: 3, r: 3 }, { hp: 5, maxHp: 5, countdown: 5 }),
      ],
    });
    runEnemyPhase(state, []);

    expect(state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(4);
    expect(state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(4);
  });

  it('spends one parry charge per die hit by a multi-attack', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState(
      {
        enemies: [makeEnemy('trident', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, countdown: 1 })],
        dice: [
          makeDie(1, { c: 2, r: 4 }, 5, 5, { parryCharges: 1 }),
          makeDie(2, { c: 1, r: 4 }, 5, 5, { parryCharges: 1 }),
          makeDie(3, { c: 3, r: 4 }, 5, 5, { parryCharges: 1 }),
        ],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);

    expect(state.enemies[0]?.hp).toBe(7);
    expect(state.dice.every((die) => die.buffs.parryCharges === 0)).toBe(true);
    expect(state.dice.every((die) => die.hp === 3)).toBe(true);
    expect(events.find((event) => event.type === 'enemyMultiAttack')).toMatchObject({
      enemyHpAfter: 7,
      enemyRemoved: false,
    });
  });

  it('does not trigger thorns against ranged shots', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState(
      {
        catalysts: ['barbedShell'],
        dice: [makeDie(1, { c: 3, r: 4 }, 4, 4, { parryCharges: 1 })],
        enemies: [makeEnemy('gunner', 2, { c: 3, r: 0 }, { countdown: 1 })],
      },
      'large',
    );
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);

    expect(state.dice[0]).toMatchObject({ hp: 2, buffs: { parryCharges: 1 } });
    expect(state.enemies[0]?.hp).toBe(ENEMY_STATS.gunner.hp);
    expect(events.some((event) => event.type === 'enemyDamaged')).toBe(false);
  });
});

describe('specialist effects', () => {
  it('Warden grants Resist 1 to friendly dice in its 5x5', () => {
    const state = makeState({
      dice: [
        { ...makeDie(1, { c: 2, r: 2 }, 1, 1), special: 'warden' },
        makeDie(2, { c: 4, r: 4 }, 3, 3),
        makeDie(3, { c: 0, r: 5 }, 3, 3),
      ],
    });
    expect(getIncomingDamage(state, state.dice[1]!, 3)).toBe(2);
    expect(getIncomingDamage(state, state.dice[2]!, 3)).toBe(3);
  });

  it('Forgemaster raises a merge landing in its aura by one extra level', () => {
    const withForge = makeState({
      dice: [
        { ...makeDie(1, { c: 2, r: 2 }, 1, 1), special: 'forgemaster' },
        makeDie(2, { c: 0, r: 0 }, 1, 1),
        makeDie(3, { c: 1, r: 0 }, 1, 1),
      ],
    });
    const merged = dispatchPlayerAction(withForge, {
      type: 'swipeMerge',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(merged.changed).toBe(true);
    expect(merged.state.dice.find((die) => die.id === 3)).toMatchObject({ level: 3, hp: 3 });

    const withoutForge = makeState({
      dice: [
        { ...makeDie(1, { c: 4, r: 5 }, 1, 1), special: 'forgemaster' },
        makeDie(2, { c: 0, r: 0 }, 1, 1),
        makeDie(3, { c: 1, r: 0 }, 1, 1),
      ],
    });
    const plain = dispatchPlayerAction(withoutForge, {
      type: 'swipeMerge',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(plain.state.dice.find((die) => die.id === 3)).toMatchObject({ level: 2, hp: 2 });
  });

  it('Martyr explodes when it dies, damaging and stunning enemies in its aura', () => {
    const state = makeState({
      dice: [{ ...makeDie(1, { c: 2, r: 4 }, 1, 1), special: 'martyr' }],
      enemies: [makeEnemy('grunt', 2, { c: 2, r: 3 }, { countdown: 1, hp: 20, maxHp: 20 })],
    });
    const events: Parameters<typeof runEnemyPhase>[1] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toHaveLength(0);
    const grunt = state.enemies.find((enemy) => enemy.id === 2)!;
    expect(grunt.hp).toBe(18);
    expect(grunt.stunTurns).toBe(1);
    expect(
      events.some((event) => event.type === 'enemyDamaged' && event.cause === 'martyrBlast'),
    ).toBe(true);
  });

  it('Timekeeper slows enemy countdown inside its 5x3 aura on alternating phases', () => {
    const state = makeState({
      dice: [{ ...makeDie(1, { c: 2, r: 2 }, 1, 1), special: 'timekeeper' }],
      enemies: [
        makeEnemy('grunt', 2, { c: 2, r: 3 }, { countdown: 2 }),
        makeEnemy('grunt', 3, { c: 0, r: 5 }, { countdown: 2 }),
      ],
      actionsTaken: 1,
    });
    runEnemyPhase(state, []);
    expect(state.enemies.find((enemy) => enemy.id === 2)?.countdown).toBe(2);
    expect(state.enemies.find((enemy) => enemy.id === 3)?.countdown).toBe(1);
  });

  it('Mender heals and Beacon grants a Stride charge in their auras at wave start', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['aegis'],
      waveIndex: 0,
      dice: [
        { ...makeDie(1, { c: 1, r: 2 }, 1, 1), special: 'mender' },
        { ...makeDie(2, { c: 3, r: 2 }, 1, 1), special: 'beacon' },
        makeDie(3, { c: 2, r: 2 }, 3, 1),
        makeDie(4, { c: 0, r: 5 }, 3, 1),
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'chooseTactic', tacticId: 'aegis' });
    expect(result.changed).toBe(true);
    const inside = result.state.dice.find((die) => die.id === 3)!;
    expect(inside.hp).toBe(3);
    expect(inside.buffs.strideCharges).toBe(1);
    const outside = result.state.dice.find((die) => die.id === 4)!;
    expect(outside.hp).toBe(1);
    expect(outside.buffs.strideCharges).toBe(0);
  });

  it('routes Mender aura healing through healing catalysts', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['aegis'],
      waveIndex: 0,
      catalysts: ['mendingEdge'],
      dice: [
        { ...makeDie(1, { c: 1, r: 2 }, 1, 1), special: 'mender' },
        makeDie(2, { c: 2, r: 2 }, 3, 1),
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'chooseTactic', tacticId: 'aegis' });
    expect(result.changed).toBe(true);
    const healed = result.state.dice.find((die) => die.id === 2)!;
    expect(healed.hp).toBe(3);
    expect(healed.buffs.powerNext).toBe(TACTIC_TUNING.mendingEdgePower);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'dieHealed', dieId: 2, amount: 2 }),
    );
  });

  it('specialist dice cannot merge', () => {
    const state = makeState({
      dice: [
        { ...makeDie(1, { c: 0, r: 0 }, 1, 1), special: 'cleric' },
        makeDie(2, { c: 1, r: 0 }, 1, 1),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(result.changed).toBe(false);
  });
});

describe('counterattack-off defeated die space', () => {
  it('keeps the killer out of the dead die cell and blocks other enemies until next turn', () => {
    COMBAT_TUNING.counterattack = false;
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
        makeEnemy('grunt', 2, { c: 1, r: 4 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toEqual([]);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.pos).toEqual({ c: 2, r: 3 });
    expect(state.enemies.find((enemy) => enemy.id === 2)?.pos).toEqual({ c: 1, r: 4 });
    expect(state.defeatedDiceCells).toEqual([{ c: 2, r: 4 }]);
  });
});

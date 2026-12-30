import { describe, expect, it } from 'vitest';
import { ENEMY_STATS } from './balance';
import { createInitialState } from './rules';
import { chooseBotAction } from './simulation';
import { emptyDieBuffs, type CatalystId } from './tactics';
import type { Enemy, EnemyKind, GameState, PlayerDie, Pos, TerrainTile } from './types';

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base = createInitialState(1);
  return {
    ...base,
    mode: 'endless',
    labMode: false,
    debugMode: false,
    cantLose: false,
    grid: { cols: 7, rows: 8 },
    core: { pos: { c: 3, r: 7 }, hp: 10, maxHp: 10, deflectCharges: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    carePackages: [],
    pendingCarePackage: null,
    terrain: [],
    rack: [
      { die: null, fillTurns: 0 },
      { die: null, fillTurns: 0 },
      { die: null, fillTurns: 0 },
    ],
    catalysts: [],
    tempCatalysts: [],
    pendingTacticOffers: null,
    actionsTaken: 0,
    pendingWaveStunTurns: 0,
    waveIndex: 0,
    phase: 'playing',
    ...overrides,
  };
}

function makeDie(
  id: number,
  pos: Pos,
  level = 1,
  hp = level,
  buffs: Partial<PlayerDie['buffs']> = {},
): PlayerDie {
  return {
    id,
    pos,
    level,
    hp,
    buffs: { ...emptyDieBuffs(), ...buffs },
  };
}

function makeEnemy(
  id: number,
  kind: EnemyKind,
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

function wallTerrain(state: GameState, openCells: readonly Pos[]): TerrainTile[] {
  const open = new Set(openCells.map((pos) => `${pos.c},${pos.r}`));
  const walls: TerrainTile[] = [];
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      if (!open.has(`${c},${r}`)) {
        walls.push({ pos: { c, r }, kind: 'wall' });
      }
    }
  }
  return walls;
}

function withCatalysts(catalysts: readonly CatalystId[], overrides: Partial<GameState> = {}): GameState {
  return makeState({ ...overrides, catalysts: [...catalysts] });
}

describe('tactician action planning', () => {
  it('jumps over a friendly die when leapfrog catalysts are owned', () => {
    const state = withCatalysts(['leapfrogMomentum'], {
      dice: [makeDie(1, { c: 1, r: 4 }), makeDie(2, { c: 2, r: 4 }, 2)],
    });

    expect(chooseBotAction(state, 'active')).toEqual({ type: 'wait' });
    expect(chooseBotAction(state, 'tactician')).toEqual({
      type: 'moveDie',
      from: { c: 1, r: 4 },
      to: { c: 3, r: 4 },
    });
  });

  it('merges when Merge Blast can damage an adjacent enemy', () => {
    const base = makeState();
    const openCells = [
      { c: 2, r: 4 },
      { c: 3, r: 4 },
      { c: 4, r: 5 },
    ];
    const state = withCatalysts(['mergeBlast'], {
      dice: [makeDie(1, { c: 2, r: 4 }), makeDie(2, { c: 3, r: 4 })],
      enemies: [makeEnemy(3, 'grunt', { c: 4, r: 5 }, { hp: 5, maxHp: 5 })],
      terrain: wallTerrain(base, openCells),
    });

    expect(chooseBotAction(state, 'tactician')).toEqual({
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 3, r: 4 },
    });
  });

  it('places a die to complete a Shield Wall with Formation', () => {
    const state = withCatalysts(['formation', 'shieldWall'], {
      dice: [makeDie(1, { c: 2, r: 6 }, 2), makeDie(2, { c: 4, r: 6 }, 2)],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });

    expect(chooseBotAction(state, 'tactician')).toEqual({
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 3, r: 6 },
    });
  });

  it('does not choose rack placement while the Endless field is at its cap', () => {
    const state = makeState({
      maxFieldDice: 3,
      dice: [
        makeDie(1, { c: 2, r: 6 }, 2, 2),
        makeDie(2, { c: 4, r: 6 }, 2, 2),
        makeDie(3, { c: 3, r: 5 }, 1, 1),
      ],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    expect(chooseBotAction(state, 'active').type).not.toBe('placeRackDie');
    expect(chooseBotAction(state, 'tactician').type).not.toBe('placeRackDie');
  });

  it('waits for Patient Edge only when no enemy is about to act', () => {
    const state = withCatalysts(['patientEdge'], {
      dice: [makeDie(1, { c: 1, r: 7 })],
    });

    expect(chooseBotAction(state, 'tactician')).toEqual({ type: 'wait' });

    const threatened = withCatalysts(['patientEdge'], {
      dice: [makeDie(1, { c: 1, r: 7 }, 3)],
      enemies: [makeEnemy(2, 'grunt', { c: 2, r: 7 }, { countdown: 1 })],
    });
    expect(chooseBotAction(threatened, 'tactician').type).not.toBe('wait');
  });
});

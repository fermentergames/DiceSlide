import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS } from '../game/balance';
import { getCorePos, isSamePos } from '../game/grid';
import { createInitialState } from '../game/rules';
import { emptyDieBuffs } from '../game/tactics';
import type { Enemy, EnemyKind, GameState, PlayerDie, Pos } from '../game/types';
import { getCatalystPreview } from './catalystPreview';

function makeDie(id: number, pos: Pos, level = 2): PlayerDie {
  return { id, pos, level, hp: level, buffs: emptyDieBuffs() };
}

function makeEnemy(kind: EnemyKind, id: number, pos: Pos): Enemy {
  const stats = ENEMY_STATS[kind];
  return {
    id,
    kind,
    pos,
    hp: stats.hp,
    maxHp: stats.hp,
    attack: stats.attack,
    speed: stats.speed,
    countdown: 5,
    intent: null,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS.small };
  return {
    ...base,
    grid,
    core: {
      pos: getCorePos(grid),
      hp: BALANCE.coreHp,
      maxHp: BALANCE.coreHp,
      deflectCharges: 0,
    },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    carePackages: [],
    pendingCarePackage: null,
    terrain: [],
    catalysts: [],
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    ...overrides,
  };
}

function hasCell(cells: readonly Pos[], pos: Pos): boolean {
  return cells.some((cell) => isSamePos(cell, pos));
}

describe('getCatalystPreview', () => {
  it('highlights adjacent tiles around dice for Shoulder Guard and marks qualifying dice', () => {
    const state = makeState({
      catalysts: ['shoulderGuard'],
      dice: [
        makeDie(1, { c: 1, r: 1 }),
        makeDie(2, { c: 2, r: 1 }),
        makeDie(3, { c: 4, r: 0 }),
      ],
    });
    const preview = getCatalystPreview(state, 'shoulderGuard')!;
    expect(preview.iconKey).toBe('armor');
    expect(hasCell(preview.cells, { c: 0, r: 1 })).toBe(true);
    expect(hasCell(preview.cells, { c: 3, r: 0 })).toBe(true);
    expect(preview.iconCells).toEqual([
      { c: 1, r: 1 },
      { c: 2, r: 1 },
    ]);
  });

  it('shows the power footprint around enemies for Soul Harvest and War Drums', () => {
    const soulState = makeState({
      catalysts: ['soulHarvest'],
      dice: [makeDie(1, { c: 1, r: 2 }), makeDie(2, { c: 4, r: 4 })],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 })],
    });
    const soul = getCatalystPreview(soulState, 'soulHarvest')!;
    expect(soul.iconKey).toBe('powerNext');
    expect(hasCell(soul.cells, { c: 2, r: 1 })).toBe(true);
    expect(soul.iconCells).toEqual([{ c: 1, r: 2 }]);

    const drumsState = makeState({
      catalysts: ['warDrums'],
      dice: [makeDie(1, { c: 2, r: 4 }), makeDie(2, { c: 0, r: 0 })],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 })],
    });
    const drums = getCatalystPreview(drumsState, 'warDrums')!;
    expect(drums.iconKey).toBe('powerNextTurn');
    expect(hasCell(drums.cells, { c: 2, r: 0 })).toBe(true);
    expect(drums.iconCells).toEqual([{ c: 2, r: 4 }]);
  });

  it('previews area damage catalysts around the Core and dice', () => {
    const state = makeState({
      catalysts: ['coreRetribution', 'razorPlate'],
      dice: [makeDie(1, { c: 1, r: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: stateCoreNeighbor().c, r: stateCoreNeighbor().r }),
        makeEnemy('grunt', 2, { c: 2, r: 1 }),
      ],
    });
    const retribution = getCatalystPreview(state, 'coreRetribution')!;
    expect(retribution.iconKey).toBe('rampage');
    expect(retribution.cells.length).toBeGreaterThan(0);
    expect(retribution.iconCells).toContainEqual(stateCoreNeighbor());

    const razor = getCatalystPreview(state, 'razorPlate')!;
    expect(razor.iconKey).toBe('rampage');
    expect(hasCell(razor.cells, { c: 2, r: 1 })).toBe(true);
    expect(razor.iconCells).toContainEqual({ c: 2, r: 1 });
  });

  it('returns null for non-spatial, temporary, or unowned catalysts', () => {
    const state = makeState({
      catalysts: ['heavyPips', 'warDrums'],
      tempCatalysts: ['warpath'],
    });
    expect(getCatalystPreview(state, 'heavyPips')).toBeNull();
    expect(getCatalystPreview(state, 'warpath')).toBeNull();
    expect(getCatalystPreview(state, 'razorPlate')).toBeNull();
  });
});

function stateCoreNeighbor(): Pos {
  const grid = GRID_PRESETS.small;
  const core = getCorePos(grid);
  return { c: core.c, r: core.r - 1 };
}

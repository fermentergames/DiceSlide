import { describe, expect, it } from 'vitest';
import { emptyDieBuffs } from './tactics';
import {
  areAllCornersOccupied,
  getBattleSquareDice,
  getFormationSnapshot,
  getShieldWallDice,
  getSurroundedEnemies,
  getTowerAdjacentTiles,
  getTowerDice,
} from './formations';
import type { Enemy, GridSize, PlayerDie, Pos } from './types';

function makeDie(id: number, pos: Pos): PlayerDie {
  return { id, pos, level: 1, hp: 1, buffs: emptyDieBuffs() };
}

function makeEnemy(id: number, pos: Pos): Enemy {
  return {
    id,
    kind: 'grunt',
    pos,
    hp: 3,
    maxHp: 3,
    attack: 2,
    speed: 2,
    countdown: 2,
    intent: null,
  };
}

const GRID: GridSize = { cols: 3, rows: 5 };

describe('formation geometry', () => {
  it('finds contiguous vertical and horizontal trios without diagonal or gapped matches', () => {
    const tower = [
      makeDie(1, { c: 1, r: 1 }),
      makeDie(2, { c: 1, r: 2 }),
      makeDie(3, { c: 1, r: 3 }),
      makeDie(4, { c: 0, r: 2 }),
      makeDie(5, { c: 2, r: 2 }),
    ];
    expect(getTowerDice({ dice: tower, grid: GRID }).map((die) => die.id)).toEqual([1, 2, 3]);
    expect(getShieldWallDice({ dice: tower, grid: GRID }).map((die) => die.id)).toEqual([2, 4, 5]);

    const gapped = [
      makeDie(1, { c: 0, r: 0 }),
      makeDie(2, { c: 1, r: 1 }),
      makeDie(3, { c: 2, r: 2 }),
      makeDie(4, { c: 1, r: 4 }),
    ];
    expect(getTowerDice({ dice: gapped, grid: GRID })).toEqual([]);
    expect(getShieldWallDice({ dice: gapped, grid: GRID })).toEqual([]);
  });

  it('treats longer runs as one formation while including every member once', () => {
    const dice = [
      makeDie(1, { c: 0, r: 1 }),
      makeDie(2, { c: 1, r: 1 }),
      makeDie(3, { c: 2, r: 1 }),
      makeDie(4, { c: 3, r: 1 }),
    ];
    const grid = { cols: 4, rows: 4 };
    expect(getShieldWallDice({ dice, grid }).map((die) => die.id)).toEqual([1, 2, 3, 4]);
    expect(getFormationSnapshot({ dice, enemies: [], grid }).shieldWallDiceIds).toEqual([1, 2, 3, 4]);
  });

  it('finds full 2x2 blocks and includes all dice in overlapping 2x3 blocks', () => {
    const block = [
      makeDie(1, { c: 0, r: 0 }),
      makeDie(2, { c: 1, r: 0 }),
      makeDie(3, { c: 0, r: 1 }),
      makeDie(4, { c: 1, r: 1 }),
    ];
    expect(getBattleSquareDice({ dice: block, grid: GRID }).map((die) => die.id)).toEqual([1, 2, 3, 4]);

    const incomplete = block.slice(0, 3);
    expect(getBattleSquareDice({ dice: incomplete, grid: GRID })).toEqual([]);

    const wide = [
      ...block,
      makeDie(5, { c: 2, r: 0 }),
      makeDie(6, { c: 2, r: 1 }),
    ];
    expect(getBattleSquareDice({ dice: wide, grid: GRID }).map((die) => die.id)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it('checks all four current-grid corners for global corner formations', () => {
    const small = { cols: 3, rows: 5 };
    const threeCorners = [
      makeDie(1, { c: 0, r: 0 }),
      makeDie(2, { c: 2, r: 0 }),
      makeDie(3, { c: 0, r: 4 }),
    ];
    expect(areAllCornersOccupied({ dice: threeCorners, grid: small })).toBe(false);
    expect(
      areAllCornersOccupied({
        dice: [...threeCorners, makeDie(4, { c: 2, r: 4 })],
        grid: small,
      }),
    ).toBe(true);
    expect(
      areAllCornersOccupied({
        dice: [...threeCorners, makeDie(4, { c: 2, r: 3 })],
        grid: small,
      }),
    ).toBe(false);
  });

  it('requires all four in-bounds cardinal neighbors to hold dice', () => {
    const center = { c: 1, r: 2 };
    const neighbors = [
      makeDie(1, { c: 1, r: 1 }),
      makeDie(2, { c: 0, r: 2 }),
      makeDie(3, { c: 2, r: 2 }),
      makeDie(4, { c: 1, r: 3 }),
    ];
    const enemy = makeEnemy(10, center);
    expect(getSurroundedEnemies({ dice: neighbors, enemies: [enemy], grid: GRID }).map((e) => e.id)).toEqual([10]);
    expect(
      getSurroundedEnemies({ dice: neighbors.slice(0, 3), enemies: [enemy], grid: GRID }),
    ).toEqual([]);

    const edgeEnemy = makeEnemy(11, { c: 0, r: 2 });
    const edgeDice = [
      makeDie(1, { c: 0, r: 1 }),
      makeDie(2, { c: 1, r: 2 }),
      makeDie(3, { c: 0, r: 3 }),
      makeDie(4, { c: 2, r: 2 }),
    ];
    expect(getSurroundedEnemies({ dice: edgeDice, enemies: [edgeEnemy], grid: GRID })).toEqual([]);
  });

  it('returns deduped orthogonal tiles adjacent to any tower die', () => {
    const dice = [
      makeDie(1, { c: 1, r: 1 }),
      makeDie(2, { c: 1, r: 2 }),
      makeDie(3, { c: 1, r: 3 }),
    ];
    const cells = getTowerAdjacentTiles({ dice, grid: GRID });
    const keys = cells.map((cell) => `${cell.c},${cell.r}`);
    expect(cells).toHaveLength(8);
    expect(new Set(keys).size).toBe(8);
    expect(keys).not.toContain('1,1');
    expect(keys).not.toContain('1,2');
    expect(keys).not.toContain('1,3');
    expect(keys).not.toContain('0,0');
    expect(keys).toContain('0,2');
    expect(keys).toContain('2,2');
    expect(keys).toContain('1,0');
    expect(keys).toContain('1,4');
  });

  it('returns a complete sorted membership snapshot', () => {
    const dice = [
      makeDie(8, { c: 0, r: 1 }),
      makeDie(3, { c: 1, r: 1 }),
      makeDie(5, { c: 2, r: 1 }),
      makeDie(4, { c: 1, r: 2 }),
    ];
    const snapshot = getFormationSnapshot({
      dice,
      enemies: [],
      grid: GRID,
    });
    expect(snapshot.shieldWallDiceIds).toEqual([3, 5, 8]);
    expect(snapshot.towerDiceIds).toEqual([]);
    expect(snapshot.battleSquareDiceIds).toEqual([]);
    expect(snapshot.allCornersOccupied).toBe(false);
    expect(snapshot.surroundedEnemyIds).toEqual([]);
  });
});

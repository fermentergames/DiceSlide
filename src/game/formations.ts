import { getNeighbors, keyOf } from './grid';
import type { Enemy, GridSize, PlayerDie, Pos } from './types';

export interface FormationSnapshot {
  diceIds: number[];
  towerDiceIds: number[];
  shieldWallDiceIds: number[];
  battleSquareDiceIds: number[];
  allCornersOccupied: boolean;
  surroundedEnemyIds: number[];
}

type FormationState = {
  dice: readonly PlayerDie[];
  enemies: readonly Enemy[];
  grid: GridSize;
};

function occupancyByCell(dice: readonly PlayerDie[]): Map<string, PlayerDie> {
  return new Map(dice.map((die) => [keyOf(die.pos), die]));
}

function diceFromIds(dice: readonly PlayerDie[], ids: ReadonlySet<number>): PlayerDie[] {
  return dice.filter((die) => ids.has(die.id));
}

function sortedIds(dice: readonly PlayerDie[]): number[] {
  return dice.map((die) => die.id).sort((a, b) => a - b);
}

/** Dice in any contiguous vertical run of at least three. */
export function getTowerDice(state: Pick<FormationState, 'dice' | 'grid'>): PlayerDie[] {
  const occupancy = occupancyByCell(state.dice);
  const ids = new Set<number>();
  for (let c = 0; c < state.grid.cols; c += 1) {
    let run: PlayerDie[] = [];
    for (let r = 0; r <= state.grid.rows; r += 1) {
      const die = r < state.grid.rows ? occupancy.get(keyOf({ c, r })) : undefined;
      if (die) {
        run.push(die);
      } else {
        if (run.length >= 3) {
          for (const member of run) {
            ids.add(member.id);
          }
        }
        run = [];
      }
    }
  }
  return diceFromIds(state.dice, ids);
}

/** Dice in any contiguous horizontal run of at least three. */
export function getShieldWallDice(state: Pick<FormationState, 'dice' | 'grid'>): PlayerDie[] {
  const occupancy = occupancyByCell(state.dice);
  const ids = new Set<number>();
  for (let r = 0; r < state.grid.rows; r += 1) {
    let run: PlayerDie[] = [];
    for (let c = 0; c <= state.grid.cols; c += 1) {
      const die = c < state.grid.cols ? occupancy.get(keyOf({ c, r })) : undefined;
      if (die) {
        run.push(die);
      } else {
        if (run.length >= 3) {
          for (const member of run) {
            ids.add(member.id);
          }
        }
        run = [];
      }
    }
  }
  return diceFromIds(state.dice, ids);
}

/** Dice belonging to any fully occupied 2x2 block. */
export function getBattleSquareDice(state: Pick<FormationState, 'dice' | 'grid'>): PlayerDie[] {
  const occupancy = occupancyByCell(state.dice);
  const ids = new Set<number>();
  for (let r = 0; r < state.grid.rows - 1; r += 1) {
    for (let c = 0; c < state.grid.cols - 1; c += 1) {
      const cells = [
        { c, r },
        { c: c + 1, r },
        { c, r: r + 1 },
        { c: c + 1, r: r + 1 },
      ];
      const members = cells.map((cell) => occupancy.get(keyOf(cell)));
      if (members.every((member): member is PlayerDie => member !== undefined)) {
        for (const member of members) {
          ids.add(member.id);
        }
      }
    }
  }
  return diceFromIds(state.dice, ids);
}

export function getCornerPositions(grid: GridSize): Pos[] {
  if (grid.cols < 2 || grid.rows < 2) {
    return [];
  }
  return [
    { c: 0, r: 0 },
    { c: grid.cols - 1, r: 0 },
    { c: 0, r: grid.rows - 1 },
    { c: grid.cols - 1, r: grid.rows - 1 },
  ];
}

export function areAllCornersOccupied(
  state: Pick<FormationState, 'dice' | 'grid'>,
): boolean {
  const corners = getCornerPositions(state.grid);
  if (corners.length === 0) {
    return false;
  }
  const occupied = new Set(state.dice.map((die) => keyOf(die.pos)));
  return corners.every((corner) => occupied.has(keyOf(corner)));
}

/** Enemies whose four in-bounds orthogonal neighbors are all occupied by player dice. */
export function getSurroundedEnemies(
  state: Pick<FormationState, 'dice' | 'enemies' | 'grid'>,
): Enemy[] {
  const occupied = new Set(state.dice.map((die) => keyOf(die.pos)));
  return state.enemies.filter((enemy) => {
    const neighbors = getNeighbors(state.grid, enemy.pos);
    return neighbors.length === 4 && neighbors.every((cell) => occupied.has(keyOf(cell)));
  });
}

/** In-bounds orthogonal neighbors of tower dice, excluding tower cells. */
export function getTowerAdjacentTiles(
  state: Pick<FormationState, 'dice' | 'grid'>,
): Pos[] {
  const tower = getTowerDice(state);
  if (tower.length === 0) {
    return [];
  }
  const towerCells = new Set(tower.map((die) => keyOf(die.pos)));
  const cells = new Map<string, Pos>();
  for (const die of tower) {
    for (const neighbor of getNeighbors(state.grid, die.pos)) {
      const key = keyOf(neighbor);
      if (!towerCells.has(key)) {
        cells.set(key, { ...neighbor });
      }
    }
  }
  return [...cells.values()].sort((a, b) => a.r - b.r || a.c - b.c);
}

export function getFormationSnapshot(state: FormationState): FormationSnapshot {
  return {
    diceIds: sortedIds(state.dice),
    towerDiceIds: sortedIds(getTowerDice(state)),
    shieldWallDiceIds: sortedIds(getShieldWallDice(state)),
    battleSquareDiceIds: sortedIds(getBattleSquareDice(state)),
    allCornersOccupied: areAllCornersOccupied(state),
    surroundedEnemyIds: getSurroundedEnemies(state)
      .map((enemy) => enemy.id)
      .sort((a, b) => a - b),
  };
}

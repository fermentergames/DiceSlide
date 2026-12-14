import { BALANCE } from './balance';
import type { Enemy, GameState, GridSize, PlayerDie, Pos } from './types';

export const NEIGHBOR_ORDER: readonly Pos[] = [
  { c: 0, r: 1 },
  { c: -1, r: 0 },
  { c: 1, r: 0 },
  { c: 0, r: -1 },
];

export function keyOf(pos: Pos): string {
  return `${pos.c},${pos.r}`;
}

export function isSamePos(a: Pos, b: Pos): boolean {
  return a.c === b.c && a.r === b.r;
}

export function addPos(pos: Pos, delta: Pos): Pos {
  return { c: pos.c + delta.c, r: pos.r + delta.r };
}

export function manhattan(a: Pos, b: Pos): number {
  return Math.abs(a.c - b.c) + Math.abs(a.r - b.r);
}

export function isAdjacent(a: Pos, b: Pos): boolean {
  return manhattan(a, b) === 1;
}

export function isInBounds(grid: GridSize, pos: Pos): boolean {
  return pos.c >= 0 && pos.c < grid.cols && pos.r >= 0 && pos.r < grid.rows;
}

export function getNeighbors(grid: GridSize, pos: Pos): Pos[] {
  const result: Pos[] = [];
  for (const delta of NEIGHBOR_ORDER) {
    const next = addPos(pos, delta);
    if (isInBounds(grid, next)) {
      result.push(next);
    }
  }
  return result;
}

export function getCorePos(grid: GridSize): Pos {
  return { c: Math.floor(grid.cols / 2), r: grid.rows - 1 };
}

export function isDeployCell(grid: GridSize, corePos: Pos, pos: Pos): boolean {
  if (!isInBounds(grid, pos)) {
    return false;
  }
  return pos.r >= grid.rows - BALANCE.deployRows && !isSamePos(pos, corePos);
}

export function getDeployCells(grid: GridSize, corePos: Pos): Pos[] {
  const cells: Pos[] = [];
  const firstRow = Math.max(0, grid.rows - BALANCE.deployRows);
  for (let r = firstRow; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      const pos = { c, r };
      if (isDeployCell(grid, corePos, pos)) {
        cells.push(pos);
      }
    }
  }
  return cells;
}

export function findDieAt(dice: readonly PlayerDie[], pos: Pos): PlayerDie | undefined {
  return dice.find((die) => isSamePos(die.pos, pos));
}

export function findEnemyAt(enemies: readonly Enemy[], pos: Pos): Enemy | undefined {
  return enemies.find((enemy) => isSamePos(enemy.pos, pos));
}

export function getExpansionShift(from: GridSize, to: GridSize): { dc: number; dr: number } {
  return {
    dc: Math.floor((to.cols - from.cols) / 2),
    dr: to.rows - from.rows,
  };
}

export function expandArena(state: GameState, newGrid: GridSize): { dc: number; dr: number } {
  const { dc, dr } = getExpansionShift(state.grid, newGrid);
  state.grid = { cols: newGrid.cols, rows: newGrid.rows };
  state.core.pos = addPos(state.core.pos, { c: dc, r: dr });
  for (const die of state.dice) {
    die.pos = addPos(die.pos, { c: dc, r: dr });
  }
  for (const enemy of state.enemies) {
    enemy.pos = addPos(enemy.pos, { c: dc, r: dr });
  }
  return { dc, dr };
}

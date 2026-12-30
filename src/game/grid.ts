import { BALANCE } from './balance';
import type { Enemy, GameState, GridSize, PlayerDie, Pos, TerrainTile } from './types';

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

export function isDiagonalAdjacent(a: Pos, b: Pos): boolean {
  return Math.abs(a.c - b.c) === 1 && Math.abs(a.r - b.r) === 1;
}

/** Cells along a straight ray from `from` (excluding it) until the edge or maxSteps. */
export function rayCells(grid: GridSize, from: Pos, dir: Pos, maxSteps = Infinity): Pos[] {
  const dc = Math.sign(dir.c);
  const dr = Math.sign(dir.r);
  if (dc === 0 && dr === 0) {
    return [];
  }
  const result: Pos[] = [];
  const limit = Number.isFinite(maxSteps) ? Math.max(0, Math.floor(maxSteps)) : Number.MAX_SAFE_INTEGER;
  for (let i = 1; i <= limit; i += 1) {
    const pos = { c: from.c + dc * i, r: from.r + dr * i };
    if (!isInBounds(grid, pos)) {
      break;
    }
    result.push(pos);
  }
  return result;
}

/** Cells along a ray until the first wall (walls are not included). */
export function rayCellsUntilWall(
  grid: GridSize,
  terrain: readonly TerrainTile[],
  from: Pos,
  dir: Pos,
  maxSteps = Infinity,
): Pos[] {
  const cells: Pos[] = [];
  for (const cell of rayCells(grid, from, dir, maxSteps)) {
    if (isWallAt(terrain, cell)) {
      break;
    }
    cells.push(cell);
  }
  return cells;
}

/** Wall-bounded full row or column through `center`, including the center cell. */
export function getAxisCellsUntilWall(
  grid: GridSize,
  terrain: readonly TerrainTile[],
  center: Pos,
  axis: 'row' | 'column',
): Pos[] {
  const negative = axis === 'row' ? { c: -1, r: 0 } : { c: 0, r: -1 };
  const positive = axis === 'row' ? { c: 1, r: 0 } : { c: 0, r: 1 };
  const before = rayCellsUntilWall(grid, terrain, center, negative).reverse();
  const after = rayCellsUntilWall(grid, terrain, center, positive);
  return [...before, { ...center }, ...after];
}

export function findTerrainAt(
  terrain: readonly TerrainTile[],
  pos: Pos,
): TerrainTile | undefined {
  return terrain.find((tile) => isSamePos(tile.pos, pos));
}

export function isTerrainBlocked(terrain: readonly TerrainTile[], pos: Pos): boolean {
  return findTerrainAt(terrain, pos) !== undefined;
}

export function isWallAt(terrain: readonly TerrainTile[], pos: Pos): boolean {
  return findTerrainAt(terrain, pos)?.kind === 'wall';
}

export function isVoidAt(terrain: readonly TerrainTile[], pos: Pos): boolean {
  return findTerrainAt(terrain, pos)?.kind === 'void';
}

export function isBombHazardAt(state: Pick<GameState, 'hazards'>, pos: Pos): boolean {
  return state.hazards.some((hazard) => hazard.kind === 'bomb' && isSamePos(hazard.pos, pos));
}

/** Terrain corners block diagonal movement; units in those corners do not. */
export function isDiagonalStepBlockedByTerrain(
  terrain: readonly TerrainTile[],
  from: Pos,
  to: Pos,
): boolean {
  return (
    isTerrainBlocked(terrain, { c: to.c, r: from.r }) ||
    isTerrainBlocked(terrain, { c: from.c, r: to.r })
  );
}

/** The three cells in front of a Trident: directly ahead plus the two forward diagonals. */
export function getTridentCells(pos: Pos, dir: Pos): Pos[] {
  const ahead = addPos(pos, dir);
  const perp = { c: -dir.r, r: dir.c };
  return [ahead, addPos(ahead, perp), addPos(ahead, { c: -perp.c, r: -perp.r })];
}

export function getCrossCells(pos: Pos): Pos[] {
  return NEIGHBOR_ORDER.map((delta) => addPos(pos, delta));
}

/** Orthogonal cross blast cells, stopping each arm at a wall. */
export function getBombBlastCells(
  grid: GridSize,
  terrain: readonly TerrainTile[],
  center: Pos,
): Pos[] {
  const cells: Pos[] = [{ ...center }];
  for (const dir of NEIGHBOR_ORDER) {
    for (let step = 1; step <= BALANCE.bombRadius; step += 1) {
      const cell = { c: center.c + dir.c * step, r: center.r + dir.r * step };
      if (!isInBounds(grid, cell) || isWallAt(terrain, cell)) {
        break;
      }
      cells.push(cell);
    }
  }
  return cells;
}

/** The 8 surrounding cells (including diagonals) within the grid. */
export function getAdjacent8Cells(grid: GridSize, center: Pos): Pos[] {
  const cells: Pos[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dc === 0 && dr === 0) {
        continue;
      }
      const pos = { c: center.c + dc, r: center.r + dr };
      if (isInBounds(grid, pos)) {
        cells.push(pos);
      }
    }
  }
  return cells;
}

/** True when the attacker is on a row strictly above the target (smaller row index). */
export function isAbovePos(attacker: Pos, target: Pos): boolean {
  return attacker.r < target.r;
}

export function getCellsInManhattanRadius(grid: GridSize, center: Pos, radius: number): Pos[] {
  const cells: Pos[] = [];
  for (let r = center.r - radius; r <= center.r + radius; r += 1) {
    for (let c = center.c - radius; c <= center.c + radius; c += 1) {
      const pos = { c, r };
      if (isInBounds(grid, pos) && manhattan(pos, center) <= radius) {
        cells.push(pos);
      }
    }
  }
  return cells;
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

/** Geometric middle tile of the current grid (middle row/column). */
export function getGridCenter(grid: GridSize): Pos {
  return { c: Math.floor(grid.cols / 2), r: Math.floor(grid.rows / 2) };
}

export function isDeployCell(grid: GridSize, corePos: Pos, pos: Pos): boolean {
  if (!isInBounds(grid, pos)) {
    return false;
  }
  return pos.r >= grid.rows - BALANCE.deployRows && !isSamePos(pos, corePos);
}

/** Highest row a wave enemy may spawn on: top third, and never the row just above the deploy zone. */
export function getEnemySpawnMaxRow(grid: GridSize): number {
  const topThirdMaxRow = Math.max(0, Math.ceil(grid.rows / 3) - 1);
  const forbiddenRow = grid.rows - BALANCE.deployRows - 1;
  return Math.max(0, Math.min(topThirdMaxRow, forbiddenRow - 1));
}

/** Highest row a spawn may spill into when the top third is full; never the deploy-adjacent row. */
export function getEnemySpawnFallbackMaxRow(grid: GridSize): number {
  return Math.max(0, grid.rows - BALANCE.deployRows - 2);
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
  for (const projectile of state.projectiles) {
    projectile.pos = addPos(projectile.pos, { c: dc, r: dr });
  }
  for (const hazard of state.hazards) {
    hazard.pos = addPos(hazard.pos, { c: dc, r: dr });
  }
  for (const carePackage of state.carePackages) {
    carePackage.pos = addPos(carePackage.pos, { c: dc, r: dr });
  }
  if (state.pendingCarePackage) {
    state.pendingCarePackage.pos = addPos(state.pendingCarePackage.pos, { c: dc, r: dr });
  }
  for (const tile of state.terrain) {
    tile.pos = addPos(tile.pos, { c: dc, r: dr });
  }
  for (const spot of state.deploySpots) {
    spot.c += dc;
    spot.r += dr;
  }
  for (const cell of state.defeatedDiceCells) {
    cell.c += dc;
    cell.r += dr;
  }
  return { dc, dr };
}

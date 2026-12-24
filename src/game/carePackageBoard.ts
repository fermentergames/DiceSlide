import {
  findDieAt,
  findEnemyAt,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
} from './grid';
import { createLocalRng } from './rng';
import type { GameEvent, GameState, Pos } from './types';

export interface DroppedCarePackage {
  packageId: number;
  pos: Pos;
}

/** Whether a care package may land on this tile. */
export function isCellFreeForCarePackage(state: GameState, pos: Pos): boolean {
  if (!isInBounds(state.grid, pos)) {
    return false;
  }
  if (isSamePos(pos, state.core.pos)) {
    return false;
  }
  if (
    isTerrainBlocked(state.terrain, pos) ||
    findDieAt(state.dice, pos) ||
    findEnemyAt(state.enemies, pos) ||
    state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) ||
    state.hazards.some((hazard) => isSamePos(hazard.pos, pos)) ||
    state.carePackages.some((carePackage) => isSamePos(carePackage.pos, pos))
  ) {
    return false;
  }
  return true;
}

export function getCarePackageDropCells(state: GameState): Pos[] {
  const cells: Pos[] = [];
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (isCellFreeForCarePackage(state, pos)) {
        cells.push(pos);
      }
    }
  }
  return cells;
}

export function chooseCarePackageDropPos(
  state: GameState,
  rng: () => number,
): Pos | null {
  const cells = getCarePackageDropCells(state);
  if (cells.length === 0) {
    return null;
  }
  const index = Math.min(cells.length - 1, Math.floor(rng() * cells.length));
  return cells[index] ?? null;
}

/** Drops one care package, replacing any existing active package. */
export function dropCarePackage(
  state: GameState,
  events: GameEvent[],
  rng?: () => number,
): DroppedCarePackage | null {
  const localRng =
    rng ?? createLocalRng(state.seed, state.waveIndex, state.actionsTaken, state.nextId);
  const pos = chooseCarePackageDropPos(state, localRng);
  if (!pos) {
    return null;
  }
  return dropCarePackageAt(state, pos, events);
}

/** Drops one care package at a specific free tile, replacing any active package. */
export function dropCarePackageAt(
  state: GameState,
  pos: Pos,
  events: GameEvent[],
): DroppedCarePackage | null {
  if (!isCellFreeForCarePackage(state, pos)) {
    return null;
  }
  for (const existing of state.carePackages) {
    events.push({
      type: 'carePackageExpired',
      packageId: existing.id,
      pos: { ...existing.pos },
    });
  }
  const packageId = state.nextId;
  state.nextId += 1;
  state.carePackages = [{ id: packageId, pos: { ...pos } }];
  events.push({
    type: 'carePackageDropped',
    packageId,
    pos: { ...pos },
  });
  return { packageId, pos: { ...pos } };
}

export function findCarePackageAt(state: GameState, pos: Pos) {
  return state.carePackages.find((carePackage) => isSamePos(carePackage.pos, pos)) ?? null;
}

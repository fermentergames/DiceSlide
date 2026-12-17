import {
  findDieAt,
  findEnemyAt,
  getDeployCells,
  isDeployCell,
  isSamePos,
  isTerrainBlocked,
} from './grid';
import type { GameState, Pos } from './types';

export type RackAvailabilityReason = 'notPlaying' | 'noDice' | 'zoneFull';

export interface RackAvailability {
  ok: boolean;
  reason: RackAvailabilityReason | null;
}

export function getDeployCellsForState(state: GameState): Pos[] {
  return getDeployCells(state.grid, state.core.pos);
}

/** Deploy-zone cells that are completely free of dice, enemies, projectiles, and hazards. */
export function getEmptyDeployCells(state: GameState): Pos[] {
  return getDeployCellsForState(state).filter(
    (pos) =>
      !findDieAt(state.dice, pos) &&
      !findEnemyAt(state.enemies, pos) &&
      !isTerrainBlocked(state.terrain, pos) &&
      !state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) &&
      !state.hazards.some((hazard) => isSamePos(hazard.pos, pos)),
  );
}

export function getReadyRackIndices(state: GameState): number[] {
  const indices: number[] = [];
  state.rack.forEach((slot, index) => {
    if (slot.die !== null) {
      indices.push(index);
    }
  });
  return indices;
}

export function getRackAvailability(state: GameState): RackAvailability {
  if (state.phase !== 'playing') {
    return { ok: false, reason: 'notPlaying' };
  }
  if (getReadyRackIndices(state).length === 0) {
    return { ok: false, reason: 'noDice' };
  }
  if (getEmptyDeployCells(state).length === 0) {
    return { ok: false, reason: 'zoneFull' };
  }
  return { ok: true, reason: null };
}

export function isValidPlacementCell(state: GameState, pos: Pos): boolean {
  if (state.phase !== 'playing') {
    return false;
  }
  if (!isDeployCell(state.grid, state.core.pos, pos) || isSamePos(pos, state.core.pos)) {
    return false;
  }
  return (
    !findDieAt(state.dice, pos) &&
    !findEnemyAt(state.enemies, pos) &&
    !isTerrainBlocked(state.terrain, pos) &&
    !state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) &&
    !state.hazards.some((hazard) => isSamePos(hazard.pos, pos))
  );
}

import {
  findDieAt,
  findEnemyAt,
  getDeployCells,
  isDeployCell,
  isSamePos,
  isTerrainBlocked,
} from './grid';
import { isEndlessMode } from './modes';
import type { GameState, Pos } from './types';

export type RackAvailabilityReason = 'notPlaying' | 'noDice' | 'fieldFull' | 'zoneFull';

export interface RackAvailability {
  ok: boolean;
  reason: RackAvailabilityReason | null;
}

export function getDeployCellsForState(state: GameState): Pos[] {
  const cells: Pos[] = getDeployCells(state.grid, state.core.pos);
  for (const spot of state.deploySpots) {
    if (!cells.some((cell) => isSamePos(cell, spot))) {
      cells.push({ ...spot });
    }
  }
  return cells;
}

/** An extra deploy tile granted by the Outpost Command. */
export function isOutpostCell(state: Pick<GameState, 'deploySpots'>, pos: Pos): boolean {
  return state.deploySpots.some((spot) => isSamePos(spot, pos));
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

/** Deploy-zone cells free for a reinforcement die, excluding care packages. */
export function getReinforcementDeployCells(state: GameState): Pos[] {
  return getEmptyDeployCells(state).filter(
    (pos) => !state.carePackages.some((pkg) => isSamePos(pkg.pos, pos)),
  );
}

/** Whether Endless still has room under the live-dice limit; other modes are uncapped. */
export function hasFieldDiceCapacity(state: GameState): boolean {
  return !isEndlessMode(state) || state.dice.length < state.maxFieldDice;
}

/** Empty deploy cells when a rack placement is allowed; no cells while the field is capped. */
export function getPlacementCells(state: GameState): Pos[] {
  return hasFieldDiceCapacity(state) ? getEmptyDeployCells(state) : [];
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
  if (!hasFieldDiceCapacity(state)) {
    return { ok: false, reason: 'fieldFull' };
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
  if (
    (!isDeployCell(state.grid, state.core.pos, pos) && !isOutpostCell(state, pos)) ||
    isSamePos(pos, state.core.pos)
  ) {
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

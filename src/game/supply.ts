import { BALANCE } from './balance';
import { findDieAt, findEnemyAt, getDeployCells, isDeployCell, isSamePos } from './grid';
import { rollDie } from './rng';
import type { GameState, Pos } from './types';

export type RollBlockReason = 'notPlaying' | 'pendingRoll' | 'energy' | 'zoneFull';

export interface RollAvailability {
  ok: boolean;
  reason: RollBlockReason | null;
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
      !state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) &&
      !state.hazards.some((hazard) => isSamePos(hazard.pos, pos)),
  );
}

/** The die that the Place button will hand you, peeked without advancing the RNG. */
export function getNextDieValue(state: GameState): number {
  return rollDie(state.rngState).value;
}

export function getRollAvailability(state: GameState): RollAvailability {
  if (state.phase !== 'playing') {
    return { ok: false, reason: 'notPlaying' };
  }
  if (state.pendingRoll !== null) {
    return { ok: false, reason: 'pendingRoll' };
  }
  if (state.energy < BALANCE.deployCost) {
    return { ok: false, reason: 'energy' };
  }
  if (getEmptyDeployCells(state).length === 0) {
    return { ok: false, reason: 'zoneFull' };
  }
  return { ok: true, reason: null };
}

export function canRoll(state: GameState): boolean {
  return getRollAvailability(state).ok;
}

export function isValidPlacementCell(state: GameState, pos: Pos): boolean {
  if (state.phase !== 'playing' || state.pendingRoll === null) {
    return false;
  }
  if (!isDeployCell(state.grid, state.core.pos, pos) || isSamePos(pos, state.core.pos)) {
    return false;
  }
  return (
    !findDieAt(state.dice, pos) &&
    !findEnemyAt(state.enemies, pos) &&
    !state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) &&
    !state.hazards.some((hazard) => isSamePos(hazard.pos, pos))
  );
}

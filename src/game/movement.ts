import { findDieAt, findEnemyAt, getNeighbors, isAdjacent, isInBounds, isSamePos } from './grid';
import type { GameState, PlayerDie, Pos } from './types';

export function findMovableDie(state: GameState, from: Pos): PlayerDie | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  return findDieAt(state.dice, from) ?? null;
}

/** Legal when a player die swipes one orthogonal step into an empty, non-Core cell. */
export function canMoveDie(state: GameState, from: Pos, to: Pos): boolean {
  if (!findMovableDie(state, from)) {
    return false;
  }
  if (isSamePos(from, to) || !isAdjacent(from, to) || !isInBounds(state.grid, to)) {
    return false;
  }
  if (isSamePos(to, state.core.pos)) {
    return false;
  }
  return !findDieAt(state.dice, to) && !findEnemyAt(state.enemies, to);
}

/** Empty orthogonal neighbor cells reachable by a one-step move. */
export function getValidMoveTargets(state: GameState, from: Pos): Pos[] {
  if (!findMovableDie(state, from)) {
    return [];
  }
  return getNeighbors(state.grid, from).filter((to) => canMoveDie(state, from, to));
}

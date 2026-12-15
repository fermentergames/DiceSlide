import { NEIGHBOR_ORDER, findDieAt, findEnemyAt, isAdjacent, isInBounds, isSamePos } from './grid';
import type { GameState, PlayerDie, Pos } from './types';

export function findMovableDie(state: GameState, from: Pos): PlayerDie | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  return findDieAt(state.dice, from) ?? null;
}

/**
 * Legal when a player die moves one orthogonal step into an empty, non-Core
 * cell, or jumps two cells in a straight line over an adjacent die into an
 * empty landing cell.
 */
export function canMoveDie(state: GameState, from: Pos, to: Pos): boolean {
  if (!findMovableDie(state, from)) {
    return false;
  }
  if (isSamePos(from, to) || !isInBounds(state.grid, to)) {
    return false;
  }
  if (isSamePos(to, state.core.pos) || findDieAt(state.dice, to) || findEnemyAt(state.enemies, to)) {
    return false;
  }
  if (isAdjacent(from, to)) {
    return true;
  }
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if (Math.abs(dc) + Math.abs(dr) !== 2 || (dc !== 0 && dr !== 0)) {
    return false;
  }
  const mid = { c: from.c + Math.sign(dc), r: from.r + Math.sign(dr) };
  return findDieAt(state.dice, mid) !== undefined;
}

/** Adjacent empty cell in a direction, or the landing cell past an adjacent die. */
export function findMoveTargetInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos | null {
  const dc = Math.sign(direction.c);
  const dr = Math.sign(direction.r);
  if (Math.abs(dc) + Math.abs(dr) !== 1) {
    return null;
  }
  const adjacent = { c: from.c + dc, r: from.r + dr };
  if (canMoveDie(state, from, adjacent)) {
    return adjacent;
  }
  if (!findDieAt(state.dice, adjacent)) {
    return null;
  }
  const landing = { c: from.c + dc * 2, r: from.r + dr * 2 };
  return canMoveDie(state, from, landing) ? landing : null;
}

/** Empty orthogonal neighbors plus legal jump landings over adjacent dice. */
export function getValidMoveTargets(state: GameState, from: Pos): Pos[] {
  if (!findMovableDie(state, from)) {
    return [];
  }
  const targets: Pos[] = [];
  for (const direction of NEIGHBOR_ORDER) {
    const target = findMoveTargetInDirection(state, from, direction);
    if (target) {
      targets.push(target);
    }
  }
  return targets;
}

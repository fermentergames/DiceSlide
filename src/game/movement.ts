import {
  NEIGHBOR_ORDER,
  findDieAt,
  findEnemyAt,
  isAdjacent,
  isBombHazardAt,
  isDiagonalStepBlockedByTerrain,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
  isWallAt,
  keyOf,
} from './grid';
import type { GameState, PlayerDie, Pos } from './types';
import { canDiagonalStepMove, getDieAbilities, hasCatalyst } from './tactics';

export function findMovableDie(state: GameState, from: Pos): PlayerDie | null {
  if (state.phase !== 'playing') {
    return null;
  }
  return findDieAt(state.dice, from) ?? null;
}

function hasProjectileAt(state: GameState, pos: Pos): boolean {
  return state.projectiles.some((projectile) => isSamePos(projectile.pos, pos));
}

/**
 * Legal when a die moves one orthogonal step into an empty, non-Core cell.
 * Endless movement tactics may allow a jump over an adjacent piece or a
 * straight stride whose only intermediate blocker is wall terrain; landing
 * cells must still be free. Puzzles and the lab use the fixed legacy tiers.
 */
export function canMoveDie(state: GameState, from: Pos, to: Pos): boolean {
  const die = findMovableDie(state, from);
  if (!die) {
    return false;
  }
  if (isSamePos(from, to) || !isInBounds(state.grid, to)) {
    return false;
  }
  if (
    isSamePos(to, state.core.pos) ||
    findDieAt(state.dice, to) ||
    findEnemyAt(state.enemies, to) ||
    isTerrainBlocked(state.terrain, to) ||
    isBombHazardAt(state, to) ||
    hasProjectileAt(state, to)
  ) {
    return false;
  }
  if (isAdjacent(from, to)) {
    return true;
  }
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if (dc !== 0 && dr !== 0) {
    if (Math.abs(dc) === 1 && Math.abs(dr) === 1 && canDiagonalStepMove(state, die)) {
      return !isDiagonalStepBlockedByTerrain(state.terrain, from, to);
    }
    return false;
  }
  const distance = Math.abs(dc) + Math.abs(dr);
  if (distance < 2) {
    return false;
  }
  const abilities = getDieAbilities(state, die);
  const stepC = Math.sign(dc);
  const stepR = Math.sign(dr);
  const mid = { c: from.c + stepC, r: from.r + stepR };
  if (
    distance === 2 &&
    abilities.jump &&
    (findDieAt(state.dice, mid) ||
      isSamePos(mid, state.core.pos) ||
      (hasCatalyst(state, 'giantLeap') && findEnemyAt(state.enemies, mid))) &&
    !isTerrainBlocked(state.terrain, mid) &&
    !isBombHazardAt(state, mid)
  ) {
    return true;
  }
  if (!abilities.stride || distance > abilities.strideDistance) {
    return false;
  }
  for (let step = 1; step < distance; step += 1) {
    const cell = { c: from.c + stepC * step, r: from.r + stepR * step };
    if (isWallAt(state.terrain, cell)) {
      return false;
    }
  }
  return true;
}

/** Adjacent empty cell in a direction, or the jump landing past an adjacent die or the Core. */
export function findMoveTargetInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos | null {
  const dc = Math.sign(direction.c);
  const dr = Math.sign(direction.r);
  if (Math.abs(dc) + Math.abs(dr) !== 1) {
    if (Math.abs(dc) === 1 && Math.abs(dr) === 1) {
      const diagonal = { c: from.c + dc, r: from.r + dr };
      return canMoveDie(state, from, diagonal) ? diagonal : null;
    }
    return null;
  }
  const adjacent = { c: from.c + dc, r: from.r + dr };
  if (canMoveDie(state, from, adjacent)) {
    return adjacent;
  }
  if (
    !findDieAt(state.dice, adjacent) &&
    !isSamePos(adjacent, state.core.pos) &&
    !(hasCatalyst(state, 'giantLeap') && findEnemyAt(state.enemies, adjacent))
  ) {
    return null;
  }
  const landing = { c: from.c + dc * 2, r: from.r + dr * 2 };
  return canMoveDie(state, from, landing) ? landing : null;
}

/** Empty adjacent cells plus legal jump and stride landings. */
export function getValidMoveTargets(state: GameState, from: Pos): Pos[] {
  const die = findMovableDie(state, from);
  if (!die) {
    return [];
  }
  const targets: Pos[] = [];
  const seen = new Set<string>();
  const abilities = getDieAbilities(state, die);
  const maxDistance = Math.max(2, abilities.strideDistance);
  const add = (pos: Pos): void => {
    const key = keyOf(pos);
    if (seen.has(key) || !canMoveDie(state, from, pos)) {
      return;
    }
    seen.add(key);
    targets.push(pos);
  };
  for (const direction of NEIGHBOR_ORDER) {
    const dc = Math.sign(direction.c);
    const dr = Math.sign(direction.r);
    for (let step = 1; step <= maxDistance; step += 1) {
      add({ c: from.c + dc * step, r: from.r + dr * step });
    }
  }
  if (canDiagonalStepMove(state, die)) {
    for (const dc of [-1, 1]) {
      for (const dr of [-1, 1]) {
        add({ c: from.c + dc, r: from.r + dr });
      }
    }
  }
  return targets;
}

import { BALANCE } from './balance';
import {
  NEIGHBOR_ORDER,
  findDieAt,
  findEnemyAt,
  isAdjacent,
  isBombHazardAt,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
  keyOf,
} from './grid';
import type { GameState, PlayerDie, Pos } from './types';
import { getDieAbilities } from './upgrades';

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
 * Endless movement upgrades may allow a jump over an adjacent piece or a
 * two-cell stride through a clear intermediate cell; puzzles and the lab use
 * the fixed legacy level tiers.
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
  if (Math.abs(dc) + Math.abs(dr) !== 2 || (dc !== 0 && dr !== 0)) {
    return false;
  }
  const abilities = getDieAbilities(state, die);
  const mid = { c: from.c + Math.sign(dc), r: from.r + Math.sign(dr) };
  if (isTerrainBlocked(state.terrain, mid) || isBombHazardAt(state, mid)) {
    return false;
  }
  if (findDieAt(state.dice, mid) || isSamePos(mid, state.core.pos)) {
    return abilities.jump;
  }
  if (!abilities.stride || BALANCE.strideDistance < 2) {
    return false;
  }
  return !findEnemyAt(state.enemies, mid) && !hasProjectileAt(state, mid);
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
    return null;
  }
  const adjacent = { c: from.c + dc, r: from.r + dr };
  if (canMoveDie(state, from, adjacent)) {
    return adjacent;
  }
  if (!findDieAt(state.dice, adjacent) && !isSamePos(adjacent, state.core.pos)) {
    return null;
  }
  const landing = { c: from.c + dc * 2, r: from.r + dr * 2 };
  return canMoveDie(state, from, landing) ? landing : null;
}

/** Empty adjacent cells plus legal jump and stride landings. */
export function getValidMoveTargets(state: GameState, from: Pos): Pos[] {
  if (!findMovableDie(state, from)) {
    return [];
  }
  const targets: Pos[] = [];
  const seen = new Set<string>();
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
    add({ c: from.c + dc, r: from.r + dr });
    add({ c: from.c + dc * 2, r: from.r + dr * 2 });
  }
  return targets;
}

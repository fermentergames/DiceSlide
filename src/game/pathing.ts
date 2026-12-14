import { BALANCE } from './balance';
import { addPos, findDieAt, getNeighbors, isInBounds, isSamePos, keyOf, manhattan, NEIGHBOR_ORDER } from './grid';
import type { GameState, Pos } from './types';

export type DistanceField = Map<string, number>;

function parseKey(key: string): Pos {
  const parts = key.split(',');
  return { c: Number(parts[0]), r: Number(parts[1]) };
}

function stepCost(state: GameState, pos: Pos): number {
  return findDieAt(state.dice, pos) ? BALANCE.diceStepCost : 1;
}

/** Shortest weighted distance from every cell to the Core. Dice cells cost extra. */
export function computeDistanceField(state: GameState): DistanceField {
  const dist: DistanceField = new Map();
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      dist.set(keyOf({ c, r }), Number.POSITIVE_INFINITY);
    }
  }

  const coreKey = keyOf(state.core.pos);
  dist.set(coreKey, 0);
  const visited = new Set<string>();

  while (true) {
    let currentKey: string | null = null;
    let currentDist = Number.POSITIVE_INFINITY;
    for (const [key, value] of dist) {
      if (!visited.has(key) && value < currentDist) {
        currentKey = key;
        currentDist = value;
      }
    }
    if (currentKey === null) {
      break;
    }

    visited.add(currentKey);
    const v = parseKey(currentKey);
    const costToEnterV = stepCost(state, v);

    for (const u of getNeighbors(state.grid, v)) {
      const uKey = keyOf(u);
      if (visited.has(uKey)) {
        continue;
      }
      const candidate = currentDist + costToEnterV;
      if (candidate < (dist.get(uKey) ?? Number.POSITIVE_INFINITY)) {
        dist.set(uKey, candidate);
      }
    }
  }

  return dist;
}

export function distanceToCore(state: GameState, pos: Pos, field?: DistanceField): number {
  const resolved = field ?? computeDistanceField(state);
  return resolved.get(keyOf(pos)) ?? Number.POSITIVE_INFINITY;
}

/**
 * Picks the enemy's next orthogonal step toward the Core.
 * Ties break by Manhattan distance to the Core, then fixed neighbor order.
 */
export function nextStep(state: GameState, from: Pos, field?: DistanceField): Pos | null {
  if (isSamePos(from, state.core.pos)) {
    return null;
  }

  const dist = field ?? computeDistanceField(state);
  let best: Pos | null = null;
  let bestTotal = Number.POSITIVE_INFINITY;
  let bestManhattan = Number.POSITIVE_INFINITY;

  for (const delta of NEIGHBOR_ORDER) {
    const neighbor = addPos(from, delta);
    if (!isInBounds(state.grid, neighbor)) {
      continue;
    }
    const total = stepCost(state, neighbor) + (dist.get(keyOf(neighbor)) ?? Number.POSITIVE_INFINITY);
    const distance = manhattan(neighbor, state.core.pos);
    if (total < bestTotal || (total === bestTotal && distance < bestManhattan)) {
      best = neighbor;
      bestTotal = total;
      bestManhattan = distance;
    }
  }

  return best;
}

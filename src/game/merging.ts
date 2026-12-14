import { findDieAt, getNeighbors, isAdjacent, isSamePos } from './grid';
import type { GameState, PlayerDie, Pos } from './types';

export interface MergePair {
  source: PlayerDie;
  target: PlayerDie;
}

/** Merging two equal dice steps the value up by one (2 + 2 -> 3). */
export function getMergedValue(value: number): number {
  return value + 1;
}

/** Returns the pair when a targeted swipe-merge is legal, otherwise null. */
export function findMergePair(state: GameState, from: Pos, to: Pos): MergePair | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  if (isSamePos(from, to) || !isAdjacent(from, to)) {
    return null;
  }
  const source = findDieAt(state.dice, from);
  const target = findDieAt(state.dice, to);
  if (!source || !target || source.id === target.id || source.value !== target.value) {
    return null;
  }
  return { source, target };
}

/** Legal destination cells for a die at `from`, if it were swiped. */
export function getValidMergeTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return [];
  }
  const source = findDieAt(state.dice, from);
  if (!source) {
    return [];
  }
  const targets: Pos[] = [];
  for (const neighbor of getNeighbors(state.grid, from)) {
    const other = findDieAt(state.dice, neighbor);
    if (other && other.id !== source.id && other.value === source.value) {
      targets.push(neighbor);
    }
  }
  return targets;
}

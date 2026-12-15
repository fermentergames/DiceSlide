import { NEIGHBOR_ORDER, findDieAt, isSamePos } from './grid';
import type { GameState, PlayerDie, Pos } from './types';

export interface MergePair {
  source: PlayerDie;
  target: PlayerDie;
}

/** Merging two equal-level dice doubles the level (2 + 2 -> 4). */
export function getMergedLevel(level: number): number {
  return level * 2;
}

function isAligned(a: Pos, b: Pos): boolean {
  return a.c === b.c || a.r === b.r;
}

/** Returns the pair when a swipe-merge is legal, otherwise null. */
export function findMergePair(state: GameState, from: Pos, to: Pos): MergePair | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  if (isSamePos(from, to) || !isAligned(from, to)) {
    return null;
  }
  const source = findDieAt(state.dice, from);
  const target = findDieAt(state.dice, to);
  if (!source || !target || source.id === target.id || source.level !== target.level) {
    return null;
  }
  return { source, target };
}

/** Nearest equal-level die in a cardinal direction, scanned along the full row/column. */
export function findMergeTargetInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  const dc = Math.sign(direction.c);
  const dr = Math.sign(direction.r);
  if (Math.abs(dc) + Math.abs(dr) !== 1) {
    return null;
  }
  const source = findDieAt(state.dice, from);
  if (!source) {
    return null;
  }

  let c = from.c + dc;
  let r = from.r + dr;
  while (c >= 0 && c < state.grid.cols && r >= 0 && r < state.grid.rows) {
    const other = findDieAt(state.dice, { c, r });
    if (other && other.id !== source.id && other.level === source.level) {
      return { c, r };
    }
    c += dc;
    r += dr;
  }
  return null;
}

/** Nearest legal merge target in each cardinal direction from `from`. */
export function getValidMergeTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return [];
  }
  if (!findDieAt(state.dice, from)) {
    return [];
  }
  const targets: Pos[] = [];
  for (const direction of NEIGHBOR_ORDER) {
    const target = findMergeTargetInDirection(state, from, direction);
    if (target) {
      targets.push(target);
    }
  }
  return targets;
}

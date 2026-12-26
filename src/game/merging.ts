import { NEIGHBOR_ORDER, findDieAt, isSamePos, keyOf } from './grid';
import { isLabMode, isPuzzleMode } from './modes';
import type { GameState, PlayerDie, Pos } from './types';

export interface MergePair {
  source: PlayerDie;
  target: PlayerDie;
}

/** Merging two equal-level dice raises the level by 1, up to maxLevel (default uncapped). */
export function getMergedLevel(level: number, maxLevel = Number.POSITIVE_INFINITY): number {
  return Math.min(level + 1, maxLevel);
}

/** Equal levels merge normally; a Wild Merge charge on either die allows any unequal pair. */
export function canMergePair(source: PlayerDie, target: PlayerDie): boolean {
  if (source.special !== undefined || target.special !== undefined) {
    return false;
  }
  return (
    source.level === target.level ||
    source.buffs.wildMergeCharges > 0 ||
    target.buffs.wildMergeCharges > 0
  );
}

/** The higher of the two levels increases by 1, respecting the mode's level cap. */
export function getMergeResultLevel(
  source: PlayerDie,
  target: PlayerDie,
  maxLevel = Number.POSITIVE_INFINITY,
): number {
  return getMergedLevel(Math.max(source.level, target.level), maxLevel);
}

function isAligned(a: Pos, b: Pos): boolean {
  return a.c === b.c || a.r === b.r;
}

/** Returns the pair when a swipe-merge is legal, otherwise null. */
export function findMergePair(state: GameState, from: Pos, to: Pos): MergePair | null {
  if (state.phase !== 'playing') {
    return null;
  }
  if (isSamePos(from, to) || !isAligned(from, to)) {
    return null;
  }
  const source = findDieAt(state.dice, from);
  const target = findDieAt(state.dice, to);
  if (!source || !target || source.id === target.id || !canMergePair(source, target)) {
    return null;
  }
  return { source, target };
}

/** Every legal merge target in the cardinal direction, nearest first. */
export function findMergeTargetsInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos[] {
  if (state.phase !== 'playing') {
    return [];
  }
  const dc = Math.sign(direction.c);
  const dr = Math.sign(direction.r);
  if (Math.abs(dc) + Math.abs(dr) !== 1) {
    return [];
  }
  const source = findDieAt(state.dice, from);
  if (!source) {
    return [];
  }

  const targets: Pos[] = [];
  let c = from.c + dc;
  let r = from.r + dr;
  while (c >= 0 && c < state.grid.cols && r >= 0 && r < state.grid.rows) {
    const other = findDieAt(state.dice, { c, r });
    if (other && other.id !== source.id && canMergePair(source, other)) {
      targets.push({ c, r });
    }
    c += dc;
    r += dr;
  }
  return targets;
}

/** Nearest equal-level die in a cardinal direction, scanned along the full row/column. */
export function findMergeTargetInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos | null {
  return findMergeTargetsInDirection(state, from, direction)[0] ?? null;
}

/** All legal merge targets in each cardinal direction, including farther equal dice. */
export function getValidMergeTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing') {
    return [];
  }
  if (!findDieAt(state.dice, from)) {
    return [];
  }
  const targets: Pos[] = [];
  if (isPuzzleMode(state) || isLabMode(state)) {
    for (const direction of NEIGHBOR_ORDER) {
      const target = findMergeTargetInDirection(state, from, direction);
      if (target) {
        targets.push(target);
      }
    }
    return targets;
  }
  const seen = new Set<string>();
  for (const direction of NEIGHBOR_ORDER) {
    for (const target of findMergeTargetsInDirection(state, from, direction)) {
      const key = keyOf(target);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      targets.push(target);
    }
  }
  return targets;
}

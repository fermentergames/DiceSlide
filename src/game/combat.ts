import { findDieAt, findEnemyAt, getNeighbors, isAdjacent, isInBounds, isSamePos } from './grid';
import type { GameState, Pos } from './types';

export interface AttackPair {
  dieId: number;
  diePos: Pos;
  enemyId: number;
  enemyPos: Pos;
}

/** Legal when a player die swipes one orthogonal step into an enemy's cell. */
export function findAttackPair(state: GameState, from: Pos, to: Pos): AttackPair | null {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return null;
  }
  if (isSamePos(from, to) || !isAdjacent(from, to)) {
    return null;
  }
  if (!isInBounds(state.grid, to)) {
    return null;
  }
  const die = findDieAt(state.dice, from);
  const enemy = findEnemyAt(state.enemies, to);
  if (!die || !enemy) {
    return null;
  }
  return {
    dieId: die.id,
    diePos: { ...die.pos },
    enemyId: enemy.id,
    enemyPos: { ...enemy.pos },
  };
}

/** Adjacent enemy cells a die at `from` can attack. */
export function getValidAttackTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return [];
  }
  if (!findDieAt(state.dice, from)) {
    return [];
  }
  return getNeighbors(state.grid, from).filter((to) => findAttackPair(state, from, to) !== null);
}

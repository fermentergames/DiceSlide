import { describe, expect, it } from 'vitest';
import { findDieAt, findEnemyAt, getNeighbors, isAdjacent, isDeployCell } from './grid';
import { findMergePair, getValidMergeTargets } from './merging';
import { canRoll } from './supply';
import { createInitialState, dispatch } from './rules';
import type { GameAction, GameState, Pos } from './types';

function scorePlacement(state: GameState, pos: Pos, value: number): number {
  if (!isDeployCell(state.grid, state.core.pos, pos)) {
    return Number.NEGATIVE_INFINITY;
  }
  if (findDieAt(state.dice, pos) || findEnemyAt(state.enemies, pos)) {
    return Number.NEGATIVE_INFINITY;
  }
  let score = 0;
  const equalNeighbors = getNeighbors(state.grid, pos).filter(
    (neighbor) => findDieAt(state.dice, neighbor)?.value === value,
  ).length;
  score += equalNeighbors * 100;
  if (isAdjacent(pos, state.core.pos)) {
    score += 1000;
  }
  // Prefer the front deploy row, near the Core column.
  if (pos.r === state.grid.rows - 2) {
    score += 20;
  }
  score += 4 - Math.abs(pos.c - state.core.pos.c);
  return score;
}

function choosePlacement(state: GameState, value: number): Pos | null {
  let best: Pos | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  const cols = state.grid.cols;
  const rows = state.grid.rows;
  for (let r = rows - 2; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const pos = { c, r };
      const score = scorePlacement(state, pos, value);
      if (score > bestScore) {
        bestScore = score;
        best = pos;
      }
    }
  }
  return best;
}

function chooseSafeMerge(state: GameState): GameAction | null {
  let bestMerge: GameAction | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const die of state.dice) {
    const sourceGuard = isAdjacent(die.pos, state.core.pos);
    for (const to of getValidMergeTargets(state, die.pos)) {
      const pair = findMergePair(state, die.pos, to);
      if (!pair) {
        continue;
      }
      const targetGuard = isAdjacent(to, state.core.pos);
      if (sourceGuard && !targetGuard) {
        continue;
      }
      const score = pair.target.value * 2 + (targetGuard ? 200 : 0) - Math.abs(to.c - state.core.pos.c);
      if (score > bestScore) {
        bestScore = score;
        bestMerge = { type: 'swipeMerge', from: die.pos, to };
      }
    }
  }
  return bestMerge;
}

function hasGuardHole(state: GameState): boolean {
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (
        isDeployCell(state.grid, state.core.pos, pos) &&
        isAdjacent(pos, state.core.pos) &&
        !findDieAt(state.dice, pos)
      ) {
        return true;
      }
    }
  }
  return false;
}

function chooseAction(state: GameState): GameAction {
  if (state.pendingRoll) {
    const pos = choosePlacement(state, state.pendingRoll.value);
    if (!pos) {
      throw new Error('No placement cell found for pending roll');
    }
    return { type: 'placeRolledDie', pos };
  }

  const safeMerge = chooseSafeMerge(state);
  const roll = canRoll(state) ? ({ type: 'rollDie' } as const) : null;

  if (hasGuardHole(state)) {
    if (roll) {
      return roll;
    }
    if (safeMerge) {
      return safeMerge;
    }
    return { type: 'wait' };
  }

  if (safeMerge) {
    return safeMerge;
  }
  if (roll) {
    return roll;
  }
  return { type: 'wait' };
}

function runBot(seed: number): { won: boolean; actions: number; wave: number } {
  let state = createInitialState(seed);
  let actions = 0;
  const maxSteps = 600;
  for (let step = 0; step < maxSteps && state.phase === 'playing'; step += 1) {
    const action = chooseAction(state);
    const result = dispatch(state, action);
    if (!result.changed) {
      throw new Error(`Bot action was rejected: ${JSON.stringify(action)}`);
    }
    state = result.state;
    actions += 1;
  }
  return { won: state.phase === 'victory', actions, wave: state.waveIndex };
}

describe('baseline balance (scripted bot)', () => {
  it('can clear all three waves on the baseline seed', () => {
    const result = runBot(1);
    expect(result.won).toBe(true);
    expect(result.actions).toBeGreaterThan(0);
  });

  it('is winnable across a broad set of seeds', () => {
    let wins = 0;
    const seeds = 80;
    for (let seed = 1; seed <= seeds; seed += 1) {
      if (runBot(seed).won) {
        wins += 1;
      }
    }
    expect(wins / seeds).toBeGreaterThanOrEqual(0.5);
  });
});

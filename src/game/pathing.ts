import { BALANCE, ENEMY_STATS } from './balance';
import { canEnemyBeatDie, findLineTarget } from './combat';
import {
  addPos,
  findDieAt,
  findEnemyAt,
  getCrossCells,
  getNeighbors,
  getTridentCells,
  isBombHazardAt,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
  isWallAt,
  keyOf,
  manhattan,
  NEIGHBOR_ORDER,
} from './grid';
import type { Enemy, EnemyIntentPlan, GameState, PlayerDie, Pos } from './types';

export type DistanceField = Map<string, number>;

type StepMode = 'orthogonal' | 'diagonal';

const DIAGONAL_OFFSETS: readonly Pos[] = [
  { c: -1, r: -1 },
  { c: 1, r: -1 },
  { c: -1, r: 1 },
  { c: 1, r: 1 },
];

function parseKey(key: string): Pos {
  const parts = key.split(',');
  return { c: Number(parts[0]), r: Number(parts[1]) };
}

function stepCost(state: GameState, pos: Pos): number {
  return findDieAt(state.dice, pos) ? BALANCE.diceStepCost : 1;
}

function blockedForStep(state: GameState, pos: Pos): boolean {
  return isTerrainBlocked(state.terrain, pos) || isBombHazardAt(state, pos);
}

/** Diagonal steps can pass adjacent units, but still cannot cut across terrain corners. */
function canStepDiagonal(state: GameState, from: Pos, to: Pos): boolean {
  if (blockedForStep(state, to)) {
    return false;
  }
  const cornerA = { c: to.c, r: from.r };
  const cornerB = { c: from.c, r: to.r };
  return !isTerrainBlocked(state.terrain, cornerA) && !isTerrainBlocked(state.terrain, cornerB);
}

function stepNeighbors(state: GameState, pos: Pos, mode: StepMode): Pos[] {
  if (mode === 'orthogonal') {
    return getNeighbors(state.grid, pos);
  }
  const result: Pos[] = [];
  for (const delta of DIAGONAL_OFFSETS) {
    const next = addPos(pos, delta);
    if (isInBounds(state.grid, next)) {
      result.push(next);
    }
  }
  return result;
}

function buildDistanceField(
  state: GameState,
  goals: readonly Pos[],
  mode: StepMode = 'orthogonal',
): DistanceField {
  const dist: DistanceField = new Map();
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      dist.set(keyOf({ c, r }), Number.POSITIVE_INFINITY);
    }
  }
  for (const goal of goals) {
    dist.set(keyOf(goal), 0);
  }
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

    for (const u of stepNeighbors(state, v, mode)) {
      const uKey = keyOf(u);
      if (visited.has(uKey) || blockedForStep(state, u)) {
        continue;
      }
      if (mode === 'diagonal' && !canStepDiagonal(state, u, v)) {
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

/** Shortest weighted distance from every cell to the Core. Dice cells cost extra. */
export function computeDistanceField(
  state: GameState,
  mode: StepMode = 'orthogonal',
): DistanceField {
  return buildDistanceField(state, [state.core.pos], mode);
}

export function distanceToCore(state: GameState, pos: Pos, field?: DistanceField): number {
  const resolved = field ?? computeDistanceField(state);
  return resolved.get(keyOf(pos)) ?? Number.POSITIVE_INFINITY;
}

function nextStepToward(
  state: GameState,
  from: Pos,
  field: DistanceField,
  preferredTargets: readonly Pos[],
  mode: StepMode = 'orthogonal',
): Pos | null {
  let best: Pos | null = null;
  let bestTotal = Number.POSITIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;
  const deltas = mode === 'diagonal' ? DIAGONAL_OFFSETS : NEIGHBOR_ORDER;

  for (const delta of deltas) {
    const neighbor = addPos(from, delta);
    if (!isInBounds(state.grid, neighbor) || blockedForStep(state, neighbor)) {
      continue;
    }
    if (mode === 'diagonal' && !canStepDiagonal(state, from, neighbor)) {
      continue;
    }
    const total = stepCost(state, neighbor) + (field.get(keyOf(neighbor)) ?? Number.POSITIVE_INFINITY);
    if (!Number.isFinite(total)) {
      continue;
    }
    const distance = Math.min(...preferredTargets.map((target) => manhattan(neighbor, target)));
    if (best === null || total < bestTotal || (total === bestTotal && distance < bestDistance)) {
      best = neighbor;
      bestTotal = total;
      bestDistance = distance;
    }
  }

  return best;
}

/**
 * Picks the next orthogonal step toward the Core.
 * Ties break by Manhattan distance to the Core, then fixed neighbor order.
 */
export function nextStep(state: GameState, from: Pos, field?: DistanceField): Pos | null {
  if (isSamePos(from, state.core.pos)) {
    return null;
  }
  return nextStepToward(state, from, field ?? computeDistanceField(state), [state.core.pos]);
}

/**
 * Picks an enemy's next step. Hunter types first pursue the nearest player die
 * they would strictly beat; otherwise (or for non-hunters) they head for the Core.
 */
export function chooseEnemyStep(state: GameState, enemy: Enemy, from: Pos = enemy.pos): Pos | null {
  const stats = ENEMY_STATS[enemy.kind];
  const mode: StepMode = stats.diagonalMovement ? 'diagonal' : 'orthogonal';
  if (stats.huntsDice) {
    const prey = state.dice.filter((die) => canEnemyBeatDie(state, enemy, die));
    if (prey.length > 0) {
      const goals = prey.map((die) => die.pos);
      const field = buildDistanceField(state, goals, mode);
      const step = nextStepToward(state, from, field, goals, mode);
      if (step) {
        return step;
      }
    }
  }
  if (isSamePos(from, state.core.pos)) {
    return null;
  }
  return nextStepToward(state, from, computeDistanceField(state, mode), [state.core.pos], mode);
}

function chooseDiagonalPrey(state: GameState, enemy: Enemy): Pos | null {
  let best: PlayerDie | null = null;
  for (const offset of DIAGONAL_OFFSETS) {
    const pos = addPos(enemy.pos, offset);
    if (!isInBounds(state.grid, pos)) {
      continue;
    }
    const die = findDieAt(state.dice, pos);
    if (!die || !canEnemyBeatDie(state, enemy, die)) {
      continue;
    }
    if (best === null || die.hp < best.hp || (die.hp === best.hp && die.id < best.id)) {
      best = die;
    }
  }
  return best ? { ...best.pos } : null;
}

/** Picks the most valuable cardinal lane for a ranged attack or projectile launch. */
function chooseRangedDirection(state: GameState, enemy: Enemy): Pos | null {
  let bestDir: Pos | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const dir of NEIGHBOR_ORDER) {
    const target = findLineTarget(state, enemy.pos, dir);
    if (!target) {
      continue;
    }
    const distance = manhattan(enemy.pos, target.pos);
    const score = (target.target === 'core' ? 2000 : 100) - distance;
    if (score > bestScore) {
      bestScore = score;
      bestDir = dir;
    }
  }
  return bestDir;
}

function chooseTridentDirection(state: GameState, enemy: Enemy): Pos | null {
  let bestDir: Pos | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const dir of NEIGHBOR_ORDER) {
    const cells = getTridentCells(enemy.pos, dir).filter(
      (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
    );
    let hasTarget = false;
    let score = 0;
    for (const cell of cells) {
      if (isSamePos(cell, state.core.pos)) {
        hasTarget = true;
        score += 2000;
        continue;
      }
      const die = findDieAt(state.dice, cell);
      if (die) {
        hasTarget = true;
        score += 100 - die.hp;
      }
    }
    if (hasTarget && score > bestScore) {
      bestScore = score;
      bestDir = dir;
    }
  }
  return bestDir;
}

function hasCrossTarget(state: GameState, enemy: Enemy): boolean {
  for (const cell of getCrossCells(enemy.pos)) {
    if (!isInBounds(state.grid, cell) || isWallAt(state.terrain, cell)) {
      continue;
    }
    if (isSamePos(cell, state.core.pos) || findDieAt(state.dice, cell)) {
      return true;
    }
  }
  return false;
}

function isRhinoBlockedStep(state: GameState, pos: Pos, dir: Pos): boolean {
  const next = addPos(pos, dir);
  return !isInBounds(state.grid, next) || isTerrainBlocked(state.terrain, next) || isBombHazardAt(state, next);
}

/** Picks a deterministic initial cardinal heading, preferring progress toward the Core. */
export function chooseInitialRhinoHeading(state: GameState, pos: Pos): Pos {
  const core = state.core.pos;
  const currentDistance = manhattan(pos, core);
  let best: Pos = NEIGHBOR_ORDER[0] ?? { c: 0, r: 1 };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const dir of NEIGHBOR_ORDER) {
    if (isRhinoBlockedStep(state, pos, dir)) {
      continue;
    }
    const next = addPos(pos, dir);
    const score = manhattan(next, core) < currentDistance ? 100 : 0;
    if (score > bestScore) {
      bestScore = score;
      best = dir;
    }
  }
  return { ...best };
}

/** Rotates a Rhino's heading deterministically to an open cardinal direction. */
export function chooseNextRhinoHeading(state: GameState, pos: Pos, previous: Pos): Pos {
  const rotations: Pos[] = [
    { c: -previous.r, r: previous.c },
    { c: previous.r, r: -previous.c },
    { c: -previous.c, r: -previous.r },
  ];
  for (const dir of rotations) {
    if ((dir.c !== 0 || dir.r !== 0) && !isRhinoBlockedStep(state, pos, dir)) {
      return { ...dir };
    }
  }
  return { ...previous };
}

function planRhinoIntent(state: GameState, enemy: Enemy): EnemyIntentPlan | null {
  if ((enemy.restTurns ?? 0) > 0) {
    return null;
  }
  const heading = enemy.heading ?? chooseInitialRhinoHeading(state, enemy.pos);
  const next = addPos(enemy.pos, heading);
  if (isRhinoBlockedStep(state, enemy.pos, heading)) {
    return null;
  }
  return { kind: 'move', path: [next] };
}

function planEnemyMove(state: GameState, enemy: Enemy, maxSteps: number): EnemyIntentPlan | null {
  const path: Pos[] = [];
  let cursor = enemy.pos;
  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
    if (isSamePos(cursor, state.core.pos)) {
      break;
    }
    const step = chooseEnemyStep(state, enemy, cursor);
    if (!step) {
      break;
    }
    path.push(step);
    if (isSamePos(step, state.core.pos) || findDieAt(state.dice, step) || findEnemyAt(state.enemies, step)) {
      break;
    }
    cursor = step;
  }
  return path.length > 0 ? { kind: 'move', path } : null;
}

/** Locks an enemy's next action. Plans are recomputed only when spawned or after acting. */
export function planEnemyIntent(state: GameState, enemy: Enemy): EnemyIntentPlan | null {
  const stats = ENEMY_STATS[enemy.kind];
  switch (stats.behavior) {
    case 'striker': {
      const target = chooseDiagonalPrey(state, enemy);
      if (target) {
        return { kind: 'diagonal', target };
      }
      break;
    }
    case 'gunner': {
      const dir = chooseRangedDirection(state, enemy);
      if (dir) {
        return { kind: 'shoot', dir };
      }
      break;
    }
    case 'launcher': {
      const dir = chooseRangedDirection(state, enemy);
      if (dir) {
        return { kind: 'launch', dir };
      }
      break;
    }
    case 'flamer': {
      const dir = chooseRangedDirection(state, enemy);
      if (dir) {
        return { kind: 'flame', dir };
      }
      break;
    }
    case 'trident': {
      const dir = chooseTridentDirection(state, enemy);
      if (dir) {
        return { kind: 'trident', dir };
      }
      break;
    }
    case 'cross': {
      if (hasCrossTarget(state, enemy)) {
        return { kind: 'cross' };
      }
      break;
    }
    case 'rhino':
      return planRhinoIntent(state, enemy);
    default:
      break;
  }
  return planEnemyMove(state, enemy, stats.moveSteps);
}

import { BALANCE, ENEMY_STATS } from './balance';
import { canEnemyBeatDie, findLineTarget } from './combat';
import {
  addPos,
  findDieAt,
  findEnemyAt,
  getNeighbors,
  isInBounds,
  isSamePos,
  keyOf,
  manhattan,
  NEIGHBOR_ORDER,
} from './grid';
import type { Enemy, EnemyIntentPlan, GameState, PlayerDie, Pos } from './types';

export type DistanceField = Map<string, number>;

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

function buildDistanceField(state: GameState, goals: readonly Pos[]): DistanceField {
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

/** Shortest weighted distance from every cell to the Core. Dice cells cost extra. */
export function computeDistanceField(state: GameState): DistanceField {
  return buildDistanceField(state, [state.core.pos]);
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
): Pos | null {
  let best: Pos | null = null;
  let bestTotal = Number.POSITIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const delta of NEIGHBOR_ORDER) {
    const neighbor = addPos(from, delta);
    if (!isInBounds(state.grid, neighbor)) {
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
  if (ENEMY_STATS[enemy.kind].huntsDice) {
    const prey = state.dice.filter((die) => canEnemyBeatDie(enemy, die));
    if (prey.length > 0) {
      const goals = prey.map((die) => die.pos);
      const field = buildDistanceField(state, goals);
      const step = nextStepToward(state, from, field, goals);
      if (step) {
        return step;
      }
    }
  }
  return nextStep(state, from);
}

function chooseDiagonalPrey(state: GameState, enemy: Enemy): Pos | null {
  let best: PlayerDie | null = null;
  for (const offset of DIAGONAL_OFFSETS) {
    const pos = addPos(enemy.pos, offset);
    if (!isInBounds(state.grid, pos)) {
      continue;
    }
    const die = findDieAt(state.dice, pos);
    if (!die || !canEnemyBeatDie(enemy, die)) {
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
    default:
      break;
  }
  return planEnemyMove(state, enemy, stats.moveSteps);
}

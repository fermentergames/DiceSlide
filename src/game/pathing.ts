import { BALANCE, ENEMY_STATS, NEARBY_DICE_AGGRO_ENEMY_KINDS } from './balance';
import { canEnemyBeatDie, findLineTarget, isEnemyStunned } from './combat';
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
import { isPuzzleMode } from './modes';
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
  avoidEnemies = false,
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
    if (avoidEnemies && findEnemyAt(state.enemies, neighbor)) {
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

/** Legal diagonal step closest to the preferred targets when no full path exists. */
function bestEffortDiagonalStep(
  state: GameState,
  from: Pos,
  goals: readonly Pos[],
  avoidEnemies = false,
): Pos | null {
  let best: Pos | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const delta of DIAGONAL_OFFSETS) {
    const neighbor = addPos(from, delta);
    if (
      !isInBounds(state.grid, neighbor) ||
      blockedForStep(state, neighbor) ||
      !canStepDiagonal(state, from, neighbor) ||
      (avoidEnemies && findEnemyAt(state.enemies, neighbor))
    ) {
      continue;
    }
    const distance = Math.min(...goals.map((goal) => manhattan(neighbor, goal)));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = neighbor;
    }
  }
  return best;
}

interface NearbyDie {
  die: PlayerDie;
  steps: number;
}

interface NearbyTargets {
  dice: NearbyDie[];
  coreSteps: number;
}

/** Finds reachable dice and the Core within `maxSteps` moves, stopping paths at dice, the Core, and enemies. */
function findNearbyTargets(
  state: GameState,
  enemy: Enemy,
  from: Pos,
  maxSteps: number,
): NearbyTargets {
  const mode: StepMode = ENEMY_STATS[enemy.kind].diagonalMovement ? 'diagonal' : 'orthogonal';
  const results: NearbyDie[] = [];
  let coreSteps = Number.POSITIVE_INFINITY;
  const visited = new Set<string>([keyOf(from)]);
  let frontier: Pos[] = [{ ...from }];

  for (let steps = 1; steps <= maxSteps && frontier.length > 0; steps += 1) {
    const nextFrontier: Pos[] = [];
    for (const current of frontier) {
      for (const neighbor of stepNeighbors(state, current, mode)) {
        if (blockedForStep(state, neighbor)) {
          continue;
        }
        if (mode === 'diagonal' && !canStepDiagonal(state, current, neighbor)) {
          continue;
        }
        const neighborKey = keyOf(neighbor);
        if (visited.has(neighborKey)) {
          continue;
        }
        visited.add(neighborKey);
        const die = findDieAt(state.dice, neighbor);
        if (die) {
          results.push({ die, steps });
          continue;
        }
        if (isSamePos(neighbor, state.core.pos)) {
          coreSteps = Math.min(coreSteps, steps);
          continue;
        }
        if (findEnemyAt(state.enemies, neighbor)) {
          continue;
        }
        nextFrontier.push(neighbor);
      }
    }
    frontier = nextFrontier;
  }

  return {
    dice: results.sort(
      (a, b) => a.steps - b.steps || a.die.hp - b.die.hp || a.die.id - b.die.id,
    ),
    coreSteps,
  };
}

function stepTowardGoals(
  state: GameState,
  from: Pos,
  goals: readonly Pos[],
  mode: StepMode,
  avoidEnemies: boolean,
): Pos | null {
  const field = buildDistanceField(state, goals, mode);
  const step = nextStepToward(state, from, field, goals, mode, avoidEnemies);
  if (step) {
    return step;
  }
  return mode === 'diagonal' ? bestEffortDiagonalStep(state, from, goals, avoidEnemies) : null;
}

/**
 * Picks an enemy's next step. Walker types first pursue any die within nearby
 * aggro range that is strictly closer than the Core (even unfavorable matchups);
 * a same-distance or closer Core wins. Hunters then pursue the nearest player
 * die they would strictly beat; otherwise (or for other types) they head for
 * the Core.
 */
export function chooseEnemyStep(
  state: GameState,
  enemy: Enemy,
  from: Pos = enemy.pos,
  avoidEnemies = false,
): Pos | null {
  const stats = ENEMY_STATS[enemy.kind];
  const mode: StepMode = stats.diagonalMovement ? 'diagonal' : 'orthogonal';
  let deferToCore = false;
  // Puzzle mode keeps its legacy walker targeting until its deferred pass.
  if (!isPuzzleMode(state) && NEARBY_DICE_AGGRO_ENEMY_KINDS.includes(enemy.kind)) {
    const nearby = findNearbyTargets(state, enemy, from, BALANCE.nearbyDiceAggroSteps);
    if (nearby.dice.length > 0) {
      const closerDice = nearby.dice.filter((entry) => entry.steps < nearby.coreSteps);
      if (closerDice.length > 0) {
        const goals = closerDice.map((entry) => entry.die.pos);
        const step = stepTowardGoals(state, from, goals, mode, avoidEnemies);
        if (step) {
          return step;
        }
      } else if (Number.isFinite(nearby.coreSteps)) {
        deferToCore = true;
      }
    }
  }
  if (!deferToCore && stats.huntsDice) {
    const prey = state.dice.filter((die) => canEnemyBeatDie(state, enemy, die));
    if (prey.length > 0) {
      const goals = prey.map((die) => die.pos);
      const step = stepTowardGoals(state, from, goals, mode, avoidEnemies);
      if (step) {
        return step;
      }
    }
  }
  if (isSamePos(from, state.core.pos)) {
    return null;
  }
  const goals = [state.core.pos];
  const step = nextStepToward(
    state,
    from,
    computeDistanceField(state, mode),
    goals,
    mode,
    avoidEnemies,
  );
  if (step) {
    return step;
  }
  return mode === 'diagonal'
    ? bestEffortDiagonalStep(state, from, goals, avoidEnemies)
    : null;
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

function buildUniformDistanceField(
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
    const current = parseKey(currentKey);
    for (const neighbor of stepNeighbors(state, current, mode)) {
      const neighborKey = keyOf(neighbor);
      if (visited.has(neighborKey) || blockedForStep(state, neighbor)) {
        continue;
      }
      if (mode === 'diagonal' && !canStepDiagonal(state, current, neighbor)) {
        continue;
      }
      const candidate = currentDist + 1;
      if (candidate < (dist.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        dist.set(neighborKey, candidate);
      }
    }
  }
  return dist;
}

function chooseRhinoTarget(
  state: GameState,
  pos: Pos,
): { goals: Pos[]; field: DistanceField } {
  const coreGoals = [state.core.pos];
  const coreField = buildUniformDistanceField(state, coreGoals);
  let goals: readonly Pos[] = coreGoals;
  let field = coreField;
  let bestDistance = coreField.get(keyOf(pos)) ?? Number.POSITIVE_INFINITY;
  if (state.dice.length > 0) {
    const dieGoals = state.dice.map((die) => die.pos);
    const dieField = buildUniformDistanceField(state, dieGoals);
    const dieDistance = dieField.get(keyOf(pos)) ?? Number.POSITIVE_INFINITY;
    if (dieDistance <= bestDistance && Number.isFinite(dieDistance)) {
      goals = dieGoals;
      field = dieField;
      bestDistance = dieDistance;
    }
  }
  return { goals: goals.map((goal) => ({ ...goal })), field };
}

/**
 * Picks a deterministic cardinal heading toward the nearest die or Core.
 * Hard blockers and immediate ally collisions are avoided when possible.
 */
export function chooseRhinoHeading(state: GameState, pos: Pos): Pos {
  const { goals, field } = chooseRhinoTarget(state, pos);
  const hardBlocked = (dir: Pos): boolean => {
    const next = addPos(pos, dir);
    return (
      !isInBounds(state.grid, next) ||
      isTerrainBlocked(state.terrain, next) ||
      isBombHazardAt(state, next)
    );
  };
  const occupiedByEnemy = (dir: Pos): boolean =>
    findEnemyAt(state.enemies, addPos(pos, dir)) !== undefined;
  const usable = NEIGHBOR_ORDER.filter((dir) => !hardBlocked(dir) && !occupiedByEnemy(dir));
  const open = NEIGHBOR_ORDER.filter((dir) => !hardBlocked(dir));
  const candidates = usable.length > 0 ? usable : open.length > 0 ? open : [...NEIGHBOR_ORDER];
  const scoreOf = (dir: Pos): number => {
    const next = addPos(pos, dir);
    const pathScore = field.get(keyOf(next));
    if (pathScore !== undefined && Number.isFinite(pathScore)) {
      return pathScore;
    }
    return goals.length > 0
      ? Math.min(...goals.map((goal) => manhattan(next, goal)))
      : Number.POSITIVE_INFINITY;
  };
  let best = candidates[0] ?? NEIGHBOR_ORDER[0] ?? { c: 0, r: 1 };
  let bestScore = Number.POSITIVE_INFINITY;
  for (const dir of candidates) {
    const score = scoreOf(dir);
    if (score < bestScore) {
      bestScore = score;
      best = dir;
    }
  }
  return { ...best };
}

/** Picks a deterministic initial cardinal heading toward the nearest die or Core. */
export function chooseInitialRhinoHeading(state: GameState, pos: Pos): Pos {
  return chooseRhinoHeading(state, pos);
}

function planRhinoIntent(state: GameState, enemy: Enemy): EnemyIntentPlan | null {
  const heading = enemy.heading ?? chooseInitialRhinoHeading(state, enemy.pos);
  const next = addPos(enemy.pos, heading);
  if (isRhinoBlockedStep(state, enemy.pos, heading)) {
    return null;
  }
  return { kind: 'move', path: [next] };
}

function planEnemyMove(
  state: GameState,
  enemy: Enemy,
  maxSteps: number,
  avoidEnemies = false,
): EnemyIntentPlan | null {
  const stats = ENEMY_STATS[enemy.kind];
  const mode: StepMode = stats.diagonalMovement ? 'diagonal' : 'orthogonal';
  const path: Pos[] = [];
  let cursor = enemy.pos;
  let direction: Pos | null = null;
  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
    if (isSamePos(cursor, state.core.pos)) {
      break;
    }
    let step: Pos | null;
    if (direction) {
      step = addPos(cursor, direction);
      if (
        !isInBounds(state.grid, step) ||
        blockedForStep(state, step) ||
        (mode === 'diagonal' && !canStepDiagonal(state, cursor, step)) ||
        (avoidEnemies && findEnemyAt(state.enemies, step) !== undefined)
      ) {
        break;
      }
    } else {
      step = chooseEnemyStep(state, enemy, cursor, avoidEnemies);
      if (!step) {
        break;
      }
      direction = { c: step.c - cursor.c, r: step.r - cursor.r };
    }
    path.push(step);
    if (isSamePos(step, state.core.pos) || findDieAt(state.dice, step) || findEnemyAt(state.enemies, step)) {
      break;
    }
    cursor = step;
  }
  return path.length > 0 ? { kind: 'move', path } : null;
}

function canShootFrom(state: GameState, pos: Pos, target: Pos, targetKind: 'die' | 'core'): boolean {
  const dc = target.c - pos.c;
  const dr = target.r - pos.r;
  if (dc !== 0 && dr !== 0) {
    return false;
  }
  if (dc === 0 && dr === 0) {
    return false;
  }
  const hit = findLineTarget(state, pos, { c: Math.sign(dc), r: Math.sign(dr) });
  if (!hit) {
    return false;
  }
  return targetKind === 'core'
    ? hit.target === 'core' && isSamePos(hit.pos, state.core.pos)
    : hit.target === 'die' && isSamePos(hit.pos, target);
}

function firingPositions(state: GameState, target: Pos, targetKind: 'die' | 'core'): Pos[] {
  const positions: Pos[] = [];
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (isSamePos(pos, target)) {
        continue;
      }
      if (isTerrainBlocked(state.terrain, pos) || isBombHazardAt(state, pos)) {
        continue;
      }
      if (findEnemyAt(state.enemies, pos) || findDieAt(state.dice, pos)) {
        continue;
      }
      if (canShootFrom(state, pos, target, targetKind)) {
        positions.push(pos);
      }
    }
  }
  return positions;
}

function nearestFiringPlan(
  state: GameState,
  enemy: Enemy,
  goals: readonly Pos[],
  avoidEnemies: boolean,
  moveSteps: number,
): EnemyIntentPlan | null {
  if (goals.length === 0) {
    return null;
  }
  const field = buildDistanceField(state, goals, 'orthogonal');
  if (!Number.isFinite(field.get(keyOf(enemy.pos)) ?? Number.POSITIVE_INFINITY)) {
    return null;
  }
  const path: Pos[] = [];
  let cursor = enemy.pos;
  for (let stepIndex = 0; stepIndex < moveSteps; stepIndex += 1) {
    const step = nextStepToward(state, cursor, field, goals, 'orthogonal', avoidEnemies);
    if (!step || isSamePos(step, cursor)) {
      break;
    }
    path.push(step);
    cursor = step;
    if (goals.some((goal) => isSamePos(goal, cursor))) {
      break;
    }
  }
  return path.length > 0 ? { kind: 'move', path } : null;
}

/** Gunner repositioning: line up on the nearest die, else the Core. */
function planGunnerReposition(
  state: GameState,
  enemy: Enemy,
  avoidEnemies: boolean,
): EnemyIntentPlan | null {
  const stats = ENEMY_STATS[enemy.kind];
  let bestDie: PlayerDie | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const die of state.dice) {
    const goals = firingPositions(state, die.pos, 'die');
    if (goals.length === 0) {
      continue;
    }
    const field = buildDistanceField(state, goals, 'orthogonal');
    const distance = field.get(keyOf(enemy.pos)) ?? Number.POSITIVE_INFINITY;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestDie = die;
    }
  }
  if (bestDie) {
    const goals = firingPositions(state, bestDie.pos, 'die');
    const plan = nearestFiringPlan(state, enemy, goals, avoidEnemies, stats.moveSteps);
    if (plan) {
      return plan;
    }
  }
  const coreGoals = firingPositions(state, state.core.pos, 'core');
  const corePlan = nearestFiringPlan(state, enemy, coreGoals, avoidEnemies, stats.moveSteps);
  if (corePlan) {
    return corePlan;
  }
  return null;
}

/** Locks an enemy's next action. Plans are recomputed only when spawned or after acting. */
export function planEnemyIntent(
  state: GameState,
  enemy: Enemy,
  options: { avoidEnemies?: boolean } = {},
): EnemyIntentPlan | null {
  if (isEnemyStunned(enemy)) {
    return null;
  }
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
      const reposition = planGunnerReposition(state, enemy, options.avoidEnemies === true);
      if (reposition) {
        return reposition;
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
  return planEnemyMove(state, enemy, stats.moveSteps, options.avoidEnemies === true);
}

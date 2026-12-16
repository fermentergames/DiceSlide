import { BALANCE, ENEMY_STATS, GRID_PRESETS } from './balance';
import { getValidAttackTargets } from './combat';
import { getCorePos, isSamePos } from './grid';
import { getValidMergeTargets } from './merging';
import { getValidMoveTargets } from './movement';
import { planEnemyIntent } from './pathing';
import { nextRandom } from './rng';
import { dispatch, eventsDamagePlayer } from './rules';
import { getEmptyDeployCells, getReadyRackIndices } from './supply';
import type {
  Enemy,
  EnemyKind,
  GameAction,
  GameState,
  GridSize,
  PlayerDie,
  Pos,
  PuzzleDef,
} from './types';

function makeRng(seed: number): () => number {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
}

function int(rng: () => number, maxExclusive: number): number {
  return maxExclusive <= 0 ? 0 : Math.floor(rng() * maxExclusive);
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[int(rng, items.length)] as T;
}

function keyOfPos(pos: Pos): string {
  return `${pos.c},${pos.r}`;
}

function allPlayableCells(grid: GridSize, corePos: Pos): Pos[] {
  const cells: Pos[] = [];
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      const pos = { c, r };
      if (!isSamePos(pos, corePos)) {
        cells.push(pos);
      }
    }
  }
  return cells;
}

/** Builds a fixed puzzle state with no wave progression and no rack refill. */
export function createPuzzleState(def: PuzzleDef): GameState {
  const grid = { ...GRID_PRESETS[def.grid] };
  const corePos = getCorePos(grid);
  const coreHp = def.coreHp ?? BALANCE.coreHp;
  const rack = Array.from({ length: BALANCE.rackSlots }, (_, index) => {
    const value = def.rack?.[index];
    return { die: typeof value === 'number' ? value : null, fillTurns: 0 };
  });
  let nextId = 1;
  const dice: PlayerDie[] = def.dice.map((entry) => ({
    id: nextId++,
    pos: { ...entry.pos },
    level: entry.level,
    hp: entry.hp ?? entry.level,
  }));
  const enemies: Enemy[] = def.enemies.map((entry) => {
    const stats = ENEMY_STATS[entry.kind];
    const hp = entry.hp ?? stats.hp;
    return {
      id: nextId++,
      kind: entry.kind,
      pos: { ...entry.pos },
      hp,
      maxHp: hp,
      attack: entry.attack ?? stats.attack,
      speed: stats.speed,
      countdown: entry.countdown ?? stats.speed,
      intent: null,
      elite: entry.elite === true,
    };
  });
  const state: GameState = {
    seed: 0,
    rngState: 0,
    nextId,
    grid,
    core: { pos: corePos, hp: coreHp, maxHp: coreHp },
    dice,
    enemies,
    projectiles: [],
    hazards: [],
    rack,
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    debugMode: false,
    cantLose: false,
    labMode: false,
    puzzleId: def.id,
    puzzleTitle: def.title,
  };
  for (const enemy of enemies) {
    enemy.intent = planEnemyIntent(state, enemy);
  }
  return state;
}

export function getValidPuzzleActions(state: GameState): GameAction[] {
  const actions: GameAction[] = [];
  for (const die of state.dice) {
    for (const to of getValidAttackTargets(state, die.pos)) {
      actions.push({ type: 'attackEnemy', from: { ...die.pos }, to: { ...to } });
    }
  }
  for (const die of state.dice) {
    for (const to of getValidMergeTargets(state, die.pos)) {
      actions.push({ type: 'swipeMerge', from: { ...die.pos }, to: { ...to } });
    }
  }
  for (const die of state.dice) {
    for (const to of getValidMoveTargets(state, die.pos)) {
      actions.push({ type: 'moveDie', from: { ...die.pos }, to: { ...to } });
    }
  }
  for (const slot of getReadyRackIndices(state)) {
    for (const pos of getEmptyDeployCells(state)) {
      actions.push({ type: 'placeRackDie', slot, pos: { ...pos } });
    }
  }
  actions.push({ type: 'wait' });
  return actions;
}

export interface PuzzleSolveResult {
  actions: GameAction[];
  nodes: number;
}

/**
 * Bounded depth-first search for a zero-damage solution. Any path that damages a
 * die or the Core is pruned immediately.
 */
export function solvePuzzle(
  puzzle: PuzzleDef,
  maxDepth = 4,
  maxNodes = 12000,
): PuzzleSolveResult | null {
  const initial = createPuzzleState(puzzle);
  const visited = new Set<string>();
  let nodes = 0;

  const search = (state: GameState, depth: number): GameAction[] | null => {
    if (state.phase === 'victory') {
      return [];
    }
    if (state.phase === 'defeat' || depth <= 0 || nodes >= maxNodes) {
      return null;
    }
    const key = JSON.stringify(state);
    if (visited.has(key)) {
      return null;
    }
    visited.add(key);
    nodes += 1;
    for (const action of getValidPuzzleActions(state)) {
      const result = dispatch(state, action);
      if (!result.changed || eventsDamagePlayer(result.events)) {
        continue;
      }
      if (result.state.phase === 'defeat') {
        continue;
      }
      const rest = search(result.state, depth - 1);
      if (rest) {
        return [action, ...rest];
      }
    }
    return null;
  };

  const actions = search(initial, maxDepth);
  return actions ? { actions, nodes } : null;
}

const ENEMY_KINDS: readonly EnemyKind[] = ['grunt', 'runner', 'dasher', 'striker'];

/**
 * Deterministically generates a small candidate puzzle from a seed. Validation
 * is performed separately by solvePuzzle so generated puzzles are always proven
 * solvable without damage before being exposed.
 */
export function generatePuzzleCandidate(seed: number): PuzzleDef {
  const rng = makeRng(seed);
  const gridName = 'small' as const;
  const grid = GRID_PRESETS[gridName];
  const corePos = getCorePos(grid);
  const available = allPlayableCells(grid, corePos);
  const used = new Set<string>();
  const takeCell = (filter?: (pos: Pos) => boolean): Pos => {
    const cells = available.filter((pos) => !used.has(keyOfPos(pos)) && (filter ? filter(pos) : true));
    const chosen = cells.length > 0 ? pick(rng, cells) : available[int(rng, available.length)]!;
    used.add(keyOfPos(chosen));
    return { ...chosen };
  };

  const diceCount = rng() < 0.65 ? 2 : 1;
  const dice = [];
  for (let index = 0; index < diceCount; index += 1) {
    const pos = takeCell();
    const level = 1 + int(rng, 3);
    dice.push({ pos, level, hp: level });
  }
  if (dice.length === 2 && dice[0] && dice[1] && rng() < 0.6) {
    const sharedLevel = 2 + int(rng, 2);
    dice[0].level = sharedLevel;
    dice[0].hp = sharedLevel;
    dice[1].level = sharedLevel;
    dice[1].hp = sharedLevel;
  }

  const enemyCount = 1 + (rng() < 0.45 ? 1 : 0);
  const enemies = [];
  for (let index = 0; index < enemyCount; index += 1) {
    const kind = pick(rng, ENEMY_KINDS);
    const anchor = dice.length > 0 ? pick(rng, dice).pos : corePos;
    const pos = takeCell((cell) => {
      const distance = Math.abs(cell.c - anchor.c) + Math.abs(cell.r - anchor.r);
      return distance >= 1 && distance <= 3;
    });
    const stats = ENEMY_STATS[kind];
    enemies.push({
      kind,
      pos,
      hp: stats.hp,
      attack: stats.attack,
      countdown: 1 + int(rng, 2),
    });
  }

  const id = `p${seed}`;
  return {
    id,
    title: `Generated Puzzle ${seed}`,
    description: 'Clear every enemy without any die or the Core taking damage.',
    grid: gridName,
    dice,
    enemies,
    rack: [null, null, null],
  };
}

let cachedCatalog: PuzzleDef[] | null = null;

/** Generates and validates a small fixed catalog of zero-damage puzzles. */
export function getPuzzleCatalog(count = 3): PuzzleDef[] {
  if (cachedCatalog && cachedCatalog.length >= count) {
    return cachedCatalog;
  }
  const puzzles: PuzzleDef[] = [];
  for (let seed = 1; seed <= 400 && puzzles.length < count; seed += 1) {
    const candidate = generatePuzzleCandidate(seed);
    const solved = solvePuzzle(candidate, 4, 7000);
    if (!solved || solved.actions.length < 2) {
      continue;
    }
    puzzles.push({
      ...candidate,
      id: `p${puzzles.length + 1}`,
      title: `Puzzle ${puzzles.length + 1}`,
      description: `Clear all enemies without taking damage. Hint: ${solved.actions.length} action${
        solved.actions.length === 1 ? '' : 's'
      }.`,
    });
  }
  cachedCatalog = puzzles;
  return cachedCatalog;
}

export function getPuzzleById(id: string | null): PuzzleDef | undefined {
  if (!id) {
    return undefined;
  }
  return getPuzzleCatalog().find((puzzle) => puzzle.id === id);
}

import { BALANCE, ENEMY_STATS, GRID_PRESETS } from './balance';
import { getValidAttackTargets } from './combat';
import { findDieAt, getCorePos, keyOf, manhattan } from './grid';
import { getValidMergeTargets } from './merging';
import { getValidMoveTargets } from './movement';
import { planEnemyIntent } from './pathing';
import { nextRandom } from './rng';
import { dispatch, eventsDamageCore } from './rules';
import { getEmptyDeployCells, getReadyRackIndices } from './supply';
import { emptyDieBuffs } from './tactics';
import type {
  Enemy,
  EnemyKind,
  GameAction,
  GameEvent,
  GameState,
  GridSize,
  PlayerDie,
  Pos,
  PuzzleDef,
  PuzzleDifficulty,
  PuzzleDieDef,
  PuzzleEnemyDef,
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

export function resolvePuzzleGrid(def: PuzzleDef): GridSize {
  return typeof def.grid === 'string' ? { ...GRID_PRESETS[def.grid] } : { ...def.grid };
}

function allCells(grid: GridSize): Pos[] {
  const cells: Pos[] = [];
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      cells.push({ c, r });
    }
  }
  return cells;
}

function coversAllRowsAndColumns(grid: GridSize, cells: readonly Pos[]): boolean {
  const rows = new Set<number>();
  const cols = new Set<number>();
  for (const cell of cells) {
    rows.add(cell.r);
    cols.add(cell.c);
  }
  return rows.size === grid.rows && cols.size === grid.cols;
}

/** Builds a fixed puzzle state with no wave progression and no rack refill. */
export function createPuzzleState(def: PuzzleDef): GameState {
  const grid = resolvePuzzleGrid(def);
  const corePos = def.corePos ? { ...def.corePos } : getCorePos(grid);
  const coreHp = def.coreHp ?? 1;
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
    buffs: emptyDieBuffs(),
  }));
  const enemies: Enemy[] = def.enemies.map((entry) => {
    const stats = ENEMY_STATS[entry.kind];
    return {
      id: nextId++,
      kind: entry.kind,
      pos: { ...entry.pos },
      hp: stats.hp,
      maxHp: stats.hp,
      attack: stats.attack,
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
    core: { pos: corePos, hp: coreHp, maxHp: coreHp, deflectCharges: 0 },
    maxFieldDice: BALANCE.startingFieldDiceLimit,
    dice,
    enemies,
    projectiles: [],
    hazards: [],
    carePackages: [],
    pendingCarePackage: null,
    terrain: (def.terrain ?? []).map((tile) => ({ kind: tile.kind, pos: { ...tile.pos } })),
    deploySpots: [],
    defeatedDiceCells: [],
    rack,
    catalysts: [],
    tempCatalysts: [],
    catalystCounters: { leapfrogs: 0, merges: 0, heals: 0 },
    catalystWaveFlags: {
      airMailUsed: false,
      coreBoostUsed: false,
      cornerBastionUsed: false,
      intoTheBreachUsed: false,
    },
    pickHistory: [],
    tacticHistory: [],
    pendingTacticOffers: null,
    actionsTaken: 0,
    pendingWaveStunTurns: 0,
    waveIndex: 0,
    spawnTurnsRemaining: null,
    phase: 'playing',
    debugMode: false,
    cantLose: false,
    mode: 'puzzle',
    labMode: false,
    puzzleId: def.id,
    puzzleTitle: def.title,
    puzzleDiceLost: 0,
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

function puzzleStateKey(state: GameState): string {
  return JSON.stringify({
    grid: state.grid,
    core: { pos: state.core.pos, hp: state.core.hp, maxHp: state.core.maxHp },
    dice: state.dice.map((die) => ({
      id: die.id,
      pos: die.pos,
      level: die.level,
      hp: die.hp,
    })),
    enemies: state.enemies,
    projectiles: state.projectiles,
    hazards: state.hazards,
    terrain: state.terrain,
    rack: state.rack,
    phase: state.phase,
    actionsTaken: state.hazards.length > 0 ? state.actionsTaken : 0,
  });
}

interface SearchContext {
  maxNodes: number;
  nodes: number;
  capped: boolean;
}

type ActionFilter = (state: GameState, action: GameAction) => boolean;
type TransitionFilter = (state: GameState, action: GameAction, result: ReturnType<typeof dispatch>) => boolean;

function hasWinningLine(
  state: GameState,
  remaining: number,
  ctx: SearchContext,
  memo: Map<string, boolean>,
  filter?: ActionFilter,
  transitionFilter?: TransitionFilter,
): boolean {
  if (state.phase === 'victory') {
    return true;
  }
  if (state.phase !== 'playing' || remaining <= 0) {
    return false;
  }
  if (ctx.nodes >= ctx.maxNodes) {
    ctx.capped = true;
    return false;
  }
  const key = `${remaining}|${puzzleStateKey(state)}`;
  const cached = memo.get(key);
  if (cached !== undefined) {
    return cached;
  }
  ctx.nodes += 1;
  for (const action of getValidPuzzleActions(state)) {
    if (filter && !filter(state, action)) {
      continue;
    }
    const result = dispatch(state, action);
    if (!result.changed) {
      continue;
    }
    if (transitionFilter && !transitionFilter(state, action, result)) {
      continue;
    }
    if (eventsDamageCore(result.events) || result.state.phase === 'defeat') {
      continue;
    }
    if (hasWinningLine(result.state, remaining - 1, ctx, memo, filter, transitionFilter)) {
      memo.set(key, true);
      return true;
    }
    if (ctx.capped) {
      return false;
    }
  }
  memo.set(key, false);
  return false;
}

interface ShortestSearchResult {
  actions: GameAction[] | null;
  nodes: number;
  capped: boolean;
}

function findShortestSolution(
  initial: GameState,
  maxDepth: number,
  maxNodes: number,
): ShortestSearchResult {
  const ctx: SearchContext = { maxNodes, nodes: 0, capped: false };
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const failed = new Set<string>();
    const dfs = (state: GameState, remaining: number): GameAction[] | null => {
      if (state.phase === 'victory') {
        return [];
      }
      if (state.phase !== 'playing' || remaining <= 0) {
        return null;
      }
      if (ctx.nodes >= ctx.maxNodes) {
        ctx.capped = true;
        return null;
      }
      const key = `${remaining}|${puzzleStateKey(state)}`;
      if (failed.has(key)) {
        return null;
      }
      ctx.nodes += 1;
      for (const action of getValidPuzzleActions(state)) {
        const result = dispatch(state, action);
        if (!result.changed) {
          continue;
        }
        if (eventsDamageCore(result.events) || result.state.phase === 'defeat') {
          continue;
        }
        const rest = dfs(result.state, remaining - 1);
        if (rest) {
          return [action, ...rest];
        }
        if (ctx.capped) {
          return null;
        }
      }
      failed.add(key);
      return null;
    };
    const actions = dfs(initial, depth);
    if (actions) {
      return { actions, nodes: ctx.nodes, capped: ctx.capped };
    }
    if (ctx.capped) {
      break;
    }
  }
  return { actions: null, nodes: ctx.nodes, capped: ctx.capped };
}

function countShortestLines(
  initial: GameState,
  depth: number,
  maxLines: number,
  maxNodes: number,
): { count: number; capped: boolean; nodes: number } {
  let count = 0;
  let capped = false;
  let nodes = 0;
  const dfs = (state: GameState, remaining: number): void => {
    if (count >= maxLines || nodes >= maxNodes) {
      capped = true;
      return;
    }
    if (state.phase === 'victory') {
      count += 1;
      return;
    }
    if (state.phase !== 'playing' || remaining <= 0) {
      return;
    }
    nodes += 1;
    for (const action of getValidPuzzleActions(state)) {
      const result = dispatch(state, action);
      if (!result.changed) {
        continue;
      }
      if (eventsDamageCore(result.events) || result.state.phase === 'defeat') {
        continue;
      }
      dfs(result.state, remaining - 1);
      if (count >= maxLines || nodes >= maxNodes) {
        capped = true;
        return;
      }
    }
  };
  dfs(initial, depth);
  return { count, capped, nodes };
}

function eventsKillDie(events: readonly GameEvent[]): boolean {
  return events.some((event) => {
    switch (event.type) {
      case 'battle':
        return event.dieHpAfter <= 0;
      case 'pierce':
        return event.dieRemoved || event.dieHpAfter <= 0;
      case 'enemyShot':
      case 'projectileHit':
        return event.target === 'die' && event.dieHpAfter !== null && event.dieHpAfter <= 0;
      case 'enemyFlame':
        return event.target === 'die' && event.dieHpAfter !== null && event.dieHpAfter <= 0;
      case 'enemyMultiAttack':
      case 'bombExploded':
        return event.hits.some(
          (hit) => hit.target === 'die' && hit.dieHpAfter !== null && hit.dieHpAfter <= 0,
        );
      case 'hazardTriggered':
        return event.dieHpAfter <= 0;
      default:
        return false;
    }
  });
}

export interface PuzzleSolveResult {
  actions: GameAction[];
  nodes: number;
}

export interface PuzzleAnalysisOptions {
  maxDepth?: number;
  maxNodes?: number;
  maxWinningLines?: number;
}

export interface PuzzleAnalysis {
  solvable: boolean;
  actions: GameAction[];
  minLength: number;
  nodes: number;
  capped: boolean;
  legalFirstActions: number;
  winningFirstActions: number;
  losingFirstActions: number;
  losingFirstRatio: number;
  shortestWinningLines: number;
  shortestLinesCapped: boolean;
  waitWins: boolean;
  waitImmediateCoreLoss: boolean;
  usesNonAttack: boolean;
  usesMove: boolean;
  usesMerge: boolean;
  usesAttack: boolean;
  usesSacrifice: boolean;
  usesAllDice: boolean;
}

function touchedDieIds(state: GameState, action: GameAction): number[] {
  if (action.type === 'moveDie' || action.type === 'attackEnemy') {
    const die = findDieAt(state.dice, action.from);
    return die ? [die.id] : [];
  }
  if (action.type === 'swipeMerge') {
    const source = findDieAt(state.dice, action.from);
    const target = findDieAt(state.dice, action.to);
    return [source?.id, target?.id].filter((id): id is number => id !== undefined);
  }
  return [];
}

/** Finds a shortest Core-safe solution. Dice may be damaged or die. */
export function solvePuzzle(
  puzzle: PuzzleDef,
  maxDepth = 4,
  maxNodes = 12000,
): PuzzleSolveResult | null {
  const shortest = findShortestSolution(createPuzzleState(puzzle), maxDepth, maxNodes);
  return shortest.actions ? { actions: shortest.actions, nodes: shortest.nodes } : null;
}

/**
 * Evaluates a puzzle for difficulty and uniqueness. Only Core damage prunes a
 * line; die damage and die deaths are allowed.
 */
export function analyzePuzzle(
  puzzle: PuzzleDef,
  options: PuzzleAnalysisOptions = {},
): PuzzleAnalysis {
  const maxDepth = options.maxDepth ?? 6;
  const maxNodes = options.maxNodes ?? 24000;
  const maxWinningLines = options.maxWinningLines ?? 24;
  const initial = createPuzzleState(puzzle);
  const shortest = findShortestSolution(initial, maxDepth, maxNodes);
  const legalActions = getValidPuzzleActions(initial);
  const base: PuzzleAnalysis = {
    solvable: false,
    actions: [],
    minLength: Number.POSITIVE_INFINITY,
    nodes: shortest.nodes,
    capped: shortest.capped,
    legalFirstActions: legalActions.length,
    winningFirstActions: 0,
    losingFirstActions: legalActions.length,
    losingFirstRatio: 1,
    shortestWinningLines: 0,
    shortestLinesCapped: false,
    waitWins: false,
    waitImmediateCoreLoss: false,
    usesNonAttack: false,
    usesMove: false,
    usesMerge: false,
    usesAttack: false,
    usesSacrifice: false,
    usesAllDice: false,
  };
  if (!shortest.actions || shortest.actions.length === 0) {
    return base;
  }

  const solution = shortest.actions;
  let replay = initial;
  let usesSacrifice = false;
  const touchedDice = new Set<number>();
  for (const action of solution) {
    for (const id of touchedDieIds(replay, action)) {
      touchedDice.add(id);
    }
    const result = dispatch(replay, action);
    if (eventsKillDie(result.events)) {
      usesSacrifice = true;
    }
    replay = result.state;
  }
  const usesAllDice = initial.dice.every((die) => touchedDice.has(die.id));

  const firstCtx: SearchContext = { maxNodes, nodes: 0, capped: false };
  const firstMemo = new Map<string, boolean>();
  let winningFirstActions = 0;
  let waitWins = false;
  let waitImmediateCoreLoss = false;
  for (const action of legalActions) {
    const result = dispatch(initial, action);
    if (!result.changed) {
      continue;
    }
    const isWait = action.type === 'wait';
    if (isWait && eventsDamageCore(result.events)) {
      waitImmediateCoreLoss = true;
    }
    if (eventsDamageCore(result.events) || result.state.phase === 'defeat') {
      continue;
    }
    if (
      result.state.phase === 'victory' ||
      hasWinningLine(result.state, maxDepth - 1, firstCtx, firstMemo)
    ) {
      winningFirstActions += 1;
      if (isWait) {
        waitWins = true;
      }
      if (firstCtx.capped) {
        break;
      }
    }
  }

  const lineSearch = countShortestLines(initial, solution.length, maxWinningLines, maxNodes);

  return {
    solvable: true,
    actions: solution,
    minLength: solution.length,
    nodes: shortest.nodes + firstCtx.nodes + lineSearch.nodes,
    capped: shortest.capped || firstCtx.capped || lineSearch.capped,
    legalFirstActions: legalActions.length,
    winningFirstActions,
    losingFirstActions: Math.max(0, legalActions.length - winningFirstActions),
    losingFirstRatio:
      legalActions.length > 0
        ? Math.max(0, legalActions.length - winningFirstActions) / legalActions.length
        : 0,
    shortestWinningLines: lineSearch.count,
    shortestLinesCapped: lineSearch.capped,
    waitWins,
    waitImmediateCoreLoss,
    usesNonAttack: solution.some(
      (action) => action.type !== 'attackEnemy' && action.type !== 'wait',
    ),
    usesMove: solution.some((action) => action.type === 'moveDie'),
    usesMerge: solution.some((action) => action.type === 'swipeMerge'),
    usesAttack: solution.some((action) => action.type === 'attackEnemy'),
    usesSacrifice,
    usesAllDice,
  };
}

export interface PuzzleIgnoredDieResult {
  ignoredDieIndex: number | null;
  capped: boolean;
}

export type PuzzleMechanic =
  | 'merge'
  | 'move'
  | 'sacrifice'
  | 'jump'
  | 'longMerge'
  | 'coreJump';

export interface PuzzleMechanicCheck {
  /** True when a winning line exists without using the mechanic. */
  found: boolean;
  capped: boolean;
}

function isJumpAction(action: GameAction): boolean {
  return action.type === 'moveDie' && manhattan(action.from, action.to) >= 2;
}

function isCoreJumpAction(state: GameState, action: GameAction): boolean {
  if (!isJumpAction(action) || action.type !== 'moveDie') {
    return false;
  }
  if (manhattan(action.from, action.to) !== 2) {
    return false;
  }
  if (action.from.c !== action.to.c && action.from.r !== action.to.r) {
    return false;
  }
  const mid: Pos = {
    c: (action.from.c + action.to.c) / 2,
    r: (action.from.r + action.to.r) / 2,
  };
  return keyOf(mid) === keyOf(state.core.pos);
}

function isLongMergeAction(action: GameAction): boolean {
  return action.type === 'swipeMerge' && manhattan(action.from, action.to) >= 2;
}

/** Searches for a winning line that avoids a specific mechanic. */
export function findWinWithoutMechanic(
  puzzle: PuzzleDef,
  mechanic: PuzzleMechanic,
  options: PuzzleAnalysisOptions = {},
): PuzzleMechanicCheck {
  const maxDepth = options.maxDepth ?? 6;
  const maxNodes = options.maxNodes ?? 24000;
  const initial = createPuzzleState(puzzle);
  let actionFilter: ActionFilter | undefined;
  switch (mechanic) {
    case 'merge':
      actionFilter = (_state, action) => action.type !== 'swipeMerge';
      break;
    case 'move':
      actionFilter = (_state, action) => action.type !== 'moveDie';
      break;
    case 'jump':
      actionFilter = (_state, action) => !isJumpAction(action);
      break;
    case 'longMerge':
      actionFilter = (_state, action) => !isLongMergeAction(action);
      break;
    case 'coreJump':
      actionFilter = (state, action) => !isCoreJumpAction(state, action);
      break;
    case 'sacrifice':
      break;
  }
  const transitionFilter: TransitionFilter | undefined =
    mechanic === 'sacrifice'
      ? (_state, _action, result) => !eventsKillDie(result.events)
      : undefined;
  const ctx: SearchContext = { maxNodes, nodes: 0, capped: false };
  const memo = new Map<string, boolean>();
  const found = hasWinningLine(initial, maxDepth, ctx, memo, actionFilter, transitionFilter);
  return { found, capped: ctx.capped };
}

function hasWinningLineWithinMergeLimit(
  state: GameState,
  remaining: number,
  mergesUsed: number,
  maxMerges: number,
  ctx: SearchContext,
  memo: Map<string, boolean>,
): boolean {
  if (state.phase === 'victory') {
    return true;
  }
  if (state.phase !== 'playing' || remaining <= 0) {
    return false;
  }
  if (ctx.nodes >= ctx.maxNodes) {
    ctx.capped = true;
    return false;
  }
  const key = `${remaining}|${mergesUsed}|${puzzleStateKey(state)}`;
  const cached = memo.get(key);
  if (cached !== undefined) {
    return cached;
  }
  ctx.nodes += 1;
  for (const action of getValidPuzzleActions(state)) {
    const nextMerges = mergesUsed + (action.type === 'swipeMerge' ? 1 : 0);
    if (nextMerges > maxMerges) {
      continue;
    }
    const result = dispatch(state, action);
    if (!result.changed) {
      continue;
    }
    if (eventsDamageCore(result.events) || result.state.phase === 'defeat') {
      continue;
    }
    if (hasWinningLineWithinMergeLimit(result.state, remaining - 1, nextMerges, maxMerges, ctx, memo)) {
      memo.set(key, true);
      return true;
    }
    if (ctx.capped) {
      return false;
    }
  }
  memo.set(key, false);
  return false;
}

/** Searches for a winning line that uses at most maxMerges merges. */
export function findWinWithinMergeLimit(
  puzzle: PuzzleDef,
  maxMerges: number,
  options: PuzzleAnalysisOptions = {},
): PuzzleMechanicCheck {
  const maxDepth = options.maxDepth ?? 6;
  const maxNodes = options.maxNodes ?? 24000;
  const initial = createPuzzleState(puzzle);
  const ctx: SearchContext = { maxNodes, nodes: 0, capped: false };
  const memo = new Map<string, boolean>();
  const found = hasWinningLineWithinMergeLimit(initial, maxDepth, 0, maxMerges, ctx, memo);
  return { found, capped: ctx.capped };
}

/**
 * Searches for a winning line that never commands one of the starting dice.
 * Returns the first such die index, or null when every winning line uses every die.
 */
export function findIgnoredDieWin(
  puzzle: PuzzleDef,
  options: PuzzleAnalysisOptions = {},
): PuzzleIgnoredDieResult {
  const maxDepth = options.maxDepth ?? 6;
  const maxNodes = options.maxNodes ?? 24000;
  const initial = createPuzzleState(puzzle);
  let cappedAny = false;

  for (let index = 0; index < initial.dice.length; index += 1) {
    const dieId = initial.dice[index]?.id;
    const diePos = initial.dice[index]?.pos;
    if (dieId === undefined || !diePos) {
      continue;
    }
    const posKey = keyOf(diePos);
    const filter: ActionFilter = (state, action) => {
      if (!state.dice.some((die) => die.id === dieId)) {
        return true;
      }
      if (action.type === 'moveDie' || action.type === 'attackEnemy') {
        return keyOf(action.from) !== posKey;
      }
      if (action.type === 'swipeMerge') {
        return keyOf(action.from) !== posKey && keyOf(action.to) !== posKey;
      }
      return true;
    };
    const ctx: SearchContext = { maxNodes, nodes: 0, capped: false };
    const memo = new Map<string, boolean>();
    if (hasWinningLine(initial, maxDepth, ctx, memo, filter)) {
      return { ignoredDieIndex: index, capped: false };
    }
    if (ctx.capped) {
      cappedAny = true;
    }
  }
  return { ignoredDieIndex: null, capped: cappedAny };
}

interface GeneratorTierConfig {
  boards: GridSize[];
  diceCounts: number[];
  enemyCounts: number[];
  enemyKinds: EnemyKind[];
  countdowns: number[];
  mergeChance: number;
  requireImmediateWaitLoss: boolean;
  minLength: number;
  maxWinningFirstActions: number;
  requireUniqueFirst: boolean;
  minLosingRatio: number;
  maxDepth: number;
  maxNodes: number;
}

const GENERATOR_TIERS: Record<PuzzleDifficulty, GeneratorTierConfig> = {
  easy: {
    boards: [
      { cols: 3, rows: 3 },
      { cols: 3, rows: 4 },
    ],
    diceCounts: [2],
    enemyCounts: [2],
    enemyKinds: ['runner', 'grunt'],
    countdowns: [1, 2],
    mergeChance: 0.25,
    requireImmediateWaitLoss: false,
    minLength: 3,
    maxWinningFirstActions: 2,
    requireUniqueFirst: false,
    minLosingRatio: 0.4,
    maxDepth: 6,
    maxNodes: 14000,
  },
  medium: {
    boards: [
      { cols: 3, rows: 3 },
      { cols: 3, rows: 4 },
      { cols: 4, rows: 4 },
    ],
    diceCounts: [2, 3],
    enemyCounts: [2, 3],
    enemyKinds: ['runner', 'grunt', 'dasher', 'striker'],
    countdowns: [1, 2],
    mergeChance: 0.45,
    requireImmediateWaitLoss: false,
    minLength: 4,
    maxWinningFirstActions: 2,
    requireUniqueFirst: false,
    minLosingRatio: 0.55,
    maxDepth: 7,
    maxNodes: 22000,
  },
  hard: {
    boards: [
      { cols: 3, rows: 4 },
      { cols: 4, rows: 4 },
    ],
    diceCounts: [2, 3],
    enemyCounts: [3],
    enemyKinds: ['runner', 'grunt', 'dasher', 'striker', 'gunner'],
    countdowns: [1, 2],
    mergeChance: 0.55,
    requireImmediateWaitLoss: true,
    minLength: 5,
    maxWinningFirstActions: 1,
    requireUniqueFirst: true,
    minLosingRatio: 0.6,
    maxDepth: 8,
    maxNodes: 32000,
  },
};

function criteriaForTier(difficulty: PuzzleDifficulty): GeneratorTierConfig {
  return GENERATOR_TIERS[difficulty];
}

function meetsTierCriteria(analysis: PuzzleAnalysis, cfg: GeneratorTierConfig): boolean {
  if (!analysis.solvable || analysis.capped) {
    return false;
  }
  if (!analysis.usesAllDice) {
    return false;
  }
  if (analysis.waitWins) {
    return false;
  }
  if (cfg.requireImmediateWaitLoss && !analysis.waitImmediateCoreLoss) {
    return false;
  }
  if (analysis.minLength < cfg.minLength) {
    return false;
  }
  if (cfg.requireUniqueFirst) {
    if (analysis.winningFirstActions !== 1) {
      return false;
    }
  } else if (analysis.winningFirstActions > cfg.maxWinningFirstActions) {
    return false;
  }
  if (analysis.losingFirstRatio < cfg.minLosingRatio) {
    return false;
  }
  return true;
}

/** Search options matching a difficulty tier's validation criteria. */
export function getPuzzleTierSearchOptions(difficulty: PuzzleDifficulty): PuzzleAnalysisOptions {
  const cfg = criteriaForTier(difficulty);
  return { maxDepth: cfg.maxDepth, maxNodes: cfg.maxNodes };
}

/** Whether an analyzed puzzle meets the difficulty tier's acceptance criteria. */
export function meetsPuzzleTierCriteria(
  analysis: PuzzleAnalysis,
  difficulty: PuzzleDifficulty,
): boolean {
  return meetsTierCriteria(analysis, criteriaForTier(difficulty));
}

/**
 * Deterministically generates a compact candidate puzzle for a tier. Validation
 * and difficulty filtering are done by analyzePuzzle/meetsTierCriteria.
 */
export function generatePuzzleCandidate(
  seed: number,
  difficulty: PuzzleDifficulty = 'medium',
): PuzzleDef {
  const rng = makeRng(seed);
  const cfg = criteriaForTier(difficulty);
  const chosenBoard = pick(rng, cfg.boards);
  const grid = { ...chosenBoard };
  const cells = allCells(grid);

  let fallback: PuzzleDef | null = null;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const corePos = pick(rng, cells);
    const used = new Set<string>([keyOf(corePos)]);
    const diceCount = Math.min(
      pick(rng, cfg.diceCounts),
      Math.max(1, cells.length - 3),
    );
    const enemyCount = Math.min(
      pick(rng, cfg.enemyCounts),
      Math.max(1, cells.length - 1 - diceCount),
    );

    const enemies: PuzzleEnemyDef[] = [];
    for (let index = 0; index < enemyCount; index += 1) {
      const available = cells.filter((cell) => !used.has(keyOf(cell)));
      if (available.length === 0) {
        break;
      }
      const kind = pick(rng, cfg.enemyKinds);
      const coreParity = (corePos.c + corePos.r) % 2;
      const parityAvailable = ENEMY_STATS[kind].diagonalMovement
        ? available.filter((cell) => (cell.c + cell.r) % 2 === coreParity)
        : available;
      const preferred = available.filter((cell) => {
        if (ENEMY_STATS[kind].diagonalMovement && (cell.c + cell.r) % 2 !== coreParity) {
          return false;
        }
        const distance = manhattan(cell, corePos);
        if (kind === 'gunner') {
          return cell.c === corePos.c || cell.r === corePos.r;
        }
        if (index === 0) {
          return distance >= 1 && distance <= 2;
        }
        return distance >= 1 && distance <= 3;
      });
      const pos = pick(
        rng,
        preferred.length > 0
          ? preferred
          : parityAvailable.length > 0
            ? parityAvailable
            : available,
      );
      used.add(keyOf(pos));
      enemies.push({
        kind,
        pos,
        countdown: pick(rng, cfg.countdowns),
      });
    }

    const dice: PuzzleDieDef[] = [];
    for (let index = 0; index < diceCount; index += 1) {
      const available = cells.filter((cell) => !used.has(keyOf(cell)));
      if (available.length === 0) {
        break;
      }
      const preferred = available.filter((cell) => {
        const nearestEnemy = enemies.reduce(
          (nearest, enemy) => Math.min(nearest, manhattan(cell, enemy.pos)),
          Number.POSITIVE_INFINITY,
        );
        return nearestEnemy <= 2 || manhattan(cell, corePos) <= 2;
      });
      const pos = pick(rng, preferred.length > 0 ? preferred : available);
      used.add(keyOf(pos));
      dice.push({ pos, level: 1 + int(rng, 3) });
    }

    if (dice.length >= 2 && rng() < cfg.mergeChance) {
      const sharedLevel = 2 + int(rng, 2);
      const first = dice[0];
      const second = dice[1];
      if (first && second) {
        first.level = sharedLevel;
        second.level = sharedLevel;
      }
    }

    const pieces = [corePos, ...dice.map((die) => die.pos), ...enemies.map((enemy) => enemy.pos)];
    if (!coversAllRowsAndColumns(grid, pieces)) {
      continue;
    }

    const candidate: PuzzleDef = {
      id: `generated-${difficulty}-${seed}`,
      title: `Generated ${difficulty} puzzle`,
      description: 'Clear every enemy while keeping the Core untouched. Dice may fall.',
      grid: { ...grid },
      corePos: { ...corePos },
      coreHp: 1,
      difficulty,
      dice,
      enemies,
      rack: [null, null, null],
    };
    fallback ??= candidate;
    if (dice.length === diceCount && enemies.length === enemyCount) {
      return candidate;
    }
  }

  return fallback ?? {
    id: `generated-${difficulty}-${seed}`,
    title: `Generated ${difficulty} puzzle`,
    description: 'Clear every enemy while keeping the Core untouched. Dice may fall.',
    grid: { ...grid },
    corePos: getCorePos(grid),
    coreHp: 1,
    difficulty,
    dice: [{ pos: { c: 0, r: 0 }, level: 1 }],
    enemies: [{ kind: 'runner', pos: { c: grid.cols - 1, r: 0 }, countdown: 2 }],
    rack: [null, null, null],
  };
}

type CuratedPuzzleBody = Omit<PuzzleDef, 'id' | 'title' | 'description' | 'difficulty'>;

interface CuratedCatalogEntry {
  difficulty: PuzzleDifficulty;
  title: string;
  note: string;
  seed?: number;
  /** Hand-built motif puzzles are embedded directly instead of seeded. */
  puzzle?: CuratedPuzzleBody;
}

// Seeds were selected offline against the tier criteria in GENERATOR_TIERS so
// the catalog loads instantly and stays deterministic at runtime.
const CURATED_CATALOG: readonly CuratedCatalogEntry[] = [
  { seed: 434, difficulty: 'easy', title: 'Puzzle 1 · Merge Lesson', note: 'Merge required' },
  { seed: 475, difficulty: 'easy', title: 'Puzzle 2 · Sidestep', note: 'Movement required' },
  { seed: 1470, difficulty: 'medium', title: 'Puzzle 3 · Step Up', note: 'Merge and move' },
  { seed: 1872, difficulty: 'medium', title: 'Puzzle 4 · Crossfire', note: 'Tiny board' },
  { seed: 763, difficulty: 'hard', title: 'Puzzle 5 · Sacrifice', note: 'One exact line' },
  { seed: 4618, difficulty: 'hard', title: 'Puzzle 6 · Gunner Row', note: 'Two gunners, three dice' },
  {
    difficulty: 'medium',
    title: 'Puzzle 7 · Leapfrog',
    note: 'Jump the 2 over the 1',
    puzzle: {
      grid: { cols: 4, rows: 3 },
      corePos: { c: 1, r: 1 },
      coreHp: 1,
      dice: [
        { pos: { c: 0, r: 2 }, level: 2 },
        { pos: { c: 1, r: 2 }, level: 1 },
      ],
      enemies: [
        { kind: 'grunt', pos: { c: 2, r: 0 }, countdown: 2 },
        { kind: 'runner', pos: { c: 3, r: 1 }, countdown: 1 },
      ],
      rack: [null, null, null],
    },
  },
  {
    difficulty: 'medium',
    title: 'Puzzle 8 · Long Merge',
    note: 'Merge across distance',
    puzzle: {
      grid: { cols: 3, rows: 4 },
      corePos: { c: 2, r: 1 },
      coreHp: 1,
      dice: [
        { pos: { c: 1, r: 1 }, level: 2 },
        { pos: { c: 1, r: 3 }, level: 2 },
      ],
      enemies: [
        { kind: 'grunt', pos: { c: 1, r: 2 }, countdown: 1 },
        { kind: 'grunt', pos: { c: 2, r: 0 }, countdown: 2 },
      ],
      rack: [null, null, null],
    },
  },
  { seed: 699, difficulty: 'medium', title: 'Puzzle 9 · Heart Hop', note: 'Jump over the Core' },
  {
    difficulty: 'medium',
    title: 'Puzzle 10 · Chain Reaction',
    note: 'Two merges, then pierce',
    puzzle: {
      grid: { cols: 4, rows: 4 },
      corePos: { c: 1, r: 3 },
      coreHp: 1,
      dice: [
        { pos: { c: 0, r: 0 }, level: 2 },
        { pos: { c: 0, r: 1 }, level: 2 },
        { pos: { c: 0, r: 3 }, level: 3 },
      ],
      enemies: [
        { kind: 'brute', pos: { c: 2, r: 3 }, countdown: 4 },
        { kind: 'brute', pos: { c: 3, r: 3 }, countdown: 4 },
      ],
      rack: [null, null, null],
    },
  },
  {
    difficulty: 'medium',
    title: 'Puzzle 11 · Void Gap',
    note: 'Void blocks movement',
    puzzle: {
      grid: { cols: 3, rows: 4 },
      corePos: { c: 2, r: 0 },
      coreHp: 1,
      dice: [
        { pos: { c: 0, r: 3 }, level: 2 },
        { pos: { c: 1, r: 3 }, level: 2 },
      ],
      enemies: [
        { kind: 'grunt', pos: { c: 0, r: 0 }, countdown: 2 },
        { kind: 'grunt', pos: { c: 2, r: 1 }, countdown: 2 },
        { kind: 'grunt', pos: { c: 1, r: 2 }, countdown: 1 },
      ],
      terrain: [{ pos: { c: 0, r: 1 }, kind: 'void' }],
      rack: [null, null, null],
    },
  },
  {
    difficulty: 'medium',
    title: 'Puzzle 12 · Wall Cover',
    note: 'Wall blocks movement and lines',
    puzzle: {
      grid: { cols: 3, rows: 4 },
      corePos: { c: 1, r: 2 },
      coreHp: 1,
      dice: [
        { pos: { c: 0, r: 0 }, level: 2 },
        { pos: { c: 1, r: 1 }, level: 2 },
      ],
      enemies: [
        { kind: 'grunt', pos: { c: 0, r: 3 }, countdown: 1 },
        { kind: 'grunt', pos: { c: 2, r: 0 }, countdown: 1 },
      ],
      terrain: [{ pos: { c: 1, r: 0 }, kind: 'wall' }],
      rack: [null, null, null],
    },
  },
];

const DIFFICULTY_LABEL: Record<PuzzleDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

function describeCorePosition(grid: GridSize, pos: Pos): string {
  const rows = grid.rows;
  const cols = grid.cols;
  const vertical =
    pos.r === 0
      ? 'top'
      : pos.r === rows - 1
        ? 'bottom'
        : rows % 2 === 1 && pos.r === Math.floor(rows / 2)
          ? 'center'
          : pos.r < rows / 2
            ? 'upper'
            : 'lower';
  const horizontal =
    pos.c === 0
      ? 'left'
      : pos.c === cols - 1
        ? 'right'
        : cols % 2 === 1 && pos.c === Math.floor(cols / 2)
          ? 'center'
          : 'middle';
  if (vertical === 'center' && horizontal === 'center') {
    return 'center';
  }
  if (vertical === 'center') {
    return horizontal;
  }
  if (horizontal === 'center') {
    return vertical === 'upper' || vertical === 'lower' ? `${vertical} center` : 'center';
  }
  return `${vertical}-${horizontal}`;
}

function buildCatalog(): PuzzleDef[] {
  return CURATED_CATALOG.map((entry, index) => {
    const candidate: PuzzleDef = entry.puzzle
      ? {
          ...entry.puzzle,
          id: '',
          title: '',
          description: '',
          difficulty: entry.difficulty,
        }
      : generatePuzzleCandidate(entry.seed ?? 0, entry.difficulty);
    const grid = resolvePuzzleGrid(candidate);
    const corePos = candidate.corePos ?? getCorePos(grid);
    const number = index + 1;
    const meta = [
      DIFFICULTY_LABEL[entry.difficulty],
      `${grid.cols}×${grid.rows}`,
      `Core ${describeCorePosition(grid, corePos)}`,
      entry.note,
    ].join(' · ');
    return {
      ...candidate,
      id: `p${number}`,
      title: entry.title,
      difficulty: entry.difficulty,
      description: `${meta} — clear every enemy; dice may fall.`,
    };
  });
}

let cachedCatalog: PuzzleDef[] | null = null;

/** Returns the deterministic, validated puzzle catalog. */
export function getPuzzleCatalog(count = CURATED_CATALOG.length): PuzzleDef[] {
  if (!cachedCatalog) {
    cachedCatalog = buildCatalog();
  }
  return cachedCatalog.slice(0, Math.max(0, count));
}

export function getPuzzleById(id: string | null): PuzzleDef | undefined {
  if (!id) {
    return undefined;
  }
  return getPuzzleCatalog().find((puzzle) => puzzle.id === id);
}

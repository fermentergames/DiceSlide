import { BALANCE, ENEMY_STATS, GRID_PRESETS } from './balance';
import { findAttackPair } from './combat';
import {
  expandArena,
  findDieAt,
  findEnemyAt,
  getCorePos,
  isAdjacent,
  isInBounds,
  isSamePos,
  keyOf,
} from './grid';
import { findMergePair, getMergedValue } from './merging';
import { canMoveDie } from './movement';
import { chooseEnemyStep, computeDistanceField } from './pathing';
import { rollDie } from './rng';
import { canRoll, isValidPlacementCell } from './supply';
import type {
  Enemy,
  GameAction,
  GameEvent,
  GameState,
  PlayerDie,
  Pos,
  ReducerResult,
  WaveDef,
} from './types';
import { getFinalWaveIndex, getWave } from './waves';

function unchanged(state: GameState): ReducerResult {
  return { state, events: [], changed: false };
}

function removeEnemyById(state: GameState, enemyId: number): void {
  state.enemies = state.enemies.filter((enemy) => enemy.id !== enemyId);
}

function removeDieById(state: GameState, dieId: number): void {
  state.dice = state.dice.filter((die) => die.id !== dieId);
}

/** Staggers multi-turn enemies so their first moves don't all land on the same turn. */
function initialEnemyCountdown(speed: number, spawnIndex: number): number {
  if (speed <= 1) {
    return 1;
  }
  return speed - (spawnIndex % speed);
}

function spawnWave(state: GameState, wave: WaveDef, events: GameEvent[]): void {
  events.push({ type: 'waveSpawned', waveIndex: state.waveIndex });
  const spawned: Enemy[] = [];
  wave.spawns.forEach((spawn, index) => {
    const stats = ENEMY_STATS[spawn.kind];
    const enemy: Enemy = {
      id: state.nextId,
      kind: spawn.kind,
      pos: { ...spawn.pos },
      value: stats.value,
      speed: stats.speed,
      countdown: initialEnemyCountdown(stats.speed, index),
      intent: null,
    };
    state.nextId += 1;
    state.enemies.push(enemy);
    spawned.push(enemy);
    events.push({
      type: 'enemySpawned',
      enemyId: enemy.id,
      kind: enemy.kind,
      pos: { ...enemy.pos },
      value: enemy.value,
    });
  });
  for (const enemy of spawned) {
    enemy.intent = chooseEnemyStep(state, enemy);
  }
}

export function createInitialState(seed: number = BALANCE.startingSeed): GameState {
  const normalizedSeed = seed >>> 0;
  const wave = getWave(0);
  const grid = { ...GRID_PRESETS[wave.grid] };
  const corePos = getCorePos(grid);
  const state: GameState = {
    seed: normalizedSeed,
    rngState: normalizedSeed,
    nextId: 1,
    grid,
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
    dice: [],
    enemies: [],
    energy: BALANCE.startingEnergy,
    pendingRoll: null,
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
  };
  spawnWave(state, wave, []);
  return state;
}

function resolveClash(
  state: GameState,
  die: PlayerDie,
  enemy: Enemy,
  attacker: 'enemy' | 'die',
  events: GameEvent[],
): void {
  const enemyValue = enemy.value;
  const dieValue = die.value;
  const enemyPos: Pos = { ...enemy.pos };
  const diePos: Pos = { ...die.pos };

  if (dieValue > enemyValue) {
    const remaining = dieValue - enemyValue;
    die.value = remaining;
    removeEnemyById(state, enemy.id);
    let dieTo: Pos | null = null;
    if (attacker === 'die') {
      die.pos = { ...enemyPos };
      dieTo = { ...enemyPos };
    }
    events.push({
      type: 'battle',
      attacker,
      enemyId: enemy.id,
      enemyPos,
      enemyValue,
      enemyAfter: 0,
      enemyTo: null,
      dieId: die.id,
      diePos,
      dieValue,
      dieAfter: remaining,
      dieTo,
      outcome: 'dieWins',
    });
    return;
  }

  if (dieValue < enemyValue) {
    const remaining = enemyValue - dieValue;
    enemy.value = remaining;
    removeDieById(state, die.id);
    let enemyTo: Pos | null = null;
    if (attacker === 'enemy') {
      enemy.pos = { ...diePos };
      enemyTo = { ...diePos };
    }
    events.push({
      type: 'battle',
      attacker,
      enemyId: enemy.id,
      enemyPos,
      enemyValue,
      enemyAfter: remaining,
      enemyTo,
      dieId: die.id,
      diePos,
      dieValue,
      dieAfter: 0,
      dieTo: null,
      outcome: 'enemyWins',
    });
    return;
  }

  removeDieById(state, die.id);
  removeEnemyById(state, enemy.id);
  events.push({
    type: 'battle',
    attacker,
    enemyId: enemy.id,
    enemyPos,
    enemyValue,
    enemyAfter: 0,
    enemyTo: null,
    dieId: die.id,
    diePos,
    dieValue,
    dieAfter: 0,
    dieTo: null,
    outcome: 'tie',
  });
}

function advanceAfterClear(state: GameState, events: GameEvent[]): void {
  const clearedIndex = state.waveIndex;
  events.push({ type: 'waveCleared', waveIndex: clearedIndex });

  const nextIndex = clearedIndex + 1;
  if (nextIndex > getFinalWaveIndex()) {
    state.phase = 'victory';
    events.push({ type: 'victory' });
    return;
  }

  const clearedWave = getWave(clearedIndex);
  const nextWave = getWave(nextIndex);
  state.waveIndex = nextIndex;

  if (clearedWave.expandAfterClear) {
    const targetGrid = GRID_PRESETS[nextWave.grid];
    if (targetGrid.cols !== state.grid.cols || targetGrid.rows !== state.grid.rows) {
      const { dc, dr } = expandArena(state, targetGrid);
      events.push({
        type: 'arenaExpanded',
        grid: { ...state.grid },
        shiftCols: dc,
        shiftRows: dr,
      });
    }
  }

  spawnWave(state, nextWave, events);
}

/**
 * Runs one enemy phase in place: ticks every countdown, moves due enemies in
 * deterministic order, resolves battles and Core hits, then advances waves.
 */
export function runEnemyPhase(state: GameState, events: GameEvent[]): void {
  if (state.phase !== 'playing' || state.enemies.length === 0) {
    return;
  }

  for (const enemy of state.enemies) {
    enemy.countdown = Math.max(0, enemy.countdown - 1);
  }

  const field = computeDistanceField(state);
  const distanceOf = (pos: Pos): number =>
    field.get(keyOf(pos)) ?? Number.POSITIVE_INFINITY;
  const due = state.enemies
    .filter((enemy) => enemy.countdown === 0)
    .sort((a, b) => distanceOf(a.pos) - distanceOf(b.pos) || a.id - b.id);

  for (const enemy of due) {
    if (state.phase !== 'playing') {
      break;
    }
    if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
      continue;
    }

    let target = enemy.intent;
    if (!target || !isInBounds(state.grid, target) || !isAdjacent(enemy.pos, target)) {
      target = chooseEnemyStep(state, enemy);
      enemy.intent = target;
    }
    if (!target) {
      continue;
    }

    if (isSamePos(target, state.core.pos)) {
      const amount = enemy.value;
      state.core.hp = Math.max(0, state.core.hp - amount);
      removeEnemyById(state, enemy.id);
      events.push({
        type: 'coreDamaged',
        enemyId: enemy.id,
        enemyPos: { ...enemy.pos },
        amount,
        hp: state.core.hp,
      });
      if (state.core.hp <= 0) {
        state.phase = 'defeat';
        events.push({ type: 'defeat' });
        break;
      }
      continue;
    }

    const targetDie = findDieAt(state.dice, target);
    if (targetDie) {
      resolveClash(state, targetDie, enemy, 'enemy', events);
      if (state.enemies.some((candidate) => candidate.id === enemy.id)) {
        enemy.countdown = enemy.speed;
        enemy.intent = chooseEnemyStep(state, enemy);
      }
      continue;
    }

    const blockingEnemy = findEnemyAt(state.enemies, target);
    if (blockingEnemy && blockingEnemy.id !== enemy.id) {
      enemy.countdown = enemy.speed;
      enemy.intent = chooseEnemyStep(state, enemy);
      events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
      continue;
    }

    const from: Pos = { ...enemy.pos };
    enemy.pos = { ...target };
    enemy.countdown = enemy.speed;
    events.push({
      type: 'enemyMoved',
      enemyId: enemy.id,
      from,
      to: { ...target },
      value: enemy.value,
    });
    enemy.intent = chooseEnemyStep(state, enemy);
  }

  if (state.phase !== 'playing') {
    return;
  }
  if (state.enemies.length === 0) {
    advanceAfterClear(state, events);
  }
}

/** Applies the player half of a turn: action count and energy reward. */
function finishPlayerAction(state: GameState): void {
  state.actionsTaken += 1;
  state.energy = Math.min(BALANCE.maxEnergy, state.energy + BALANCE.energyPerAction);
}

const TURN_ACTIONS: ReadonlySet<GameAction['type']> = new Set([
  'placeRolledDie',
  'swipeMerge',
  'moveDie',
  'attackEnemy',
  'wait',
]);

/** Whether an action completes a turn and therefore triggers the enemy phase. */
export function actionEndsTurn(action: GameAction): boolean {
  return TURN_ACTIONS.has(action.type);
}

/**
 * Advances the enemy half of the current turn: ticks countdowns, runs enemy
 * actions and combat, then advances the wave or ends the run. Pure clone.
 */
export function resolveEnemyPhase(state: GameState): ReducerResult {
  if (state.phase !== 'playing') {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  runEnemyPhase(next, events);
  if (next.phase === 'playing' && next.enemies.length === 0) {
    // A player-initiated attack can clear the last enemy before the enemy phase runs.
    advanceAfterClear(next, events);
  }
  return { state: next, events, changed: true };
}

function handleRollDie(state: GameState): ReducerResult {
  if (!canRoll(state)) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  next.energy -= BALANCE.deployCost;
  const roll = rollDie(next.rngState);
  next.pendingRoll = { value: roll.value };
  return {
    state: next,
    events: [{ type: 'placementStarted', value: roll.value }],
    changed: true,
  };
}

function handleCancelPlacement(state: GameState): ReducerResult {
  if (state.pendingRoll === null) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  next.pendingRoll = null;
  next.energy = Math.min(BALANCE.maxEnergy, next.energy + BALANCE.deployCost);
  return {
    state: next,
    events: [{ type: 'placementCancelled' }],
    changed: true,
  };
}

function handlePlaceRolledDie(state: GameState, pos: Pos): ReducerResult {
  if (state.pendingRoll === null || !isValidPlacementCell(state, pos)) {
    return unchanged(state);
  }
  const value = state.pendingRoll.value;
  const next = structuredClone(state);
  next.pendingRoll = null;
  next.rngState = rollDie(next.rngState).state;
  const die: PlayerDie = {
    id: next.nextId,
    pos: { ...pos },
    value,
  };
  next.nextId += 1;
  next.dice.push(die);
  const events: GameEvent[] = [
    { type: 'diePlaced', dieId: die.id, pos: { ...die.pos }, value: die.value },
  ];
  finishPlayerAction(next);
  return { state: next, events, changed: true };
}

function handleSwipeMerge(state: GameState, from: Pos, to: Pos): ReducerResult {
  const pair = findMergePair(state, from, to);
  if (!pair) {
    return unchanged(state);
  }

  const next = structuredClone(state);
  const source = findDieAt(next.dice, pair.source.pos);
  const target = findDieAt(next.dice, pair.target.pos);
  if (!source || !target) {
    return unchanged(state);
  }

  const mergedValue = getMergedValue(source.value);
  next.dice = next.dice.filter((die) => die.id !== source.id);
  target.value = mergedValue;

  const events: GameEvent[] = [
    {
      type: 'diceMerged',
      survivorId: target.id,
      sourceId: source.id,
      from: { ...source.pos },
      to: { ...target.pos },
      value: mergedValue,
    },
  ];
  finishPlayerAction(next);
  return { state: next, events, changed: true };
}

function handleMoveDie(state: GameState, from: Pos, to: Pos): ReducerResult {
  if (!canMoveDie(state, from, to)) {
    return unchanged(state);
  }

  const next = structuredClone(state);
  const die = findDieAt(next.dice, from);
  if (!die) {
    return unchanged(state);
  }
  const fromPos: Pos = { ...die.pos };
  die.pos = { ...to };

  const events: GameEvent[] = [
    {
      type: 'dieMoved',
      dieId: die.id,
      from: fromPos,
      to: { ...to },
      value: die.value,
    },
  ];
  finishPlayerAction(next);
  return { state: next, events, changed: true };
}

function handleAttackEnemy(state: GameState, from: Pos, to: Pos): ReducerResult {
  const pair = findAttackPair(state, from, to);
  if (!pair) {
    return unchanged(state);
  }

  const next = structuredClone(state);
  const die = findDieAt(next.dice, pair.diePos);
  const enemy = findEnemyAt(next.enemies, pair.enemyPos);
  if (!die || !enemy) {
    return unchanged(state);
  }

  const events: GameEvent[] = [];
  resolveClash(next, die, enemy, 'die', events);
  finishPlayerAction(next);
  return { state: next, events, changed: true };
}

function handleWait(state: GameState): ReducerResult {
  if (state.phase !== 'playing' || state.pendingRoll !== null) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  finishPlayerAction(next);
  return { state: next, events, changed: true };
}

/**
 * Applies only the player's half of an action. Turn-ending actions leave the
 * enemy phase unplayed so the view can show movement before combat resolves.
 */
export function dispatchPlayerAction(state: GameState, action: GameAction): ReducerResult {
  if (state.phase !== 'playing' && action.type !== 'wait') {
    return unchanged(state);
  }

  switch (action.type) {
    case 'rollDie':
      return handleRollDie(state);
    case 'cancelPlacement':
      return handleCancelPlacement(state);
    case 'placeRolledDie':
      return handlePlaceRolledDie(state, action.pos);
    case 'swipeMerge':
      return handleSwipeMerge(state, action.from, action.to);
    case 'moveDie':
      return handleMoveDie(state, action.from, action.to);
    case 'attackEnemy':
      return handleAttackEnemy(state, action.from, action.to);
    case 'wait':
      return handleWait(state);
  }
}

export function dispatch(state: GameState, action: GameAction): ReducerResult {
  const playerResult = dispatchPlayerAction(state, action);
  if (!playerResult.changed) {
    return unchanged(state);
  }
  if (!actionEndsTurn(action)) {
    return playerResult;
  }

  const enemyResult = resolveEnemyPhase(playerResult.state);
  return {
    state: enemyResult.state,
    events: [...playerResult.events, ...enemyResult.events],
    changed: true,
  };
}

/** Pure simulation of the next action's enemy phase, used for intent previews. */
export function simulateNextEnemyPhase(state: GameState): GameEvent[] {
  const clone = structuredClone(state);
  const events: GameEvent[] = [];
  runEnemyPhase(clone, events);
  return events;
}

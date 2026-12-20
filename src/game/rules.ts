import { BALANCE, COMBAT_TUNING, ENEMY_STATS, GRID_PRESETS } from './balance';
import {
  absorbIncomingDamage,
  enemyIntentThreatensPos,
  findLineTarget,
  isEnemyDueThisTurn,
  previewPlayerAttack,
} from './combat';
import {
  addPos,
  expandArena,
  findDieAt,
  findEnemyAt,
  getAdjacent8Cells,
  getBombBlastCells,
  getCellsInManhattanRadius,
  getCorePos,
  getCrossCells,
  getTridentCells,
  isAbovePos,
  isAdjacent,
  isBombHazardAt,
  isDiagonalAdjacent,
  isDiagonalStepBlockedByTerrain,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
  isVoidAt,
  isWallAt,
  NEIGHBOR_ORDER,
  rayCellsUntilWall,
} from './grid';
import { findMergePair, getMergedLevel } from './merging';
import { canMoveDie } from './movement';
import {
  chooseInitialRhinoHeading,
  chooseNextRhinoHeading,
  computeDistanceField,
  planEnemyIntent,
} from './pathing';
import { nextRandom, rollDie } from './rng';
import { isValidPlacementCell } from './supply';
import type {
  BattleOutcome,
  Enemy,
  EnemyIntentPlan,
  EnemyKind,
  EnemyMultiHitResult,
  EnemyStrikeKind,
  GameAction,
  GameEvent,
  GameState,
  Hazard,
  HazardKind,
  PierceTargetResult,
  PlayerDie,
  Pos,
  Projectile,
  RackSlot,
  ReducerResult,
  WaveDef,
} from './types';
import {
  addNextTurnPower,
  applyTactic,
  combineDieBuffs,
  consumeAttackBuffs,
  emptyDieBuffs,
  expireNextTurnBuffs,
  getDieBasePower,
  getTacticOffers,
  hasCatalyst,
  isAdjacentToCore,
  isEndless,
  TACTIC_TUNING,
  type TacticId,
} from './tactics';
import { getWaveForRun } from './waveDirector';
import { getLabWave } from './waves';

function unchanged(state: GameState): ReducerResult {
  return { state, events: [], changed: false };
}

/** Any event that removes HP from a player die or the Core. */
export function eventDamagesPlayer(event: GameEvent): boolean {
  switch (event.type) {
    case 'battle':
      return event.enemyAttack > 0;
    case 'pierce':
      return event.targets.some((target) => target.returnDamage > 0) || event.dieHpAfter < event.dieHpBefore;
    case 'enemyShot':
    case 'projectileHit':
      return event.target !== 'wall' && event.damage > 0;
    case 'enemyFlame':
      return event.target !== 'wall' && event.damage > 0;
    case 'enemyMultiAttack':
    case 'bombExploded':
      return event.hits.some((hit) => hit.damage > 0);
    case 'hazardTriggered':
      return event.amount > 0;
    case 'coreDamaged':
      return event.amount > 0;
    default:
      return false;
  }
}

export function eventsDamagePlayer(events: readonly GameEvent[]): boolean {
  return events.some(eventDamagesPlayer);
}

/** True only for events that remove HP from the Core. */
export function eventDamagesCore(event: GameEvent): boolean {
  return event.type === 'coreDamaged' && event.amount > 0;
}

export function eventsDamageCore(events: readonly GameEvent[]): boolean {
  return events.some(eventDamagesCore);
}

function removeEnemyById(state: GameState, enemyId: number): Enemy | null {
  const index = state.enemies.findIndex((enemy) => enemy.id === enemyId);
  if (index < 0) {
    return null;
  }
  const [removed] = state.enemies.splice(index, 1);
  return removed ?? null;
}

function removeDieById(state: GameState, dieId: number): void {
  const before = state.dice.length;
  state.dice = state.dice.filter((die) => die.id !== dieId);
  if (state.puzzleId !== null && state.dice.length < before) {
    state.puzzleDiceLost = (state.puzzleDiceLost ?? 0) + 1;
  }
}

/** Removes a friendly die and triggers friendly-death catalysts on the remaining dice. */
function killDie(state: GameState, dieId: number, _events: GameEvent[]): void {
  const dying = state.dice.find((die) => die.id === dieId);
  const pos = dying ? { ...dying.pos } : null;
  removeDieById(state, dieId);
  if (!dying || !pos || state.puzzleId !== null || state.labMode) {
    return;
  }
  if (hasCatalyst(state, 'deathThroes')) {
    const adjacent = getAdjacent8Cells(state.grid, pos);
    for (const die of state.dice) {
      if (adjacent.some((cell) => isSamePos(cell, die.pos))) {
        die.buffs.powerNext += TACTIC_TUNING.deathThroesPower;
      }
    }
  }
  if (hasCatalyst(state, 'vengeance')) {
    for (const die of state.dice) {
      die.buffs.powerNext += TACTIC_TUNING.vengeancePower;
    }
  }
}

function removeProjectileById(state: GameState, projectileId: number): void {
  state.projectiles = state.projectiles.filter((projectile) => projectile.id !== projectileId);
}

function battleOutcome(enemyRemoved: boolean, dieRemoved: boolean): BattleOutcome {
  if (enemyRemoved && dieRemoved) {
    return 'tie';
  }
  if (enemyRemoved) {
    return 'dieWins';
  }
  if (dieRemoved) {
    return 'enemyWins';
  }
  return 'bothSurvive';
}

/** Staggers multi-turn enemies so their first moves don't all land on the same turn. */
function initialEnemyCountdown(speed: number, spawnIndex: number): number {
  if (speed <= 1) {
    return 1;
  }
  return speed - (spawnIndex % speed);
}

function spawnHazard(
  state: GameState,
  kind: HazardKind,
  pos: Pos,
  damage: number,
  duration: number,
  events: GameEvent[],
): void {
  const existing = state.hazards.find((hazard) => hazard.kind === kind && isSamePos(hazard.pos, pos));
  if (existing) {
    existing.turnsLeft = duration;
    existing.createdAtAction = state.actionsTaken;
    existing.damage = Math.max(existing.damage, damage);
    events.push({
      type: 'hazardCreated',
      hazardId: existing.id,
      kind,
      pos: { ...existing.pos },
      turnsLeft: existing.turnsLeft,
      damage: existing.damage,
    });
    return;
  }
  const hazard: Hazard = {
    id: state.nextId,
    kind,
    pos: { ...pos },
    turnsLeft: duration,
    damage,
    createdAtAction: state.actionsTaken,
  };
  state.nextId += 1;
  state.hazards.push(hazard);
  events.push({
    type: 'hazardCreated',
    hazardId: hazard.id,
    kind,
    pos: { ...hazard.pos },
    turnsLeft: hazard.turnsLeft,
    damage: hazard.damage,
  });
}

function createPoisonCloud(state: GameState, enemy: Enemy, events: GameEvent[]): void {
  const radius = ENEMY_STATS[enemy.kind].deathPoisonRadius;
  if (radius <= 0) {
    return;
  }
  for (const pos of getCellsInManhattanRadius(state.grid, enemy.pos, radius)) {
    spawnHazard(state, 'poison', pos, BALANCE.poisonDamage, BALANCE.poisonDuration, events);
  }
}

function handleEnemyDeathEffects(state: GameState, enemy: Enemy, events: GameEvent[]): void {
  if (hasCatalyst(state, 'soulHarvest')) {
    const adjacent = getAdjacent8Cells(state.grid, enemy.pos);
    for (const die of state.dice) {
      if (adjacent.some((cell) => isSamePos(cell, die.pos))) {
        die.buffs.powerNext += TACTIC_TUNING.soulHarvestPower;
      }
    }
  }
  createPoisonCloud(state, enemy, events);
  const stats = ENEMY_STATS[enemy.kind];
  if (stats.deathBombFuse > 0) {
    spawnHazard(
      state,
      'bomb',
      enemy.pos,
      stats.deathBombDamage,
      stats.deathBombFuse,
      events,
    );
  }
  const spawnKind = stats.deathSpawnKind;
  if (!spawnKind) {
    return;
  }
  const spawned: Enemy[] = [];
  for (const delta of NEIGHBOR_ORDER) {
    const pos = addPos(enemy.pos, delta);
    if (
      !isInBounds(state.grid, pos) ||
      isSamePos(pos, state.core.pos) ||
      findDieAt(state.dice, pos) ||
      findEnemyAt(state.enemies, pos) ||
      isTerrainBlocked(state.terrain, pos) ||
      state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) ||
      state.hazards.some((hazard) => isSamePos(hazard.pos, pos))
    ) {
      continue;
    }
    const childStats = ENEMY_STATS[spawnKind];
    const child: Enemy = {
      id: state.nextId,
      kind: spawnKind,
      pos: { ...pos },
      hp: childStats.hp,
      maxHp: childStats.hp,
      attack: childStats.attack,
      speed: childStats.speed,
      countdown: childStats.speed,
      intent: null,
    };
    state.nextId += 1;
    state.enemies.push(child);
    spawned.push(child);
    events.push({
      type: 'enemySpawned',
      enemyId: child.id,
      kind: child.kind,
      pos: { ...child.pos },
      hp: child.hp,
      attack: child.attack,
    });
  }
  for (const child of spawned) {
    child.intent = planEnemyIntent(state, child);
  }
}

function applyIntimidatingKill(state: GameState, killedEnemies: readonly Enemy[]): void {
  if (!hasCatalyst(state, 'intimidatingKill')) {
    return;
  }
  for (const killed of killedEnemies) {
    const adjacent = getAdjacent8Cells(state.grid, killed.pos);
    for (const enemy of state.enemies) {
      if (adjacent.some((cell) => isSamePos(cell, enemy.pos))) {
        enemy.countdown += TACTIC_TUNING.intimidatingKillStagger;
      }
    }
  }
}

function applyPostAttackCatalystRewards(
  state: GameState,
  die: PlayerDie,
  anyOutside: boolean,
  anyInside: boolean,
  kills: number,
): void {
  if (hasCatalyst(state, 'sidestepGuard') && anyOutside) {
    die.buffs.blockNext += TACTIC_TUNING.sidestepGuardBlock;
  }
  if (anyInside) {
    if (hasCatalyst(state, 'brawler')) {
      die.buffs.powerNext += TACTIC_TUNING.brawlerPower;
    }
    if (hasCatalyst(state, 'toeToToe')) {
      die.buffs.blockNext += TACTIC_TUNING.toeToToeBlock;
    }
    if (hasCatalyst(state, 'pressForward')) {
      die.buffs.strideCharges += TACTIC_TUNING.pressForwardStrideCharges;
    }
    if (hasCatalyst(state, 'intoTheBreach')) {
      state.extraActions += TACTIC_TUNING.intoTheBreachExtraActions;
    }
  }
  if (kills > 0 && hasCatalyst(state, 'killersStride')) {
    die.buffs.strideCharges += TACTIC_TUNING.killersStrideCharges;
  }
}

function isInvincible(state: GameState): boolean {
  return state.debugMode && state.cantLose;
}

function applyCoreDamage(state: GameState, amount: number): number {
  let damage = amount;
  if (damage > 0 && state.core.wardNext > 0) {
    state.core.wardNext -= 1;
    damage = 0;
  }
  state.core.hp = Math.max(isInvincible(state) ? 1 : 0, state.core.hp - damage);
  if (damage > 0 && isEndless(state) && hasCatalyst(state, 'coreSurge')) {
    state.extraActions += TACTIC_TUNING.coreSurgeExtraActions;
  }
  return damage;
}

function isCoreDefeated(state: GameState): boolean {
  return !isInvincible(state) && state.core.hp <= 0;
}

function damageCore(
  state: GameState,
  amount: number,
  enemyId: number | null,
  enemyPos: Pos,
  events: GameEvent[],
): boolean {
  if (amount <= 0) {
    return false;
  }
  const actual = applyCoreDamage(state, amount);
  if (actual <= 0) {
    return false;
  }
  events.push({ type: 'coreDamaged', enemyId, enemyPos: { ...enemyPos }, amount: actual, hp: state.core.hp });
  if (isCoreDefeated(state)) {
    state.phase = 'defeat';
    events.push({ type: 'defeat' });
    return true;
  }
  return false;
}

/** Applies one incoming hit to a die, consuming Block/Ward and triggering defense catalysts. */
function applyIncomingDamageToDie(state: GameState, die: PlayerDie, raw: number): number {
  const hpBefore = die.hp;
  const { damage, absorbedBy } = absorbIncomingDamage(state, die, raw);
  die.hp = Math.max(0, hpBefore - damage);
  if (state.puzzleId === null && !state.labMode) {
    if (absorbedBy !== null && hasCatalyst(state, 'counterweight')) {
      die.buffs.powerNext += TACTIC_TUNING.counterweightPower;
    }
    if (damage > 0 && die.hp > 0 && hasCatalyst(state, 'bloodiedFury')) {
      die.buffs.powerNext += TACTIC_TUNING.bloodiedFuryPower;
    }
    if (damage > 0 && die.hp > 0 && hasCatalyst(state, 'recoveryStride')) {
      die.buffs.strideCharges += TACTIC_TUNING.recoveryStrideCharges;
    }
  }
  return damage;
}

function healDie(
  _state: GameState,
  die: PlayerDie,
  amount: number,
  events: GameEvent[],
): void {
  if (amount <= 0 || die.hp <= 0 || die.hp >= die.level) {
    return;
  }
  const before = die.hp;
  die.hp = Math.min(die.level, die.hp + amount);
  const healed = die.hp - before;
  if (healed > 0) {
    events.push({ type: 'dieHealed', dieId: die.id, pos: { ...die.pos }, amount: healed, hp: die.hp });
  }
}

function healCore(state: GameState, amount: number, events: GameEvent[]): void {
  if (amount <= 0 || state.core.hp >= state.core.maxHp) {
    return;
  }
  const before = state.core.hp;
  state.core.hp = Math.min(state.core.maxHp, state.core.hp + amount);
  const healed = state.core.hp - before;
  if (healed > 0) {
    events.push({ type: 'coreHealed', amount: healed, hp: state.core.hp });
  }
}

function applyFireOnEnter(state: GameState, die: PlayerDie, events: GameEvent[]): void {
  const fires = state.hazards.filter((hazard) => hazard.kind === 'fire' && isSamePos(hazard.pos, die.pos));
  for (const hazard of fires) {
    const hpBefore = die.hp;
    const amount = applyIncomingDamageToDie(state, die, hazard.damage);
    events.push({
      type: 'hazardTriggered',
      hazardId: hazard.id,
      kind: 'fire',
      pos: { ...hazard.pos },
      dieId: die.id,
      dieHpBefore: hpBefore,
      dieHpAfter: die.hp,
      amount,
    });
    if (die.hp <= 0) {
      killDie(state, die.id, events);
      break;
    }
  }
}

function isCellFreeForEnemySpawn(state: GameState, pos: Pos): boolean {
  if (!isInBounds(state.grid, pos)) {
    return false;
  }
  if (isSamePos(pos, state.core.pos) || isTerrainBlocked(state.terrain, pos)) {
    return false;
  }
  if (findDieAt(state.dice, pos) || findEnemyAt(state.enemies, pos)) {
    return false;
  }
  if (
    state.hazards.some((hazard) => isSamePos(hazard.pos, pos)) ||
    state.projectiles.some((projectile) => isSamePos(projectile.pos, pos))
  ) {
    return false;
  }
  return true;
}

/**
 * Avoids overlapping a player die by preferring free cells above, then beside,
 * and only below when the displaced die is on the top row.
 */
export function findSafeEnemySpawnPos(
  state: GameState,
  desired: Pos,
  requireParity = false,
): Pos | null {
  if (isCellFreeForEnemySpawn(state, desired)) {
    return { ...desired };
  }
  const displacedDie = findDieAt(state.dice, desired);
  const coreParity = (state.core.pos.c + state.core.pos.r) % 2;
  const candidates: Array<{ pos: Pos; tier: number; distance: number }> = [];
  for (let r = 0; r < state.grid.rows; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (!isCellFreeForEnemySpawn(state, pos)) {
        continue;
      }
      if (requireParity && (c + r) % 2 !== coreParity) {
        continue;
      }
      let tier: number;
      if (r < desired.r) {
        tier = 0;
      } else if (r === desired.r && c !== desired.c) {
        tier = 1;
      } else if (r > desired.r) {
        if (displacedDie?.pos.r !== 0) {
          continue;
        }
        tier = 2;
      } else {
        continue;
      }
      candidates.push({
        pos,
        tier,
        distance: Math.abs(c - desired.c) + Math.abs(r - desired.r),
      });
    }
  }
  candidates.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.distance - b.distance ||
      a.pos.r - b.pos.r ||
      a.pos.c - b.pos.c,
  );
  return candidates[0] ? { ...candidates[0].pos } : null;
}

function randomFreeUpperCell(state: GameState, seedExtra: number): Pos | null {
  const cells: Pos[] = [];
  const rowLimit = Math.min(2, state.grid.rows);
  for (let r = 0; r < rowLimit; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (isCellFreeForEnemySpawn(state, pos)) {
        cells.push(pos);
      }
    }
  }
  if (cells.length === 0) {
    return null;
  }
  let rngState =
    (state.seed ^
      Math.imul(state.actionsTaken + 1, 0x9e3779b1) ^
      Math.imul(state.nextId + 1, 0x85ebca6b) ^
      Math.imul(seedExtra + 1, 0xc2b2ae35)) >>>
    0;
  const step = nextRandom(rngState);
  rngState = step.state;
  const index = Math.floor(step.value * cells.length);
  return { ...(cells[Math.min(cells.length - 1, index)] ?? cells[0]!) };
}

function teleportEnemyAfterHit(state: GameState, enemy: Enemy, events: GameEvent[]): void {
  if (!ENEMY_STATS[enemy.kind].teleportsWhenHit || enemy.hp <= 0) {
    return;
  }
  if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
    return;
  }
  const destination = randomFreeUpperCell(state, enemy.id);
  if (!destination) {
    return;
  }
  const from = { ...enemy.pos };
  enemy.pos = { ...destination };
  enemy.intent = planEnemyIntent(state, enemy);
  events.push({
    type: 'enemyTeleported',
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    from,
    to: { ...enemy.pos },
  });
}

function spawnWave(state: GameState, wave: WaveDef, events: GameEvent[]): void {
  events.push({
    type: 'waveSpawned',
    waveIndex: state.waveIndex,
    label: wave.label,
    isBoss: wave.isBoss === true,
    twist: wave.twist ?? null,
  });
  const spawned: Enemy[] = [];
  wave.spawns.forEach((spawn, index) => {
    const stats = ENEMY_STATS[spawn.kind];
    const safePos = findSafeEnemySpawnPos(state, spawn.pos, stats.diagonalMovement);
    if (!safePos) {
      return;
    }
    const hp = stats.hp + (spawn.hpBonus ?? 0);
    const enemy: Enemy = {
      id: state.nextId,
      kind: spawn.kind,
      pos: safePos,
      hp,
      maxHp: hp,
      attack: stats.attack + (spawn.attackBonus ?? 0),
      speed: stats.speed,
      countdown: initialEnemyCountdown(stats.speed, index),
      intent: null,
      elite: spawn.elite === true,
    };
    if (stats.behavior === 'rhino') {
      enemy.heading = chooseInitialRhinoHeading(state, enemy.pos);
      enemy.restTurns = 0;
    }
    state.nextId += 1;
    state.enemies.push(enemy);
    spawned.push(enemy);
    events.push({
      type: 'enemySpawned',
      enemyId: enemy.id,
      kind: enemy.kind,
      pos: { ...enemy.pos },
      hp: enemy.hp,
      attack: enemy.attack,
    });
  });
  for (const enemy of spawned) {
    enemy.intent = planEnemyIntent(state, enemy);
  }
  if (isEndless(state)) {
    if (hasCatalyst(state, 'coreSentinel')) {
      for (const die of state.dice) {
        if (isAdjacentToCore(state, die.pos)) {
          die.buffs.blockNext += TACTIC_TUNING.coreSentinelBlock;
        }
      }
    }
    if (hasCatalyst(state, 'waveRunner')) {
      for (const die of state.dice) {
        die.buffs.strideCharges += TACTIC_TUNING.waveRunnerStrideCharges;
      }
    }
    if (hasCatalyst(state, 'headStart')) {
      state.extraActions += TACTIC_TUNING.headStartExtraActions;
    }
  }
}

function createStateForWave(
  seed: number,
  waveIndex: number,
  wave: WaveDef,
  labMode = false,
): GameState {
  const normalizedSeed = seed >>> 0;
  const grid = { ...GRID_PRESETS[wave.grid] };
  const corePos = getCorePos(grid);
  const rack: RackSlot[] = Array.from({ length: BALANCE.rackSlots }, () => ({
    die: null,
    fillTurns: 0,
  }));
  let rngState = normalizedSeed;
  for (let i = 0; i < Math.min(BALANCE.initialRackDice, rack.length); i += 1) {
    const roll = rollDie(rngState);
    rngState = roll.state;
    const slot = rack[i];
    if (slot) {
      slot.die = roll.value;
    }
  }
  const state: GameState = {
    seed: normalizedSeed,
    rngState,
    nextId: 1,
    grid,
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, wardNext: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    terrain: (wave.terrain ?? []).map((tile) => ({ kind: tile.kind, pos: { ...tile.pos } })),
    rack,
    catalysts: [],
    pendingTacticOffers: null,
    actionsTaken: 0,
    extraActions: 0,
    waveIndex,
    phase: 'playing',
    debugMode: false,
    cantLose: true,
    labMode,
    puzzleId: null,
    puzzleTitle: null,
  };
  spawnWave(state, wave, []);
  return state;
}

export function createInitialState(seed: number = BALANCE.startingSeed): GameState {
  return createStateForWave(seed, 0, getWaveForRun(seed, 0));
}

export function createLabState(kind: EnemyKind, seed: number = BALANCE.startingSeed): GameState {
  return createStateForWave(seed, 0, getLabWave(kind), true);
}

function enemyReturnRaw(enemy: Enemy, diePos: Pos): number {
  if (COMBAT_TUNING.safeWindow && (!isEnemyDueThisTurn(enemy) || !enemyIntentThreatensPos(enemy, diePos))) {
    return 0;
  }
  return enemy.attack;
}

function applyPlayerAttack(
  state: GameState,
  die: PlayerDie,
  to: Pos,
  events: GameEvent[],
): boolean {
  const preview = previewPlayerAttack(state, die.pos, to);
  if (!preview) {
    return false;
  }
  const dieHpBefore = die.hp;
  const diePos: Pos = { ...die.pos };
  const dieId = die.id;
  const dieLevel = die.level;
  const dieWasFull = die.hp === die.level;
  const staggerAmount = die.buffs.staggerNext;
  const leechAmount = die.buffs.leechNext;
  const endless = state.puzzleId === null && !state.labMode;
  let returnDamageTotal = 0;
  const killedEnemies: Enemy[] = [];

  if (endless) {
    if (preview.kind === 'diagonal') {
      die.buffs.diagonalCharges = Math.max(0, die.buffs.diagonalCharges - 1);
    } else if (preview.kind === 'pierce') {
      die.buffs.pierceCharges = Math.max(0, die.buffs.pierceCharges - 1);
    }
  }

  if (preview.kind === 'pierce') {
    const targets: PierceTargetResult[] = [];
    const targetEnemies: Array<{ enemy: Enemy; survived: boolean; damaged: boolean }> = [];
    let anyDamage = false;
    let anyAbove = false;
    let anyOutside = false;
    let anyInside = false;

    for (const target of preview.targets) {
      const enemy = state.enemies.find((candidate) => candidate.id === target.enemyId);
      if (!enemy) {
        continue;
      }
      enemy.hp = target.enemyHpAfter;
      if (target.enemyHpBefore > target.enemyHpAfter) {
        anyDamage = true;
      }
      if (isAbovePos(diePos, enemy.pos)) {
        anyAbove = true;
      }
      if (enemyIntentThreatensPos(enemy, diePos)) {
        anyInside = true;
      } else {
        anyOutside = true;
      }
      targets.push({
        enemyId: enemy.id,
        enemyPos: { ...enemy.pos },
        enemyAttack: target.enemyAttack,
        enemyHpBefore: target.enemyHpBefore,
        enemyHpAfter: target.enemyHpAfter,
        attackDamage: target.attackDamage,
        returnDamage: target.returnDamage,
        enemyRemoved: target.enemyRemoved,
      });
      targetEnemies.push({
        enemy,
        survived: !target.enemyRemoved,
        damaged: target.enemyHpBefore > target.enemyHpAfter,
      });
      if (target.enemyRemoved) {
        const removed = removeEnemyById(state, enemy.id);
        if (removed) {
          killedEnemies.push(removed);
        }
      }
    }

    consumeAttackBuffs(die);

    for (const entry of targetEnemies) {
      const raw = enemyReturnRaw(entry.enemy, diePos);
      if (raw > 0) {
        returnDamageTotal += applyIncomingDamageToDie(state, die, raw);
      }
    }
    let dieTo: Pos | null = null;
    if (preview.dieAdvances && preview.dieTo && die.hp > 0) {
      die.pos = { ...preview.dieTo };
      dieTo = { ...preview.dieTo };
    }
    applyIntimidatingKill(state, killedEnemies);
    for (const killed of killedEnemies) {
      handleEnemyDeathEffects(state, killed, events);
    }
    if (isEndless(state) && hasCatalyst(state, 'killChain') && killedEnemies.length > 0) {
      state.extraActions += TACTIC_TUNING.killChainExtraActions * killedEnemies.length;
    }
    if (staggerAmount > 0) {
      for (const entry of targetEnemies) {
        if (entry.survived) {
          const survivor = state.enemies.find((candidate) => candidate.id === entry.enemy.id);
          if (survivor) {
            survivor.countdown += staggerAmount;
          }
        }
      }
    }
    if (die.hp > 0) {
      if (hasCatalyst(state, 'rampage')) {
        die.buffs.powerNext += TACTIC_TUNING.rampagePower;
      }
      if (hasCatalyst(state, 'executionersChain') && killedEnemies.length > 0) {
        die.buffs.powerNext += TACTIC_TUNING.executionersChainPower * killedEnemies.length;
      }
      if (hasCatalyst(state, 'plunge') && anyAbove) {
        healDie(state, die, TACTIC_TUNING.plungeHeal, events);
      }
      if (leechAmount > 0 && anyDamage) {
        healDie(state, die, leechAmount, events);
      }
      if (hasCatalyst(state, 'opportunist') && anyOutside) {
        die.buffs.powerNext += TACTIC_TUNING.opportunistPower;
      }
      if (hasCatalyst(state, 'keenEdge') && dieWasFull) {
        die.buffs.powerNext += TACTIC_TUNING.keenEdgePower;
      }
      applyPostAttackCatalystRewards(state, die, anyOutside, anyInside, killedEnemies.length);
    }

    const dieRemoved = die.hp <= 0;
    const dieHpAfter = die.hp;
    if (dieRemoved) {
      killDie(state, die.id, events);
    }
    events.push({
      type: 'pierce',
      dieId,
      diePos,
      dieTo,
      dieLevel,
      dieHpBefore,
      dieHpAfter,
      dir: { ...preview.dir },
      targets,
      dieRemoved,
      dieAttack: preview.dieAttack,
    });
    for (const entry of targetEnemies) {
      if (entry.survived && entry.damaged) {
        teleportEnemyAfterHit(state, entry.enemy, events);
      }
    }
    return true;
  }

  const enemy = state.enemies.find((candidate) => candidate.id === preview.enemyId);
  if (!enemy) {
    return false;
  }
  const enemyKind = enemy.kind;
  const enemyPos: Pos = { ...enemy.pos };
  const anyDamage = preview.enemyHpBefore > preview.enemyHpAfter;
  const anyAbove = isAbovePos(diePos, enemyPos);
  const anyInside = enemyIntentThreatensPos(enemy, diePos);
  const anyOutside = !anyInside;
  enemy.hp = preview.enemyHpAfter;

  if (preview.enemyRemoved) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      killedEnemies.push(removed);
    }
  }

  consumeAttackBuffs(die);
  const rawReturn = enemyReturnRaw(enemy, diePos);
  if (rawReturn > 0) {
    returnDamageTotal = applyIncomingDamageToDie(state, die, rawReturn);
  }
  let dieTo: Pos | null = null;
  if (preview.dieAdvances && die.hp > 0) {
    die.pos = { ...enemyPos };
    dieTo = { ...enemyPos };
  }
  applyIntimidatingKill(state, killedEnemies);
  for (const killed of killedEnemies) {
    handleEnemyDeathEffects(state, killed, events);
  }
  if (isEndless(state) && hasCatalyst(state, 'killChain') && killedEnemies.length > 0) {
    state.extraActions += TACTIC_TUNING.killChainExtraActions * killedEnemies.length;
  }
  if (staggerAmount > 0 && !preview.enemyRemoved) {
    const survivor = state.enemies.find((candidate) => candidate.id === preview.enemyId);
    if (survivor) {
      survivor.countdown += staggerAmount;
    }
  }
  if (die.hp > 0) {
    if (hasCatalyst(state, 'rampage')) {
      die.buffs.powerNext += TACTIC_TUNING.rampagePower;
    }
    if (hasCatalyst(state, 'executionersChain') && killedEnemies.length > 0) {
      die.buffs.powerNext += TACTIC_TUNING.executionersChainPower * killedEnemies.length;
    }
    if (hasCatalyst(state, 'plunge') && anyAbove) {
      healDie(state, die, TACTIC_TUNING.plungeHeal, events);
    }
    if (leechAmount > 0 && anyDamage) {
      healDie(state, die, leechAmount, events);
    }
    if (hasCatalyst(state, 'opportunist') && anyOutside) {
      die.buffs.powerNext += TACTIC_TUNING.opportunistPower;
    }
    if (hasCatalyst(state, 'keenEdge') && dieWasFull) {
      die.buffs.powerNext += TACTIC_TUNING.keenEdgePower;
    }
    applyPostAttackCatalystRewards(state, die, anyOutside, anyInside, killedEnemies.length);
  }

  const dieRemoved = die.hp <= 0;
  const dieHpAfter = die.hp;
  if (dieRemoved) {
    killDie(state, die.id, events);
  }
  events.push({
    type: 'battle',
    attacker: 'die',
    attackKind: preview.kind,
    enemyId: preview.enemyId,
    enemyKind,
    enemyPos,
    enemyHpBefore: preview.enemyHpBefore,
    enemyHpAfter: preview.enemyHpAfter,
    enemyTo: null,
    dieId,
    diePos,
    dieLevel,
    dieHpBefore,
    dieHpAfter,
    dieTo,
    dieAttack: preview.dieAttack,
    enemyAttack: returnDamageTotal,
    safeWindow: preview.safeWindow,
    outcome: battleOutcome(preview.enemyRemoved, dieRemoved),
  });
  if (!preview.enemyRemoved && anyDamage) {
    teleportEnemyAfterHit(state, enemy, events);
  }
  return true;
}

function resolveEnemyAttack(
  state: GameState,
  enemy: Enemy,
  die: PlayerDie,
  attackKind: 'melee' | 'diagonal',
  events: GameEvent[],
): void {
  const enemyId = enemy.id;
  const enemyKind = enemy.kind;
  const enemyPos: Pos = { ...enemy.pos };
  const dieId = die.id;
  const diePos: Pos = { ...die.pos };
  const dieLevel = die.level;
  const enemyHpBefore = enemy.hp;
  const dieHpBefore = die.hp;
  const dieAttack = getDieBasePower(state, die);
  const enemyHpAfter = Math.max(0, enemyHpBefore - dieAttack);
  const enemyRemoved = enemyHpAfter <= 0;
  enemy.hp = enemyHpAfter;

  const enemyAttack = applyIncomingDamageToDie(state, die, enemy.attack);
  const dieHpAfter = die.hp;
  const dieRemoved = dieHpAfter <= 0;
  if (dieRemoved) {
    killDie(state, die.id, events);
  }

  let enemyTo: Pos | null = null;
  if (!enemyRemoved && dieRemoved && attackKind === 'melee') {
    enemy.pos = { ...diePos };
    enemyTo = { ...diePos };
    if (ENEMY_STATS[enemy.kind].leavesFire) {
      spawnHazard(state, 'fire', enemyPos, BALANCE.fireDamage, BALANCE.fireDuration, events);
    }
  }
  if (enemyRemoved) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      handleEnemyDeathEffects(state, removed, events);
    }
  }

  events.push({
    type: 'battle',
    attacker: 'enemy',
    attackKind,
    enemyId,
    enemyKind,
    enemyPos,
    enemyHpBefore,
    enemyHpAfter,
    enemyTo,
    dieId,
    diePos,
    dieLevel,
    dieHpBefore,
    dieHpAfter,
    dieTo: null,
    dieAttack,
    enemyAttack,
    safeWindow: false,
    outcome: battleOutcome(enemyRemoved, dieRemoved),
  });
}

function resolveEnemyMultiAttack(
  state: GameState,
  enemy: Enemy,
  attackKind: 'trident' | 'cross',
  dir: Pos | null,
  cells: readonly Pos[],
  events: GameEvent[],
): void {
  const enemyId = enemy.id;
  const enemyKind = enemy.kind;
  const enemyPos: Pos = { ...enemy.pos };
  const enemyHpBefore = enemy.hp;
  const hits: EnemyMultiHitResult[] = [];
  let coreHitPos: Pos | null = null;
  let coreDamageAmount = 0;
  const killedDieIds: number[] = [];

  for (const cell of cells) {
    if (isSamePos(cell, state.core.pos)) {
      const amount = applyCoreDamage(state, enemy.attack);
      coreDamageAmount = amount;
      hits.push({
        pos: { ...cell },
        target: 'core',
        dieId: null,
        dieHpBefore: null,
        dieHpAfter: null,
        returnDamage: 0,
        damage: amount,
        coreHp: state.core.hp,
      });
      coreHitPos = { ...cell };
      continue;
    }
    const die = findDieAt(state.dice, cell);
    if (!die) {
      continue;
    }
    const dieHpBefore = die.hp;
    const damage = applyIncomingDamageToDie(state, die, enemy.attack);
    const dieHpAfter = die.hp;
    hits.push({
      pos: { ...die.pos },
      target: 'die',
      dieId: die.id,
      dieHpBefore,
      dieHpAfter,
      returnDamage: getDieBasePower(state, die),
      damage,
      coreHp: null,
    });
    if (dieHpAfter <= 0) {
      killedDieIds.push(die.id);
    }
  }

  let totalReturnDamage = 0;
  for (const hit of hits) {
    totalReturnDamage += hit.returnDamage;
  }
  for (const dieId of killedDieIds) {
    killDie(state, dieId, events);
  }

  const enemyHpAfter = Math.max(0, enemyHpBefore - totalReturnDamage);
  enemy.hp = enemyHpAfter;
  const enemyRemoved = enemyHpAfter <= 0;
  if (enemyRemoved) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      handleEnemyDeathEffects(state, removed, events);
    }
  }

  events.push({
    type: 'enemyMultiAttack',
    attackKind,
    enemyId,
    enemyKind,
    enemyPos,
    enemyHpBefore,
    enemyHpAfter,
    enemyRemoved,
    dir: dir ? { ...dir } : null,
    cells: cells.map((cell) => ({ ...cell })),
    hits,
  });

  if (coreHitPos) {
    events.push({
      type: 'coreDamaged',
      enemyId,
      enemyPos: { ...enemyPos },
      amount: coreDamageAmount,
      hp: state.core.hp,
    });
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  }
}

function resolveEnemyFlame(
  state: GameState,
  enemy: Enemy,
  dir: Pos,
  events: GameEvent[],
): void {
  const fireCells = rayCellsUntilWall(state.grid, state.terrain, enemy.pos, dir).filter(
    (cell) => !isVoidAt(state.terrain, cell),
  );
  for (const cell of fireCells) {
    spawnHazard(state, 'fire', cell, BALANCE.fireDamage, BALANCE.fireDuration, events);
  }

  const target = findLineTarget(state, enemy.pos, dir);
  let targetPos: Pos | null = null;
  let targetKind: 'die' | 'core' | 'wall' = 'wall';
  let dieId: number | null = null;
  let dieHpBefore: number | null = null;
  let dieHpAfter: number | null = null;
  let damage = 0;
  let coreHp: number | null = null;

  if (target?.target === 'core') {
    targetPos = { ...target.pos };
    targetKind = 'core';
    damage = applyCoreDamage(state, enemy.attack);
    coreHp = state.core.hp;
  } else if (target?.target === 'die') {
    const die = findDieAt(state.dice, target.pos);
    if (die) {
      targetPos = { ...target.pos };
      targetKind = 'die';
      dieId = die.id;
      dieHpBefore = die.hp;
      damage = applyIncomingDamageToDie(state, die, enemy.attack);
      dieHpAfter = die.hp;
      if (die.hp <= 0) {
        killDie(state, die.id, events);
      }
    }
  }

  events.push({
    type: 'enemyFlame',
    enemyId: enemy.id,
    enemyPos: { ...enemy.pos },
    dir: { ...dir },
    targetPos,
    target: targetKind,
    dieId,
    dieHpBefore,
    dieHpAfter,
    damage,
    coreHp,
    fireCells: fireCells.map((cell) => ({ ...cell })),
  });

  if (targetKind === 'core' && targetPos) {
    events.push({
      type: 'coreDamaged',
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      amount: damage,
      hp: state.core.hp,
    });
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  }
}

function resolveEnemyShot(
  state: GameState,
  enemy: Enemy,
  dir: Pos,
  events: GameEvent[],
): void {
  const target = findLineTarget(state, enemy.pos, dir);
  if (!target) {
    events.push({
      type: 'enemyShot',
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      dir: { ...dir },
      targetPos: null,
      target: 'wall',
      dieId: null,
      dieHpBefore: null,
      dieHpAfter: null,
      damage: 0,
      coreHp: null,
    });
    return;
  }
  if (target.target === 'core') {
    const amount = applyCoreDamage(state, enemy.attack);
    events.push({
      type: 'enemyShot',
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      dir: { ...dir },
      targetPos: { ...target.pos },
      target: 'core',
      dieId: null,
      dieHpBefore: null,
      dieHpAfter: null,
      damage: amount,
      coreHp: state.core.hp,
    });
    events.push({
      type: 'coreDamaged',
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      amount,
      hp: state.core.hp,
    });
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
    return;
  }

  const die = findDieAt(state.dice, target.pos);
  if (!die) {
    return;
  }
  const hpBefore = die.hp;
  const amount = applyIncomingDamageToDie(state, die, enemy.attack);
  events.push({
    type: 'enemyShot',
    enemyId: enemy.id,
    enemyPos: { ...enemy.pos },
    dir: { ...dir },
    targetPos: { ...target.pos },
    target: 'die',
    dieId: die.id,
    dieHpBefore: hpBefore,
    dieHpAfter: die.hp,
    damage: amount,
    coreHp: null,
  });
  if (die.hp <= 0) {
    killDie(state, die.id, events);
  }
}

function resolveProjectileContact(
  state: GameState,
  projectile: Projectile,
  events: GameEvent[],
): boolean {
  if (isSamePos(projectile.pos, state.core.pos)) {
    const amount = applyCoreDamage(state, projectile.damage);
    events.push({
      type: 'projectileHit',
      projectileId: projectile.id,
      pos: { ...projectile.pos },
      target: 'core',
      dieId: null,
      dieHpBefore: null,
      dieHpAfter: null,
      damage: amount,
      coreHp: state.core.hp,
    });
    events.push({
      type: 'coreDamaged',
      enemyId: null,
      enemyPos: { ...projectile.pos },
      amount,
      hp: state.core.hp,
    });
    removeProjectileById(state, projectile.id);
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
    return true;
  }

  const die = findDieAt(state.dice, projectile.pos);
  if (die) {
    const hpBefore = die.hp;
    const amount = applyIncomingDamageToDie(state, die, projectile.damage);
    events.push({
      type: 'projectileHit',
      projectileId: projectile.id,
      pos: { ...projectile.pos },
      target: 'die',
      dieId: die.id,
      dieHpBefore: hpBefore,
      dieHpAfter: die.hp,
      damage: amount,
      coreHp: null,
    });
    removeProjectileById(state, projectile.id);
    if (die.hp <= 0) {
      killDie(state, die.id, events);
    }
    return true;
  }

  return false;
}

function advanceProjectiles(state: GameState, events: GameEvent[]): void {
  const ordered = [...state.projectiles].sort((a, b) => a.id - b.id);
  for (const projectile of ordered) {
    if (state.phase !== 'playing') {
      break;
    }
    if (!state.projectiles.some((candidate) => candidate.id === projectile.id)) {
      continue;
    }
    for (let step = 0; step < projectile.speed; step += 1) {
      const from: Pos = { ...projectile.pos };
      const next = addPos(projectile.pos, projectile.dir);
      if (!isInBounds(state.grid, next) || isWallAt(state.terrain, next)) {
        events.push({
          type: 'projectileHit',
          projectileId: projectile.id,
          pos: isInBounds(state.grid, next) ? { ...next } : from,
          target: 'wall',
          dieId: null,
          dieHpBefore: null,
          dieHpAfter: null,
          damage: 0,
          coreHp: null,
        });
        removeProjectileById(state, projectile.id);
        break;
      }
      projectile.pos = next;
      events.push({
        type: 'projectileMoved',
        projectileId: projectile.id,
        from,
        to: { ...next },
        dir: { ...projectile.dir },
      });
      if (resolveProjectileContact(state, projectile, events)) {
        break;
      }
    }
  }
}

function applyPoisonTicks(state: GameState, events: GameEvent[]): void {
  const poisons = state.hazards.filter((hazard) => hazard.kind === 'poison');
  for (const hazard of poisons) {
    const victims = state.dice.filter((die) => isSamePos(die.pos, hazard.pos));
    for (const die of victims) {
      if (!state.dice.some((candidate) => candidate.id === die.id)) {
        continue;
      }
      const hpBefore = die.hp;
      const amount = applyIncomingDamageToDie(state, die, hazard.damage);
      events.push({
        type: 'hazardTriggered',
        hazardId: hazard.id,
        kind: 'poison',
        pos: { ...hazard.pos },
        dieId: die.id,
        dieHpBefore: hpBefore,
        dieHpAfter: die.hp,
        amount,
      });
      if (die.hp <= 0) {
        killDie(state, die.id, events);
      }
    }
  }
}

function explodeBomb(state: GameState, hazard: Hazard, events: GameEvent[]): void {
  const cells = getBombBlastCells(state.grid, state.terrain, hazard.pos);
  const hits: EnemyMultiHitResult[] = [];
  let coreHitPos: Pos | null = null;
  let coreDamageAmount = 0;

  for (const cell of cells) {
    if (isSamePos(cell, state.core.pos)) {
      const amount = applyCoreDamage(state, hazard.damage);
      coreDamageAmount = amount;
      hits.push({
        pos: { ...cell },
        target: 'core',
        dieId: null,
        dieHpBefore: null,
        dieHpAfter: null,
        returnDamage: 0,
        damage: amount,
        coreHp: state.core.hp,
      });
      coreHitPos = { ...cell };
      continue;
    }
    const die = findDieAt(state.dice, cell);
    if (!die) {
      continue;
    }
    const dieHpBefore = die.hp;
    const damage = applyIncomingDamageToDie(state, die, hazard.damage);
    hits.push({
      pos: { ...die.pos },
      target: 'die',
      dieId: die.id,
      dieHpBefore,
      dieHpAfter: die.hp,
      returnDamage: 0,
      damage,
      coreHp: null,
    });
    if (die.hp <= 0) {
      killDie(state, die.id, events);
    }
  }

  events.push({
    type: 'bombExploded',
    hazardId: hazard.id,
    pos: { ...hazard.pos },
    cells,
    damage: hazard.damage,
    hits,
  });

  if (coreHitPos) {
    events.push({
      type: 'coreDamaged',
      enemyId: null,
      enemyPos: { ...coreHitPos },
      amount: coreDamageAmount,
      hp: state.core.hp,
    });
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  }
}

function ageHazards(state: GameState, events: GameEvent[]): void {
  const remaining: Hazard[] = [];
  for (const hazard of state.hazards) {
    if (hazard.createdAtAction < state.actionsTaken) {
      hazard.turnsLeft -= 1;
    }
    if (hazard.turnsLeft <= 0) {
      if (hazard.kind === 'bomb') {
        explodeBomb(state, hazard, events);
      } else {
        events.push({
          type: 'hazardExpired',
          hazardId: hazard.id,
          kind: hazard.kind,
          pos: { ...hazard.pos },
        });
      }
    } else {
      remaining.push(hazard);
    }
  }
  state.hazards = remaining;
}

function isEnemyPlanValid(state: GameState, enemy: Enemy, plan: EnemyIntentPlan | null): boolean {
  if (!plan) {
    return false;
  }
  if (plan.kind === 'move') {
    if (plan.path.length === 0) {
      return false;
    }
    const stats = ENEMY_STATS[enemy.kind];
    let previous = enemy.pos;
    for (const cell of plan.path) {
      if (
        !isInBounds(state.grid, cell) ||
        isTerrainBlocked(state.terrain, cell) ||
        isBombHazardAt(state, cell)
      ) {
        return false;
      }
      if (stats.diagonalMovement) {
        if (!isDiagonalAdjacent(previous, cell)) {
          return false;
        }
        if (isDiagonalStepBlockedByTerrain(state.terrain, previous, cell)) {
          return false;
        }
      } else if (!isAdjacent(previous, cell)) {
        return false;
      }
      previous = cell;
    }
    return true;
  }
  if (plan.kind === 'diagonal') {
    return isInBounds(state.grid, plan.target) && isDiagonalAdjacent(enemy.pos, plan.target);
  }
  if (plan.kind === 'cross') {
    return true;
  }
  if (plan.kind === 'trident') {
    const dc = Math.abs(plan.dir.c);
    const dr = Math.abs(plan.dir.r);
    if (dc + dr !== 1) {
      return false;
    }
    return getTridentCells(enemy.pos, plan.dir).some(
      (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
    );
  }
  const dc = Math.abs(plan.dir.c);
  const dr = Math.abs(plan.dir.r);
  return dc + dr === 1 && isInBounds(state.grid, addPos(enemy.pos, plan.dir));
}

function pushEnemyStrike(
  events: GameEvent[],
  enemy: Enemy,
  enemyPos: Pos,
  attackKind: EnemyStrikeKind,
  cells: readonly Pos[],
): void {
  events.push({
    type: 'enemyStrike',
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    enemyPos: { ...enemyPos },
    attackKind,
    cells: cells.map((cell) => ({ ...cell })),
  });
}

/** Returns true when another enemy blocked the move before its first step. */
function executeEnemyMove(
  state: GameState,
  enemy: Enemy,
  path: Pos[],
  events: GameEvent[],
): boolean {
  const startPos: Pos = { ...enemy.pos };
  const diagonalMove = ENEMY_STATS[enemy.kind].diagonalMovement;
  let traversed: Pos[] = [];
  let lastStepFrom: Pos = { ...startPos };

  const flushMove = (): void => {
    if (traversed.length === 0) {
      return;
    }
    if (ENEMY_STATS[enemy.kind].leavesFire) {
      let previous = startPos;
      for (const cell of traversed) {
        spawnHazard(state, 'fire', previous, BALANCE.fireDamage, BALANCE.fireDuration, events);
        previous = cell;
      }
    }
    events.push({
      type: 'enemyMoved',
      enemyId: enemy.id,
      from: startPos,
      to: { ...enemy.pos },
      path: traversed.map((cell) => ({ ...cell })),
      hp: enemy.hp,
      attack: enemy.attack,
      speed: enemy.speed,
    });
    traversed = [];
  };

  let moved = false;
  const pushMovementStrike = (): void => {
    if (!moved) {
      return;
    }
    pushEnemyStrike(
      events,
      enemy,
      lastStepFrom,
      diagonalMove ? 'diagonal' : 'melee',
      [enemy.pos],
    );
  };
  for (const cell of path) {
    if (state.phase !== 'playing') {
      break;
    }
    if (isTerrainBlocked(state.terrain, cell) || isBombHazardAt(state, cell)) {
      flushMove();
      if (!moved) {
        events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
      } else {
        pushMovementStrike();
      }
      return false;
    }
    if (isSamePos(cell, state.core.pos)) {
      flushMove();
      const enemyId = enemy.id;
      const enemyPos: Pos = { ...enemy.pos };
      const amount = enemy.attack;
      pushEnemyStrike(events, enemy, enemyPos, diagonalMove ? 'diagonal' : 'melee', [cell]);
      removeEnemyById(state, enemy.id);
      damageCore(state, amount, enemyId, enemyPos, events);
      return false;
    }
    const targetDie = findDieAt(state.dice, cell);
    if (targetDie) {
      flushMove();
      resolveEnemyAttack(state, enemy, targetDie, diagonalMove ? 'diagonal' : 'melee', events);
      return false;
    }
    const blockingEnemy = findEnemyAt(state.enemies, cell);
    if (blockingEnemy && blockingEnemy.id !== enemy.id) {
      flushMove();
      if (!moved) {
        events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
        return true;
      }
      pushMovementStrike();
      return false;
    }
    lastStepFrom = { ...enemy.pos };
    enemy.pos = { ...cell };
    traversed.push({ ...cell });
    moved = true;
  }

  flushMove();
  if (!moved) {
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
  } else {
    pushMovementStrike();
  }
  return false;
}

function executeRhinoAction(
  state: GameState,
  enemy: Enemy,
  events: GameEvent[],
): { keepIntent: boolean; countdown: number } {
  const stop = (): { keepIntent: boolean; countdown: number } => ({
    keepIntent: false,
    countdown: enemy.speed,
  });

  if (!enemy.heading) {
    enemy.heading = chooseInitialRhinoHeading(state, enemy.pos);
  }
  if ((enemy.restTurns ?? 0) > 0) {
    enemy.restTurns = Math.max(0, (enemy.restTurns ?? 0) - 1);
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
    if (enemy.restTurns === 0) {
      enemy.heading = chooseNextRhinoHeading(state, enemy.pos, enemy.heading);
    }
    return stop();
  }

  const heading = enemy.heading;
  const next = addPos(enemy.pos, heading);
  if (
    !isInBounds(state.grid, next) ||
    isTerrainBlocked(state.terrain, next) ||
    isBombHazardAt(state, next)
  ) {
    enemy.restTurns = 1 + ((enemy.id + state.actionsTaken) % 2);
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
    return stop();
  }

  if (isSamePos(next, state.core.pos)) {
    const enemyId = enemy.id;
    const enemyPos: Pos = { ...enemy.pos };
    const amount = enemy.attack;
    pushEnemyStrike(events, enemy, enemyPos, 'melee', [next]);
    removeEnemyById(state, enemy.id);
    damageCore(state, amount, enemyId, enemyPos, events);
    return stop();
  }

  const targetDie = findDieAt(state.dice, next);
  if (targetDie) {
    resolveEnemyAttack(state, enemy, targetDie, 'melee', events);
    return stop();
  }

  const blockingEnemy = findEnemyAt(state.enemies, next);
  if (blockingEnemy && blockingEnemy.id !== enemy.id) {
    enemy.restTurns = 1 + ((enemy.id + state.actionsTaken) % 2);
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
    return stop();
  }

  const from: Pos = { ...enemy.pos };
  enemy.pos = { ...next };
  events.push({
    type: 'enemyMoved',
    enemyId: enemy.id,
    from,
    to: { ...enemy.pos },
    path: [{ ...enemy.pos }],
    hp: enemy.hp,
    attack: enemy.attack,
    speed: enemy.speed,
  });
  return stop();
}

function executeEnemyLaunch(
  state: GameState,
  enemy: Enemy,
  dir: Pos,
  events: GameEvent[],
): void {
  const spawn = addPos(enemy.pos, dir);
  if (!isInBounds(state.grid, spawn)) {
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
    return;
  }
  const projectile: Projectile = {
    id: state.nextId,
    pos: { ...spawn },
    dir: { ...dir },
    damage: enemy.attack,
    speed: Math.max(1, ENEMY_STATS[enemy.kind].projectileSpeed),
  };
  state.nextId += 1;
  state.projectiles.push(projectile);
  events.push({
    type: 'projectileLaunched',
    projectileId: projectile.id,
    enemyId: enemy.id,
    pos: { ...spawn },
    dir: { ...dir },
    damage: projectile.damage,
  });
  resolveProjectileContact(state, projectile, events);
}

function finishEnemyAction(
  state: GameState,
  enemy: Enemy,
  options: { keepIntent?: boolean; countdown?: number } = {},
): void {
  if (state.phase !== 'playing' || !state.enemies.some((candidate) => candidate.id === enemy.id)) {
    return;
  }
  enemy.countdown = options.countdown ?? enemy.speed;
  if (!options.keepIntent) {
    enemy.intent = planEnemyIntent(state, enemy);
  }
}

function advanceAfterClear(state: GameState, events: GameEvent[]): void {
  const clearedIndex = state.waveIndex;
  events.push({ type: 'waveCleared', waveIndex: clearedIndex });
  for (const hazard of state.hazards) {
    events.push({
      type: 'hazardExpired',
      hazardId: hazard.id,
      kind: hazard.kind,
      pos: { ...hazard.pos },
    });
  }
  state.hazards = [];
  state.projectiles = [];

  if (state.labMode) {
    state.phase = 'victory';
    events.push({ type: 'victory' });
    return;
  }

  if (hasCatalyst(state, 'corePlating')) {
    state.core.maxHp += TACTIC_TUNING.corePlatingMaxHp;
    healCore(state, TACTIC_TUNING.corePlatingHeal, events);
  }
  state.phase = 'reward';
  state.pendingTacticOffers = getTacticOffers(state);
}

function handleChooseTactic(state: GameState, tacticId: TacticId): ReducerResult {
  if (state.phase !== 'reward') {
    return unchanged(state);
  }
  if (!state.pendingTacticOffers?.includes(tacticId)) {
    return unchanged(state);
  }

  const clearedIndex = state.waveIndex;
  const clearedWave = getWaveForRun(state.seed, clearedIndex);
  const nextIndex = clearedIndex + 1;
  const nextWave = getWaveForRun(state.seed, nextIndex);
  const next = structuredClone(state);
  const events: GameEvent[] = [{ type: 'tacticChosen', tacticId }];
  next.extraActions = 0;
  applyTactic(next, tacticId, events);
  next.pendingTacticOffers = null;
  next.waveIndex = nextIndex;
  next.phase = 'playing';

  if (clearedWave.expandAfterClear) {
    const targetGrid = GRID_PRESETS[nextWave.grid];
    if (targetGrid.cols !== next.grid.cols || targetGrid.rows !== next.grid.rows) {
      const { dc, dr } = expandArena(next, targetGrid);
      events.push({
        type: 'arenaExpanded',
        grid: { ...next.grid },
        shiftCols: dc,
        shiftRows: dr,
      });
    }
  }

  spawnWave(next, nextWave, events);
  return { state: next, events, changed: true };
}

/**
 * Runs one enemy phase in place: ticks every countdown, advances projectiles,
 * resolves due enemies in deterministic order, ticks hazards, then advances waves.
 */
export function runEnemyPhase(state: GameState, events: GameEvent[]): void {
  if (state.phase !== 'playing' || state.enemies.length === 0) {
    return;
  }

  for (const enemy of state.enemies) {
    enemy.countdown = Math.max(0, enemy.countdown - 1);
  }

  advanceProjectiles(state, events);
  if (state.phase !== 'playing') {
    return;
  }

  const field = computeDistanceField(state);
  const distanceOf = (pos: Pos): number =>
    field.get(`${pos.c},${pos.r}`) ?? Number.POSITIVE_INFINITY;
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

    if (ENEMY_STATS[enemy.kind].behavior === 'rhino') {
      const rhinoResult = executeRhinoAction(state, enemy, events);
      finishEnemyAction(state, enemy, rhinoResult);
      continue;
    }

    let plan = enemy.intent;
    if (!isEnemyPlanValid(state, enemy, plan)) {
      plan = planEnemyIntent(state, enemy);
      enemy.intent = plan;
    }
    if (!plan) {
      events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
      finishEnemyAction(state, enemy);
      continue;
    }

    let keepIntent = false;
    let countdown = enemy.speed;
    switch (plan.kind) {
      case 'move': {
        const blockedBeforeMoving = executeEnemyMove(state, enemy, plan.path, events);
        if (blockedBeforeMoving) {
          keepIntent = true;
          countdown = 1;
        }
        break;
      }
      case 'diagonal': {
        const targetDie = findDieAt(state.dice, plan.target);
        if (targetDie) {
          resolveEnemyAttack(state, enemy, targetDie, 'diagonal', events);
        } else {
          pushEnemyStrike(events, enemy, enemy.pos, 'diagonal', [plan.target]);
          events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
          keepIntent = true;
        }
        break;
      }
      case 'shoot':
        resolveEnemyShot(state, enemy, plan.dir, events);
        break;
      case 'launch':
        executeEnemyLaunch(state, enemy, plan.dir, events);
        break;
      case 'flame':
        resolveEnemyFlame(state, enemy, plan.dir, events);
        break;
      case 'trident': {
        const cells = getTridentCells(enemy.pos, plan.dir).filter(
          (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
        );
        const hasTarget = cells.some(
          (cell) => isSamePos(cell, state.core.pos) || findDieAt(state.dice, cell) !== undefined,
        );
        if (hasTarget) {
          resolveEnemyMultiAttack(state, enemy, 'trident', plan.dir, cells, events);
        } else {
          if (cells.length > 0) {
            pushEnemyStrike(events, enemy, enemy.pos, 'trident', cells);
          }
          events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
          keepIntent = true;
        }
        break;
      }
      case 'cross': {
        const cells = getCrossCells(enemy.pos).filter(
          (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
        );
        const hasTarget = cells.some(
          (cell) => isSamePos(cell, state.core.pos) || findDieAt(state.dice, cell) !== undefined,
        );
        if (hasTarget) {
          resolveEnemyMultiAttack(state, enemy, 'cross', null, cells, events);
        } else {
          if (cells.length > 0) {
            pushEnemyStrike(events, enemy, enemy.pos, 'cross', cells);
          }
          events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
          keepIntent = true;
        }
        break;
      }
      default:
        break;
    }
    finishEnemyAction(state, enemy, { keepIntent, countdown });
  }

  if (state.phase !== 'playing') {
    return;
  }
  applyPoisonTicks(state, events);
  ageHazards(state, events);
  if (state.phase !== 'playing') {
    return;
  }
  if (state.enemies.length === 0 && !state.debugMode && state.puzzleId === null) {
    advanceAfterClear(state, events);
  }
}

function advanceRack(state: GameState, events: GameEvent[]): void {
  let slotIndex = -1;
  let bestFill = -1;
  for (let index = 0; index < state.rack.length; index += 1) {
    const candidate = state.rack[index];
    if (!candidate || candidate.die !== null) {
      continue;
    }
    if (candidate.fillTurns > bestFill) {
      slotIndex = index;
      bestFill = candidate.fillTurns;
    }
  }
  if (slotIndex < 0) {
    return;
  }
  const slot = state.rack[slotIndex];
  if (!slot) {
    return;
  }
  const fillTurns = BALANCE.rackFillTurns;
  slot.fillTurns = Math.min(fillTurns, slot.fillTurns + 1);
  if (slot.fillTurns >= fillTurns) {
    const roll = rollDie(state.rngState);
    state.rngState = roll.state;
    slot.die = roll.value;
    slot.fillTurns = 0;
    events.push({ type: 'rackSlotFilled', slot: slotIndex, value: roll.value });
  }
}

/** Applies the player half of a turn: action count and one step of rack filling. */
function finishPlayerAction(state: GameState, events: GameEvent[]): void {
  state.actionsTaken += 1;
  if (state.puzzleId === null) {
    advanceRack(state, events);
  }
}

const TURN_ACTIONS: ReadonlySet<GameAction['type']> = new Set([
  'placeRackDie',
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
  if (next.extraActions > 0) {
    next.extraActions -= 1;
    events.push({ type: 'extraActionSpent', remaining: next.extraActions });
    if (next.phase === 'playing') {
      if (next.puzzleId !== null) {
        if (next.enemies.length === 0) {
          next.phase = 'victory';
          events.push({ type: 'victory' });
        }
      } else if (!next.debugMode && next.enemies.length === 0) {
        advanceAfterClear(next, events);
      }
    }
    return { state: next, events, changed: true };
  }
  runEnemyPhase(next, events);
  if (next.phase === 'playing') {
    if (next.puzzleId !== null) {
      if (eventsDamageCore(events)) {
        next.phase = 'defeat';
        events.push({ type: 'defeat' });
      } else if (next.enemies.length === 0) {
        next.phase = 'victory';
        events.push({ type: 'victory' });
      }
    } else if (!next.debugMode && next.enemies.length === 0) {
      // A player-initiated attack can clear the last enemy before the enemy phase runs.
      advanceAfterClear(next, events);
    }
  }
  expireNextTurnBuffs(next);
  return { state: next, events, changed: true };
}

function handlePlaceRackDie(state: GameState, slotIndex: number, pos: Pos): ReducerResult {
  if (state.phase !== 'playing') {
    return unchanged(state);
  }
  const slot = state.rack[slotIndex];
  if (!slot || slot.die === null || !isValidPlacementCell(state, pos)) {
    return unchanged(state);
  }
  const level = slot.die;
  const next = structuredClone(state);
  const nextSlot = next.rack[slotIndex];
  if (!nextSlot) {
    return unchanged(state);
  }
  nextSlot.die = null;
  nextSlot.fillTurns = 0;
  const die: PlayerDie = {
    id: next.nextId,
    pos: { ...pos },
    level,
    hp: level,
    buffs: emptyDieBuffs(),
  };
  next.nextId += 1;
  next.dice.push(die);
  const events: GameEvent[] = [
    { type: 'diePlaced', dieId: die.id, pos: { ...die.pos }, level: die.level, hp: die.hp },
  ];
  finishPlayerAction(next, events);
  if (hasCatalyst(next, 'placementGuard')) {
    const placed = findDieAt(next.dice, die.pos);
    if (placed) {
      placed.buffs.blockNext += TACTIC_TUNING.placementGuardBlock;
    }
  }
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

  const mergedLevel = getMergedLevel(source.level);
  combineDieBuffs(target, source);
  next.dice = next.dice.filter((die) => die.id !== source.id);
  target.level = mergedLevel;
  target.hp = mergedLevel;
  if (hasCatalyst(next, 'mergeWard')) {
    target.buffs.wardNext += TACTIC_TUNING.mergeWardCharges;
  }

  const events: GameEvent[] = [
    {
      type: 'diceMerged',
      survivorId: target.id,
      sourceId: source.id,
      from: { ...source.pos },
      to: { ...target.pos },
      level: mergedLevel,
      hp: mergedLevel,
    },
  ];
  finishPlayerAction(next, events);
  if (hasCatalyst(next, 'mergePulse')) {
    addNextTurnPower(target, TACTIC_TUNING.mergePulsePower, next.actionsTaken + 1);
  }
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
  const dc = to.c - fromPos.c;
  const dr = to.r - fromPos.r;
  const distance = Math.abs(dc) + Math.abs(dr);
  const straight = dc === 0 || dr === 0;
  const stepC = Math.sign(dc);
  const stepR = Math.sign(dr);
  const hoppedDice: PlayerDie[] = [];
  let hoppedCore = false;
  if (straight && distance >= 2) {
    for (let step = 1; step < distance; step += 1) {
      const cell = { c: fromPos.c + stepC * step, r: fromPos.r + stepR * step };
      const hopped = findDieAt(next.dice, cell);
      if (hopped) {
        hoppedDice.push(hopped);
      }
      if (isSamePos(cell, next.core.pos)) {
        hoppedCore = true;
      }
    }
  }
  const isLeapfrog = straight && distance >= 2 && (hoppedDice.length > 0 || hoppedCore);
  const firstStep = { c: fromPos.c + stepC, r: fromPos.r + stepR };
  const defaultLeapfrog =
    straight &&
    distance === 2 &&
    (hoppedDice.length > 0 || hoppedCore) &&
    !isTerrainBlocked(next.terrain, firstStep) &&
    !isBombHazardAt(next, firstStep);
  const hadStrideCharge = die.buffs.strideCharges > 0;
  die.pos = { ...to };

  const events: GameEvent[] = [
    {
      type: 'dieMoved',
      dieId: die.id,
      from: fromPos,
      to: { ...to },
      level: die.level,
      hp: die.hp,
    },
  ];
  finishPlayerAction(next, events);
  if (next.puzzleId === null && !next.labMode) {
    if (straight && distance >= 2 && !defaultLeapfrog && hadStrideCharge) {
      die.buffs.strideCharges = Math.max(0, die.buffs.strideCharges - 1);
    }
    if (isLeapfrog) {
      if (hasCatalyst(next, 'leapfrogMomentum')) {
        die.buffs.powerNext += TACTIC_TUNING.leapfrogMomentumPower;
      }
      if (hoppedDice.length > 0 && hasCatalyst(next, 'leapfrogShockwave')) {
        for (const hopped of hoppedDice) {
          hopped.buffs.powerNext += TACTIC_TUNING.leapfrogShockwavePower;
        }
      }
      if (hasCatalyst(next, 'leapfrogVitality')) {
        healDie(next, die, TACTIC_TUNING.leapfrogVitalityHeal, events);
        for (const hopped of hoppedDice) {
          healDie(next, hopped, TACTIC_TUNING.leapfrogVitalityHeal, events);
        }
      }
      if (hasCatalyst(next, 'leapfrogStep')) {
        die.buffs.strideCharges += TACTIC_TUNING.leapfrogStrideCharges;
      }
      if (hoppedDice.length > 0 && hasCatalyst(next, 'leapfrogRelay')) {
        for (const hopped of hoppedDice) {
          hopped.buffs.strideCharges += TACTIC_TUNING.leapfrogStrideCharges;
        }
      }
    }
  }
  applyFireOnEnter(next, die, events);
  return { state: next, events, changed: true };
}

function handleAttackEnemy(state: GameState, from: Pos, to: Pos): ReducerResult {
  if (!previewPlayerAttack(state, from, to)) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const die = findDieAt(next.dice, from);
  if (!die) {
    return unchanged(state);
  }
  const events: GameEvent[] = [];
  finishPlayerAction(next, events);
  if (!applyPlayerAttack(next, die, to, events)) {
    return unchanged(state);
  }
  return { state: next, events, changed: true };
}

function handleWait(state: GameState): ReducerResult {
  if (state.phase !== 'playing') {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  finishPlayerAction(next, events);
  return { state: next, events, changed: true };
}

function handleDebugSetEnabled(state: GameState, enabled: boolean): ReducerResult {
  if (state.phase !== 'playing' || state.debugMode === enabled) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  next.debugMode = enabled;
  return { state: next, events: [], changed: true };
}

function handleDebugSetCantLose(state: GameState, enabled: boolean): ReducerResult {
  if (!state.debugMode || state.cantLose === enabled) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  next.cantLose = enabled;
  return { state: next, events: [], changed: true };
}

function handleDebugPlaceEnemy(state: GameState, kind: EnemyKind, pos: Pos): ReducerResult {
  if (!state.debugMode || !isInBounds(state.grid, pos)) {
    return unchanged(state);
  }
  if (
    isSamePos(pos, state.core.pos) ||
    findDieAt(state.dice, pos) ||
    findEnemyAt(state.enemies, pos) ||
    isTerrainBlocked(state.terrain, pos) ||
    state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) ||
    state.hazards.some((hazard) => isSamePos(hazard.pos, pos))
  ) {
    return unchanged(state);
  }
  const stats = ENEMY_STATS[kind];
  if (!stats) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const enemy: Enemy = {
    id: next.nextId,
    kind,
    pos: { ...pos },
    hp: stats.hp,
    maxHp: stats.hp,
    attack: stats.attack,
    speed: stats.speed,
    countdown: stats.speed,
    intent: null,
  };
  if (stats.behavior === 'rhino') {
    enemy.heading = chooseInitialRhinoHeading(next, enemy.pos);
    enemy.restTurns = 0;
  }
  next.nextId += 1;
  next.enemies.push(enemy);
  const events: GameEvent[] = [
    {
      type: 'enemySpawned',
      enemyId: enemy.id,
      kind: enemy.kind,
      pos: { ...enemy.pos },
      hp: enemy.hp,
      attack: enemy.attack,
    },
  ];
  enemy.intent = planEnemyIntent(next, enemy);
  return { state: next, events, changed: true };
}

function handleDebugClearEnemies(state: GameState): ReducerResult {
  if (!state.debugMode || state.enemies.length === 0) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  next.enemies = [];
  return { state: next, events: [], changed: true };
}

/**
 * Applies only the player's half of an action. Turn-ending actions leave the
 * enemy phase unplayed so the view can show movement before combat resolves.
 */
export function dispatchPlayerAction(state: GameState, action: GameAction): ReducerResult {
  if (state.phase === 'reward') {
    if (action.type !== 'chooseTactic') {
      return unchanged(state);
    }
  } else if (state.phase !== 'playing' && action.type !== 'wait') {
    return unchanged(state);
  }

  let result: ReducerResult;
  switch (action.type) {
    case 'placeRackDie':
      result = handlePlaceRackDie(state, action.slot, action.pos);
      break;
    case 'swipeMerge':
      result = handleSwipeMerge(state, action.from, action.to);
      break;
    case 'moveDie':
      result = handleMoveDie(state, action.from, action.to);
      break;
    case 'attackEnemy':
      result = handleAttackEnemy(state, action.from, action.to);
      break;
    case 'chooseTactic':
      result = handleChooseTactic(state, action.tacticId);
      break;
    case 'wait':
      result = handleWait(state);
      break;
    case 'debugSetEnabled':
      result = handleDebugSetEnabled(state, action.enabled);
      break;
    case 'debugSetCantLose':
      result = handleDebugSetCantLose(state, action.enabled);
      break;
    case 'debugPlaceEnemy':
      result = handleDebugPlaceEnemy(state, action.kind, action.pos);
      break;
    case 'debugClearEnemies':
      result = handleDebugClearEnemies(state);
      break;
  }
  return finalizePuzzlePlayerResult(result, action);
}

function finalizePuzzlePlayerResult(result: ReducerResult, action: GameAction): ReducerResult {
  if (
    !result.changed ||
    result.state.puzzleId === null ||
    result.state.phase !== 'playing' ||
    !actionEndsTurn(action)
  ) {
    return result;
  }
  if (eventsDamageCore(result.events)) {
    result.state.phase = 'defeat';
    return { state: result.state, events: [...result.events, { type: 'defeat' }], changed: true };
  }
  if (result.state.enemies.length === 0) {
    result.state.phase = 'victory';
    return { state: result.state, events: [...result.events, { type: 'victory' }], changed: true };
  }
  return result;
}

export function dispatch(state: GameState, action: GameAction): ReducerResult {
  const playerResult = dispatchPlayerAction(state, action);
  if (!playerResult.changed) {
    return unchanged(state);
  }
  if (!actionEndsTurn(action) || playerResult.state.phase !== 'playing') {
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
  if (state.extraActions > 0) {
    return [];
  }
  const clone = structuredClone(state);
  const events: GameEvent[] = [];
  runEnemyPhase(clone, events);
  return events;
}

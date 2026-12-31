import {
  BALANCE,
  CLASSIC_BALANCE,
  COMBAT_TUNING,
  DEBUG_MAX_DIE_LEVEL,
  ENEMY_STATS,
  GRID_PRESETS,
} from './balance';
import { getClassicGridForCycle, getClassicLiveCap, getClassicSpawnGroup, getClassicSpawnInterval } from './classicDirector';
import { getLinkedPipsBeams } from './beams';
import { dropCarePackage, dropCarePackageAt } from './carePackageBoard';
import { chooseCarePackageCommand, collectCarePackageAt } from './carePackages';
import {
  absorbHazardDamage,
  absorbIncomingDamage,
  counterattacksFor,
  enemyIntentThreatensPos,
  findLineTarget,
  isEnemyDueThisTurn,
  isEnemyStunned,
  isMultiAttackPreview,
  previewPlayerAttack,
} from './combat';
import {
  addPos,
  expandArena,
  findDieAt,
  findEnemyAt,
  getAdjacent8Cells,
  getAxisCellsUntilWall,
  getBombBlastCells,
  getCellsInManhattanRadius,
  getCorePos,
  getCrossCells,
  getEnemySpawnFallbackMaxRow,
  getEnemySpawnMaxRow,
  getGridCenter,
  getNeighbors,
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
import { findMergePair, getMergeResultLevel } from './merging';
import {
  createHealingBatch,
  hasHealingEffect,
  hasRestoredHealing,
  healCore,
  recordPromotionHeal,
  type HealingEventBatch,
} from './healing';
import {
  areAllCornersOccupied,
  getBattleSquareDice,
  getShieldWallDice,
  getSurroundedEnemies,
  getTowerAdjacentTiles,
  getTowerDice,
} from './formations';
import {
  getMaxDieLevel,
  isClassicMode,
  isLabMode,
  isPuzzleMode,
} from './modes';
import { canMoveDie } from './movement';
import {
  chooseInitialRhinoHeading,
  chooseRhinoHeading,
  computeDistanceField,
  planEnemyIntent,
} from './pathing';
import { createLocalRng, nextRandom, rollDie } from './rng';
import { getReinforcementDeployCells, hasFieldDiceCapacity, isValidPlacementCell } from './supply';
import type {
  BattleOutcome,
  Enemy,
  EnemyDamageCause,
  EnemyIntentPlan,
  EnemyKind,
  EnemyMultiHitResult,
  EnemyStrikeKind,
  GameAction,
  GameEvent,
  GameMode,
  GameState,
  GridSize,
  Hazard,
  HazardKind,
  HazardOwner,
  MergeBlastHit,
  PierceTargetResult,
  PlayerDie,
  Pos,
  Projectile,
  RackSlot,
  ReducerResult,
  TacticTriggerEffect,
  TacticTriggerSource,
  TacticTriggerTarget,
  WaveDef,
} from './types';
import {
  addArmorToDie,
  addNextTurnPower,
  applyRackReadyCatalyst,
  applyTactic,
  clampArmorToCap,
  combineDieBuffs,
  consumeAttackBuffs,
  emptyDieBuffs,
  expireNextTurnBuffs,
  getDieAbilities,
  getDieBasePower,
  getWoundedPipsPower,
  getArmorCap,
  getPierceReach,
  getTacticOffers,
  getTempCatalystLeechHeal,
  getTotalArmor,
  getCatalystAmount,
  hasCatalyst,
  hasFormationAlly,
  hasTempCatalyst,
  healDieWithCatalysts,
  isAdjacentToCore,
  isCornerPos,
  isEndless,
  isScatteredStepsActive,
  pickRandomLiveDie,
  QUIET_TRIGGER_CATALYSTS,
  TACTIC_DEFS,
  TACTIC_TUNING,
  type CatalystId,
  type CommandId,
  type TacticId,
  type TempCatalystId,
} from './tactics';
import {
  coreTriggerTarget,
  dieTriggerTarget,
  enemyTriggerTarget,
  positionTriggerTarget,
  pushTacticTrigger,
  rackTriggerTarget,
} from './triggers';
import { getSpecialAuraCells, hasSpecialAura, SPECIAL_TUNING } from './specials';
import { getWaveForRun, isRangedSpawnKind } from './waveDirector';
import { getLabWave } from './waves';

function unchanged(state: GameState): ReducerResult {
  return { state, events: [], changed: false };
}

function composeStages(stages: readonly ReducerResult[]): ReducerResult {
  const last = stages[stages.length - 1];
  if (!last) {
    throw new Error('composeStages requires at least one stage');
  }
  return {
    state: last.state,
    events: stages.flatMap((stage) => stage.events),
    changed: stages.some((stage) => stage.changed),
  };
}

/** Any event that removes HP from a player die or the Core. */
export function eventDamagesPlayer(event: GameEvent): boolean {
  switch (event.type) {
    case 'battle':
      return event.enemyAttack > 0;
    case 'pierce':
      return event.targets.some((target) => target.returnDamage > 0) || event.dieHpAfter < event.dieHpBefore;
    case 'areaAttack':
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
  if (isPuzzleMode(state) && state.dice.length < before) {
    state.puzzleDiceLost = (state.puzzleDiceLost ?? 0) + 1;
  }
}

function resetRampageStreaks(state: GameState): void {
  for (const die of state.dice) {
    die.buffs.rampageStreak = 0;
  }
}

function updateRampageAfterAttack(state: GameState, attackerId: number): void {
  const ownsRampage = hasCatalyst(state, 'rampage');
  for (const die of state.dice) {
    if (ownsRampage && die.id === attackerId && die.level === 1) {
      die.buffs.rampageStreak += 1;
    } else {
      die.buffs.rampageStreak = 0;
    }
  }
}

/** Removes a friendly die and triggers friendly-death catalysts on the remaining dice. */
function killDie(
  state: GameState,
  dieId: number,
  events: GameEvent[],
  triggerEvents: GameEvent[] = events,
): void {
  const dying = state.dice.find((die) => die.id === dieId);
  const pos = dying ? { ...dying.pos } : null;
  removeDieById(state, dieId);
  if (dying && pos && !counterattacksFor(state)) {
    if (!state.defeatedDiceCells.some((cell) => isSamePos(cell, pos))) {
      state.defeatedDiceCells.push({ ...pos });
    }
  }
  if (!dying || !pos || !isEndless(state)) {
    return;
  }
  const actor = { kind: 'die' as const, id: dying.id, pos: { ...pos } };
  if (hasCatalyst(state, 'deathThroes')) {
    const amount = getCatalystAmount(state, 'deathThroes', TACTIC_TUNING.deathThroesPower);
    const adjacent = getAdjacent8Cells(state.grid, pos);
    const targets: TacticTriggerTarget[] = [];
    for (const die of state.dice) {
      if (adjacent.some((cell) => isSamePos(cell, die.pos))) {
        die.buffs.powerNext += amount;
        targets.push(dieTriggerTarget(die, amount));
      }
    }
    pushTacticTrigger(
      triggerEvents,
      { kind: 'catalyst', id: 'deathThroes' },
      [{ kind: 'power', targets }],
      actor,
    );
  }
  if (hasCatalyst(state, 'vengeance')) {
    const amount = getCatalystAmount(state, 'vengeance', TACTIC_TUNING.vengeancePower);
    const targets: TacticTriggerTarget[] = [];
    for (const die of state.dice) {
      die.buffs.powerNext += amount;
      targets.push(dieTriggerTarget(die, amount));
    }
    pushTacticTrigger(
      triggerEvents,
      { kind: 'catalyst', id: 'vengeance' },
      [{ kind: 'power', targets }],
      actor,
    );
  }
  if (hasCatalyst(state, 'salvage')) {
    const targets: TacticTriggerTarget[] = [];
    for (let step = 0; step < TACTIC_TUNING.salvageRackSteps; step += 1) {
      const advanced = advanceRack(state, triggerEvents);
      if (!advanced) {
        break;
      }
      const label = advanced.value !== null ? `Rack ${advanced.value}` : 'Rack +1';
      targets.push(rackTriggerTarget(advanced.slot, advanced.fillTurns, label));
    }
    if (targets.length > 0) {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'salvage' },
        [{ kind: 'rackFill', targets }],
        actor,
      );
    }
  }
  if (dying.special === 'martyr') {
    applyMartyrBlast(state, actor, events, triggerEvents);
  }
}

/** Martyr death explosion: damages and stuns every enemy inside its aura. */
function applyMartyrBlast(
  state: GameState,
  actor: { kind: 'die'; id: number; pos: Pos },
  events: GameEvent[],
  triggerEvents: GameEvent[],
): void {
  const cells = getSpecialAuraCells(state, 'martyr', actor.pos);
  const targetIds = state.enemies
    .filter((enemy) => cells.some((cell) => isSamePos(cell, enemy.pos)))
    .map((enemy) => enemy.id);
  if (targetIds.length === 0) {
    return;
  }
  applyEnemyAreaDamage(
    state,
    cells,
    SPECIAL_TUNING.martyrDamage,
    { kind: 'tactic', id: 'martyr' },
    events,
    triggerEvents,
    {
      actor,
      damageCause: 'martyrBlast',
      damageOrigin: { ...actor.pos },
      teleportSurvivors: false,
    },
  );
  for (const enemy of state.enemies) {
    if (targetIds.includes(enemy.id)) {
      applyEnemyStun(state, enemy, events, SPECIAL_TUNING.martyrStun, { triggerEvents });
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
  owner: HazardOwner = 'enemy',
): void {
  const existing = state.hazards.find(
    (hazard) =>
      hazard.kind === kind &&
      isSamePos(hazard.pos, pos) &&
      (hazard.owner ?? 'enemy') === owner,
  );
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
      ...(owner === 'player' ? { owner } : {}),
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
    ...(owner === 'player' ? { owner } : {}),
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
    ...(owner === 'player' ? { owner } : {}),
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

function handleEnemyDeathEffects(
  state: GameState,
  enemy: Enemy,
  events: GameEvent[],
  triggerEvents: GameEvent[] = events,
): void {
  if (hasCatalyst(state, 'soulHarvest')) {
    const amount = getCatalystAmount(state, 'soulHarvest', TACTIC_TUNING.soulHarvestPower);
    const adjacent = getAdjacent8Cells(state.grid, enemy.pos);
    const targets: TacticTriggerTarget[] = [];
    for (const die of state.dice) {
      if (adjacent.some((cell) => isSamePos(cell, die.pos))) {
        die.buffs.powerNext += amount;
        targets.push(dieTriggerTarget(die, amount));
      }
    }
    pushTacticTrigger(
      triggerEvents,
      { kind: 'catalyst', id: 'soulHarvest' },
      [
        {
          kind: 'power',
          targets,
          cells: adjacent.map((cell) => ({ ...cell })),
          cellsShape: 'area',
        },
      ],
      { kind: 'enemy', id: enemy.id, pos: { ...enemy.pos } },
    );
  }
  if (hasCatalyst(state, 'warDrums')) {
    const amount = getCatalystAmount(state, 'warDrums', TACTIC_TUNING.warDrumsPower);
    const radiusCells = getCellsInManhattanRadius(
      state.grid,
      enemy.pos,
      TACTIC_TUNING.warDrumsRadius,
    );
    const targets: TacticTriggerTarget[] = [];
    for (const die of state.dice) {
      if (!radiusCells.some((cell) => isSamePos(cell, die.pos))) {
        continue;
      }
      addNextTurnPower(die, amount, state.actionsTaken + 1);
      targets.push(dieTriggerTarget(die, amount));
    }
    if (targets.length > 0) {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'warDrums' },
        [
          {
            kind: 'nextTurnPower',
            targets,
            cells: radiusCells.map((cell) => ({ ...cell })),
            cellsShape: 'area',
          },
        ],
        { kind: 'enemy', id: enemy.id, pos: { ...enemy.pos } },
      );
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
  if (spawnKind) {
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
  applyDeathBlast(state, enemy, events, triggerEvents);
}

function applyIntimidatingKill(
  state: GameState,
  killedEnemies: readonly Enemy[],
  triggerEvents: GameEvent[],
): void {
  if (!hasCatalyst(state, 'intimidatingKill') || killedEnemies.length === 0) {
    return;
  }
  const stunTurns = getCatalystAmount(
    state,
    'intimidatingKill',
    TACTIC_TUNING.intimidatingKillStunTurns,
  );
  const affected = new Map<number, Enemy>();
  for (const killed of killedEnemies) {
    const adjacent = getAdjacent8Cells(state.grid, killed.pos);
    for (const enemy of state.enemies) {
      if (
        adjacent.some((cell) => isSamePos(cell, enemy.pos)) &&
        !affected.has(enemy.id)
      ) {
        affected.set(enemy.id, enemy);
      }
    }
  }
  const stunned: TacticTriggerTarget[] = [];
  for (const enemy of affected.values()) {
    if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
      continue;
    }
    const previousTurns = enemy.stunTurns ?? 0;
    applyEnemyStun(state, enemy, triggerEvents, stunTurns, { source: 'player' });
    const resultingTurns = enemy.stunTurns ?? 0;
    if (resultingTurns > previousTurns) {
      stunned.push(enemyTriggerTarget(enemy, resultingTurns));
    }
  }
  if (stunned.length === 0) {
    return;
  }
  const firstKill = killedEnemies[0];
  pushTacticTrigger(
    triggerEvents,
    { kind: 'catalyst', id: 'intimidatingKill' },
    [{ kind: 'stun', targets: stunned }],
    firstKill ? { kind: 'enemy', id: firstKill.id, pos: { ...firstKill.pos } } : undefined,
  );
}

function applyDeathBlast(
  state: GameState,
  enemy: Enemy,
  events: GameEvent[],
  triggerEvents: GameEvent[],
): void {
  if (
    !isEndless(state) ||
    !hasCatalyst(state, 'deathBlast') ||
    enemy.maxHp < TACTIC_TUNING.deathBlastMaxHp
  ) {
    return;
  }
  const cells = getAdjacent8Cells(state.grid, enemy.pos);
  applyEnemyAreaDamage(
    state,
    cells,
    getCatalystAmount(state, 'deathBlast', TACTIC_TUNING.deathBlastDamage),
    { kind: 'catalyst', id: 'deathBlast' },
    events,
    triggerEvents,
    {
      actor: { kind: 'enemy', id: enemy.id, pos: { ...enemy.pos } },
      damageCause: 'deathBlast',
      damageOrigin: { ...enemy.pos },
    },
  );
}

interface EnemyAreaDamageOptions {
  actor?: { kind: 'die' | 'enemy' | 'core'; id?: number; pos: Pos };
  teleportSurvivors?: boolean;
  applyKillRewards?: boolean;
  damageCause: EnemyDamageCause;
  damageOrigin?: Pos;
  damageAxis?: 'row' | 'column';
  damageDir?: Pos;
  travelDistance?: number;
}

const PATH_DAMAGE_CAUSES: ReadonlySet<EnemyDamageCause> = new Set([
  'leapfrogQuake',
  'strideBy',
  'mergeLine',
  'sixShooter',
  'linkedPips',
]);

function areaDamageCellsShape(cause: EnemyDamageCause): 'path' | 'area' {
  return PATH_DAMAGE_CAUSES.has(cause) ? 'path' : 'area';
}

function applyEnemyAreaDamage(
  state: GameState,
  cells: readonly Pos[],
  damage: number,
  source: TacticTriggerSource,
  events: GameEvent[],
  triggerEvents: GameEvent[],
  options: EnemyAreaDamageOptions,
): { hits: MergeBlastHit[]; killed: Enemy[] } {
  const targets = state.enemies.filter((enemy) =>
    cells.some((cell) => isSamePos(cell, enemy.pos)),
  );
  if (targets.length === 0) {
    return { hits: [], killed: [] };
  }
  const hits: MergeBlastHit[] = [];
  const killed: Enemy[] = [];
  const damagedSurvivors: Enemy[] = [];
  for (const enemy of targets) {
    const enemyHpBefore = enemy.hp;
    const enemyHpAfter = Math.max(0, enemyHpBefore - damage);
    enemy.hp = enemyHpAfter;
    const enemyRemoved = enemyHpAfter <= 0;
    hits.push({
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      enemyHpBefore,
      enemyHpAfter,
      enemyRemoved,
    });
    if (enemyRemoved) {
      const removed = removeEnemyById(state, enemy.id);
      if (removed) {
        killed.push(removed);
      }
    } else if (enemyHpBefore > enemyHpAfter) {
      damagedSurvivors.push(enemy);
    }
  }
  const damagedTargets = hits.filter((hit) => hit.enemyHpBefore > hit.enemyHpAfter);
  if (damagedTargets.length > 0) {
    pushTacticTrigger(
      triggerEvents,
      source,
      [
        {
          kind: 'damage',
          targets: damagedTargets.map((hit) => ({
            kind: 'enemy' as const,
            id: hit.enemyId,
            pos: { ...hit.enemyPos },
            amount: hit.enemyHpBefore - hit.enemyHpAfter,
            label: `-${hit.enemyHpBefore - hit.enemyHpAfter} HP`,
          })),
          cells: cells.map((cell) => ({ ...cell })),
          cellsShape: areaDamageCellsShape(options.damageCause),
        },
      ],
      options.actor,
    );
    triggerEvents.push({
      type: 'enemyDamaged',
      cause: options.damageCause,
      ...(options.damageOrigin ? { origin: { ...options.damageOrigin } } : {}),
      ...(options.damageAxis ? { axis: options.damageAxis } : {}),
      ...(options.damageDir ? { dir: { ...options.damageDir } } : {}),
      ...(options.travelDistance !== undefined ? { travelDistance: options.travelDistance } : {}),
      hits: damagedTargets.map((hit) => ({
        ...hit,
        enemyPos: { ...hit.enemyPos },
      })),
    });
  }
  if (options.applyKillRewards !== false) {
    applyIntimidatingKill(state, killed, triggerEvents);
    for (const enemy of killed) {
      handleEnemyDeathEffects(state, enemy, events, triggerEvents);
    }
    applyKillChainStun(state, triggerEvents, killed, options.actor);
  }
  if (options.teleportSurvivors !== false) {
    for (const enemy of damagedSurvivors) {
      teleportEnemyAfterHit(state, enemy, events);
    }
  }
  return { hits, killed };
}

interface ThornsPacket {
  source: TacticTriggerSource;
  cause: EnemyDamageCause;
  damage: number;
  splashDamage: number;
}

function collectThornsPackets(
  state: GameState,
  die: PlayerDie,
  armorBefore: number,
): ThornsPacket[] {
  const packets: ThornsPacket[] = [];
  if (die.buffs.parryCharges > 0) {
    die.buffs.parryCharges -= 1;
    packets.push({
      source: { kind: 'tactic', id: 'barbedParry' },
      cause: 'barbedParry',
      damage: TACTIC_TUNING.barbedParryDamage,
      splashDamage: 0,
    });
  }
  if (hasCatalyst(state, 'barbedShell')) {
    packets.push({
      source: { kind: 'catalyst', id: 'barbedShell' },
      cause: 'barbedShell',
      damage: getCatalystAmount(state, 'barbedShell', TACTIC_TUNING.barbedShellDamage),
      splashDamage: 0,
    });
  }
  if (hasCatalyst(state, 'spikedPlating') && armorBefore > 0) {
    packets.push({
      source: { kind: 'catalyst', id: 'spikedPlating' },
      cause: 'spikedPlating',
      damage: getCatalystAmount(state, 'spikedPlating', TACTIC_TUNING.spikedPlatingDamage),
      splashDamage: 0,
    });
  }
  if (hasCatalyst(state, 'brambleBurst')) {
    const amount = getCatalystAmount(state, 'brambleBurst', TACTIC_TUNING.brambleBurstDamage);
    packets.push({
      source: { kind: 'catalyst', id: 'brambleBurst' },
      cause: 'brambleBurst',
      damage: amount,
      splashDamage: amount,
    });
  }
  return packets;
}

function applyThornsPackets(
  state: GameState,
  attackerId: number,
  attackerPos: Pos,
  die: PlayerDie | null,
  packets: readonly ThornsPacket[],
  triggerEvents: GameEvent[],
): void {
  if (packets.length === 0) {
    return;
  }
  const actor = die ? { kind: 'die' as const, id: die.id, pos: { ...die.pos } } : undefined;
  for (const packet of packets) {
    if (packet.damage > 0 && state.enemies.some((enemy) => enemy.id === attackerId)) {
      applyEnemyAreaDamage(
        state,
        [attackerPos],
        packet.damage,
        packet.source,
        triggerEvents,
        triggerEvents,
        {
          ...(actor ? { actor } : {}),
          damageCause: packet.cause,
          damageOrigin: die ? { ...die.pos } : { ...attackerPos },
          teleportSurvivors: false,
        },
      );
    }
    if (packet.splashDamage > 0) {
      applyEnemyAreaDamage(
        state,
        getAdjacent8Cells(state.grid, attackerPos),
        packet.splashDamage,
        packet.source,
        triggerEvents,
        triggerEvents,
        {
          ...(actor ? { actor } : {}),
          damageCause: packet.cause,
          damageOrigin: { ...attackerPos },
          teleportSurvivors: false,
        },
      );
    }
  }
}

function triggerRazorPlate(
  state: GameState,
  dice: readonly PlayerDie[],
  events: GameEvent[],
): void {
  if (!hasCatalyst(state, 'razorPlate') || dice.length === 0) {
    return;
  }
  const amount = getCatalystAmount(state, 'razorPlate', TACTIC_TUNING.razorPlateDamage);
  for (const die of dice) {
    if (!state.dice.some((candidate) => candidate.id === die.id)) {
      continue;
    }
    applyEnemyAreaDamage(
      state,
      getAdjacent8Cells(state.grid, die.pos),
      amount,
      { kind: 'catalyst', id: 'razorPlate' },
      events,
      events,
      {
        actor: { kind: 'die', id: die.id, pos: { ...die.pos } },
        damageCause: 'razorPlate',
        damageOrigin: { ...die.pos },
        teleportSurvivors: false,
      },
    );
  }
}

function applyHealingCatalysts(
  state: GameState,
  batch: HealingEventBatch,
  events: GameEvent[],
): void {
  if (!isEndless(state) || !hasHealingEffect(batch)) {
    return;
  }
  const stillLive = (die: PlayerDie): boolean =>
    state.dice.some((candidate) => candidate.id === die.id);
  const healedDice = batch.healedDice.filter(stillLive);
  const fullHealedDice = batch.fullHealedDice.filter(stillLive);
  const atFullDice = batch.atFullDice.filter(stillLive);
  const convertedDice = batch.convertedDice.filter((entry) => stillLive(entry.die));
  const countsAsHeal = hasRestoredHealing(batch);
  if (countsAsHeal) {
    state.catalystCounters.heals += 1;
  }

  if (healedDice.length > 0 && hasCatalyst(state, 'mendingEdge')) {
    const amount = TACTIC_TUNING.mendingEdgePower;
    const targets: TacticTriggerTarget[] = [];
    for (const die of healedDice) {
      die.buffs.powerNext += amount;
      targets.push(dieTriggerTarget(die, amount));
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'mendingEdge' },
      [{ kind: 'power', targets }],
    );
  }

  if (healedDice.length > 0 && hasCatalyst(state, 'cauterizingPulse')) {
    const cellsByKey = new Map<string, Pos>();
    for (const die of healedDice) {
      for (const cell of getAdjacent8Cells(state.grid, die.pos)) {
        cellsByKey.set(`${cell.c}:${cell.r}`, cell);
      }
    }
    const [onlyHealed] = healedDice;
    const actor =
      healedDice.length === 1 && onlyHealed
        ? { kind: 'die' as const, id: onlyHealed.id, pos: { ...onlyHealed.pos } }
        : undefined;
    applyEnemyAreaDamage(
      state,
      [...cellsByKey.values()],
      TACTIC_TUNING.cauterizingPulseDamage,
      { kind: 'catalyst', id: 'cauterizingPulse' },
      events,
      events,
      {
        damageCause: 'cauterizingPulse',
        ...(actor ? { actor, damageOrigin: { ...actor.pos } } : {}),
      },
    );
  }

  if (atFullDice.length > 0 && hasCatalyst(state, 'overflow')) {
    const gainedDice: PlayerDie[] = [];
    const targets: TacticTriggerTarget[] = [];
    for (const die of atFullDice) {
      const gained = addArmorToDie(die, TACTIC_TUNING.overflowArmor);
      if (gained > 0) {
        gainedDice.push(die);
        targets.push(dieTriggerTarget(die, gained));
      }
    }
    if (targets.length > 0) {
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'overflow' },
        [{ kind: 'armor', targets }],
      );
      triggerRazorPlate(state, gainedDice, events);
    }
  }

  if (fullHealedDice.length > 0 && hasCatalyst(state, 'secondWind')) {
    const amount = TACTIC_TUNING.secondWindPower;
    const targets: TacticTriggerTarget[] = [];
    for (const die of fullHealedDice) {
      die.buffs.powerNext += amount;
      targets.push(dieTriggerTarget(die, amount));
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'secondWind' },
      [{ kind: 'power', targets }],
    );
  }

  if (convertedDice.length > 0 && hasCatalyst(state, 'sanguinePact')) {
    const targets = convertedDice.map((entry) => dieTriggerTarget(entry.die, entry.power));
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'sanguinePact' },
      [{ kind: 'power', targets }],
    );
  }

  if (
    countsAsHeal &&
    hasCatalyst(state, 'renewal') &&
    state.catalystCounters.heals > 0 &&
    state.catalystCounters.heals % TACTIC_TUNING.renewalInterval === 0
  ) {
    applyMassStun(
      state,
      events,
      TACTIC_TUNING.renewalStunTurns,
      { kind: 'catalyst', id: 'renewal' },
    );
  }
}

type FormationChargeField =
  | 'shieldWallArmor'
  | 'battleSquarePower'
  | 'cornerMightPower';

interface FormationChargeSourceDef {
  id: CatalystId;
  field: FormationChargeField;
  effectKind: 'armor' | 'power';
  amount: number;
}

const FORMATION_CHARGE_SOURCES: readonly FormationChargeSourceDef[] = [
  {
    id: 'shieldWall',
    field: 'shieldWallArmor',
    effectKind: 'armor',
    amount: TACTIC_TUNING.shieldWallArmor,
  },
  {
    id: 'battleSquare',
    field: 'battleSquarePower',
    effectKind: 'power',
    amount: TACTIC_TUNING.battleSquarePower,
  },
  {
    id: 'cornerMight',
    field: 'cornerMightPower',
    effectKind: 'power',
    amount: TACTIC_TUNING.cornerMightPower,
  },
];

function hasAnyFormationChargeCatalyst(state: Pick<GameState, 'catalysts'>): boolean {
  return FORMATION_CHARGE_SOURCES.some((source) => state.catalysts.includes(source.id));
}

function getFormationChargeMembers(
  state: Pick<GameState, 'dice' | 'grid'>,
  source: FormationChargeSourceDef,
): Set<number> {
  switch (source.id) {
    case 'shieldWall':
      return new Set(getShieldWallDice(state).map((die) => die.id));
    case 'battleSquare':
      return new Set(getBattleSquareDice(state).map((die) => die.id));
    case 'cornerMight':
      return areAllCornersOccupied(state)
        ? new Set(state.dice.map((die) => die.id))
        : new Set<number>();
    default:
      return new Set<number>();
  }
}

function reconcileFormationCharges(
  previousState: GameState,
  nextState: GameState,
  events: GameEvent[],
): void {
  if (!isEndless(nextState) || nextState.debugMode) {
    return;
  }
  if (
    !hasAnyFormationChargeCatalyst(previousState) &&
    !hasAnyFormationChargeCatalyst(nextState)
  ) {
    return;
  }
  for (const source of FORMATION_CHARGE_SOURCES) {
    const owned = hasCatalyst(nextState, source.id);
    const ownedBefore = hasCatalyst(previousState, source.id);
    if (!owned && !ownedBefore) {
      continue;
    }
    const amount = getCatalystAmount(nextState, source.id, source.amount);
    const activeBefore = ownedBefore
      ? getFormationChargeMembers(previousState, source)
      : new Set<number>();
    const activeAfter = owned
      ? getFormationChargeMembers(nextState, source)
      : new Set<number>();
    const newlyGranted: PlayerDie[] = [];
    for (const die of nextState.dice) {
      if (!owned || !activeAfter.has(die.id)) {
        die.buffs[source.field] = 0;
      } else if (!ownedBefore || !activeBefore.has(die.id)) {
        die.buffs[source.field] = amount;
        newlyGranted.push(die);
      }
    }
    if (newlyGranted.length > 0) {
      const first = newlyGranted[0]!;
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: source.id },
        [
          {
            kind: source.effectKind,
            targets: newlyGranted.map((die) => dieTriggerTarget(die, amount)),
            cells: newlyGranted.map((die) => ({ ...die.pos })),
            cellsShape: 'area',
          },
        ],
        { kind: 'die', id: first.id, pos: { ...first.pos } },
      );
      if (source.effectKind === 'armor') {
        triggerRazorPlate(nextState, newlyGranted, events);
      }
    }
  }
}

/** Trims formation armor layers so the die's total armor never exceeds its cap. */
function clampFormationLayersToCap(die: PlayerDie): void {
  let excess = getTotalArmor(die) - getArmorCap(die);
  if (excess <= 0) {
    return;
  }
  const fromShoulder = Math.min(die.buffs.shoulderGuardArmor, excess);
  die.buffs.shoulderGuardArmor -= fromShoulder;
  excess -= fromShoulder;
  if (excess > 0) {
    die.buffs.shieldWallArmor = Math.max(0, die.buffs.shieldWallArmor - excess);
  }
}

function refreshFormationCharges(state: GameState, events: GameEvent[]): void {
  if (!isEndless(state) || state.debugMode || !hasAnyFormationChargeCatalyst(state)) {
    return;
  }
  const armorBefore = new Map(state.dice.map((die) => [die.id, getTotalArmor(die)]));
  for (const source of FORMATION_CHARGE_SOURCES) {
    const owned = hasCatalyst(state, source.id);
    const active = owned ? getFormationChargeMembers(state, source) : new Set<number>();
    const amount = getCatalystAmount(state, source.id, source.amount);
    for (const die of state.dice) {
      die.buffs[source.field] = owned && active.has(die.id) ? amount : 0;
    }
  }
  for (const die of state.dice) {
    clampFormationLayersToCap(die);
  }
  const gained = state.dice.filter(
    (die) => getTotalArmor(die) > (armorBefore.get(die.id) ?? 0),
  );
  triggerRazorPlate(state, gained, events);
}

/**
 * Corner Bastion: once per wave, the first time all 4 corners hold a die, every
 * live die gains persistent Armor (doubled by Formation Doctrine), capped at the
 * tuning cap across the run.
 */
function applyCornerBastionWaveTrigger(state: GameState, events: GameEvent[]): void {
  if (
    !isEndless(state) ||
    state.debugMode ||
    !hasCatalyst(state, 'cornerBastion') ||
    state.catalystWaveFlags.cornerBastionUsed ||
    !areAllCornersOccupied(state)
  ) {
    return;
  }
  state.catalystWaveFlags.cornerBastionUsed = true;
  const amount = getCatalystAmount(state, 'cornerBastion', TACTIC_TUNING.cornerBastionArmor);
  const cap = TACTIC_TUNING.cornerBastionArmorCap;
  const targets: TacticTriggerTarget[] = [];
  const gained: PlayerDie[] = [];
  for (const die of state.dice) {
    const remaining = cap - die.buffs.cornerBastionGranted;
    const grant = Math.min(amount, Math.max(0, remaining));
    if (grant <= 0) {
      continue;
    }
    const actual = addArmorToDie(die, grant);
    if (actual <= 0) {
      continue;
    }
    die.buffs.cornerBastionGranted += grant;
    targets.push(dieTriggerTarget(die, actual));
    gained.push(die);
  }
  if (targets.length === 0) {
    return;
  }
  pushTacticTrigger(
    events,
    { kind: 'catalyst', id: 'cornerBastion' },
    [
      {
        kind: 'armor',
        targets,
        cells: gained.map((die) => ({ ...die.pos })),
        cellsShape: 'area',
      },
    ],
    { kind: 'die', id: gained[0]!.id, pos: { ...gained[0]!.pos } },
  );
  triggerRazorPlate(state, gained, events);
}

function stripInvalidFormationCharges(state: GameState): void {
  if (!isEndless(state) || state.debugMode) {
    return;
  }
  if (hasCatalyst(state, 'shoulderGuard')) {
    for (const die of state.dice) {
      if (die.buffs.shoulderGuardArmor <= 0) {
        continue;
      }
      const hasAlly = getCrossCells(die.pos).some((cell) => {
        const other = findDieAt(state.dice, cell);
        return other !== undefined && other.id !== die.id;
      });
      if (!hasAlly) {
        die.buffs.shoulderGuardArmor = 0;
      }
    }
  }
  if (!hasAnyFormationChargeCatalyst(state)) {
    return;
  }
  for (const source of FORMATION_CHARGE_SOURCES) {
    if (!hasCatalyst(state, source.id)) {
      continue;
    }
    const active = getFormationChargeMembers(state, source);
    for (const die of state.dice) {
      if (!active.has(die.id)) {
        die.buffs[source.field] = 0;
      }
    }
  }
}

function applyEncircleCrush(
  state: GameState,
  targets: readonly Enemy[],
  events: GameEvent[],
): void {
  if (targets.length === 0) {
    return;
  }
  const first = targets[0]!;
  const adjacentDie = state.dice.find((die) => isAdjacent(die.pos, first.pos));
  const actor = adjacentDie
    ? { kind: 'die' as const, id: adjacentDie.id, pos: { ...adjacentDie.pos } }
    : { kind: 'enemy' as const, id: first.id, pos: { ...first.pos } };
  applyEnemyAreaDamage(
    state,
    targets.map((enemy) => ({ ...enemy.pos })),
    getCatalystAmount(state, 'encircle', TACTIC_TUNING.encircleDamage),
    { kind: 'catalyst', id: 'encircle' },
    events,
    events,
    { actor, damageCause: 'encircle' },
  );
}

function applyNewlySurroundedCrush(
  state: GameState,
  previouslySurrounded: ReadonlySet<number>,
  events: GameEvent[],
): void {
  if (!isEndless(state) || state.debugMode || !hasCatalyst(state, 'encircle')) {
    return;
  }
  const newlySurrounded = getSurroundedEnemies(state).filter(
    (enemy) => !previouslySurrounded.has(enemy.id),
  );
  applyEncircleCrush(state, newlySurrounded, events);
}

function applyFormationTurnEffects(state: GameState, events: GameEvent[]): void {
  if (!isEndless(state) || state.debugMode) {
    return;
  }
  if (hasCatalyst(state, 'siegeTower')) {
    const towerDice = getTowerDice(state);
    const adjacentTiles = getTowerAdjacentTiles(state);
    const first = towerDice[0];
    if (first && adjacentTiles.length > 0) {
      applyEnemyAreaDamage(
        state,
        adjacentTiles,
        getCatalystAmount(state, 'siegeTower', TACTIC_TUNING.siegeTowerDamage),
        { kind: 'catalyst', id: 'siegeTower' },
        events,
        events,
        {
          actor: { kind: 'die', id: first.id, pos: { ...first.pos } },
          damageCause: 'siegeTower',
        },
      );
    }
  }
  if (hasCatalyst(state, 'encircle')) {
    applyEncircleCrush(state, getSurroundedEnemies(state), events);
  }
  applyPlayerHazardTurnStart(state, events);
  applyLinkedPipsTurnStart(state, events);
  applyShoulderGuardRefresh(state, events);
}

function applyPlayerHazardTurnStart(state: GameState, events: GameEvent[]): void {
  const fires = state.hazards.filter(
    (hazard) => hazard.kind === 'fire' && hazard.owner === 'player',
  );
  for (const hazard of fires) {
    applyEnemyAreaDamage(
      state,
      [{ ...hazard.pos }],
      hazard.damage,
      { kind: 'catalyst', id: 'emberTrail' },
      events,
      events,
      {
        damageCause: 'emberTrail',
        damageOrigin: { ...hazard.pos },
        teleportSurvivors: false,
      },
    );
  }
}

function applyLinkedPipsTurnStart(state: GameState, events: GameEvent[]): void {
  if (!hasCatalyst(state, 'linkedPips')) {
    return;
  }
  for (const beam of getLinkedPipsBeams(state)) {
    if (beam.cells.length === 0) {
      continue;
    }
    applyEnemyAreaDamage(
      state,
      beam.cells,
      beam.damage,
      { kind: 'catalyst', id: 'linkedPips' },
      events,
      events,
      {
        actor: { kind: 'die', id: beam.dieIds[0], pos: { ...beam.diePositions[0] } },
        damageCause: 'linkedPips',
        teleportSurvivors: false,
      },
    );
  }
}

function applyShoulderGuardRefresh(state: GameState, events: GameEvent[]): void {
  if (!hasCatalyst(state, 'shoulderGuard')) {
    return;
  }
  const amount = getCatalystAmount(
    state,
    'shoulderGuard',
    TACTIC_TUNING.shoulderGuardArmor,
  );
  const targets: TacticTriggerTarget[] = [];
  const gained: PlayerDie[] = [];
  for (const die of state.dice) {
    const before = die.buffs.shoulderGuardArmor;
    const hasAlly = getCrossCells(die.pos).some((cell) => {
      const other = findDieAt(state.dice, cell);
      return other !== undefined && other.id !== die.id;
    });
    die.buffs.shoulderGuardArmor = hasAlly && amount > 0 ? amount : 0;
    clampFormationLayersToCap(die);
    if (die.buffs.shoulderGuardArmor > 0) {
      targets.push(dieTriggerTarget(die, die.buffs.shoulderGuardArmor));
    }
    if (die.buffs.shoulderGuardArmor > before) {
      gained.push(die);
    }
  }
  if (targets.length > 0) {
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'shoulderGuard' },
      [
        {
          kind: 'armor',
          targets,
          cells: targets
            .map((target) => target.pos)
            .filter((pos): pos is Pos => pos !== undefined)
            .map((pos) => ({ ...pos })),
          cellsShape: 'area',
        },
      ],
      undefined,
      { quiet: true },
    );
  }
  triggerRazorPlate(state, gained, events);
}

function applyEnemyMoveEntryEffects(
  state: GameState,
  enemy: Enemy,
  fromPos: Pos,
  toPos: Pos,
  events: GameEvent[],
): void {
  if (!isEndless(state)) {
    return;
  }
  const stillAlive = (): boolean =>
    state.enemies.some((candidate) => candidate.id === enemy.id);
  if (!stillAlive()) {
    return;
  }
  const fires = state.hazards.filter(
    (hazard) =>
      hazard.kind === 'fire' &&
      hazard.owner === 'player' &&
      isSamePos(hazard.pos, toPos),
  );
  for (const hazard of fires) {
    applyEnemyAreaDamage(
      state,
      [{ ...toPos }],
      hazard.damage,
      { kind: 'catalyst', id: 'emberTrail' },
      events,
      events,
      {
        damageCause: 'emberTrail',
        damageOrigin: { ...toPos },
        teleportSurvivors: false,
      },
    );
    if (!stillAlive()) {
      return;
    }
  }
  if (!hasCatalyst(state, 'linkedPips')) {
    return;
  }
  for (const beam of getLinkedPipsBeams(state)) {
    const wasInBeam = beam.cells.some((cell) => isSamePos(cell, fromPos));
    const isInBeam = beam.cells.some((cell) => isSamePos(cell, toPos));
    if (!isInBeam || wasInBeam) {
      continue;
    }
    applyEnemyAreaDamage(
      state,
      [{ ...toPos }],
      beam.damage,
      { kind: 'catalyst', id: 'linkedPips' },
      events,
      events,
      {
        actor: { kind: 'die', id: beam.dieIds[0], pos: { ...beam.diePositions[0] } },
        damageCause: 'linkedPips',
        damageOrigin: { ...beam.diePositions[0] },
        teleportSurvivors: false,
      },
    );
    if (!stillAlive()) {
      return;
    }
  }
}

function clearCenterpieceBonus(die: PlayerDie): void {
  if (die.buffs.centerPowerStacks > 0) {
    die.buffs.powerNext = Math.max(0, die.buffs.powerNext - die.buffs.centerPowerStacks);
    die.buffs.centerPowerStacks = 0;
  }
  if (die.buffs.centerArmorStacks > 0) {
    die.buffs.armor = Math.max(0, die.buffs.armor - die.buffs.centerArmorStacks);
    die.buffs.centerArmorStacks = 0;
  }
}

function syncCenterpieceOffCenter(state: GameState): void {
  const center = getGridCenter(state.grid);
  for (const die of state.dice) {
    if (!isSamePos(die.pos, center)) {
      clearCenterpieceBonus(die);
    }
  }
}

function applyCenterpieceTurnStart(state: GameState, events: GameEvent[]): void {
  if (!isEndless(state) || !hasCatalyst(state, 'centerpiece')) {
    return;
  }
  const center = getGridCenter(state.grid);
  const powerTargets: TacticTriggerTarget[] = [];
  const armorTargets: TacticTriggerTarget[] = [];
  const gained: PlayerDie[] = [];
  let firstDie: PlayerDie | null = null;
  for (const die of state.dice) {
    if (isSamePos(die.pos, center)) {
      const power = TACTIC_TUNING.centerpiecePower;
      const armor = TACTIC_TUNING.centerpieceArmor;
      die.buffs.powerNext += power;
      die.buffs.centerPowerStacks += power;
      const gainedArmor = addArmorToDie(die, armor);
      die.buffs.centerArmorStacks += gainedArmor;
      powerTargets.push(dieTriggerTarget(die, power));
      if (gainedArmor > 0) {
        armorTargets.push(dieTriggerTarget(die, gainedArmor));
      }
      gained.push(die);
      firstDie ??= die;
    } else {
      clearCenterpieceBonus(die);
    }
  }
  if (powerTargets.length > 0) {
    const effects: TacticTriggerEffect[] = [
      {
        kind: 'power',
        targets: powerTargets,
        cells: [{ ...center }],
        cellsShape: 'area',
      },
    ];
    if (armorTargets.length > 0) {
      effects.push({
        kind: 'armor',
        targets: armorTargets,
        cells: [{ ...center }],
        cellsShape: 'area',
      });
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'centerpiece' },
      effects,
      firstDie ? { kind: 'die', id: firstDie.id, pos: { ...firstDie.pos } } : undefined,
      { quiet: true },
    );
  }
  triggerRazorPlate(state, gained, events);
}

function applyTopplingSplash(
  state: GameState,
  actor: { kind: 'die' | 'enemy' | 'core'; id?: number; pos: Pos },
  hits: ReadonlyArray<{ pos: Pos; dealt: number }>,
  events: GameEvent[],
  triggerEvents: GameEvent[],
): void {
  if (!isEndless(state) || !hasCatalyst(state, 'toppling')) {
    return;
  }
  for (const hit of hits) {
    if (hit.dealt <= 0) {
      continue;
    }
    const damage = Math.max(
      TACTIC_TUNING.topplingMinDamage,
      Math.floor(hit.dealt / TACTIC_TUNING.topplingDivisor),
    );
    if (damage <= 0) {
      continue;
    }
    applyEnemyAreaDamage(
      state,
      getAdjacent8Cells(state.grid, hit.pos),
      damage,
      { kind: 'catalyst', id: 'toppling' },
      events,
      triggerEvents,
      {
        actor,
        damageCause: 'toppling',
        damageOrigin: { ...hit.pos },
      },
    );
  }
}

function ensureRollCall(state: GameState, events: GameEvent[]): void {
  if (
    !isEndless(state) ||
    state.phase === 'defeat' ||
    state.phase === 'victory' ||
    state.phase === 'transition'
  ) {
    return;
  }
  if (
    !hasCatalyst(state, 'rollCall') ||
    state.dice.length > 0 ||
    !hasFieldDiceCapacity(state)
  ) {
    return;
  }
  const cells = getReinforcementDeployCells(state);
  if (cells.length === 0) {
    return;
  }
  const rng = createLocalRng(
    state.seed,
    state.waveIndex,
    state.actionsTaken,
    state.nextId,
    0x726f6c63,
  );
  const pos = cells[Math.min(cells.length - 1, Math.floor(rng() * cells.length))];
  if (!pos) {
    return;
  }
  const level = TACTIC_TUNING.rollCallLevel;
  const die: PlayerDie = {
    id: state.nextId,
    pos: { ...pos },
    level,
    hp: level,
    buffs: emptyDieBuffs(),
  };
  state.nextId += 1;
  state.dice.push(die);
  events.push({
    type: 'diePlaced',
    dieId: die.id,
    pos: { ...die.pos },
    level: die.level,
    hp: die.hp,
  });
  pushTacticTrigger(
    events,
    { kind: 'catalyst', id: 'rollCall' },
    [
      {
        kind: 'reinforce',
        targets: [positionTriggerTarget('tile', die.pos, level, 'Roll Call')],
      },
    ],
    { kind: 'core', pos: { ...state.core.pos } },
  );
}

function applyMergeBlast(state: GameState, die: PlayerDie, events: GameEvent[]): void {
  if (!hasCatalyst(state, 'mergeBlast')) {
    return;
  }
  const cells = getAdjacent8Cells(state.grid, die.pos);
  const targets = state.enemies.filter((enemy) =>
    cells.some((cell) => isSamePos(cell, enemy.pos)),
  );
  if (targets.length === 0) {
    return;
  }
  const hits: MergeBlastHit[] = [];
  const killed: Enemy[] = [];
  const damage = getCatalystAmount(state, 'mergeBlast', TACTIC_TUNING.mergeBlastDamage);
  for (const enemy of targets) {
    const enemyHpBefore = enemy.hp;
    const enemyHpAfter = Math.max(0, enemyHpBefore - damage);
    enemy.hp = enemyHpAfter;
    const enemyRemoved = enemyHpAfter <= 0;
    hits.push({
      enemyId: enemy.id,
      enemyPos: { ...enemy.pos },
      enemyHpBefore,
      enemyHpAfter,
      enemyRemoved,
    });
    if (enemyRemoved) {
      const removed = removeEnemyById(state, enemy.id);
      if (removed) {
        killed.push(removed);
      }
    }
  }
  events.push({
    type: 'mergeBlast',
    dieId: die.id,
    pos: { ...die.pos },
    damage,
    hits,
  });
  pushTacticTrigger(
    events,
    { kind: 'catalyst', id: 'mergeBlast' },
    [
      {
        kind: 'damage',
        targets: hits.map((hit) => ({
          kind: 'enemy',
          id: hit.enemyId,
          pos: { ...hit.enemyPos },
          amount: hit.enemyHpBefore - hit.enemyHpAfter,
        })),
        cells,
      },
    ],
    { kind: 'die', id: die.id, pos: { ...die.pos } },
  );
  applyIntimidatingKill(state, killed, events);
  for (const enemy of killed) {
    handleEnemyDeathEffects(state, enemy, events);
  }
  applyKillChainStun(state, events, killed, {
    kind: 'die',
    id: die.id,
    pos: { ...die.pos },
  });
}

interface MergeTriggerContext {
  die: PlayerDie;
  from: Pos;
  to: Pos;
  axis: 'row' | 'column';
  actor: { kind: 'die'; id: number; pos: Pos };
}

interface LeapfrogTriggerContext {
  die: PlayerDie;
  from: Pos;
  to: Pos;
  axis: 'row' | 'column';
  hoppedDice: readonly PlayerDie[];
  hoppedCore: boolean;
  actor: { kind: 'die'; id: number; pos: Pos };
}

function applyMergeTriggerSet(
  state: GameState,
  context: MergeTriggerContext,
  events: GameEvent[],
): void {
  const { die, axis, actor } = context;
  const endless = isEndless(state);
  if (endless) {
    state.catalystCounters.merges += 1;
  }
  const mergeDeflectAmount = getCatalystAmount(
    state,
    'mergeDeflect',
    TACTIC_TUNING.mergeDeflectCharges,
  );
  const mergePulseAmount = getCatalystAmount(
    state,
    'mergePulse',
    TACTIC_TUNING.mergePulsePower,
  );
  const mergeLineDamage = getCatalystAmount(
    state,
    'mergeLine',
    TACTIC_TUNING.mergeLineDamage,
  );
  if (hasCatalyst(state, 'mergeDeflect')) {
    die.buffs.deflectCharges += mergeDeflectAmount;
  }
  if (hasCatalyst(state, 'mergePulse')) {
    addNextTurnPower(die, mergePulseAmount, state.actionsTaken + 1);
  }
  applyMergeBlast(state, die, events);
  if (hasCatalyst(state, 'mergeLine')) {
    applyEnemyAreaDamage(
      state,
      getAxisCellsUntilWall(state.grid, state.terrain, die.pos, axis),
      mergeLineDamage,
      { kind: 'catalyst', id: 'mergeLine' },
      events,
      events,
      {
        actor,
        damageCause: 'mergeLine',
        damageOrigin: { ...die.pos },
        damageAxis: axis,
      },
    );
  }
  if (hasCatalyst(state, 'mergeDeflect')) {
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'mergeDeflect' },
      [
        {
          kind: 'deflect',
          targets: [dieTriggerTarget(die, mergeDeflectAmount)],
        },
      ],
      actor,
    );
  }
  if (hasCatalyst(state, 'mergePulse')) {
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'mergePulse' },
      [
        {
          kind: 'nextTurnPower',
          targets: [dieTriggerTarget(die, mergePulseAmount)],
        },
      ],
      actor,
    );
  }
  if (hasCatalyst(state, 'concussiveMerge')) {
    const stunTurns = getCatalystAmount(
      state,
      'concussiveMerge',
      TACTIC_TUNING.concussiveMergeStunTurns,
    );
    const neighbors = getNeighbors(state.grid, die.pos);
    const victims = state.enemies.filter((enemy) =>
      neighbors.some((cell) => isSamePos(cell, enemy.pos)),
    );
    const stunTargets: TacticTriggerTarget[] = [];
    for (const victim of victims) {
      if (!state.enemies.some((candidate) => candidate.id === victim.id)) {
        continue;
      }
      stunTargets.push(enemyTriggerTarget(victim, stunTurns));
      applyEnemyStun(state, victim, events, stunTurns, { source: 'player' });
    }
    if (stunTargets.length > 0) {
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'concussiveMerge' },
        [
          {
            kind: 'stun',
            targets: stunTargets,
            cells: neighbors.map((cell) => ({ ...cell })),
            cellsShape: 'area',
          },
        ],
        actor,
      );
    }
  }
  if (
    endless &&
    hasCatalyst(state, 'tempering') &&
    state.catalystCounters.merges > 0 &&
    state.catalystCounters.merges % TACTIC_TUNING.temperingInterval === 0
  ) {
    const recipient = pickRandomLiveDie(state, 0x74656d70);
    if (recipient) {
      const amount = getCatalystAmount(state, 'tempering', TACTIC_TUNING.temperingArmor);
      const gained = addArmorToDie(recipient, amount);
      if (gained > 0) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'tempering' },
          [{ kind: 'armor', targets: [dieTriggerTarget(recipient, gained)] }],
          actor,
        );
        triggerRazorPlate(state, [recipient], events);
      }
    }
  }
}

function applyLeapfrogTriggerSet(
  state: GameState,
  context: LeapfrogTriggerContext,
  events: GameEvent[],
): void {
  if (!isEndless(state)) {
    return;
  }
  const { die, from, to, axis, hoppedDice, hoppedCore, actor } = context;
  state.catalystCounters.leapfrogs += 1;
  if (
    hasCatalyst(state, 'leapfrogRhythm') &&
    state.catalystCounters.leapfrogs > 0 &&
    state.catalystCounters.leapfrogs % TACTIC_TUNING.leapfrogRhythmInterval === 0
  ) {
    const recipient = pickRandomLiveDie(state, 0x6c667268);
    if (recipient) {
      const amount = getCatalystAmount(
        state,
        'leapfrogRhythm',
        TACTIC_TUNING.leapfrogRhythmStrideCharges,
      );
      recipient.buffs.strideCharges += amount;
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'leapfrogRhythm' },
        [{ kind: 'stride', targets: [dieTriggerTarget(recipient, amount)] }],
        actor,
      );
    }
  }
  if (hasCatalyst(state, 'airMail') && !state.catalystWaveFlags.airMailUsed) {
    state.catalystWaveFlags.airMailUsed = true;
    const dropped = dropCarePackageAt(state, from, events);
    if (dropped) {
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'airMail' },
        [
          {
            kind: 'carePackage',
            targets: [positionTriggerTarget('tile', dropped.pos, undefined, 'Care package')],
          },
        ],
        actor,
      );
    }
  }
  if (hoppedCore && hasCatalyst(state, 'coreBoost') && !state.catalystWaveFlags.coreBoostUsed) {
    const maxLevel = getMaxDieLevel(state);
    if (die.level < maxLevel) {
      const hpBefore = die.hp;
      const newLevel = Math.min(die.level + TACTIC_TUNING.coreBoostLevels, maxLevel);
      die.level = newLevel;
      die.hp = newLevel;
      die.buffs.rampageStreak = 0;
      state.catalystWaveFlags.coreBoostUsed = true;
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'coreBoost' },
        [{ kind: 'promote', targets: [dieTriggerTarget(die, newLevel)] }],
        actor,
      );
      const batch = createHealingBatch();
      recordPromotionHeal(batch, die, hpBefore);
      applyHealingCatalysts(state, batch, events);
    }
  }
  if (hasCatalyst(state, 'leapfrogGambit')) {
    const minLevel = TACTIC_TUNING.leapfrogGambitMinLevel;
    const maxLevel = TACTIC_TUNING.leapfrogGambitMaxLevel;
    const rng = createLocalRng(
      state.seed,
      state.waveIndex,
      state.actionsTaken,
      state.nextId,
      0x6c67626c,
      die.id,
    );
    const newLevel = minLevel + Math.floor(rng() * (maxLevel - minLevel + 1));
    die.level = newLevel;
    die.hp = newLevel;
    die.buffs.rampageStreak = 0;
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogGambit' },
      [{ kind: 'promote', targets: [dieTriggerTarget(die, newLevel)] }],
      actor,
    );
  }
  if (hasCatalyst(state, 'leapfrogMomentum')) {
    const amount = getCatalystAmount(
      state,
      'leapfrogMomentum',
      TACTIC_TUNING.leapfrogMomentumPower,
    );
    die.buffs.powerNext += amount;
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogMomentum' },
      [
        {
          kind: 'power',
          targets: [dieTriggerTarget(die, amount)],
        },
      ],
      actor,
    );
  }
  if (hoppedDice.length > 0 && hasCatalyst(state, 'leapfrogShockwave')) {
    const amount = getCatalystAmount(
      state,
      'leapfrogShockwave',
      TACTIC_TUNING.leapfrogShockwavePower,
    );
    const targets: TacticTriggerTarget[] = [];
    for (const hopped of hoppedDice) {
      hopped.buffs.powerNext += amount;
      targets.push(dieTriggerTarget(hopped, amount));
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogShockwave' },
      [{ kind: 'power', targets }],
      actor,
    );
  }
  if (hasCatalyst(state, 'leapfrogVitality')) {
    const amount = getCatalystAmount(
      state,
      'leapfrogVitality',
      TACTIC_TUNING.leapfrogVitalityHeal,
    );
    const batch = createHealingBatch();
    const targets: TacticTriggerTarget[] = [];
    const healedJumper = healDieWithCatalysts(state, die, amount, events, batch);
    if (healedJumper > 0) {
      targets.push(dieTriggerTarget(die, healedJumper));
    }
    for (const hopped of hoppedDice) {
      const healed = healDieWithCatalysts(state, hopped, amount, events, batch);
      if (healed > 0) {
        targets.push(dieTriggerTarget(hopped, healed));
      }
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogVitality' },
      [{ kind: 'heal', targets }],
      actor,
    );
    applyHealingCatalysts(state, batch, events);
  }
  if (hasCatalyst(state, 'leapfrogStep')) {
    const amount = getCatalystAmount(
      state,
      'leapfrogStep',
      TACTIC_TUNING.leapfrogStrideCharges,
    );
    die.buffs.strideCharges += amount;
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogStep' },
      [
        {
          kind: 'stride',
          targets: [dieTriggerTarget(die, amount)],
        },
      ],
      actor,
    );
  }
  if (hoppedDice.length > 0 && hasCatalyst(state, 'leapfrogRelay')) {
    const amount = getCatalystAmount(
      state,
      'leapfrogRelay',
      TACTIC_TUNING.leapfrogStrideCharges,
    );
    const targets: TacticTriggerTarget[] = [];
    for (const hopped of hoppedDice) {
      hopped.buffs.strideCharges += amount;
      targets.push(dieTriggerTarget(hopped, amount));
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'leapfrogRelay' },
      [{ kind: 'stride', targets }],
      actor,
    );
  }
  if (hasCatalyst(state, 'leapfrogLine')) {
    applyEnemyAreaDamage(
      state,
      getAxisCellsUntilWall(state.grid, state.terrain, to, axis),
      getCatalystAmount(state, 'leapfrogLine', TACTIC_TUNING.leapfrogLineDamage),
      { kind: 'catalyst', id: 'leapfrogLine' },
      events,
      events,
      {
        actor,
        damageCause: 'leapfrogQuake',
        damageOrigin: { ...to },
        damageAxis: axis,
      },
    );
  }
}

function applyPostAttackCatalystRewards(
  state: GameState,
  die: PlayerDie,
  anyAbove: boolean,
  anyOutside: boolean,
  anyInside: boolean,
  kills: number,
  triggerEvents: GameEvent[],
): void {
  const actor = { kind: 'die' as const, id: die.id, pos: { ...die.pos } };
  if (hasCatalyst(state, 'highGuard') && anyAbove) {
    const gained = addArmorToDie(die, TACTIC_TUNING.highGuardArmor);
    if (gained > 0) {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'highGuard' },
        [{ kind: 'armor', targets: [dieTriggerTarget(die, gained)] }],
        actor,
      );
      triggerRazorPlate(state, [die], triggerEvents);
    }
  }
  if (hasCatalyst(state, 'sidestepGuard') && anyOutside) {
    const gained = addArmorToDie(die, TACTIC_TUNING.sidestepGuardArmor);
    if (gained > 0) {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'sidestepGuard' },
        [{ kind: 'armor', targets: [dieTriggerTarget(die, gained)] }],
        actor,
      );
      triggerRazorPlate(state, [die], triggerEvents);
    }
  }
  if (anyInside) {
    if (hasCatalyst(state, 'brawler')) {
      die.buffs.powerNext += TACTIC_TUNING.brawlerPower;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'brawler' },
        [{ kind: 'power', targets: [dieTriggerTarget(die, TACTIC_TUNING.brawlerPower)] }],
        actor,
      );
    }
    if (hasCatalyst(state, 'toeToToe')) {
      const gained = addArmorToDie(die, TACTIC_TUNING.toeToToeArmor);
      if (gained > 0) {
        pushTacticTrigger(
          triggerEvents,
          { kind: 'catalyst', id: 'toeToToe' },
          [{ kind: 'armor', targets: [dieTriggerTarget(die, gained)] }],
          actor,
        );
        triggerRazorPlate(state, [die], triggerEvents);
      }
    }
    if (hasCatalyst(state, 'pressForward')) {
      die.buffs.strideCharges += TACTIC_TUNING.pressForwardStrideCharges;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'pressForward' },
        [
          {
            kind: 'stride',
            targets: [
              dieTriggerTarget(die, TACTIC_TUNING.pressForwardStrideCharges),
            ],
          },
        ],
        actor,
      );
    }
    if (
      hasCatalyst(state, 'intoTheBreach') &&
      !state.catalystWaveFlags.intoTheBreachUsed
    ) {
      state.catalystWaveFlags.intoTheBreachUsed = true;
      applyMassStun(
        state,
        triggerEvents,
        TACTIC_TUNING.intoTheBreachStunTurns,
        { kind: 'catalyst', id: 'intoTheBreach' },
        actor,
      );
    }
  }
  if (kills > 0 && hasCatalyst(state, 'killersStride')) {
    const amount = getCatalystAmount(
      state,
      'killersStride',
      TACTIC_TUNING.killersStrideCharges,
    );
    die.buffs.strideCharges += amount;
    pushTacticTrigger(
      triggerEvents,
      { kind: 'catalyst', id: 'killersStride' },
      [
        {
          kind: 'stride',
          targets: [dieTriggerTarget(die, amount)],
        },
      ],
      actor,
    );
  }
  if (
    kills > 0 &&
    hasCatalyst(state, 'combatExperience') &&
    die.level === TACTIC_TUNING.combatExperienceTargetLevel
  ) {
    const hpBefore = die.hp;
    die.level += 1;
    die.hp = die.level;
    die.buffs.rampageStreak = 0;
    pushTacticTrigger(
      triggerEvents,
      { kind: 'catalyst', id: 'combatExperience' },
      [{ kind: 'promote', targets: [dieTriggerTarget(die, die.level)] }],
      actor,
    );
    const batch = createHealingBatch();
    recordPromotionHeal(batch, die, hpBefore);
    applyHealingCatalysts(state, batch, triggerEvents);
  }
}

function isInvincible(state: GameState): boolean {
  return state.debugMode && state.cantLose;
}

function applyCoreDamage(
  state: GameState,
  amount: number,
  triggerEvents: GameEvent[] = [],
): number {
  let damage = amount;
  if (damage > 0 && state.core.deflectCharges > 0) {
    state.core.deflectCharges -= 1;
    damage = 0;
  }
  state.core.hp = Math.max(isInvincible(state) ? 1 : 0, state.core.hp - damage);
  if (damage > 0 && isEndless(state) && hasCatalyst(state, 'coreSurge')) {
    applyMassStun(
      state,
      triggerEvents,
      TACTIC_TUNING.coreSurgeStunTurns,
      { kind: 'catalyst', id: 'coreSurge' },
      { kind: 'core', pos: { ...state.core.pos } },
    );
  }
  if (damage > 0 && isEndless(state) && hasCatalyst(state, 'coreRetribution')) {
    applyEnemyAreaDamage(
      state,
      getAdjacent8Cells(state.grid, state.core.pos),
      TACTIC_TUNING.coreRetributionDamage,
      { kind: 'catalyst', id: 'coreRetribution' },
      triggerEvents,
      triggerEvents,
      {
        actor: { kind: 'core', pos: { ...state.core.pos } },
        damageCause: 'coreRetribution',
        damageOrigin: { ...state.core.pos },
      },
    );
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
  const triggerEvents: GameEvent[] = [];
  const actual = applyCoreDamage(state, amount, triggerEvents);
  if (actual <= 0) {
    return false;
  }
  events.push({ type: 'coreDamaged', enemyId, enemyPos: { ...enemyPos }, amount: actual, hp: state.core.hp });
  events.push(...triggerEvents);
  if (isCoreDefeated(state)) {
    state.phase = 'defeat';
    events.push({ type: 'defeat' });
    return true;
  }
  return false;
}

/** Applies one incoming hit to a die, consuming Deflect/Armor/Resist and triggering defense catalysts. */
function applyIncomingDamageToDie(
  state: GameState,
  die: PlayerDie,
  raw: number,
  triggerEvents: GameEvent[] = [],
  bypassDefenses: 'hazard' | null = null,
): number {
  const hpBefore = die.hp;
  const armorBefore = getTotalArmor(die);
  const {
    damage,
    absorbedBy,
    armorAbsorbed,
    abilityResistReduced,
    tempCatalystReduced,
    catalystResistReduced,
  } =
    bypassDefenses === 'hazard'
      ? absorbHazardDamage(state, die, raw)
      : absorbIncomingDamage(state, die, raw);
  const armorAfter = getTotalArmor(die);
  die.hp = Math.max(0, hpBefore - damage);
  const actor = { kind: 'die' as const, id: die.id, pos: { ...die.pos } };
  if (abilityResistReduced > 0) {
    pushTacticTrigger(
      triggerEvents,
      { kind: 'ability', id: 'resist' },
      [{ kind: 'resist', targets: [dieTriggerTarget(die, abilityResistReduced)] }],
      actor,
    );
  }
  if (tempCatalystReduced > 0) {
    pushTacticTrigger(
      triggerEvents,
      { kind: 'tempCatalyst', id: 'ironhide' },
      [{ kind: 'resist', targets: [dieTriggerTarget(die, tempCatalystReduced)] }],
      actor,
      { quiet: true },
    );
  }
  if (isEndless(state)) {
    if (absorbedBy !== null && hasCatalyst(state, 'counterweight')) {
      die.buffs.powerNext += TACTIC_TUNING.counterweightPower;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'counterweight' },
        [{ kind: 'power', targets: [dieTriggerTarget(die, TACTIC_TUNING.counterweightPower)] }],
        actor,
      );
    }
    if (damage > 0 && die.hp > 0 && hasCatalyst(state, 'bloodiedFury')) {
      die.buffs.powerNext += TACTIC_TUNING.bloodiedFuryPower;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'bloodiedFury' },
        [{ kind: 'power', targets: [dieTriggerTarget(die, TACTIC_TUNING.bloodiedFuryPower)] }],
        actor,
      );
    }
    if (damage > 0 && die.hp > 0 && hasCatalyst(state, 'recoveryStride')) {
      die.buffs.strideCharges += TACTIC_TUNING.recoveryStrideCharges;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'recoveryStride' },
        [
          {
            kind: 'stride',
            targets: [dieTriggerTarget(die, TACTIC_TUNING.recoveryStrideCharges)],
          },
        ],
        actor,
      );
    }
    if (catalystResistReduced > 0) {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'battleFocus' },
        [{ kind: 'resist', targets: [dieTriggerTarget(die, catalystResistReduced)] }],
        actor,
        { quiet: true },
      );
    }
    if (
      hasCatalyst(state, 'shatterplate') &&
      armorAbsorbed > 0 &&
      armorBefore > 0 &&
      armorAfter === 0 &&
      die.hp > 0
    ) {
      die.buffs.powerNext += TACTIC_TUNING.shatterplatePower;
      pushTacticTrigger(
        triggerEvents,
        { kind: 'catalyst', id: 'shatterplate' },
        [
          {
            kind: 'power',
            targets: [dieTriggerTarget(die, TACTIC_TUNING.shatterplatePower)],
          },
        ],
        actor,
      );
    }
    if (hasCatalyst(state, 'thornplate') && armorAbsorbed > 0) {
      applyEnemyAreaDamage(
        state,
        getAdjacent8Cells(state.grid, die.pos),
        TACTIC_TUNING.thornplateDamage,
        { kind: 'catalyst', id: 'thornplate' },
        triggerEvents,
        triggerEvents,
        {
          actor,
          damageCause: 'thornplate',
          damageOrigin: { ...die.pos },
          teleportSurvivors: false,
        },
      );
    }
  }
  return damage;
}

function applyFireOnEnter(state: GameState, die: PlayerDie, events: GameEvent[]): void {
  const fires = state.hazards.filter(
    (hazard) =>
      hazard.kind === 'fire' &&
      (hazard.owner ?? 'enemy') !== 'player' &&
      isSamePos(hazard.pos, die.pos),
  );
  const triggerEvents: GameEvent[] = [];
  for (const hazard of fires) {
    const hpBefore = die.hp;
    const amount = applyIncomingDamageToDie(state, die, hazard.damage, triggerEvents, 'hazard');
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
      killDie(state, die.id, events, triggerEvents);
      break;
    }
  }
  events.push(...triggerEvents);
}

function isCellFreeForEnemySpawn(state: GameState, pos: Pos): boolean {
  if (!isInBounds(state.grid, pos)) {
    return false;
  }
  if (isSamePos(pos, state.core.pos) || isTerrainBlocked(state.terrain, pos)) {
    return false;
  }
  if (state.deploySpots.some((spot) => isSamePos(spot, pos))) {
    return false;
  }
  if (findDieAt(state.dice, pos) || findEnemyAt(state.enemies, pos)) {
    return false;
  }
  if (
    state.hazards.some((hazard) => isSamePos(hazard.pos, pos)) ||
    state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) ||
    state.carePackages.some((carePackage) => isSamePos(carePackage.pos, pos))
  ) {
    return false;
  }
  return true;
}

/**
 * Keeps wave spawns inside the top-third spawn zone. When the desired cell is
 * taken it prefers free cells above, then beside, and only below when the
 * displaced die is on the top row; if the whole top third is blocked it spills
 * to the nearest free row below, never the row just above the deploy zone.
 */
export function findSafeEnemySpawnPos(
  state: GameState,
  desired: Pos,
  requireParity = false,
  preferOffCoreColumn = false,
): Pos | null {
  const coreParity = (state.core.pos.c + state.core.pos.r) % 2;
  const coreColumn = state.core.pos.c;
  const parityOk = (pos: Pos): boolean =>
    !requireParity || (pos.c + pos.r) % 2 === coreParity;
  const maxRow = getEnemySpawnMaxRow(state.grid);
  if (
    desired.r <= maxRow &&
    parityOk(desired) &&
    isCellFreeForEnemySpawn(state, desired) &&
    (!preferOffCoreColumn || desired.c !== coreColumn)
  ) {
    return { ...desired };
  }
  const displacedDie = findDieAt(state.dice, desired);
  const candidates: Array<{ pos: Pos; tier: number; column: number; distance: number }> = [];
  for (let r = 0; r <= maxRow; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (!isCellFreeForEnemySpawn(state, pos) || !parityOk(pos)) {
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
        column: preferOffCoreColumn && c === coreColumn ? 1 : 0,
        distance: Math.abs(c - desired.c) + Math.abs(r - desired.r),
      });
    }
  }
  candidates.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.column - b.column ||
      a.distance - b.distance ||
      a.pos.r - b.pos.r ||
      a.pos.c - b.pos.c,
  );
  if (candidates[0]) {
    return { ...candidates[0].pos };
  }
  const fallbackMaxRow = getEnemySpawnFallbackMaxRow(state.grid);
  for (let r = maxRow + 1; r <= fallbackMaxRow; r += 1) {
    const rowCells: Pos[] = [];
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (isCellFreeForEnemySpawn(state, pos) && parityOk(pos)) {
        rowCells.push(pos);
      }
    }
    if (rowCells.length > 0) {
      rowCells.sort(
        (a, b) =>
          (preferOffCoreColumn && a.c === coreColumn ? 1 : 0) -
            (preferOffCoreColumn && b.c === coreColumn ? 1 : 0) ||
          Math.abs(a.c - desired.c) - Math.abs(b.c - desired.c) ||
          a.c - b.c,
      );
      return { ...rowCells[0]! };
    }
  }
  return null;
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

function applyEnemyStun(
  state: GameState,
  enemy: Enemy,
  events: GameEvent[],
  turns: number = BALANCE.enemyStunTurns,
  options: {
    source?: 'player' | 'self';
    triggerEvents?: GameEvent[];
    additive?: boolean;
  } = {},
): void {
  if (turns <= 0) {
    return;
  }
  const previousTurns = enemy.stunTurns ?? 0;
  enemy.stunTurns = options.additive ? previousTurns + turns : Math.max(previousTurns, turns);
  enemy.countdown = 0;
  enemy.intent = null;
  if ((options.source ?? 'player') !== 'self') {
    enemy.stunFresh = true;
  }
  if (
    (options.source ?? 'player') === 'player' &&
    isEndless(state) &&
    hasCatalyst(state, 'concussiveShock') &&
    state.enemies.some((candidate) => candidate.id === enemy.id)
  ) {
    // Recursive shock/kill-chain combos are intentional; each recursive shock kill
    // removes an enemy, so the chain terminates without an artificial depth cap.
    applyEnemyAreaDamage(
      state,
      [{ ...enemy.pos }],
      getCatalystAmount(state, 'concussiveShock', TACTIC_TUNING.concussiveShockDamage),
      { kind: 'catalyst', id: 'concussiveShock' },
      events,
      options.triggerEvents ?? events,
      {
        damageCause: 'concussiveShock',
        damageOrigin: { ...enemy.pos },
        teleportSurvivors: false,
      },
    );
  }
}

function applyMassStun(
  state: GameState,
  triggerEvents: GameEvent[],
  turns: number,
  source: TacticTriggerSource,
  actor?: { kind: 'die' | 'enemy' | 'core'; id?: number; pos: Pos },
): void {
  if (turns <= 0) {
    return;
  }
  const targets: TacticTriggerTarget[] = [];
  for (const enemy of [...state.enemies]) {
    if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
      continue;
    }
    applyEnemyStun(state, enemy, triggerEvents, turns, {
      source: 'player',
      additive: true,
      triggerEvents,
    });
    if (state.enemies.some((candidate) => candidate.id === enemy.id)) {
      targets.push(enemyTriggerTarget(enemy, enemy.stunTurns ?? turns));
    }
  }
  if (targets.length > 0) {
    pushTacticTrigger(triggerEvents, source, [{ kind: 'stun', targets }], actor);
  }
}

function applyKillChainStun(
  state: GameState,
  triggerEvents: GameEvent[],
  killedEnemies: readonly Enemy[],
  actor?: { kind: 'die' | 'enemy' | 'core'; id?: number; pos: Pos },
): void {
  if (
    !isEndless(state) ||
    !hasCatalyst(state, 'killChain') ||
    killedEnemies.length === 0
  ) {
    return;
  }
  const turnsPerKill = getCatalystAmount(
    state,
    'killChain',
    TACTIC_TUNING.killChainStunTurns,
  );
  if (turnsPerKill <= 0) {
    return;
  }
  const stunned = new Map<number, Enemy>();
  for (const killed of killedEnemies) {
    const cells = getAdjacent8Cells(state.grid, killed.pos);
    for (const enemy of [...state.enemies]) {
      if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
        continue;
      }
      if (!cells.some((cell) => isSamePos(cell, enemy.pos))) {
        continue;
      }
      applyEnemyStun(state, enemy, triggerEvents, turnsPerKill, {
        source: 'player',
        additive: true,
        triggerEvents,
      });
      if (state.enemies.some((candidate) => candidate.id === enemy.id)) {
        stunned.set(enemy.id, enemy);
      }
    }
  }
  const targets = [...stunned.values()]
    .filter((enemy) => state.enemies.some((candidate) => candidate.id === enemy.id))
    .map((enemy) => enemyTriggerTarget(enemy, enemy.stunTurns ?? turnsPerKill));
  if (targets.length === 0) {
    return;
  }
  pushTacticTrigger(
    triggerEvents,
    { kind: 'catalyst', id: 'killChain' },
    [{ kind: 'stun', targets }],
    actor,
  );
}

function wakeStunnedEnemy(state: GameState, enemy: Enemy): void {
  enemy.stunTurns = 0;
  enemy.stunFresh = false;
  if (ENEMY_STATS[enemy.kind].behavior === 'rhino') {
    enemy.heading = chooseRhinoHeading(state, enemy.pos);
  }
  enemy.countdown = enemy.speed;
  enemy.intent = planEnemyIntent(state, enemy);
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
  applyEnemyStun(state, enemy, events, undefined, { source: 'player' });
  events.push({
    type: 'enemyTeleported',
    enemyId: enemy.id,
    enemyKind: enemy.kind,
    from,
    to: { ...enemy.pos },
  });
}

function placeReinforcementDie(state: GameState, events: GameEvent[]): PlayerDie | null {
  if (!hasFieldDiceCapacity(state)) {
    return null;
  }
  const cells = getReinforcementDeployCells(state);
  if (cells.length === 0) {
    return null;
  }
  const rng = createLocalRng(
    state.seed,
    state.waveIndex,
    state.actionsTaken,
    state.nextId,
    0x7265696e,
  );
  const index = Math.min(cells.length - 1, Math.floor(rng() * cells.length));
  const pos = cells[index];
  if (!pos) {
    return null;
  }
  const level = TACTIC_TUNING.reinforcementsLevel;
  const die: PlayerDie = {
    id: state.nextId,
    pos: { ...pos },
    level,
    hp: level,
    buffs: emptyDieBuffs(),
  };
  state.nextId += 1;
  state.dice.push(die);
  events.push({
    type: 'diePlaced',
    dieId: die.id,
    pos: { ...die.pos },
    level: die.level,
    hp: die.hp,
  });
  return die;
}

function applyWaveStartSpecialAuras(
  state: GameState,
  events: GameEvent[],
  coreActor: { kind: 'core'; pos: Pos },
): void {
  const menderTargets: TacticTriggerTarget[] = [];
  const beaconTargets: TacticTriggerTarget[] = [];
  const menderBatch = createHealingBatch();
  for (const die of state.dice) {
    if (hasSpecialAura(state, 'mender', die.pos)) {
      const healed = healDieWithCatalysts(
        state,
        die,
        SPECIAL_TUNING.menderHeal,
        events,
        menderBatch,
      );
      if (healed > 0) {
        menderTargets.push(dieTriggerTarget(die, healed));
      }
    }
    if (hasSpecialAura(state, 'beacon', die.pos)) {
      die.buffs.strideCharges += SPECIAL_TUNING.beaconStrideCharges;
      beaconTargets.push(dieTriggerTarget(die, SPECIAL_TUNING.beaconStrideCharges));
    }
  }
  if (menderTargets.length > 0) {
    pushTacticTrigger(
      events,
      { kind: 'tactic', id: 'mender' },
      [{ kind: 'heal', targets: menderTargets }],
      coreActor,
    );
  }
  if (hasHealingEffect(menderBatch)) {
    applyHealingCatalysts(state, menderBatch, events);
  }
  if (beaconTargets.length > 0) {
    pushTacticTrigger(
      events,
      { kind: 'tactic', id: 'beacon' },
      [{ kind: 'stride', targets: beaconTargets }],
      coreActor,
    );
  }
}

function spawnWave(state: GameState, wave: WaveDef, events: GameEvent[]): void {
  state.defeatedDiceCells = [];
  state.catalystWaveFlags = {
    airMailUsed: false,
    coreBoostUsed: false,
    cornerBastionUsed: false,
    intoTheBreachUsed: false,
  };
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
    const safePos = findSafeEnemySpawnPos(
      state,
      spawn.pos,
      stats.diagonalMovement,
      isRangedSpawnKind(spawn.kind),
    );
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
    const coreActor = { kind: 'core' as const, pos: { ...state.core.pos } };
    if (hasCatalyst(state, 'reinforcements')) {
      const reinforced = placeReinforcementDie(state, events);
      if (reinforced) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'reinforcements' },
          [
            {
              kind: 'reinforce',
              targets: [positionTriggerTarget('tile', reinforced.pos, reinforced.level)],
            },
          ],
          coreActor,
        );
      }
    }
    if (hasCatalyst(state, 'coreSentinel')) {
      const targets: TacticTriggerTarget[] = [];
      const gained: PlayerDie[] = [];
      for (const die of state.dice) {
        if (isAdjacentToCore(state, die.pos)) {
          const actual = addArmorToDie(die, TACTIC_TUNING.coreSentinelArmor);
          if (actual <= 0) {
            continue;
          }
          targets.push(dieTriggerTarget(die, actual));
          gained.push(die);
        }
      }
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'coreSentinel' },
        [{ kind: 'armor', targets }],
        coreActor,
      );
      triggerRazorPlate(state, gained, events);
    }
    if (hasCatalyst(state, 'waveRunner')) {
      const targets: TacticTriggerTarget[] = [];
      for (const die of state.dice) {
        die.buffs.strideCharges += TACTIC_TUNING.waveRunnerStrideCharges;
        targets.push(dieTriggerTarget(die, TACTIC_TUNING.waveRunnerStrideCharges));
      }
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'waveRunner' },
        [{ kind: 'stride', targets }],
        coreActor,
      );
    }
    if (hasCatalyst(state, 'headStart')) {
      applyMassStun(
        state,
        events,
        TACTIC_TUNING.headStartStunTurns,
        { kind: 'catalyst', id: 'headStart' },
        coreActor,
      );
    }
    if (state.pendingWaveStunTurns > 0) {
      const turns = state.pendingWaveStunTurns;
      state.pendingWaveStunTurns = 0;
      applyMassStun(
        state,
        events,
        turns,
        { kind: 'tactic', id: 'tacticalReserve' },
        coreActor,
      );
    }
    if (hasCatalyst(state, 'supplyDrop')) {
      const dropped = dropCarePackage(state, events);
      if (dropped) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'supplyDrop' },
          [
            {
              kind: 'carePackage',
              targets: [positionTriggerTarget('tile', dropped.pos, undefined, 'Care package')],
            },
          ],
          coreActor,
        );
      }
    }
    applyWaveStartSpecialAuras(state, events, coreActor);
    applyCenterpieceTurnStart(state, events);
  }
}

function createStateForWave(
  seed: number,
  waveIndex: number,
  wave: WaveDef,
  mode: GameMode = 'endless',
): GameState {
  const normalizedSeed = seed >>> 0;
  const grid = { ...GRID_PRESETS[wave.grid] };
  const corePos = getCorePos(grid);
  const coreHp = mode === 'classic' ? CLASSIC_BALANCE.coreHp : BALANCE.coreHp;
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
    core: { pos: corePos, hp: coreHp, maxHp: coreHp, deflectCharges: 0 },
    maxFieldDice: BALANCE.startingFieldDiceLimit,
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    carePackages: [],
    pendingCarePackage: null,
    terrain: (wave.terrain ?? []).map((tile) => ({ kind: tile.kind, pos: { ...tile.pos } })),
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
    waveIndex,
    spawnTurnsRemaining: null,
    phase: 'playing',
    debugMode: false,
    cantLose: true,
    mode,
    labMode: mode === 'lab',
    puzzleId: null,
    puzzleTitle: null,
  };
  spawnWave(state, wave, []);
  return state;
}

export function createInitialState(seed: number = BALANCE.startingSeed): GameState {
  return createStateForWave(seed, 0, getWaveForRun(seed, 0), 'endless');
}

export function createLabState(kind: EnemyKind, seed: number = BALANCE.startingSeed): GameState {
  return createStateForWave(seed, 0, getLabWave(kind), 'lab');
}

export function createClassicState(seed: number = BALANCE.startingSeed): GameState {
  const normalizedSeed = seed >>> 0;
  const openingSurge = getClassicSpawnGroup(normalizedSeed, 0);
  const state = createStateForWave(normalizedSeed, 0, openingSurge, 'classic');
  state.spawnTurnsRemaining = getClassicSpawnInterval(0);
  return state;
}

function enemyReturnRaw(state: GameState, enemy: Enemy, diePos: Pos): number {
  if (!counterattacksFor(state)) {
    return 0;
  }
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
  const stunAmount = die.buffs.stunNext;
  const leechAmount = die.buffs.leechNext;
  const tempCatalystLeech = getTempCatalystLeechHeal(state);
  const endless = isEndless(state);
  let returnDamageTotal = 0;
  const killedEnemies: Enemy[] = [];
  const triggerEvents: GameEvent[] = [];
  const dieActor = { kind: 'die' as const, id: dieId, pos: { ...diePos } };
  const dieInCorner = isCornerPos(state, diePos);
  const dieAtLastStand = die.hp <= TACTIC_TUNING.lastStandMaxHp;
  const dieRampageStreak = die.buffs.rampageStreak;
  const pushAttackCatalyst = (id: CatalystId, effects: TacticTriggerEffect[]): void => {
    pushTacticTrigger(triggerEvents, { kind: 'catalyst', id }, effects, dieActor, {
      quiet: QUIET_TRIGGER_CATALYSTS.has(id),
    });
  };
  const pushTempCatalyst = (id: TempCatalystId, effects: TacticTriggerEffect[]): void => {
    pushTacticTrigger(triggerEvents, { kind: 'tempCatalyst', id }, effects, dieActor, {
      quiet: true,
    });
  };
  const pushPassiveAttackCatalysts = (
    targetInfos: ReadonlyArray<{ id: number; pos: Pos; maxHp: number }>,
  ): void => {
    if (!endless) {
      return;
    }
    const makeTargets = (amount: number): TacticTriggerTarget[] =>
      targetInfos.map((target) => ({
        kind: 'enemy',
        id: target.id,
        pos: { ...target.pos },
        amount,
      }));
    if (hasCatalyst(state, 'highGround')) {
      const above = targetInfos.filter((target) => isAbovePos(diePos, target.pos));
      if (above.length > 0) {
        pushAttackCatalyst('highGround', [
          {
            kind: 'damage',
            targets: above.map((target) => ({
              kind: 'enemy',
              id: target.id,
              pos: { ...target.pos },
              amount: TACTIC_TUNING.highGroundBonus,
            })),
          },
        ]);
      }
    }
    if (hasCatalyst(state, 'heavyPips') && dieLevel >= TACTIC_TUNING.heavyPipsMinLevel) {
      pushAttackCatalyst('heavyPips', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.heavyPipsPower) },
      ]);
    }
    if (
      hasCatalyst(state, 'reinforcedPips') &&
      dieLevel >= TACTIC_TUNING.reinforcedPipsMinLevel
    ) {
      pushAttackCatalyst('reinforcedPips', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.reinforcedPipsPower) },
      ]);
    }
    if (hasCatalyst(state, 'titanPips') && dieLevel >= TACTIC_TUNING.titanPipsMinLevel) {
      pushAttackCatalyst('titanPips', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.titanPipsPower) },
      ]);
    }
    if (hasCatalyst(state, 'lastStand') && dieAtLastStand) {
      pushAttackCatalyst('lastStand', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.lastStandPower) },
      ]);
    }
    if (hasCatalyst(state, 'woundedPips')) {
      const woundedPower = getWoundedPipsPower(die);
      if (woundedPower > 0) {
        pushAttackCatalyst('woundedPips', [
          { kind: 'damage', targets: makeTargets(woundedPower) },
        ]);
      }
    }
    if (hasCatalyst(state, 'cornerPocket') && dieInCorner) {
      pushAttackCatalyst('cornerPocket', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.cornerPocketPower) },
      ]);
    }
    if (hasCatalyst(state, 'rampage') && dieLevel === 1 && dieRampageStreak > 0) {
      pushAttackCatalyst('rampage', [
        {
          kind: 'damage',
          targets: makeTargets(dieRampageStreak * TACTIC_TUNING.rampagePower),
        },
      ]);
    }
    if (hasCatalyst(state, 'formation') && hasFormationAlly(state, die)) {
      pushAttackCatalyst('formation', [
        {
          kind: 'damage',
          targets: makeTargets(getCatalystAmount(state, 'formation', TACTIC_TUNING.formationPower)),
        },
      ]);
    }
    if (hasCatalyst(state, 'battleSquare') && die.buffs.battleSquarePower > 0) {
      pushAttackCatalyst('battleSquare', [
        { kind: 'damage', targets: makeTargets(die.buffs.battleSquarePower) },
      ]);
    }
    if (hasCatalyst(state, 'cornerMight') && die.buffs.cornerMightPower > 0) {
      pushAttackCatalyst('cornerMight', [
        { kind: 'damage', targets: makeTargets(die.buffs.cornerMightPower) },
      ]);
    }
    if (hasCatalyst(state, 'brutality')) {
      const stunnedTargets = targetInfos.filter((target) => {
        const enemy = state.enemies.find((candidate) => candidate.id === target.id);
        return enemy !== undefined && isEnemyStunned(enemy);
      });
      if (stunnedTargets.length > 0) {
        pushAttackCatalyst('brutality', [
          {
            kind: 'damage',
            targets: stunnedTargets.map((target) => ({
              kind: 'enemy',
              id: target.id,
              pos: { ...target.pos },
              amount: TACTIC_TUNING.brutalityPower,
            })),
          },
        ]);
      }
    }
    if (
      hasCatalyst(state, 'giantSlayer') &&
      dieLevel <= TACTIC_TUNING.giantSlayerMaxDieLevel
    ) {
      const giants = targetInfos.filter(
        (target) => target.maxHp >= TACTIC_TUNING.giantSlayerMinEnemyMaxHp,
      );
      if (giants.length > 0) {
        pushAttackCatalyst('giantSlayer', [
          {
            kind: 'damage',
            targets: giants.map((target) => ({
              kind: 'enemy',
              id: target.id,
              pos: { ...target.pos },
              amount: TACTIC_TUNING.giantSlayerPower,
            })),
          },
        ]);
      }
    }
    if (hasTempCatalyst(state, 'warpath')) {
      pushTempCatalyst('warpath', [
        { kind: 'damage', targets: makeTargets(TACTIC_TUNING.warpathPower) },
      ]);
    }
  };

  if (endless) {
    if (preview.kind === 'diagonal') {
      if (!isScatteredStepsActive(state)) {
        die.buffs.diagonalCharges = Math.max(0, die.buffs.diagonalCharges - 1);
      }
    } else if (preview.kind === 'pierce') {
      die.buffs.pierceCharges = Math.max(0, die.buffs.pierceCharges - 1);
    } else if (preview.kind === 'trident') {
      die.buffs.tridentCharges = Math.max(0, die.buffs.tridentCharges - 1);
    } else if (preview.kind === 'spin') {
      die.buffs.spinSlashCharges = Math.max(0, die.buffs.spinSlashCharges - 1);
    }
  }

  if (isMultiAttackPreview(preview)) {
    const targets: PierceTargetResult[] = [];
    const targetEnemies: Array<{ enemy: Enemy; survived: boolean; damaged: boolean }> = [];
    let anyDamage = false;
    let anyAbove = false;
    let anyOutside = false;
    let anyInside = false;
    const pierceRay =
      preview.kind === 'pierce'
        ? rayCellsUntilWall(
            state.grid,
            state.terrain,
            diePos,
            preview.dir,
            getPierceReach(state, die),
          )
        : preview.cells;
    const lastPierceTarget = preview.targets[preview.targets.length - 1];
    const lastPierceDistance =
      preview.kind === 'pierce' && lastPierceTarget
        ? Math.abs(lastPierceTarget.enemyPos.c - diePos.c) +
          Math.abs(lastPierceTarget.enemyPos.r - diePos.r)
        : 0;
    const multiTargets = preview.targets.map((target) => ({
      kind: 'enemy' as const,
      id: target.enemyId,
      pos: { ...target.enemyPos },
    }));
    if (preview.kind === 'pierce') {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'ability', id: 'pierce' },
        [
          {
            kind: 'pierce',
            targets: multiTargets,
            cells: pierceRay.slice(0, lastPierceDistance),
          },
        ],
        dieActor,
      );
    } else {
      pushTacticTrigger(
        triggerEvents,
        { kind: 'tactic', id: preview.kind === 'trident' ? 'tridentStrike' : 'spinSlash' },
        [
          {
            kind: 'pierce',
            targets: multiTargets,
            cells: preview.cells,
            label: preview.kind === 'trident' ? 'Trident' : 'Spin Slash',
          },
        ],
        dieActor,
        { quiet: true },
      );
    }
    pushPassiveAttackCatalysts(
      preview.targets.map((target) => ({
        id: target.enemyId,
        pos: target.enemyPos,
        maxHp: state.enemies.find((enemy) => enemy.id === target.enemyId)?.maxHp ?? 0,
      })),
    );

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
    applyTopplingSplash(
      state,
      dieActor,
      targets.map((target) => ({
        pos: { ...target.enemyPos },
        dealt: target.enemyHpBefore - target.enemyHpAfter,
      })),
      events,
      triggerEvents,
    );

    for (const entry of targetEnemies) {
      const raw = enemyReturnRaw(state, entry.enemy, diePos);
      if (raw > 0) {
        returnDamageTotal += applyIncomingDamageToDie(state, die, raw, triggerEvents);
      }
    }
    let dieTo: Pos | null = null;
    if (preview.dieAdvances && preview.dieTo && die.hp > 0) {
      die.pos = { ...preview.dieTo };
      dieTo = { ...preview.dieTo };
      if (!isSamePos(die.pos, getGridCenter(state.grid))) {
        clearCenterpieceBonus(die);
      }
    }
    applyIntimidatingKill(state, killedEnemies, triggerEvents);
    for (const killed of killedEnemies) {
      handleEnemyDeathEffects(state, killed, events, triggerEvents);
    }
    applyKillChainStun(state, triggerEvents, killedEnemies, dieActor);
    if (stunAmount > 0) {
      for (const entry of targetEnemies) {
        if (entry.survived) {
          const survivor = state.enemies.find((candidate) => candidate.id === entry.enemy.id);
          if (survivor) {
            applyEnemyStun(state, survivor, events, stunAmount, {
              source: 'player',
              triggerEvents,
            });
          }
        }
      }
    }
    if (die.hp > 0) {
      if (hasCatalyst(state, 'executionersChain') && killedEnemies.length > 0) {
        const amount =
          getCatalystAmount(
            state,
            'executionersChain',
            TACTIC_TUNING.executionersChainPower,
          ) * killedEnemies.length;
        die.buffs.powerNext += amount;
        pushAttackCatalyst('executionersChain', [
          { kind: 'power', targets: [dieTriggerTarget(die, amount)] },
        ]);
      }
      if (leechAmount > 0 && anyDamage) {
        const batch = createHealingBatch();
        healDieWithCatalysts(state, die, leechAmount, events, batch);
        applyHealingCatalysts(state, batch, triggerEvents);
      }
      if (tempCatalystLeech > 0 && anyDamage) {
        const batch = createHealingBatch();
        const healed = healDieWithCatalysts(state, die, tempCatalystLeech, events, batch);
        if (healed > 0) {
          pushTempCatalyst('sanguineRite', [
            { kind: 'heal', targets: [dieTriggerTarget(die, healed)] },
          ]);
        }
        applyHealingCatalysts(state, batch, triggerEvents);
      }
      if (hasCatalyst(state, 'opportunist') && anyOutside) {
        die.buffs.powerNext += TACTIC_TUNING.opportunistPower;
        pushAttackCatalyst('opportunist', [
          {
            kind: 'power',
            targets: [dieTriggerTarget(die, TACTIC_TUNING.opportunistPower)],
          },
        ]);
      }
      if (hasCatalyst(state, 'keenEdge') && dieWasFull) {
        die.buffs.powerNext += TACTIC_TUNING.keenEdgePower;
        pushAttackCatalyst('keenEdge', [
          {
            kind: 'power',
            targets: [dieTriggerTarget(die, TACTIC_TUNING.keenEdgePower)],
          },
        ]);
      }
      applyPostAttackCatalystRewards(
        state,
        die,
        anyAbove,
        anyOutside,
        anyInside,
        killedEnemies.length,
        triggerEvents,
      );
    }

    const dieRemoved = die.hp <= 0;
    const dieHpAfter = die.hp;
    if (dieRemoved) {
      killDie(state, die.id, events, triggerEvents);
    }
    events.push(
      preview.kind === 'pierce'
        ? {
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
          }
        : {
            type: 'areaAttack',
            attackKind: preview.kind,
            dieId,
            diePos,
            dieTo,
            dieLevel,
            dieHpBefore,
            dieHpAfter,
            cells: preview.cells.map((cell) => ({ ...cell })),
            targets,
            dieRemoved,
            dieAttack: preview.dieAttack,
          },
    );
    for (const entry of targetEnemies) {
      if (entry.survived && entry.damaged) {
        teleportEnemyAfterHit(state, entry.enemy, events);
      }
    }
    events.push(...triggerEvents);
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
  if (preview.kind === 'diagonal') {
    pushTacticTrigger(
      triggerEvents,
      { kind: 'ability', id: 'diagonal' },
      [
        {
          kind: 'diagonal',
          targets: [positionTriggerTarget('enemy', enemyPos)],
          cells: [{ ...diePos }, { ...enemyPos }],
        },
      ],
      dieActor,
    );
  }
  pushPassiveAttackCatalysts([{ id: preview.enemyId, pos: enemyPos, maxHp: enemy.maxHp }]);
  if (preview.kind === 'leapfrog') {
    const bonus = getCatalystAmount(
      state,
      'leapfrogAttack',
      TACTIC_TUNING.leapfrogAttackPower,
    );
    pushAttackCatalyst('leapfrogAttack', [
      {
        kind: 'damage',
        targets: [{ kind: 'enemy', id: preview.enemyId, pos: enemyPos, amount: bonus }],
      },
    ]);
  }
  enemy.hp = preview.enemyHpAfter;

  if (preview.enemyRemoved) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      killedEnemies.push(removed);
    }
  }

  consumeAttackBuffs(die);
  applyTopplingSplash(
    state,
    dieActor,
    [
      {
        pos: { ...enemyPos },
        dealt: preview.enemyHpBefore - preview.enemyHpAfter,
      },
    ],
    events,
    triggerEvents,
  );
  const rawReturn = enemyReturnRaw(state, enemy, diePos);
  if (rawReturn > 0) {
    returnDamageTotal = applyIncomingDamageToDie(state, die, rawReturn, triggerEvents);
  }
  let dieTo: Pos | null = null;
  if (preview.dieAdvances && die.hp > 0) {
    die.pos = { ...enemyPos };
    dieTo = { ...enemyPos };
    if (!isSamePos(die.pos, getGridCenter(state.grid))) {
      clearCenterpieceBonus(die);
    }
  }
  applyIntimidatingKill(state, killedEnemies, triggerEvents);
  for (const killed of killedEnemies) {
    handleEnemyDeathEffects(state, killed, events, triggerEvents);
  }
  applyKillChainStun(state, triggerEvents, killedEnemies, dieActor);
  if (stunAmount > 0 && !preview.enemyRemoved) {
    const survivor = state.enemies.find((candidate) => candidate.id === preview.enemyId);
    if (survivor) {
      applyEnemyStun(state, survivor, events, stunAmount, {
        source: 'player',
        triggerEvents,
      });
    }
  }
  if (die.hp > 0) {
    if (hasCatalyst(state, 'executionersChain') && killedEnemies.length > 0) {
      const amount =
        getCatalystAmount(
          state,
          'executionersChain',
          TACTIC_TUNING.executionersChainPower,
        ) * killedEnemies.length;
      die.buffs.powerNext += amount;
      pushAttackCatalyst('executionersChain', [
        { kind: 'power', targets: [dieTriggerTarget(die, amount)] },
      ]);
    }
    if (leechAmount > 0 && anyDamage) {
      const batch = createHealingBatch();
      healDieWithCatalysts(state, die, leechAmount, events, batch);
      applyHealingCatalysts(state, batch, triggerEvents);
    }
    if (tempCatalystLeech > 0 && anyDamage) {
      const batch = createHealingBatch();
      const healed = healDieWithCatalysts(state, die, tempCatalystLeech, events, batch);
      if (healed > 0) {
        pushTempCatalyst('sanguineRite', [
          { kind: 'heal', targets: [dieTriggerTarget(die, healed)] },
        ]);
      }
      applyHealingCatalysts(state, batch, triggerEvents);
    }
    if (hasCatalyst(state, 'opportunist') && anyOutside) {
      die.buffs.powerNext += TACTIC_TUNING.opportunistPower;
      pushAttackCatalyst('opportunist', [
        {
          kind: 'power',
          targets: [dieTriggerTarget(die, TACTIC_TUNING.opportunistPower)],
        },
      ]);
    }
    if (hasCatalyst(state, 'keenEdge') && dieWasFull) {
      die.buffs.powerNext += TACTIC_TUNING.keenEdgePower;
      pushAttackCatalyst('keenEdge', [
        {
          kind: 'power',
          targets: [dieTriggerTarget(die, TACTIC_TUNING.keenEdgePower)],
        },
      ]);
    }
    applyPostAttackCatalystRewards(
      state,
      die,
      anyAbove,
      anyOutside,
      anyInside,
      killedEnemies.length,
      triggerEvents,
    );
    if (preview.kind === 'leapfrog') {
      const mid = {
        c: (diePos.c + enemyPos.c) / 2,
        r: (diePos.r + enemyPos.r) / 2,
      };
      const hopped = findDieAt(state.dice, mid);
      applyLeapfrogTriggerSet(
        state,
        {
          die,
          from: diePos,
          to: enemyPos,
          axis: diePos.r === enemyPos.r ? 'row' : 'column',
          hoppedDice: hopped && hopped.id !== dieId ? [hopped] : [],
          hoppedCore: isSamePos(mid, state.core.pos),
          actor: { kind: 'die', id: dieId, pos: { ...enemyPos } },
        },
        triggerEvents,
      );
    }
  }

  const dieRemoved = die.hp <= 0;
  const dieHpAfter = die.hp;
  if (dieRemoved) {
    killDie(state, die.id, events, triggerEvents);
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
  events.push(...triggerEvents);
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
  const dieAttack = counterattacksFor(state) ? getDieBasePower(state, die) : 0;
  let enemyHpAfter = Math.max(0, enemyHpBefore - dieAttack);
  let enemyRemoved = enemyHpAfter <= 0;
  const triggerEvents: GameEvent[] = [];
  enemy.hp = enemyHpAfter;

  const armorBefore = getTotalArmor(die);
  const enemyAttack = applyIncomingDamageToDie(state, die, enemy.attack, triggerEvents);
  const thornsPackets = collectThornsPackets(state, die, armorBefore);
  const dieHpAfter = die.hp;
  const dieRemoved = dieHpAfter <= 0;
  if (dieRemoved) {
    killDie(state, die.id, events, triggerEvents);
  }
  if (!enemyRemoved) {
    applyThornsPackets(state, enemyId, enemyPos, die, thornsPackets, triggerEvents);
    enemyHpAfter = enemy.hp;
    enemyRemoved =
      enemyHpAfter <= 0 || !state.enemies.some((candidate) => candidate.id === enemyId);
  }

  let enemyTo: Pos | null = null;
  if (!enemyRemoved && dieRemoved && attackKind === 'melee' && counterattacksFor(state)) {
    enemy.pos = { ...diePos };
    enemyTo = { ...diePos };
    if (ENEMY_STATS[enemy.kind].leavesFire) {
      spawnHazard(state, 'fire', enemyPos, BALANCE.fireDamage, BALANCE.fireDuration, events);
    }
    if (ENEMY_STATS[enemy.kind].leavesPoison) {
      spawnHazard(state, 'poison', enemyPos, BALANCE.poisonDamage, BALANCE.poisonDuration, events);
    }
  }
  if (enemyRemoved) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      handleEnemyDeathEffects(state, removed, events, triggerEvents);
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
  events.push(...triggerEvents);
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
  const triggerEvents: GameEvent[] = [];
  const thornsHits: Array<{ die: PlayerDie; packets: ThornsPacket[] }> = [];

  for (const cell of cells) {
    if (isSamePos(cell, state.core.pos)) {
      const amount = applyCoreDamage(state, enemy.attack, triggerEvents);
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
    const armorBefore = getTotalArmor(die);
    const damage = applyIncomingDamageToDie(state, die, enemy.attack, triggerEvents);
    const thornsPackets = collectThornsPackets(state, die, armorBefore);
    if (thornsPackets.length > 0) {
      thornsHits.push({ die, packets: thornsPackets });
    }
    const dieHpAfter = die.hp;
    hits.push({
      pos: { ...die.pos },
      target: 'die',
      dieId: die.id,
      dieHpBefore,
      dieHpAfter,
      returnDamage: counterattacksFor(state) ? getDieBasePower(state, die) : 0,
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
    killDie(state, dieId, events, triggerEvents);
  }

  let enemyHpAfter = Math.max(0, enemyHpBefore - totalReturnDamage);
  enemy.hp = enemyHpAfter;
  let enemyRemoved = enemyHpAfter <= 0;
  if (!enemyRemoved) {
    for (const thornsHit of thornsHits) {
      applyThornsPackets(state, enemyId, enemyPos, thornsHit.die, thornsHit.packets, triggerEvents);
    }
    enemyHpAfter = enemy.hp;
    enemyRemoved =
      enemyHpAfter <= 0 || !state.enemies.some((candidate) => candidate.id === enemyId);
  }
  if (enemyRemoved && state.enemies.some((candidate) => candidate.id === enemy.id)) {
    const removed = removeEnemyById(state, enemy.id);
    if (removed) {
      handleEnemyDeathEffects(state, removed, events, triggerEvents);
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
    events.push(...triggerEvents);
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  } else {
    events.push(...triggerEvents);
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
  const triggerEvents: GameEvent[] = [];

  if (target?.target === 'core') {
    targetPos = { ...target.pos };
    targetKind = 'core';
    damage = applyCoreDamage(state, enemy.attack, triggerEvents);
    coreHp = state.core.hp;
  } else if (target?.target === 'die') {
    const die = findDieAt(state.dice, target.pos);
    if (die) {
      targetPos = { ...target.pos };
      targetKind = 'die';
      dieId = die.id;
      dieHpBefore = die.hp;
      damage = applyIncomingDamageToDie(state, die, enemy.attack, triggerEvents);
      dieHpAfter = die.hp;
      if (die.hp <= 0) {
        killDie(state, die.id, events, triggerEvents);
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
    events.push(...triggerEvents);
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  } else {
    events.push(...triggerEvents);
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
    const triggerEvents: GameEvent[] = [];
    const amount = applyCoreDamage(state, enemy.attack, triggerEvents);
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
    events.push(...triggerEvents);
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
  const triggerEvents: GameEvent[] = [];
  const hpBefore = die.hp;
  const amount = applyIncomingDamageToDie(state, die, enemy.attack, triggerEvents);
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
    killDie(state, die.id, events, triggerEvents);
  }
  events.push(...triggerEvents);
}

function resolveProjectileContact(
  state: GameState,
  projectile: Projectile,
  events: GameEvent[],
): boolean {
  const triggerEvents: GameEvent[] = [];
  if (isSamePos(projectile.pos, state.core.pos)) {
    const amount = applyCoreDamage(state, projectile.damage, triggerEvents);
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
    events.push(...triggerEvents);
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
    return true;
  }

  const die = findDieAt(state.dice, projectile.pos);
  if (die) {
    const hpBefore = die.hp;
    const amount = applyIncomingDamageToDie(state, die, projectile.damage, triggerEvents);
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
      killDie(state, die.id, events, triggerEvents);
    }
    events.push(...triggerEvents);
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
      const triggerEvents: GameEvent[] = [];
      const amount = applyIncomingDamageToDie(state, die, hazard.damage, triggerEvents, 'hazard');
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
        killDie(state, die.id, events, triggerEvents);
      }
      events.push(...triggerEvents);
    }
  }
}

function explodeBomb(state: GameState, hazard: Hazard, events: GameEvent[]): void {
  const cells = getBombBlastCells(state.grid, state.terrain, hazard.pos);
  const hits: EnemyMultiHitResult[] = [];
  let coreHitPos: Pos | null = null;
  let coreDamageAmount = 0;
  const triggerEvents: GameEvent[] = [];

  for (const cell of cells) {
    if (isSamePos(cell, state.core.pos)) {
      const amount = applyCoreDamage(state, hazard.damage, triggerEvents);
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
    const damage = applyIncomingDamageToDie(state, die, hazard.damage, triggerEvents);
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
      killDie(state, die.id, events, triggerEvents);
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
    events.push(...triggerEvents);
    if (isCoreDefeated(state)) {
      state.phase = 'defeat';
      events.push({ type: 'defeat' });
    }
  } else {
    events.push(...triggerEvents);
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
    let stepDirection: Pos | null = null;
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
      } else {
        if (!isAdjacent(previous, cell)) {
          return false;
        }
        const direction = { c: cell.c - previous.c, r: cell.r - previous.r };
        if (
          stepDirection &&
          (stepDirection.c !== direction.c || stepDirection.r !== direction.r)
        ) {
          return false;
        }
        stepDirection = direction;
      }
      previous = cell;
    }
    return true;
  }
  if (plan.kind === 'diagonal') {
    return (
      isInBounds(state.grid, plan.target) &&
      isDiagonalAdjacent(enemy.pos, plan.target) &&
      findDieAt(state.dice, plan.target) !== undefined
    );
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
    if (ENEMY_STATS[enemy.kind].leavesPoison) {
      let previous = startPos;
      for (const cell of traversed) {
        spawnHazard(state, 'poison', previous, BALANCE.poisonDamage, BALANCE.poisonDuration, events);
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
    if (
      isTerrainBlocked(state.terrain, cell) ||
      isBombHazardAt(state, cell) ||
      state.defeatedDiceCells.some((blocked) => isSamePos(blocked, cell))
    ) {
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
    applyEnemyMoveEntryEffects(state, enemy, lastStepFrom, cell, events);
    if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
      flushMove();
      return false;
    }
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
): void {
  const heading = enemy.heading ?? chooseRhinoHeading(state, enemy.pos);
  enemy.heading = heading;
  const next = addPos(enemy.pos, heading);
  const stopAndStun = (): void => {
    applyEnemyStun(state, enemy, events, undefined, { source: 'self' });
    events.push({ type: 'enemyWaited', enemyId: enemy.id, pos: { ...enemy.pos } });
  };

  if (
    !isInBounds(state.grid, next) ||
    isTerrainBlocked(state.terrain, next) ||
    isBombHazardAt(state, next)
  ) {
    stopAndStun();
    return;
  }

  if (isSamePos(next, state.core.pos)) {
    const enemyId = enemy.id;
    const enemyPos: Pos = { ...enemy.pos };
    const amount = enemy.attack;
    pushEnemyStrike(events, enemy, enemyPos, 'melee', [next]);
    damageCore(state, amount, enemyId, enemyPos, events);
    applyEnemyStun(state, enemy, events, undefined, { source: 'self' });
    return;
  }

  const targetDie = findDieAt(state.dice, next);
  if (targetDie) {
    resolveEnemyAttack(state, enemy, targetDie, 'melee', events);
    if (state.enemies.some((candidate) => candidate.id === enemy.id)) {
      applyEnemyStun(state, enemy, events, undefined, { source: 'self' });
    }
    return;
  }

  const blockingEnemy = findEnemyAt(state.enemies, next);
  if (blockingEnemy && blockingEnemy.id !== enemy.id) {
    stopAndStun();
    return;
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
  applyEnemyMoveEntryEffects(state, enemy, from, next, events);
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
  if (isEnemyStunned(enemy)) {
    enemy.countdown = 0;
    enemy.intent = null;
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
  state.projectiles = [];
  state.tempCatalysts = [];

  if (isLabMode(state)) {
    state.phase = 'victory';
    events.push({ type: 'victory' });
    return;
  }

  if (isClassicMode(state)) {
    return;
  }

  if (hasCatalyst(state, 'corePlating')) {
    state.core.maxHp += TACTIC_TUNING.corePlatingMaxHp;
    const batch = createHealingBatch();
    const healed = healCore(state, TACTIC_TUNING.corePlatingHeal, events, batch);
    const effects: TacticTriggerEffect[] = [
      {
        kind: 'coreMaxHp',
        targets: [coreTriggerTarget(state.core.pos, TACTIC_TUNING.corePlatingMaxHp)],
      },
    ];
    if (healed > 0) {
      effects.push({ kind: 'heal', targets: [coreTriggerTarget(state.core.pos, healed)] });
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'corePlating' },
      effects,
      { kind: 'core', pos: { ...state.core.pos } },
    );
    applyHealingCatalysts(state, batch, events);
  }
  if (hasCatalyst(state, 'waveMending')) {
    const batch = createHealingBatch();
    const targets: TacticTriggerTarget[] = [];
    for (const die of state.dice) {
      const healed = healDieWithCatalysts(
        state,
        die,
        TACTIC_TUNING.waveMendingHeal,
        events,
        batch,
      );
      if (healed > 0) {
        targets.push(dieTriggerTarget(die, healed));
      }
    }
    pushTacticTrigger(
      events,
      { kind: 'catalyst', id: 'waveMending' },
      [{ kind: 'heal', targets }],
      { kind: 'core', pos: { ...state.core.pos } },
    );
    applyHealingCatalysts(state, batch, events);
  }
  state.phase = 'reward';
  state.pendingTacticOffers = getTacticOffers(state);
}

interface ClassicAdvancePlan {
  expansionTarget: GridSize | null;
  nextCycle: number | null;
  wave: WaveDef | null;
  timerAfter: number;
}

function planClassicAdvance(state: GameState): ClassicAdvancePlan {
  let timer = state.spawnTurnsRemaining ?? getClassicSpawnInterval(state.waveIndex);
  if (timer > 0) {
    timer -= 1;
  }
  if (state.enemies.length === 0) {
    timer = Math.min(timer, CLASSIC_BALANCE.clearFastForwardTurns);
  }
  const liveCap = getClassicLiveCap(state.grid);
  if (timer <= 0 && state.enemies.length >= liveCap) {
    return { expansionTarget: null, nextCycle: null, wave: null, timerAfter: 0 };
  }
  if (timer <= 0) {
    const nextCycle = state.waveIndex + 1;
    const targetGrid = GRID_PRESETS[getClassicGridForCycle(nextCycle)];
    const expansionTarget =
      targetGrid.cols !== state.grid.cols || targetGrid.rows !== state.grid.rows
        ? { cols: targetGrid.cols, rows: targetGrid.rows }
        : null;
    const group = getClassicSpawnGroup(state.seed, nextCycle);
    const room = Math.max(0, liveCap - state.enemies.length);
    const trimmed: WaveDef = { ...group, spawns: group.spawns.slice(0, room) };
    if (trimmed.spawns.length > 0) {
      return {
        expansionTarget,
        nextCycle,
        wave: trimmed,
        timerAfter: getClassicSpawnInterval(nextCycle),
      };
    }
    return { expansionTarget, nextCycle: null, wave: null, timerAfter: Math.max(0, timer) };
  }
  return { expansionTarget: null, nextCycle: null, wave: null, timerAfter: Math.max(0, timer) };
}

function buildClassicAdvanceStages(
  state: GameState,
  mainEvents: GameEvent[],
  plan: ClassicAdvancePlan,
): ReducerResult[] {
  const { expansionTarget, nextCycle, wave } = plan;
  if (expansionTarget === null) {
    const final = structuredClone(state);
    const events = [...mainEvents];
    if (wave !== null && nextCycle !== null) {
      final.waveIndex = nextCycle;
      spawnWave(final, wave, events);
    }
    final.spawnTurnsRemaining = plan.timerAfter;
    expireNextTurnBuffs(final);
    return [{ state: final, events, changed: true }];
  }

  const stages: ReducerResult[] = [];
  let base = state;
  if (mainEvents.length > 0) {
    const enemyPhase = structuredClone(state);
    enemyPhase.phase = 'transition';
    stages.push({ state: enemyPhase, events: mainEvents, changed: true });
    base = enemyPhase;
  }

  const spawnNeeded = wave !== null && nextCycle !== null;
  const expanded = structuredClone(base);
  expanded.phase = spawnNeeded ? 'transition' : 'playing';
  const { dc, dr } = expandArena(expanded, expansionTarget);
  syncCenterpieceOffCenter(expanded);
  const expansionEvents: GameEvent[] = [
    {
      type: 'arenaExpanded',
      grid: { ...expanded.grid },
      shiftCols: dc,
      shiftRows: dr,
    },
  ];
  if (!spawnNeeded) {
    expanded.spawnTurnsRemaining = plan.timerAfter;
    expireNextTurnBuffs(expanded);
  }
  stages.push({ state: expanded, events: expansionEvents, changed: true });

  if (wave !== null && nextCycle !== null) {
    const spawned = structuredClone(expanded);
    spawned.waveIndex = nextCycle;
    spawned.phase = 'playing';
    const spawnEvents: GameEvent[] = [];
    spawnWave(spawned, wave, spawnEvents);
    spawned.spawnTurnsRemaining = plan.timerAfter;
    expireNextTurnBuffs(spawned);
    stages.push({ state: spawned, events: spawnEvents, changed: true });
  }
  return stages;
}

export function chooseTacticStages(state: GameState, tacticId: TacticId): ReducerResult[] {
  if (state.phase !== 'reward') {
    return [];
  }
  if (!state.pendingTacticOffers?.includes(tacticId)) {
    return [];
  }

  return advanceRewardStages(state, tacticId);
}

/** Simulation-only: advance past a cleared-wave reward without selecting a tactic. */
export function skipTacticReward(state: GameState): ReducerResult {
  if (state.phase !== 'reward') {
    return unchanged(state);
  }
  return composeStages(advanceRewardStages(state, null));
}

function advanceRewardStages(
  state: GameState,
  tacticId: TacticId | null,
): ReducerResult[] {
  const clearedIndex = state.waveIndex;
  const clearedWave = getWaveForRun(state.seed, clearedIndex);
  const nextIndex = clearedIndex + 1;
  const nextWave = getWaveForRun(state.seed, nextIndex);

  const upgraded = structuredClone(state);
  const upgradeEvents: GameEvent[] = [];
  if (tacticId !== null) {
    upgradeEvents.push({ type: 'tacticChosen', tacticId });
    applyTactic(upgraded, tacticId, upgradeEvents, (batch) =>
      applyHealingCatalysts(upgraded, batch, upgradeEvents),
      (die) => triggerRazorPlate(upgraded, [die], upgradeEvents),
    );
  }
  upgraded.pendingTacticOffers = null;
  upgraded.phase = 'transition';
  const stages: ReducerResult[] = [{ state: upgraded, events: upgradeEvents, changed: true }];

  let base = upgraded;
  if (clearedWave.expandAfterClear) {
    const targetGrid = GRID_PRESETS[nextWave.grid];
    if (targetGrid.cols !== base.grid.cols || targetGrid.rows !== base.grid.rows) {
      const expanded = structuredClone(base);
      const { dc, dr } = expandArena(expanded, targetGrid);
      syncCenterpieceOffCenter(expanded);
      stages.push({
        state: expanded,
        events: [
          {
            type: 'arenaExpanded',
            grid: { ...expanded.grid },
            shiftCols: dc,
            shiftRows: dr,
          },
        ],
        changed: true,
      });
      base = expanded;
    }
  }

  const spawned = structuredClone(base);
  spawned.waveIndex = nextIndex;
  spawned.phase = 'playing';
  const spawnEvents: GameEvent[] = [];
  spawnWave(spawned, nextWave, spawnEvents);
  reconcileFormationCharges(state, spawned, spawnEvents);
  refreshFormationCharges(spawned, spawnEvents);
  applyCornerBastionWaveTrigger(spawned, spawnEvents);
  stages.push({ state: spawned, events: spawnEvents, changed: true });
  return stages;
}

function handleChooseTactic(state: GameState, tacticId: TacticId): ReducerResult {
  const stages = chooseTacticStages(state, tacticId);
  return stages.length === 0 ? unchanged(state) : composeStages(stages);
}

function plannedNextCell(enemy: Enemy): Pos | null {
  const intent = enemy.intent;
  return intent?.kind === 'move' ? intent.path[0] ?? null : null;
}

/** True when following locked move steps loops back through this enemy, so nobody in the loop can move. */
function isInBlockedMoveCycle(state: GameState, enemy: Enemy): boolean {
  const seen = new Set<number>();
  let current: Enemy | undefined = enemy;
  while (current) {
    if (seen.has(current.id)) {
      return current.id === enemy.id;
    }
    seen.add(current.id);
    const next = plannedNextCell(current);
    if (!next) {
      return false;
    }
    current = findEnemyAt(state.enemies, next);
  }
  return false;
}

/**
 * Runs one enemy phase in place: ticks every countdown, advances projectiles,
 * resolves due enemies in deterministic order, ticks hazards, then advances waves.
 */
export function runEnemyPhase(state: GameState, events: GameEvent[]): void {
  if (
    state.phase !== 'playing' ||
    state.enemies.length === 0 ||
    state.pendingCarePackage !== null
  ) {
    return;
  }

  for (const enemy of state.enemies) {
    if (isEnemyStunned(enemy)) {
      enemy.countdown = 0;
      enemy.intent = null;
      if (enemy.stunFresh) {
        enemy.stunFresh = false;
        continue;
      }
      enemy.stunTurns = Math.max(0, (enemy.stunTurns ?? 0) - 1);
      if (enemy.stunTurns === 0) {
        wakeStunnedEnemy(state, enemy);
      }
      continue;
    }
    const timekeeperSlowed =
      isEndless(state) &&
      hasSpecialAura(state, 'timekeeper', enemy.pos) &&
      state.actionsTaken % SPECIAL_TUNING.timekeeperSlowPeriod !== 0;
    if (!timekeeperSlowed) {
      enemy.countdown = Math.max(0, enemy.countdown - 1);
    }
  }

  advanceProjectiles(state, events);
  if (state.phase !== 'playing') {
    return;
  }

  const field = computeDistanceField(state);
  const distanceOf = (pos: Pos): number =>
    field.get(`${pos.c},${pos.r}`) ?? Number.POSITIVE_INFINITY;
  const due = state.enemies
    .filter((enemy) => !isEnemyStunned(enemy) && enemy.countdown === 0)
    .sort((a, b) => distanceOf(a.pos) - distanceOf(b.pos) || a.id - b.id);
  const trackSurround =
    isEndless(state) && !state.debugMode && hasCatalyst(state, 'encircle');

  for (const enemy of due) {
    if (state.phase !== 'playing') {
      break;
    }
    if (!state.enemies.some((candidate) => candidate.id === enemy.id)) {
      continue;
    }
    const surroundedBefore = trackSurround
      ? new Set(getSurroundedEnemies(state).map((candidate) => candidate.id))
      : null;

    if (ENEMY_STATS[enemy.kind].behavior === 'rhino') {
      executeRhinoAction(state, enemy, events);
      if (surroundedBefore) {
        applyNewlySurroundedCrush(state, surroundedBefore, events);
      }
      stripInvalidFormationCharges(state);
      finishEnemyAction(state, enemy);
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
          if (isInBlockedMoveCycle(state, enemy)) {
            enemy.intent = planEnemyIntent(state, enemy, { avoidEnemies: true });
          }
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
        }
        break;
      }
      default:
        break;
    }
    if (surroundedBefore) {
      applyNewlySurroundedCrush(state, surroundedBefore, events);
    }
    stripInvalidFormationCharges(state);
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
  stripInvalidFormationCharges(state);
  if (state.enemies.length === 0 && !state.debugMode && (isEndless(state) || isLabMode(state))) {
    advanceAfterClear(state, events);
  }
}

interface RackAdvanceResult {
  slot: number;
  value: number | null;
  fillTurns: number;
}

function advanceRack(state: GameState, events: GameEvent[]): RackAdvanceResult | null {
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
    return null;
  }
  const slot = state.rack[slotIndex];
  if (!slot) {
    return null;
  }
  const fillTurns = BALANCE.rackFillTurns;
  slot.fillTurns = Math.min(fillTurns, slot.fillTurns + 1);
  if (slot.fillTurns >= fillTurns) {
    const roll = rollDie(state.rngState);
    state.rngState = roll.state;
    slot.die = roll.value;
    slot.fillTurns = 0;
    events.push({ type: 'rackSlotFilled', slot: slotIndex, value: roll.value });
    applyRackReadyCatalyst(state, events, slotIndex);
    return { slot: slotIndex, value: roll.value, fillTurns: 0 };
  }
  return { slot: slotIndex, value: null, fillTurns: slot.fillTurns };
}

/** Applies the player half of a turn: action count and one step of rack filling. */
function finishPlayerAction(state: GameState, events: GameEvent[]): void {
  state.actionsTaken += 1;
  if (!isPuzzleMode(state)) {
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
export function resolveEnemyPhaseStages(state: GameState): ReducerResult[] {
  if (state.phase !== 'playing' || state.pendingCarePackage !== null) {
    return [unchanged(state)];
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  applyFormationTurnEffects(next, events);
  runEnemyPhase(next, events);
  ensureRollCall(next, events);
  if (next.phase !== 'defeat') {
    applyCornerBastionWaveTrigger(next, events);
    refreshFormationCharges(next, events);
  }
  if (next.phase === 'playing') {
    if (isPuzzleMode(next)) {
      if (eventsDamageCore(events)) {
        next.phase = 'defeat';
        events.push({ type: 'defeat' });
      } else if (next.enemies.length === 0) {
        next.phase = 'victory';
        events.push({ type: 'victory' });
      }
    } else if (isClassicMode(next) && !next.debugMode) {
      return buildClassicAdvanceStages(next, events, planClassicAdvance(next));
    } else if (!isClassicMode(next) && !next.debugMode && next.enemies.length === 0) {
      // A player-initiated attack can clear the last enemy before the enemy phase runs.
      advanceAfterClear(next, events);
    }
  }
  expireNextTurnBuffs(next);
  next.defeatedDiceCells = [];
  if (next.phase === 'playing') {
    applyCenterpieceTurnStart(next, events);
  }
  return [{ state: next, events, changed: true }];
}

export function resolveEnemyPhase(state: GameState): ReducerResult {
  return composeStages(resolveEnemyPhaseStages(state));
}

function handlePlaceRackDie(state: GameState, slotIndex: number, pos: Pos): ReducerResult {
  if (state.phase !== 'playing') {
    return unchanged(state);
  }
  const slot = state.rack[slotIndex];
  if (
    !slot ||
    slot.die === null ||
    !hasFieldDiceCapacity(state) ||
    !isValidPlacementCell(state, pos)
  ) {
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
  resetRampageStreaks(next);
  if (hasCatalyst(next, 'placementGuard')) {
    const placed = findDieAt(next.dice, die.pos);
    if (placed) {
      const gained = addArmorToDie(placed, TACTIC_TUNING.placementGuardArmor);
      if (gained > 0) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'placementGuard' },
          [
            {
              kind: 'armor',
              targets: [dieTriggerTarget(placed, gained)],
            },
          ],
          { kind: 'die', id: placed.id, pos: { ...placed.pos } },
        );
        triggerRazorPlate(next, [placed], events);
      }
    }
  }
  const placedDie = findDieAt(next.dice, die.pos);
  if (placedDie) {
    collectCarePackageAt(next, placedDie, events);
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

  const sourceLevel = source.level;
  const targetLevel = target.level;
  let mergedLevel = getMergeResultLevel(source, target, getMaxDieLevel(next));
  if (isEndless(next) && hasSpecialAura(next, 'forgemaster', target.pos)) {
    mergedLevel = Math.min(
      mergedLevel + SPECIAL_TUNING.forgemasterBonusLevels,
      getMaxDieLevel(next),
    );
  }
  combineDieBuffs(target, source);
  if (sourceLevel !== targetLevel) {
    target.buffs.wildMergeCharges = Math.max(0, target.buffs.wildMergeCharges - 1);
  }
  next.dice = next.dice.filter((die) => die.id !== source.id);
  target.level = mergedLevel;
  target.hp = mergedLevel;
  target.buffs.rampageStreak = 0;
  clampArmorToCap(target);
  if (!isSamePos(target.pos, getGridCenter(next.grid))) {
    clearCenterpieceBonus(target);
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
  resetRampageStreaks(next);
  const mergeActor = { kind: 'die' as const, id: target.id, pos: { ...target.pos } };
  const mergeContext: MergeTriggerContext = {
    die: target,
    from,
    to,
    axis: from.r === to.r ? 'row' : 'column',
    actor: mergeActor,
  };
  applyMergeTriggerSet(next, mergeContext, events);
  if (isEndless(next) && hasCatalyst(next, 'doubleTrouble')) {
    applyLeapfrogTriggerSet(
      next,
      {
        ...mergeContext,
        hoppedDice: [],
        hoppedCore: false,
      },
      events,
    );
  }
  return { state: next, events, changed: true };
}

function applySixShooter(
  state: GameState,
  die: PlayerDie,
  from: Pos,
  dir: Pos,
  events: GameEvent[],
): void {
  const cells: Pos[] = [];
  let target: Enemy | null = null;
  for (let step = 1; step <= TACTIC_TUNING.sixShooterRange; step += 1) {
    const cell = { c: from.c + dir.c * step, r: from.r + dir.r * step };
    if (!isInBounds(state.grid, cell) || isWallAt(state.terrain, cell)) {
      break;
    }
    cells.push(cell);
    const enemy = findEnemyAt(state.enemies, cell);
    if (enemy) {
      target = enemy;
      break;
    }
  }
  events.push({
    type: 'dieShot',
    dieId: die.id,
    from: { ...from },
    dir: { ...dir },
    cells: cells.map((cell) => ({ ...cell })),
    targetEnemyId: target?.id ?? null,
    targetPos: target ? { ...target.pos } : null,
    damage: TACTIC_TUNING.sixShooterDamage,
  });
  if (!target) {
    return;
  }
  applyEnemyAreaDamage(
    state,
    [{ ...target.pos }],
    TACTIC_TUNING.sixShooterDamage,
    { kind: 'catalyst', id: 'sixShooter' },
    events,
    events,
    {
      actor: { kind: 'die', id: die.id, pos: { ...from } },
      damageCause: 'sixShooter',
      damageOrigin: { ...from },
      damageDir: { ...dir },
      travelDistance: cells.length,
    },
  );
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
  const hoppedEnemies: Enemy[] = [];
  const crossedCells: Pos[] = [];
  let hoppedCore = false;
  if (straight && distance >= 2) {
    for (let step = 1; step < distance; step += 1) {
      const cell = { c: fromPos.c + stepC * step, r: fromPos.r + stepR * step };
      crossedCells.push(cell);
      const hopped = findDieAt(next.dice, cell);
      if (hopped) {
        hoppedDice.push(hopped);
      }
      const hoppedEnemy = findEnemyAt(next.enemies, cell);
      if (hoppedEnemy) {
        hoppedEnemies.push(hoppedEnemy);
      }
      if (isSamePos(cell, next.core.pos)) {
        hoppedCore = true;
      }
    }
  }
  const enemyLeapfrog =
    hoppedEnemies.length > 0 && distance === 2 && hasCatalyst(next, 'giantLeap');
  const isLeapfrog =
    straight && distance >= 2 && (hoppedDice.length > 0 || hoppedCore || enemyLeapfrog);
  const firstStep = { c: fromPos.c + stepC, r: fromPos.r + stepR };
  const defaultLeapfrog =
    straight &&
    distance === 2 &&
    (hoppedDice.length > 0 || hoppedCore || enemyLeapfrog) &&
    !isTerrainBlocked(next.terrain, firstStep) &&
    !isBombHazardAt(next, firstStep);
  const hadStrideCharge = die.buffs.strideCharges > 0;
  const travelCells: Pos[] = [];
  const travelSteps = Math.max(Math.abs(dc), Math.abs(dr));
  for (let step = 0; step <= travelSteps; step += 1) {
    travelCells.push({
      c: fromPos.c + Math.sign(dc) * step,
      r: fromPos.r + Math.sign(dr) * step,
    });
  }
  const abilitiesBeforeMove = getDieAbilities(next, die);
  const isStrideMove =
    straight &&
    distance >= 2 &&
    !defaultLeapfrog &&
    abilitiesBeforeMove.stride &&
    distance <= abilitiesBeforeMove.strideDistance;
  const startedInCorner = isCornerPos(next, fromPos);
  const startedAdjacentToCore = isAdjacentToCore(next, fromPos);
  die.pos = { ...to };
  if (!isSamePos(die.pos, getGridCenter(next.grid))) {
    clearCenterpieceBonus(die);
  }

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
  resetRampageStreaks(next);
  const moveActor = { kind: 'die' as const, id: die.id, pos: { ...to } };
  const isDiagonalMove =
    dc !== 0 && dr !== 0 && Math.abs(dc) === 1 && Math.abs(dr) === 1;
  if (isDiagonalMove) {
    if (abilitiesBeforeMove.diagonal) {
      pushTacticTrigger(
        events,
        { kind: 'ability', id: 'diagonal' },
        [
          {
            kind: 'diagonal',
            targets: [positionTriggerTarget('tile', to)],
            cells: travelCells,
          },
        ],
        moveActor,
        { presentation: 'action' },
      );
    }
  } else if (straight && distance >= 2) {
    const jumpedOver =
      distance === 2 && (hoppedDice.length > 0 || hoppedCore || enemyLeapfrog) && defaultLeapfrog;
    if (jumpedOver) {
      pushTacticTrigger(
        events,
        { kind: 'ability', id: 'jump' },
        [
          {
            kind: 'jump',
            targets: [positionTriggerTarget('tile', to)],
            cells: travelCells,
          },
        ],
        moveActor,
        { presentation: 'action' },
      );
    } else if (abilitiesBeforeMove.stride && distance <= abilitiesBeforeMove.strideDistance) {
      pushTacticTrigger(
        events,
        { kind: 'ability', id: 'stride' },
        [
          {
            kind: 'stride',
            label: `Stride ${distance}`,
            targets: [positionTriggerTarget('tile', to)],
            cells: travelCells,
          },
        ],
        moveActor,
        { presentation: 'action' },
      );
    }
  }
  if (isEndless(next)) {
    if (straight && distance >= 2 && !defaultLeapfrog && hadStrideCharge) {
      die.buffs.strideCharges = Math.max(0, die.buffs.strideCharges - 1);
      if (hasCatalyst(next, 'slipstream')) {
        die.buffs.powerNext += TACTIC_TUNING.slipstreamPower;
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'slipstream' },
          [
            {
              kind: 'power',
              targets: [dieTriggerTarget(die, TACTIC_TUNING.slipstreamPower)],
            },
          ],
          moveActor,
        );
      }
    }
    if (isDiagonalMove && startedInCorner && hasCatalyst(next, 'cornerCut')) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'cornerCut' },
          [
            {
              kind: 'diagonal',
              label: 'Corner Cut',
              targets: [positionTriggerTarget('tile', to)],
              cells: travelCells,
            },
          ],
          moveActor,
          { presentation: 'action' },
        );
    }
    if (
      straight &&
      distance >= 2 &&
      !defaultLeapfrog &&
      abilitiesBeforeMove.stride &&
      distance <= abilitiesBeforeMove.strideDistance
    ) {
      if (startedAdjacentToCore && hasCatalyst(next, 'coreStride')) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'coreStride' },
          [
            {
              kind: 'stride',
              label: 'Core Stride',
              targets: [positionTriggerTarget('tile', to)],
              cells: travelCells,
            },
          ],
          moveActor,
          { quiet: true },
        );
      }
      if (startedInCorner && hasCatalyst(next, 'cornerStride')) {
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'cornerStride' },
          [
            {
              kind: 'stride',
              label: 'Corner Stride',
              targets: [positionTriggerTarget('tile', to)],
              cells: travelCells,
            },
          ],
          moveActor,
          { quiet: true },
        );
      }
    }
    if (isLeapfrog) {
      const axis = dc === 0 ? 'column' : 'row';
      const leapfrogContext: LeapfrogTriggerContext = {
        die,
        from: fromPos,
        to,
        axis,
        hoppedDice,
        hoppedCore,
        actor: moveActor,
      };
      applyLeapfrogTriggerSet(next, leapfrogContext, events);
      if (hasCatalyst(next, 'doubleTrouble')) {
        applyMergeTriggerSet(
          next,
          {
            die,
            from: fromPos,
            to,
            axis,
            actor: moveActor,
          },
          events,
        );
      }
    }
    if (isStrideMove && hasCatalyst(next, 'strideBy')) {
      applyEnemyAreaDamage(
        next,
        crossedCells,
        TACTIC_TUNING.strideByDamage,
        { kind: 'catalyst', id: 'strideBy' },
        events,
        events,
        {
          actor: moveActor,
          damageCause: 'strideBy',
          damageOrigin: { ...fromPos },
          damageDir: { c: stepC, r: stepR },
          travelDistance: distance,
        },
      );
    }
    if (
      hasCatalyst(next, 'sixShooter') &&
      die.level >= TACTIC_TUNING.sixShooterMinLevel
    ) {
      applySixShooter(next, die, to, { c: stepC, r: stepR }, events);
    }
  }
  if (
    hasCatalyst(next, 'emberTrail') &&
    die.level >= TACTIC_TUNING.emberTrailMinLevel
  ) {
    const trailCells: Pos[] = [];
    for (const cell of travelCells) {
      if (isSamePos(cell, to) || isSamePos(cell, next.core.pos)) {
        continue;
      }
      spawnHazard(
        next,
        'fire',
        cell,
        BALANCE.fireDamage,
        BALANCE.fireDuration,
        events,
        'player',
      );
      trailCells.push({ ...cell });
    }
    if (trailCells.length > 0) {
      pushTacticTrigger(
        events,
        { kind: 'catalyst', id: 'emberTrail' },
        [
          {
            kind: 'damage',
            label: 'Fire trail',
            targets: trailCells.map((cell) =>
              positionTriggerTarget('tile', cell, undefined, 'Fire trail'),
            ),
            cells: trailCells,
          },
        ],
        moveActor,
        { quiet: true },
      );
    }
  }
  applyFireOnEnter(next, die, events);
  const landedDie = die.hp > 0 ? findDieAt(next.dice, to) : undefined;
  if (landedDie) {
    collectCarePackageAt(next, landedDie, events);
  }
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
  updateRampageAfterAttack(next, die.id);
  return { state: next, events, changed: true };
}

function pickCatalystWaitDie(
  state: GameState,
  candidates: readonly PlayerDie[],
  salt: number,
): PlayerDie | null {
  if (candidates.length === 0) {
    return null;
  }
  const rng = createLocalRng(state.seed, state.waveIndex, state.actionsTaken, salt);
  const index = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[index] ?? null;
}

function handleWait(state: GameState): ReducerResult {
  if (state.phase !== 'playing') {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  finishPlayerAction(next, events);
  resetRampageStreaks(next);
  if (isEndless(next)) {
    if (hasCatalyst(next, 'patientEdge')) {
      const target = pickCatalystWaitDie(
        next,
        next.dice.filter((die) => die.pos.r === next.grid.rows - 1),
        0x70617469,
      );
      if (target) {
        target.buffs.powerNext += TACTIC_TUNING.patientEdgePower;
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'patientEdge' },
          [{ kind: 'power', targets: [dieTriggerTarget(target, TACTIC_TUNING.patientEdgePower)] }],
          { kind: 'die', id: target.id, pos: { ...target.pos } },
        );
      }
    }
    if (hasCatalyst(next, 'skyDive')) {
      const target = pickCatalystWaitDie(
        next,
        next.dice.filter((die) => die.pos.r === 0),
        0x736b7964,
      );
      if (target) {
        target.buffs.strideCharges += TACTIC_TUNING.skyDiveStrideCharges;
        pushTacticTrigger(
          events,
          { kind: 'catalyst', id: 'skyDive' },
          [
            {
              kind: 'stride',
              targets: [dieTriggerTarget(target, TACTIC_TUNING.skyDiveStrideCharges)],
            },
          ],
          { kind: 'die', id: target.id, pos: { ...target.pos } },
        );
      }
    }
    if (hasCatalyst(next, 'coreCannon')) {
      const from = { ...next.core.pos };
      const cells: Pos[] = [];
      let targetEnemy: Enemy | null = null;
      for (let r = from.r - 1; r >= 0; r -= 1) {
        const cell = { c: from.c, r };
        if (isWallAt(next.terrain, cell)) {
          break;
        }
        cells.push(cell);
        const enemy = findEnemyAt(next.enemies, cell);
        if (enemy) {
          targetEnemy = enemy;
          break;
        }
      }
      const targetPos = targetEnemy ? { ...targetEnemy.pos } : null;
      events.push({
        type: 'coreShot',
        from,
        dir: { c: 0, r: -1 },
        cells: cells.map((cell) => ({ ...cell })),
        targetEnemyId: targetEnemy?.id ?? null,
        targetPos,
        damage: targetEnemy ? TACTIC_TUNING.coreCannonDamage : 0,
      });
      if (targetEnemy) {
        applyEnemyAreaDamage(
          next,
          [{ ...targetEnemy.pos }],
          TACTIC_TUNING.coreCannonDamage,
          { kind: 'catalyst', id: 'coreCannon' },
          events,
          events,
          {
            actor: { kind: 'core', pos: { ...from } },
            damageCause: 'coreCannon',
            damageOrigin: { ...from },
          },
        );
      }
    }
  }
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

export function canDebugPlaceDie(state: GameState, pos: Pos): boolean {
  if (!state.debugMode || state.phase !== 'playing' || !isInBounds(state.grid, pos)) {
    return false;
  }
  if (isSamePos(pos, state.core.pos)) {
    return false;
  }
  return (
    !findDieAt(state.dice, pos) &&
    !findEnemyAt(state.enemies, pos) &&
    !isTerrainBlocked(state.terrain, pos) &&
    !state.projectiles.some((projectile) => isSamePos(projectile.pos, pos)) &&
    !state.hazards.some((hazard) => isSamePos(hazard.pos, pos))
  );
}

function handleDebugPlaceDie(state: GameState, level: number, pos: Pos): ReducerResult {
  if (
    !state.debugMode ||
    state.phase !== 'playing' ||
    !Number.isInteger(level) ||
    level < 1 ||
    level > DEBUG_MAX_DIE_LEVEL ||
    !canDebugPlaceDie(state, pos)
  ) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const die: PlayerDie = {
    id: next.nextId,
    pos: { ...pos },
    level,
    hp: level,
    buffs: emptyDieBuffs(),
  };
  next.nextId += 1;
  next.dice.push(die);
  return {
    state: next,
    events: [{ type: 'diePlaced', dieId: die.id, pos: { ...die.pos }, level: die.level, hp: die.hp }],
    changed: true,
  };
}

function handleDebugApplyTactic(state: GameState, tacticId: TacticId): ReducerResult {
  if (!state.debugMode || state.phase !== 'playing') {
    return unchanged(state);
  }
  const def = TACTIC_DEFS.find((candidate) => candidate.id === tacticId);
  if (!def) {
    return unchanged(state);
  }
  if (def.category === 'catalyst' && state.catalysts.includes(tacticId as CatalystId)) {
    return unchanged(state);
  }
  if (
    def.category === 'tempCatalyst' &&
    state.tempCatalysts.includes(tacticId as TempCatalystId)
  ) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  applyTactic(next, tacticId, events, (batch) =>
    applyHealingCatalysts(next, batch, events),
    (die) => triggerRazorPlate(next, [die], events),
  );
  return { state: next, events, changed: true };
}

function handleChooseCarePackageCommand(state: GameState, commandId: CommandId): ReducerResult {
  if (state.phase !== 'playing' || state.pendingCarePackage === null) {
    return unchanged(state);
  }
  const next = structuredClone(state);
  const events: GameEvent[] = [];
  if (
    !chooseCarePackageCommand(next, commandId, events, (batch) =>
      applyHealingCatalysts(next, batch, events),
      (die) => triggerRazorPlate(next, [die], events),
    )
  ) {
    return unchanged(state);
  }
  return { state: next, events, changed: true };
}

/**
 * Applies only the player's half of an action. Turn-ending actions leave the
 * enemy phase unplayed so the view can show movement before combat resolves.
 */
export function dispatchPlayerAction(state: GameState, action: GameAction): ReducerResult {
  if (state.pendingCarePackage !== null) {
    if (action.type !== 'chooseCarePackageCommand') {
      return unchanged(state);
    }
    const result = handleChooseCarePackageCommand(state, action.commandId);
    if (result.changed) {
      ensureRollCall(result.state, result.events);
    }
    return finalizePuzzlePlayerResult(result, action);
  }
  if (state.phase === 'reward') {
    if (action.type !== 'chooseTactic') {
      return unchanged(state);
    }
  } else if (state.phase !== 'playing' && action.type !== 'wait') {
    return unchanged(state);
  }

  const actionState = state;

  let result: ReducerResult;
  switch (action.type) {
    case 'chooseCarePackageCommand':
      result = handleChooseCarePackageCommand(actionState, action.commandId);
      break;
    case 'placeRackDie':
      result = handlePlaceRackDie(actionState, action.slot, action.pos);
      break;
    case 'swipeMerge':
      result = handleSwipeMerge(actionState, action.from, action.to);
      break;
    case 'moveDie':
      result = handleMoveDie(actionState, action.from, action.to);
      break;
    case 'attackEnemy':
      result = handleAttackEnemy(actionState, action.from, action.to);
      break;
    case 'chooseTactic':
      result = handleChooseTactic(actionState, action.tacticId);
      break;
    case 'wait':
      result = handleWait(actionState);
      break;
    case 'debugSetEnabled':
      result = handleDebugSetEnabled(actionState, action.enabled);
      break;
    case 'debugSetCantLose':
      result = handleDebugSetCantLose(actionState, action.enabled);
      break;
    case 'debugPlaceEnemy':
      result = handleDebugPlaceEnemy(actionState, action.kind, action.pos);
      break;
    case 'debugClearEnemies':
      result = handleDebugClearEnemies(actionState);
      break;
    case 'debugApplyTactic':
      result = handleDebugApplyTactic(actionState, action.tacticId);
      break;
    case 'debugPlaceDie':
      result = handleDebugPlaceDie(actionState, action.level, action.pos);
      break;
  }
  if (result.changed && !action.type.startsWith('debug')) {
    ensureRollCall(result.state, result.events);
    stripInvalidFormationCharges(result.state);
    if (action.type !== 'chooseTactic') {
      reconcileFormationCharges(state, result.state, result.events);
    }
    applyCornerBastionWaveTrigger(result.state, result.events);
  }
  return finalizePuzzlePlayerResult(result, action);
}

function finalizePuzzlePlayerResult(result: ReducerResult, action: GameAction): ReducerResult {
  if (
    !result.changed ||
    !isPuzzleMode(result.state) ||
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
  const completesDeferredTurn =
    action.type === 'chooseCarePackageCommand' &&
    playerResult.state.phase === 'playing' &&
    playerResult.state.pendingCarePackage === null;
  if (
    (!actionEndsTurn(action) && !completesDeferredTurn) ||
    playerResult.state.phase !== 'playing' ||
    playerResult.state.pendingCarePackage !== null
  ) {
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
  if (state.pendingCarePackage !== null) {
    return [];
  }
  const clone = structuredClone(state);
  const events: GameEvent[] = [];
  runEnemyPhase(clone, events);
  return events;
}

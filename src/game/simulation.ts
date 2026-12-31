import { enemyIntentThreatensPos, isEnemyStunned, isMultiAttackPreview, previewPlayerAttack } from './combat';
import {
  findDieAt,
  findEnemyAt,
  isBombHazardAt,
  isDeployCell,
  isSamePos,
  isTerrainBlocked,
  manhattan,
  rayCellsUntilWall,
} from './grid';
import { getMaxDieLevel } from './modes';
import { findMergePair, getMergeResultLevel, getValidMergeTargets } from './merging';
import { canMoveDie, getValidMoveTargets } from './movement';
import { createClassicState, createInitialState, dispatch } from './rules';
import { getPlacementCells, getReadyRackIndices } from './supply';
import { chooseTacticianAction } from './tactician';
import {
  CATALYST_FAMILY_BY_ID,
  getTacticDef,
  isAdjacentToCore,
  isCornerPos,
  TACTIC_TUNING,
  type CommandId,
  type TacticId,
} from './tactics';
import type {
  Enemy,
  EnemyKind,
  GameAction,
  GameEvent,
  GameState,
  PlayerDie,
  Pos,
  ReducerResult,
} from './types';

export type BotPolicy = 'bunker' | 'active' | 'tactician';

export interface SimulationResult {
  won: boolean;
  wave: number;
  wavesCleared: number;
  actions: number;
  coreHp: number;
  maxDieLevel: number;
  attacks: number;
  killsByAttack: number;
  diceLost: number;
}

export interface ClassicSimulationResult {
  reachedLimit: boolean;
  defeated: boolean;
  surgeReached: number;
  actions: number;
  coreHp: number;
  maxDieLevel: number;
  attacks: number;
  killsByAttack: number;
  diceLost: number;
}

interface AttackChoice {
  action: GameAction;
  score: number;
  kills: number;
  safe: boolean;
  dieLost: boolean;
}

interface MergeChoice {
  action: GameAction;
  score: number;
}

const ENEMY_THREAT: Record<EnemyKind, number> = {
  grunt: 1.5,
  runner: 2,
  crawler: 1.8,
  brute: 5,
  dasher: 2.5,
  striker: 2.8,
  gunner: 4.5,
  launcher: 4,
  torch: 3,
  toxic: 3.5,
  bombDropper: 3.5,
  flameThrower: 4.5,
  trident: 4,
  cross: 4,
  mother: 5,
  teleporter: 3.5,
  rhino: 4.5,
};

function keyOf(pos: Pos): string {
  return `${pos.c},${pos.r}`;
}

function isGuardCell(state: GameState, pos: Pos): boolean {
  return isDeployCell(state.grid, state.core.pos, pos) && manhattan(pos, state.core.pos) === 1;
}

function hasEmptyGuardCell(state: GameState): boolean {
  return getPlacementCells(state).some((pos) => isGuardCell(state, pos));
}

function hasHazardAt(state: GameState, pos: Pos): boolean {
  return state.hazards.some((hazard) => isSamePos(hazard.pos, pos));
}

function hasEqualAligned(state: GameState, pos: Pos, level: number): boolean {
  return state.dice.some(
    (die) => die.level === level && (die.pos.c === pos.c || die.pos.r === pos.r),
  );
}

function nearestEnemyDistance(state: GameState, pos: Pos): number {
  let best = Number.POSITIVE_INFINITY;
  for (const enemy of state.enemies) {
    best = Math.min(best, manhattan(pos, enemy.pos));
  }
  return best;
}

function nearestCarePackageDistance(state: GameState, pos: Pos): number {
  let best = Number.POSITIVE_INFINITY;
  for (const carePackage of state.carePackages) {
    best = Math.min(best, manhattan(pos, carePackage.pos));
  }
  return best;
}

function firstBlockInRay(
  state: GameState,
  ray: readonly Pos[],
): { index: number; target: 'die' | 'core' } | null {
  for (let index = 0; index < ray.length; index += 1) {
    const cell = ray[index];
    if (!cell) {
      continue;
    }
    if (isSamePos(cell, state.core.pos)) {
      return { index, target: 'core' };
    }
    if (findDieAt(state.dice, cell)) {
      return { index, target: 'die' };
    }
  }
  return null;
}

/** Cells between a projectile or firing line and the Core when nothing blocks it yet. */
function collectCoreThreatLines(state: GameState): Pos[][] {
  const lines: Pos[][] = [];
  for (const projectile of state.projectiles) {
    const ray = rayCellsUntilWall(state.grid, state.terrain, projectile.pos, projectile.dir);
    const blocker = firstBlockInRay(state, ray);
    if (blocker && blocker.target === 'core') {
      lines.push(ray.slice(0, blocker.index));
    }
  }
  for (const enemy of state.enemies) {
    const plan = enemy.intent;
    if (!plan || (plan.kind !== 'shoot' && plan.kind !== 'launch' && plan.kind !== 'flame')) {
      continue;
    }
    const ray = rayCellsUntilWall(state.grid, state.terrain, enemy.pos, plan.dir);
    const blocker = firstBlockInRay(state, ray);
    if (blocker && blocker.target === 'core') {
      lines.push(ray.slice(0, blocker.index));
    }
  }
  return lines;
}

function choosePlacement(state: GameState, policy: BotPolicy, level: number): Pos | null {
  const cells = getPlacementCells(state);
  if (cells.length === 0) {
    return null;
  }
  const dangerCells = new Set<string>();
  if (policy === 'active') {
    for (const line of collectCoreThreatLines(state)) {
      for (const cell of line) {
        dangerCells.add(keyOf(cell));
      }
    }
  }
  let best: Pos | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const cell of cells) {
    let score = 0;
    if (isGuardCell(state, cell)) {
      score += policy === 'active' ? 320 : 450;
    }
    if (hasEqualAligned(state, cell, level)) {
      score += 140;
    }
    if (cell.r === state.grid.rows - 2) {
      score += policy === 'active' ? 45 : 25;
    }
    score += 6 - Math.abs(cell.c - state.core.pos.c);
    if (state.carePackages.some((carePackage) => isSamePos(carePackage.pos, cell))) {
      score += policy === 'active' ? 180 : 90;
    }
    if (policy === 'active') {
      const distance = nearestEnemyDistance(state, cell);
      if (Number.isFinite(distance)) {
        score += Math.max(0, 14 - distance) * 4;
      }
      if (dangerCells.has(keyOf(cell))) {
        score += 260;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = cell;
    }
  }
  return best;
}

function chooseBestMerge(state: GameState, policy: BotPolicy): MergeChoice | null {
  let best: MergeChoice | null = null;
  for (const die of state.dice) {
    for (const targetPos of getValidMergeTargets(state, die.pos)) {
      const pair = findMergePair(state, die.pos, targetPos);
      if (!pair) {
        continue;
      }
      const sourceGuard = isGuardCell(state, pair.source.pos);
      const targetGuard = isGuardCell(state, pair.target.pos);
      if (sourceGuard && !targetGuard) {
        continue;
      }
      const newLevel = getMergeResultLevel(pair.source, pair.target, getMaxDieLevel(state));
      let score = newLevel * 30 + (targetGuard ? 180 : 0);
      if (policy === 'active') {
        score += (state.grid.rows - pair.target.pos.r) * 6;
      } else if (pair.target.pos.r === state.grid.rows - 2) {
        score += 12;
      }
      if (hasHazardAt(state, pair.target.pos)) {
        score -= 70;
      }
      if (hasHazardAt(state, pair.source.pos)) {
        score += 30;
      }
      if (pair.source.hp < pair.source.level || pair.target.hp < pair.target.level) {
        score += 30;
      }
      if (!best || score > best.score) {
        best = {
          action: { type: 'swipeMerge', from: { ...pair.source.pos }, to: { ...pair.target.pos } },
          score,
        };
      }
    }
  }
  return best;
}

function enemyThreatScore(state: GameState, enemy: Enemy): number {
  const distance = manhattan(enemy.pos, state.core.pos);
  if (isEnemyStunned(enemy)) {
    return ENEMY_THREAT[enemy.kind] * 12 + Math.max(0, 9 - distance) * 3;
  }
  return (
    ENEMY_THREAT[enemy.kind] * 40 +
    Math.max(0, 9 - distance) * 10 +
    (enemy.countdown === 1 ? 15 : 0)
  );
}

function chooseBestAttack(state: GameState): AttackChoice | null {
  let best: AttackChoice | null = null;
  for (const die of state.dice) {
    const seenPierce = new Set<string>();
    for (const enemy of state.enemies) {
      const preview = previewPlayerAttack(state, die.pos, enemy.pos);
      if (!preview) {
        continue;
      }
      if (isMultiAttackPreview(preview)) {
        const key = preview.dir
          ? `${preview.kind}:${preview.dir.c},${preview.dir.r}`
          : preview.kind;
        if (seenPierce.has(key)) {
          continue;
        }
        seenPierce.add(key);
      }
      const targets = isMultiAttackPreview(preview)
        ? preview.targets
        : [
            {
              enemyId: preview.enemyId,
              enemyHpBefore: preview.enemyHpBefore,
              enemyHpAfter: preview.enemyHpAfter,
              enemyRemoved: preview.enemyRemoved,
            },
          ];
      let kills = 0;
      let score = 0;
      for (const target of targets) {
        const targetEnemy = state.enemies.find((candidate) => candidate.id === target.enemyId);
        if (!targetEnemy) {
          continue;
        }
        const dealt = target.enemyHpBefore - target.enemyHpAfter;
        score += dealt * 8;
        score += enemyThreatScore(state, targetEnemy) * (target.enemyRemoved ? 1.1 : 0.25);
        if (target.enemyRemoved) {
          kills += 1;
          score += 100;
        }
      }
      const returnDamage = isMultiAttackPreview(preview)
        ? preview.totalReturnDamage
        : preview.returnDamage;
      const dieLost = preview.dieRemoved;
      const safe = returnDamage === 0;
      if (dieLost) {
        score -= 700;
      } else {
        score += 45 - returnDamage * 18;
      }
      if (safe) {
        score += 70;
      }
      const advancePos = isMultiAttackPreview(preview)
        ? preview.dieTo
        : preview.dieAdvances
          ? preview.enemyPos
          : null;
      if (advancePos && isGuardCell(state, die.pos) && !isGuardCell(state, advancePos)) {
        score -= 35;
      }
      if (!best || score > best.score) {
        best = {
          action: { type: 'attackEnemy', from: { ...die.pos }, to: { ...enemy.pos } },
          score,
          kills,
          safe,
          dieLost,
        };
      }
    }
  }
  return best;
}

function cellThreatScore(state: GameState, pos: Pos): number {
  let score = 0;
  for (const enemy of state.enemies) {
    if (!enemyIntentThreatensPos(enemy, pos)) {
      continue;
    }
    score += enemy.countdown <= 1 ? 6 : 2;
  }
  return score;
}

/** Active advances only score the landing cell, so skip Stride paths through unscored blockers. */
function crossesNewStrideBlocker(
  state: GameState,
  die: PlayerDie,
  target: Pos,
): boolean {
  const dc = target.c - die.pos.c;
  const dr = target.r - die.pos.r;
  const distance = Math.abs(dc) + Math.abs(dr);
  if (distance <= 1) {
    return false;
  }
  const stepC = Math.sign(dc);
  const stepR = Math.sign(dr);
  const mid = { c: die.pos.c + stepC, r: die.pos.r + stepR };
  if (distance === 2 && (findDieAt(state.dice, mid) || isSamePos(mid, state.core.pos))) {
    return false;
  }
  for (let step = 1; step < distance; step += 1) {
    const cell = { c: die.pos.c + stepC * step, r: die.pos.r + stepR * step };
    if (
      isTerrainBlocked(state.terrain, cell) ||
      isBombHazardAt(state, cell) ||
      findDieAt(state.dice, cell) ||
      findEnemyAt(state.enemies, cell) ||
      isSamePos(cell, state.core.pos) ||
      state.projectiles.some((projectile) => isSamePos(projectile.pos, cell))
    ) {
      return true;
    }
  }
  return false;
}

function chooseCarePackagePickup(state: GameState): GameAction | null {
  let best: { action: GameAction; score: number } | null = null;
  for (const carePackage of state.carePackages) {
    for (const die of state.dice) {
      if (!canMoveDie(state, die.pos, carePackage.pos)) {
        continue;
      }
      let score = 96 + die.hp * 4 - cellThreatScore(state, carePackage.pos) * 16;
      if (isGuardCell(state, die.pos) && !isGuardCell(state, carePackage.pos)) {
        score -= 40;
      }
      if (hasHazardAt(state, carePackage.pos)) {
        score -= 60;
      }
      if (score > 30 && (!best || score > best.score)) {
        best = {
          action: { type: 'moveDie', from: { ...die.pos }, to: { ...carePackage.pos } },
          score,
        };
      }
    }
  }
  return best?.action ?? null;
}

function chooseAdvanceMove(state: GameState): GameAction | null {
  if (state.enemies.length === 0) {
    return null;
  }
  let best: { action: GameAction; score: number } | null = null;
  for (const die of state.dice) {
    const currentNearest = nearestEnemyDistance(state, die.pos);
    const currentThreat = cellThreatScore(state, die.pos);
    const currentPackageDistance = nearestCarePackageDistance(state, die.pos);
    for (const target of getValidMoveTargets(state, die.pos)) {
      if (crossesNewStrideBlocker(state, die, target)) {
        continue;
      }
      const nextNearest = nearestEnemyDistance(state, target);
      const nextThreat = cellThreatScore(state, target);
      const nextPackageDistance = nearestCarePackageDistance(state, target);
      const improvement = currentNearest - nextNearest;
      const packageImprovement = currentPackageDistance - nextPackageDistance;
      if (improvement <= 0 && nextThreat >= currentThreat && packageImprovement <= 0) {
        continue;
      }
      let score = improvement * 50;
      score += (14 - Math.min(14, nextNearest)) * 4;
      if (nextNearest === 1) {
        score += 60;
      }
      score += (currentThreat - nextThreat) * 35;
      if (packageImprovement > 0) {
        score += packageImprovement * 18;
      }
      if (state.carePackages.some((carePackage) => isSamePos(carePackage.pos, target))) {
        score += 70;
      }
      if (isGuardCell(state, die.pos) && !isGuardCell(state, target)) {
        score -= 40;
      }
      if (hasHazardAt(state, target)) {
        score -= 50;
      }
      score -= nextThreat * 20;
      if (score > 0 && (!best || score > best.score)) {
        best = {
          action: { type: 'moveDie', from: { ...die.pos }, to: { ...target } },
          score,
        };
      }
    }
  }
  return best?.action ?? null;
}

function chooseInterceptMove(state: GameState): GameAction | null {
  const lines = collectCoreThreatLines(state);
  if (lines.length === 0) {
    return null;
  }
  let best: { action: GameAction; score: number } | null = null;
  for (const line of lines) {
    for (const cell of line) {
      if (isSamePos(cell, state.core.pos) || findDieAt(state.dice, cell)) {
        continue;
      }
      for (const die of state.dice) {
        if (!canMoveDie(state, die.pos, cell)) {
          continue;
        }
        let score = die.hp * 10;
        if (isGuardCell(state, die.pos) && !isGuardCell(state, cell)) {
          score -= 30;
        }
        if (isGuardCell(state, cell)) {
          score += 20;
        }
        if (hasHazardAt(state, cell)) {
          score -= 40;
        }
        if (!best || score > best.score) {
          best = {
            action: { type: 'moveDie', from: { ...die.pos }, to: { ...cell } },
            score,
          };
        }
      }
    }
  }
  return best?.action ?? null;
}

function chooseRackPlacement(state: GameState, policy: BotPolicy): GameAction | null {
  const ready = getReadyRackIndices(state)
    .map((slot) => ({ slot, die: state.rack[slot]?.die ?? 0 }))
    .sort((a, b) => b.die - a.die || a.slot - b.slot);
  for (const { slot, die } of ready) {
    const pos = choosePlacement(state, policy, die);
    if (pos) {
      return { type: 'placeRackDie', slot, pos };
    }
  }
  return null;
}

export function chooseBotAction(state: GameState, policy: BotPolicy): GameAction {
  if (policy === 'tactician') {
    return chooseTacticianAction(state);
  }
  const placement = chooseRackPlacement(state, policy);
  const merge = chooseBestMerge(state, policy);

  if (policy === 'bunker') {
    if (placement && hasEmptyGuardCell(state)) {
      return placement;
    }
    if (merge) {
      return merge.action;
    }
    if (placement) {
      return placement;
    }
    return { type: 'wait' };
  }

  const intercept = chooseInterceptMove(state);
  if (intercept) {
    return intercept;
  }
  const attack = chooseBestAttack(state);
  if (attack && !attack.dieLost && (attack.kills > 0 || attack.safe) && attack.score >= 120) {
    return attack.action;
  }
  if (merge) {
    return merge.action;
  }
  const packagePickup = chooseCarePackagePickup(state);
  if (packagePickup) {
    return packagePickup;
  }
  if (attack && attack.score >= 80) {
    return attack.action;
  }
  if (placement) {
    return placement;
  }
  const advance = chooseAdvanceMove(state);
  if (advance) {
    return advance;
  }
  return { type: 'wait' };
}

export function countDiceLost(event: GameEvent): number {
  switch (event.type) {
    case 'battle':
      return event.dieHpAfter <= 0 ? 1 : 0;
    case 'pierce':
    case 'areaAttack':
      return event.dieRemoved ? 1 : 0;
    case 'diceDestroyed':
      return event.dieIds.length;
    case 'enemyShot':
      return event.target === 'die' && event.dieHpAfter === 0 ? 1 : 0;
    case 'enemyFlame':
      return event.target === 'die' && event.dieHpAfter === 0 ? 1 : 0;
    case 'enemyMultiAttack':
    case 'bombExploded':
      return event.hits.filter(
        (hit) => hit.target === 'die' && hit.dieHpAfter !== null && hit.dieHpAfter <= 0,
      ).length;
    case 'projectileHit':
      return event.target === 'die' && event.dieHpAfter === 0 ? 1 : 0;
    case 'hazardTriggered':
      return event.dieHpAfter <= 0 ? 1 : 0;
    default:
      return 0;
  }
}

/** Persistent catalysts generally outperform comparable one-shot picks. */
const CATALYST_SELECTION_BONUS = 20;

const BUNKER_TACTIC_PRIORITY: readonly TacticId[] = [
  'corePlating',
  'placementGuard',
  'coreSentinel',
  'ironhide',
  'warpath',
  'sanguineRite',
  'bloodiedFury',
  'barbedShell',
  'spikedPlating',
  'brambleBurst',
  'brawler',
  'counterweight',
  'toeToToe',
  'highGround',
  'highGuard',
  'formationDoctrine',
  'leapfrogMastery',
  'mergeMastery',
  'reaperDoctrine',
  'inspiringOrders',
  'reinforcements',
  'sixShooter',
  'loneWolves',
  'packTactics',
  'scatteredSteps',
  'cornerPocket',
  'keenEdge',
  'soulHarvest',
  'intimidatingKill',
  'deathThroes',
  'vengeance',
  'rampage',
  'killersStride',
  'executionersChain',
  'leapfrogMomentum',
  'leapfrogShockwave',
  'leapfrogVitality',
  'mergePulse',
  'mergeBlast',
  'mergeDeflect',
  'combatExperience',
  'supplyDrop',
  'waveMending',
  'overflow',
  'secondWind',
  'sanguinePact',
  'deathBlast',
  'formation',
  'giantSlayer',
  'coreRetribution',
  'mergeLine',
  'leapfrogLine',
  'salvage',
  'strideBy',
  'patientEdge',
  'skyDive',
  'wildMerge',
  'airDrop',
  'opportunist',
  'sidestepGuard',
  'coreDeflect',
  'fieldRepair',
  'bulwark',
  'barbedParry',
  'holdTheLine',
  'aegis',
  'fieldMending',
  'lastPush',
  'fieldPromotion',
  'cleanSlate',
  'tacticalReserve',
  'fieldExpansion',
  'battleCry',
  'intoTheBreach',
  'sharpenedPips',
  'rally',
  'leechingStrike',
  'windStep',
  'pressForward',
  'longReach',
  'piercingTips',
  'rackSurge',
  'loadedDice',
  'rackTune',
  'staggeringBlow',
  'backstab',
  'freshEdge',
  'corneredFury',
  'phalanx',
];

function chooseBotTactic(state: GameState, policy: BotPolicy): TacticId {
  const offers = state.pendingTacticOffers;
  if (!offers || offers.length === 0) {
    throw new Error('No pending tactic offers');
  }
  if (policy === 'active' || policy === 'tactician') {
    let best = offers[0];
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const id of offers) {
      const score =
        activeTacticScore(state, id) +
        (getTacticDef(id).category === 'catalyst' ? CATALYST_SELECTION_BONUS : 0);
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    if (!best) {
      throw new Error('No tactic offer available');
    }
    return best;
  }
  const priority = BUNKER_TACTIC_PRIORITY;
  const chosen = priority.find((id) => offers.includes(id)) ?? offers[0];
  if (!chosen) {
    throw new Error('No tactic offer available');
  }
  return chosen;
}

function activeTacticScore(state: GameState, id: TacticId): number {
  const diceCount = state.dice.length;
  const missingCore = state.core.maxHp - state.core.hp;
  const missingHp = state.dice.reduce((sum, die) => sum + (die.level - die.hp), 0);
  const fullDice = state.dice.filter((die) => die.hp === die.level).length;
  const highDice = state.dice.filter((die) => die.level >= 3).length;
  const veteranDice = state.dice.filter(
    (die) => die.level >= TACTIC_TUNING.reinforcedPipsMinLevel,
  ).length;
  const eliteDice = state.dice.filter(
    (die) => die.level >= TACTIC_TUNING.titanPipsMinLevel,
  ).length;
  const lowDice = state.dice.filter((die) => die.level <= 2).length;
  const levelOneDice = state.dice.filter((die) => die.level === 1).length;
  const promotableDice = state.dice.filter(
    (die) => die.level < TACTIC_TUNING.fieldPromotionMaxLevel,
  ).length;
  const cornerDice = state.dice.filter((die) => isCornerPos(state, die.pos)).length;
  const coreGuardDice = state.dice.filter((die) => isAdjacentToCore(state, die.pos)).length;
  const lastPushDice = state.dice.filter((die) => die.hp <= TACTIC_TUNING.lastPushMaxHp).length;
  const readyLowRackDice = state.rack.some(
    (slot) => slot.die !== null && slot.die < TACTIC_TUNING.rackTuneValue,
  );
  const readyRackDice = state.rack.filter((slot) => slot.die !== null).length;
  const enemyCount = state.enemies.length;
  const armorDice = state.dice.filter(
    (die) =>
      die.buffs.armor + die.buffs.shieldWallArmor + die.buffs.shoulderGuardArmor > 0,
  ).length;
  const strideChargeDice = state.dice.filter((die) => die.buffs.strideCharges > 0).length;
  const powerBuffDice = state.dice.filter(
    (die) =>
      die.buffs.powerNext > 0 ||
      die.buffs.powerNextTurn.length > 0 ||
      die.buffs.backstabNext > 0 ||
      die.buffs.battleSquarePower > 0 ||
      die.buffs.cornerMightPower > 0,
  ).length;
  const stunnedEnemies = state.enemies.filter((enemy) => isEnemyStunned(enemy)).length;
  const hasArmorSource =
    armorDice > 0 ||
    state.catalysts.some((id) =>
      [
        'highGuard',
        'placementGuard',
        'sidestepGuard',
        'toeToToe',
        'coreSentinel',
        'shieldWall',
        'cornerBastion',
        'shoulderGuard',
        'centerpiece',
        'tempering',
      ].includes(id),
    );
  const hasStrideSource =
    strideChargeDice > 0 ||
    state.catalysts.some((id) =>
      [
        'waveRunner',
        'leapfrogStep',
        'leapfrogRelay',
        'recoveryStride',
        'killersStride',
        'pressForward',
        'skyDive',
      ].includes(id),
    ) ||
    state.pickHistory.includes('windStep');
  const hasStunSource =
    stunnedEnemies > 0 ||
    state.catalysts.some((id) =>
      ['intimidatingKill', 'concussiveMerge', 'concussiveShock'].includes(id),
    ) ||
    state.pickHistory.includes('staggeringBlow');
  switch (id) {
    case 'sidestepGuard':
      return 58 + diceCount * 4;
    case 'mergeDeflect':
      return 60 + diceCount * 2;
    case 'cornerPocket':
      return cornerDice > 0 ? 56 + cornerDice * 8 : 12;
    case 'killersStride':
      return 62 + diceCount * 4;
    case 'intimidatingKill':
      return enemyCount > 1 ? 66 + enemyCount * 4 : 20;
    case 'coreSentinel':
      return coreGuardDice > 0 ? 58 + coreGuardDice * 12 : 10;
    case 'brawler':
      return 60 + diceCount * 4;
    case 'toeToToe':
      return 54 + diceCount * 4;
    case 'pressForward':
      return 56 + diceCount * 3;
    case 'intoTheBreach':
      return 75 + diceCount * 4;
    case 'holdTheLine':
      return coreGuardDice > 0 ? 56 + coreGuardDice * 14 : 8;
    case 'lastPush':
      return lastPushDice > 0 ? 58 + lastPushDice * 16 : 8;
    case 'tacticalReserve':
      return 72 + diceCount * 2;
    case 'rackTune':
      return readyLowRackDice ? 48 + diceCount * 2 : 6;
    case 'fieldExpansion': {
      const headroom = state.maxFieldDice - state.dice.length;
      if (headroom <= 1) {
        return 180 + readyRackDice * 8;
      }
      return state.maxFieldDice < 8 ? 100 : 45;
    }
    case 'aegis':
      return 64 + diceCount * 9 + missingCore * 4;
    case 'bulwark':
      return 56 + diceCount * 8 + missingCore * 3;
    case 'barbedParry':
      return enemyCount > 0 ? 50 + diceCount * 7 : 24 + diceCount;
    case 'battleCry':
      return 68 + diceCount * 8;
    case 'sharpenedPips':
      return highDice > 0 ? 50 + highDice * 10 : 12;
    case 'rally':
      return lowDice > 0 ? 48 + lowDice * 9 : 12;
    case 'fieldPromotion':
      return promotableDice > 0 ? 75 + promotableDice * 20 : 8;
    case 'freshEdge':
      return fullDice > 0 ? 44 + fullDice * 9 : 30;
    case 'backstab':
      return 46 + diceCount * 7;
    case 'leechingStrike':
      return 44 + diceCount * 5 + missingHp * 2;
    case 'staggeringBlow':
      return 46 + diceCount * 6;
    case 'fieldMending':
      return missingHp > 0 ? 50 + missingHp * 12 : 5;
    case 'corePlating':
      return 120 + missingCore * 12;
    case 'fieldRepair':
      return 60 + missingCore * 14;
    case 'coreDeflect':
      return 46 + missingCore * 9;
    case 'placementGuard':
      return 54 + diceCount * 4;
    case 'bloodiedFury':
      return 68 + diceCount * 3;
    case 'rampage':
      return 64 + diceCount * 3;
    case 'executionersChain':
      return 66 + diceCount * 3;
    case 'mergePulse':
      return 66;
    case 'mergeBlast':
      return 58 + diceCount * 2;
    case 'cleanSlate':
      return state.dice.length === 0
        ? 72
        : state.dice.every((die) => die.level < 3)
          ? 36 + diceCount * 4
          : 8;
    case 'dirtySlate': {
      const readyRack = state.rack.filter((slot) => slot.die !== null).length;
      const canBuff = state.dice.some((die) => die.special === undefined);
      return readyRack > 0 && canBuff ? 40 + readyRack * 10 : 6;
    }
    case 'counterweight':
      return 58;
    case 'soulHarvest':
      return 63 + diceCount * 2;
    case 'deathThroes':
      return 64 + diceCount * 2;
    case 'vengeance':
      return 68 + diceCount * 2;
    case 'keenEdge':
      return 54;
    case 'opportunist':
      return 57;
    case 'highGround':
      return 38;
    case 'highGuard':
      return 36;
    case 'formationDoctrine':
      return state.catalysts.some((id) => CATALYST_FAMILY_BY_ID[id] === 'formation')
        ? 85
        : 8;
    case 'leapfrogMastery':
      return state.catalysts.some((id) => CATALYST_FAMILY_BY_ID[id] === 'leapfrog')
        ? 85
        : 8;
    case 'mergeMastery':
      return state.catalysts.some((id) => CATALYST_FAMILY_BY_ID[id] === 'merge')
        ? 85
        : 8;
    case 'reaperDoctrine':
      return state.catalysts.some((id) => CATALYST_FAMILY_BY_ID[id] === 'killDeath')
        ? 85
        : 8;
    case 'inspiringOrders':
      return 62;
    case 'reinforcements':
      return state.dice.length < state.maxFieldDice
        ? 80 + (state.maxFieldDice - state.dice.length) * 10
        : 10;
    case 'sixShooter':
      return state.dice.some((die) => die.level >= TACTIC_TUNING.sixShooterMinLevel)
        ? 70
        : 8;
    case 'loneWolves':
      return diceCount <= TACTIC_TUNING.smallSquadMaxDice ? 66 : 18;
    case 'packTactics':
      return diceCount >= TACTIC_TUNING.largeSquadMinDice ? 66 : 8;
    case 'scatteredSteps':
      return diceCount <= TACTIC_TUNING.smallSquadMaxDice ? 60 : 14;
    case 'corneredFury':
      return diceCount <= TACTIC_TUNING.smallSquadMaxDice ? 64 : 10;
    case 'phalanx':
      return diceCount >= TACTIC_TUNING.largeSquadMinDice ? 60 : 6;
    case 'leapfrogMomentum':
      return 44;
    case 'leapfrogShockwave':
      return 42;
    case 'leapfrogVitality':
      return 46;
    case 'leapfrogStep':
      return 44;
    case 'leapfrogRelay':
      return 42;
    case 'heavyPips':
      return highDice > 0 ? 96 + highDice * 10 : 55;
    case 'reinforcedPips':
      return veteranDice > 0 ? 90 + veteranDice * 10 : 52;
    case 'titanPips':
      return eliteDice > 0 ? 84 + eliteDice * 12 : 46;
    case 'lastStand':
      return 54 + diceCount * 2;
    case 'woundedPips':
      return 54 + diceCount * 2 + missingHp * 2;
    case 'waveRunner':
      return 56 + diceCount * 3;
    case 'recoveryStride':
      return 46 + diceCount * 2;
    case 'headStart':
      return 72 + diceCount * 4;
    case 'killChain':
      return 74 + diceCount * 3;
    case 'coreSurge':
      return 50 + missingCore * 8;
    case 'coreStride':
      return 42 + diceCount * 2;
    case 'cornerStride':
      return 38;
    case 'cornerCut':
      return 36;
    case 'windStep':
      return 50;
    case 'longReach':
      return state.dice.some((die) => die.level >= TACTIC_TUNING.diagonalMinLevel) ? 56 : 18;
    case 'piercingTips':
      return state.dice.some((die) => die.level >= TACTIC_TUNING.pierceMinLevel) ? 60 : 18;
    case 'extendedPierce':
      return state.dice.some(
        (die) => die.level >= TACTIC_TUNING.pierceMinLevel && die.buffs.pierceCharges > 0,
      )
        ? 58
        : 20;
    case 'tridentStrike':
      return 60;
    case 'spinSlash':
      return enemyCount > 1 ? 68 + enemyCount * 2 : 34;
    case 'outpost':
      return 48;
    case 'combatExperience':
      return levelOneDice > 0 ? 20 + levelOneDice * 2 : 8;
    case 'waveMending':
      return missingHp > 0 ? 16 + missingHp * 2 : 6;
    case 'supplyDrop':
      return 22 + diceCount * 2;
    case 'leapfrogLine':
      return 16 + enemyCount;
    case 'mergeLine':
      return 20 + diceCount * 2;
    case 'deathBlast':
      return enemyCount > 1 ? 58 + enemyCount * 3 : 22;
    case 'formation':
      return diceCount > 1 ? 58 + diceCount * 4 : 18;
    case 'siegeTower':
      return diceCount >= 3 ? 46 + diceCount * 2 : 16;
    case 'shieldWall':
      return diceCount >= 3 ? 42 + diceCount * 2 : 16;
    case 'battleSquare':
      return diceCount >= 4 ? 50 + diceCount * 2 : 14;
    case 'encircle':
      return enemyCount > 0 && diceCount >= 4 ? 44 + enemyCount * 2 : 12;
    case 'cornerBastion':
    case 'cornerMight':
      return diceCount >= 4 ? 48 + diceCount * 2 : 10;
    case 'strideBy':
      return 24 + diceCount * 2;
    case 'salvage':
      return 42 + diceCount * 2;
    case 'giantSlayer':
      return lowDice > 0 ? 54 + lowDice * 5 : 10;
    case 'coreRetribution':
      return 44 + coreGuardDice * 5;
    case 'patientEdge':
      return levelOneDice > 0 ? 12 + levelOneDice * 2 : 6;
    case 'skyDive':
      return 12;
    case 'emberTrail':
      return state.dice.some((die) => die.level >= TACTIC_TUNING.emberTrailMinLevel)
        ? 58 + diceCount * 2
        : 14;
    case 'giantLeap':
      return 34;
    case 'airMail':
      return 30;
    case 'leapfrogRhythm':
      return 54;
    case 'coreBoost':
      return 52;
    case 'concussiveMerge':
      return enemyCount > 0 ? 52 + Math.min(enemyCount, 4) * 2 : 12;
    case 'tempering':
      return 56;
    case 'linkedPips':
      return state.dice.filter((die) => die.level >= TACTIC_TUNING.linkedPipsMinLevel).length >= 2
        ? 58 + enemyCount
        : 10;
    case 'toppling':
      return enemyCount > 1 ? 54 + diceCount * 2 : 24;
    case 'shoulderGuard':
      return diceCount > 1 ? 56 + diceCount * 2 : 14;
    case 'centerpiece':
      return 26;
    case 'concussiveShock':
      return 48;
    case 'rollCall':
      return 44;
    case 'coreCannon':
      return 44;
    case 'freshRoll':
      return 56 + diceCount * 2;
    case 'drillSergeant':
      return state.dice.some((die) => die.level >= 3) ? 54 : 30;
    case 'leapfrogGambit':
      return 48 + diceCount * 2;
    case 'leapfrogAttack':
      return enemyCount > 0 ? 48 + enemyCount * 2 : 14;
    case 'mendingEdge':
      return missingHp > 0 ? 46 + missingHp * 6 : 14;
    case 'cauterizingPulse':
      return enemyCount > 0 ? 48 + Math.min(enemyCount, 4) * 4 : 12;
    case 'renewal':
      return missingHp + missingCore > 0 ? 54 + (missingHp + missingCore) * 5 : 16;
    case 'overflow':
      return 38 + diceCount * 2;
    case 'secondWind':
      return missingHp > 0 ? 42 + Math.min(missingHp, diceCount * 2) * 2 : 18;
    case 'sanguinePact':
      return missingHp > 0 ? 50 + missingHp * 3 : 22;
    case 'platedEdge':
      return hasArmorSource ? 56 + Math.max(armorDice, 1) * 4 : 30 + diceCount;
    case 'slipstream':
      return hasStrideSource ? 50 + Math.max(strideChargeDice, 1) * 4 : 28 + diceCount;
    case 'brutality':
      return hasStunSource ? 50 + enemyCount * 2 : 26 + enemyCount;
    case 'battleFocus':
      return powerBuffDice > 0 ? 50 + powerBuffDice * 4 : 28 + diceCount;
    case 'shatterplate':
      return hasArmorSource ? 50 + Math.max(armorDice, 1) * 4 : 26 + diceCount;
    case 'thornplate':
      return hasArmorSource
        ? 52 + Math.max(armorDice, 1) * 4 + enemyCount * 2
        : 28 + diceCount;
    case 'airDrop':
      return 12;
    case 'doubleTrouble': {
      const hasLeapfrog = state.catalysts.some(
        (id) => CATALYST_FAMILY_BY_ID[id] === 'leapfrog',
      );
      const hasMerge = state.catalysts.some((id) => CATALYST_FAMILY_BY_ID[id] === 'merge');
      return hasLeapfrog && hasMerge ? 72 : 24;
    }
    case 'warDrums':
      return enemyCount > 0 ? 54 + diceCount * 2 : 20 + diceCount;
    case 'razorPlate':
      return hasArmorSource ? 52 + Math.max(armorDice, 1) * 3 : 26 + diceCount;
    case 'barbedShell':
      return enemyCount > 0 ? 54 + enemyCount * 3 : 22;
    case 'spikedPlating':
      return hasArmorSource ? 54 + Math.max(armorDice, 1) * 4 : 26 + diceCount;
    case 'brambleBurst':
      return enemyCount > 1 ? 54 + enemyCount * 4 : 28 + enemyCount;
    case 'wildMerge':
      return diceCount > 1 ? 26 + diceCount * 2 : 6;
    case 'warpath':
      return 120 + diceCount * 8;
    case 'ironhide':
      return 96 + diceCount * 7 + missingHp * 2;
    case 'sanguineRite':
      return 82 + diceCount * 6 + missingHp * 3;
    case 'rackSurge':
      return 36;
    case 'loadedDice':
      return 36;
    default:
      return 40;
  }
}

function chooseBotCarePackageCommand(state: GameState, policy: BotPolicy): CommandId {
  const pending = state.pendingCarePackage;
  if (!pending || pending.offers.length === 0) {
    throw new Error('No pending care package offers');
  }
  let best = pending.offers[0] as CommandId;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const id of pending.offers) {
    const score = activeTacticScore(state, id) + (policy === 'bunker' ? (id === 'fieldMending' ? 25 : 0) : 0);
    if (score > bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

export interface BotTrialOptions {
  policy: BotPolicy;
  /** Stop before starting a transition once this many outer-loop steps ran. */
  maxSteps?: number;
  /** Stop before the next player action when this many player actions completed. */
  maxActions?: number;
  /** Stop when state.waveIndex reaches this value. */
  maxWave?: number;
  /** Optional replacement for the normal bot draft choice. */
  resolveReward?: (state: GameState) => ReducerResult;
  onReward?: (state: GameState) => void;
  onBeforeAction?: (state: GameState, action: GameAction) => void;
  onEvents?: (events: readonly GameEvent[], state: GameState, actions: number) => void;
  onState?: (state: GameState, actions: number) => void;
}

export interface BotTrialResult {
  state: GameState;
  actions: number;
  steps: number;
}

export function runBotTrial(
  initialState: GameState,
  options: BotTrialOptions,
): BotTrialResult {
  let state = initialState;
  let actions = 0;
  let step = 0;
  const maxActions = options.maxActions ?? Number.POSITIVE_INFINITY;
  const maxSteps =
    options.maxSteps ??
    (options.maxActions !== undefined ? Math.max(256, options.maxActions * 4 + 64) : 1200);

  while (
    step < maxSteps &&
    actions < maxActions &&
    (options.maxWave === undefined || state.waveIndex < options.maxWave)
  ) {
    if (state.pendingCarePackage !== null) {
      const chosen = chooseBotCarePackageCommand(state, options.policy);
      const result = dispatch(state, { type: 'chooseCarePackageCommand', commandId: chosen });
      if (!result.changed) {
        throw new Error(`Bot care package command was rejected: ${chosen}`);
      }
      options.onEvents?.(result.events, result.state, actions);
      state = result.state;
      step += 1;
      options.onState?.(state, actions);
      continue;
    }
    if (state.phase === 'reward') {
      options.onReward?.(state);
      let result: ReducerResult;
      if (options.resolveReward) {
        result = options.resolveReward(state);
        if (!result.changed) {
          throw new Error('Bot reward transition was rejected');
        }
      } else {
        const chosen = chooseBotTactic(state, options.policy);
        result = dispatch(state, { type: 'chooseTactic', tacticId: chosen });
        if (!result.changed) {
          throw new Error(`Bot tactic was rejected: ${chosen}`);
        }
      }
      options.onEvents?.(result.events, result.state, actions);
      state = result.state;
      options.onState?.(state, actions);
      continue;
    }
    if (state.phase !== 'playing') {
      break;
    }
    const action = chooseBotAction(state, options.policy);
    options.onBeforeAction?.(state, action);
    const result = dispatch(state, action);
    if (!result.changed) {
      throw new Error(`Bot action was rejected: ${JSON.stringify(action)}`);
    }
    state = result.state;
    actions += 1;
    step += 1;
    options.onEvents?.(result.events, state, actions);
    options.onState?.(state, actions);
  }

  return { state, actions, steps: step };
}

export function runSimulation(
  seed: number,
  policy: BotPolicy,
  maxActions = 1200,
  maxWave?: number,
): SimulationResult {
  let attacks = 0;
  let killsByAttack = 0;
  let diceLost = 0;
  let wavesCleared = 0;
  let maxDieLevel = 0;
  const waveLimit = maxWave ?? Number.POSITIVE_INFINITY;
  const run = runBotTrial(createInitialState(seed), {
    policy,
    maxSteps: maxActions,
    maxWave: waveLimit,
    onBeforeAction: (_state, action) => {
      if (action.type === 'attackEnemy') {
        attacks += 1;
      }
    },
    onEvents: (events) => {
      for (const event of events) {
        if (event.type === 'waveCleared') {
          wavesCleared += 1;
        } else if (event.type === 'battle' && event.attacker === 'die' && event.enemyHpAfter <= 0) {
          killsByAttack += 1;
        } else if (event.type === 'pierce' || event.type === 'areaAttack') {
          for (const target of event.targets) {
            if (target.enemyRemoved) {
              killsByAttack += 1;
            }
          }
        }
        diceLost += countDiceLost(event);
      }
    },
    onState: (state) => {
      for (const die of state.dice) {
        maxDieLevel = Math.max(maxDieLevel, die.level);
      }
    },
  });
  const state = run.state;

  return {
    won: state.phase === 'victory' || wavesCleared >= waveLimit,
    wave: state.waveIndex + 1,
    wavesCleared,
    actions: run.actions,
    coreHp: state.core.hp,
    maxDieLevel,
    attacks,
    killsByAttack,
    diceLost,
  };
}

export function runClassicSimulation(
  seed: number,
  policy: BotPolicy,
  maxActions = 1200,
  targetSurge?: number,
): ClassicSimulationResult {
  let attacks = 0;
  let killsByAttack = 0;
  let diceLost = 0;
  let maxDieLevel = 0;
  const options: BotTrialOptions = {
    policy,
    maxSteps: maxActions,
    onBeforeAction: (_state, action) => {
      if (action.type === 'attackEnemy') {
        attacks += 1;
      }
    },
    onEvents: (events) => {
      for (const event of events) {
        if (event.type === 'battle' && event.attacker === 'die' && event.enemyHpAfter <= 0) {
          killsByAttack += 1;
        } else if (event.type === 'pierce' || event.type === 'areaAttack') {
          for (const target of event.targets) {
            if (target.enemyRemoved) {
              killsByAttack += 1;
            }
          }
        }
        diceLost += countDiceLost(event);
      }
    },
    onState: (state) => {
      for (const die of state.dice) {
        maxDieLevel = Math.max(maxDieLevel, die.level);
      }
    },
  };
  if (targetSurge !== undefined) {
    options.maxWave = targetSurge - 1;
  }
  const run = runBotTrial(createClassicState(seed), options);
  const state = run.state;

  return {
    reachedLimit:
      targetSurge !== undefined && state.phase === 'playing' && state.waveIndex + 1 >= targetSurge,
    defeated: state.phase === 'defeat',
    surgeReached: state.waveIndex + 1,
    actions: run.actions,
    coreHp: state.core.hp,
    maxDieLevel,
    attacks,
    killsByAttack,
    diceLost,
  };
}

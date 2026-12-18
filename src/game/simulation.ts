import { previewPlayerAttack } from './combat';
import {
  findDieAt,
  isDeployCell,
  isSamePos,
  manhattan,
  rayCellsUntilWall,
} from './grid';
import { findMergePair, getMergedLevel, getValidMergeTargets } from './merging';
import { canMoveDie, getValidMoveTargets } from './movement';
import { createInitialState, dispatch } from './rules';
import { getEmptyDeployCells, getReadyRackIndices } from './supply';
import type { UpgradeId } from './upgrades';
import type { Enemy, EnemyKind, GameAction, GameEvent, GameState, Pos } from './types';

export type BotPolicy = 'bunker' | 'active';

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
};

function keyOf(pos: Pos): string {
  return `${pos.c},${pos.r}`;
}

function isGuardCell(state: GameState, pos: Pos): boolean {
  return isDeployCell(state.grid, state.core.pos, pos) && manhattan(pos, state.core.pos) === 1;
}

function hasEmptyGuardCell(state: GameState): boolean {
  return getEmptyDeployCells(state).some((pos) => isGuardCell(state, pos));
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
  const cells = getEmptyDeployCells(state);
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
      const newLevel = getMergedLevel(pair.source.level);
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
      if (preview.kind === 'pierce') {
        const key = `${preview.dir.c},${preview.dir.r}`;
        if (seenPierce.has(key)) {
          continue;
        }
        seenPierce.add(key);
      }
      const targets =
        preview.kind === 'pierce'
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
      const returnDamage =
        preview.kind === 'pierce' ? preview.totalReturnDamage : preview.returnDamage;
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
      const advancePos =
        preview.kind === 'pierce'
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

function chooseAdvanceMove(state: GameState): GameAction | null {
  if (state.enemies.length === 0) {
    return null;
  }
  let best: { action: GameAction; score: number } | null = null;
  for (const die of state.dice) {
    const currentNearest = nearestEnemyDistance(state, die.pos);
    for (const target of getValidMoveTargets(state, die.pos)) {
      const nextNearest = nearestEnemyDistance(state, target);
      const improvement = currentNearest - nextNearest;
      if (improvement <= 0) {
        continue;
      }
      let score = improvement * 50;
      score += (14 - Math.min(14, nextNearest)) * 4;
      if (nextNearest === 1) {
        score += 60;
      }
      if (isGuardCell(state, die.pos) && !isGuardCell(state, target)) {
        score -= 40;
      }
      if (hasHazardAt(state, target)) {
        score -= 50;
      }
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

function countDiceLost(event: GameEvent): number {
  switch (event.type) {
    case 'battle':
      return event.dieHpAfter <= 0 ? 1 : 0;
    case 'pierce':
      return event.dieRemoved ? 1 : 0;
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

const ACTIVE_UPGRADE_PRIORITY: readonly UpgradeId[] = [
  'leapfrog',
  'armor',
  'sharpenedPips',
  'stride',
  'diagonalStrike',
  'pierce',
  'backstab',
  'freshEdge',
  'quickRack',
  'loadedDice',
  'corePlating',
  'fieldRepair',
  'rally',
];

const BUNKER_UPGRADE_PRIORITY: readonly UpgradeId[] = [
  'corePlating',
  'fieldRepair',
  'armor',
  'quickRack',
  'loadedDice',
  'leapfrog',
  'stride',
  'sharpenedPips',
  'diagonalStrike',
  'pierce',
  'backstab',
  'freshEdge',
  'rally',
];

function chooseBotUpgrade(state: GameState, policy: BotPolicy): UpgradeId {
  const offers = state.pendingUpgradeOffers;
  if (!offers || offers.length === 0) {
    throw new Error('No pending upgrade offers');
  }
  const priority = policy === 'active' ? ACTIVE_UPGRADE_PRIORITY : BUNKER_UPGRADE_PRIORITY;
  const chosen = priority.find((id) => offers.includes(id)) ?? offers[0];
  if (!chosen) {
    throw new Error('No upgrade offer available');
  }
  return chosen;
}

export function runSimulation(
  seed: number,
  policy: BotPolicy,
  maxActions = 1200,
  maxWave?: number,
): SimulationResult {
  let state = createInitialState(seed);
  let actions = 0;
  let attacks = 0;
  let killsByAttack = 0;
  let diceLost = 0;
  let wavesCleared = 0;
  let maxDieLevel = 0;
  const waveLimit = maxWave ?? Number.POSITIVE_INFINITY;

  let step = 0;
  while (step < maxActions && state.waveIndex < waveLimit) {
    if (state.phase === 'upgrade') {
      const chosen = chooseBotUpgrade(state, policy);
      const result = dispatch(state, { type: 'chooseUpgrade', upgradeId: chosen });
      if (!result.changed) {
        throw new Error(`Bot upgrade was rejected: ${chosen}`);
      }
      state = result.state;
      continue;
    }
    if (state.phase !== 'playing') {
      break;
    }
    const action = chooseBotAction(state, policy);
    const result = dispatch(state, action);
    if (!result.changed) {
      throw new Error(`Bot action was rejected: ${JSON.stringify(action)}`);
    }
    if (action.type === 'attackEnemy') {
      attacks += 1;
    }
    for (const event of result.events) {
      if (event.type === 'waveCleared') {
        wavesCleared += 1;
      } else if (event.type === 'battle' && event.attacker === 'die' && event.enemyHpAfter <= 0) {
        killsByAttack += 1;
      } else if (event.type === 'pierce') {
        for (const target of event.targets) {
          if (target.enemyRemoved) {
            killsByAttack += 1;
          }
        }
      }
      diceLost += countDiceLost(event);
    }
    state = result.state;
    actions += 1;
    step += 1;
    for (const die of state.dice) {
      maxDieLevel = Math.max(maxDieLevel, die.level);
    }
  }

  return {
    won: state.phase === 'victory' || wavesCleared >= waveLimit,
    wave: state.waveIndex + 1,
    wavesCleared,
    actions,
    coreHp: state.core.hp,
    maxDieLevel,
    attacks,
    killsByAttack,
    diceLost,
  };
}

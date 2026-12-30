import {
  enemyIntentThreatensPos,
  getValidAttackTargets,
  isEnemyDueThisTurn,
  isMultiAttackPreview,
  previewPlayerAttack,
  type AttackPreview,
} from './combat';
import {
  findDieAt,
  getAdjacent8Cells,
  getAxisCellsUntilWall,
  getNeighbors,
  isBombHazardAt,
  isDeployCell,
  isSamePos,
  isTerrainBlocked,
  keyOf,
  manhattan,
  rayCellsUntilWall,
} from './grid';
import { getMaxDieLevel } from './modes';
import { findMergePair, getMergeResultLevel, getValidMergeTargets } from './merging';
import { getValidMoveTargets } from './movement';
import { getPlacementCells, getReadyRackIndices } from './supply';
import {
  getCatalystAmount,
  getDieAbilities,
  hasCatalyst,
  isAdjacentToCore,
  isCornerPos,
  TACTIC_TUNING,
} from './tactics';
import type {
  Enemy,
  EnemyKind,
  GameAction,
  GameState,
  PlayerDie,
  Pos,
} from './types';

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

const FORMATION_SHAPE_CATALYSTS = [
  'formation',
  'shieldWall',
  'battleSquare',
  'siegeTower',
  'encircle',
  'cornerBastion',
  'cornerMight',
] as const;

interface FormationProfile {
  linked: number;
  shieldWall: number;
  battleSquare: number;
  tower: number;
  towerAdjacentEnemies: number;
  cornerCount: number;
  allCorners: boolean;
  surroundedEnemies: number;
}

interface ScoringContext {
  dangerCells: ReadonlySet<string>;
  baseFormationPositions: readonly Pos[];
  baseFormationValue: number;
  trackFormation: boolean;
}

interface MoveTraits {
  dc: number;
  dr: number;
  distance: number;
  straight: boolean;
  diagonal: boolean;
  crossed: Pos[];
  hoppedDice: PlayerDie[];
  hoppedCore: boolean;
  isLeapfrog: boolean;
  isStride: boolean;
}

function isGuardCell(state: GameState, pos: Pos): boolean {
  return isDeployCell(state.grid, state.core.pos, pos) && manhattan(pos, state.core.pos) === 1;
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

function isCarePackageAt(state: GameState, pos: Pos): boolean {
  return state.carePackages.some((carePackage) => isSamePos(carePackage.pos, pos));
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

function enemyThreatScore(state: GameState, enemy: Enemy): number {
  const distance = manhattan(enemy.pos, state.core.pos);
  if ((enemy.stunTurns ?? 0) > 0) {
    return ENEMY_THREAT[enemy.kind] * 12 + Math.max(0, 9 - distance) * 3;
  }
  return (
    ENEMY_THREAT[enemy.kind] * 40 +
    Math.max(0, 9 - distance) * 10 +
    (enemy.countdown === 1 ? 15 : 0)
  );
}

function isFormationLinked(pos: Pos, other: Pos): boolean {
  const dc = Math.abs(other.c - pos.c);
  const dr = Math.abs(other.r - pos.r);
  return other.c === pos.c || other.r === pos.r || (dc === 1 && dr === 1);
}

function getFormationProfile(
  state: GameState,
  positions: readonly Pos[],
): FormationProfile {
  const occupancy = new Map<string, Pos>();
  for (const pos of positions) {
    occupancy.set(keyOf(pos), pos);
  }
  const cells = [...occupancy.values()];

  let linked = 0;
  for (let index = 0; index < cells.length; index += 1) {
    const pos = cells[index];
    if (!pos) {
      continue;
    }
    if (cells.some((other, otherIndex) => otherIndex !== index && isFormationLinked(pos, other))) {
      linked += 1;
    }
  }

  const wallCells = new Set<string>();
  for (let r = 0; r < state.grid.rows; r += 1) {
    let run: Pos[] = [];
    for (let c = 0; c <= state.grid.cols; c += 1) {
      const cell = c < state.grid.cols ? occupancy.get(keyOf({ c, r })) : undefined;
      if (cell) {
        run.push(cell);
        continue;
      }
      if (run.length >= 3) {
        for (const member of run) {
          wallCells.add(keyOf(member));
        }
      }
      run = [];
    }
  }

  const towerCells = new Set<string>();
  for (let c = 0; c < state.grid.cols; c += 1) {
    let run: Pos[] = [];
    for (let r = 0; r <= state.grid.rows; r += 1) {
      const cell = r < state.grid.rows ? occupancy.get(keyOf({ c, r })) : undefined;
      if (cell) {
        run.push(cell);
        continue;
      }
      if (run.length >= 3) {
        for (const member of run) {
          towerCells.add(keyOf(member));
        }
      }
      run = [];
    }
  }

  const squareCells = new Set<string>();
  for (let r = 0; r < state.grid.rows - 1; r += 1) {
    for (let c = 0; c < state.grid.cols - 1; c += 1) {
      const block = [
        { c, r },
        { c: c + 1, r },
        { c, r: r + 1 },
        { c: c + 1, r: r + 1 },
      ];
      if (block.every((cell) => occupancy.has(keyOf(cell)))) {
        for (const cell of block) {
          squareCells.add(keyOf(cell));
        }
      }
    }
  }

  const corners =
    state.grid.cols >= 2 && state.grid.rows >= 2
      ? [
          { c: 0, r: 0 },
          { c: state.grid.cols - 1, r: 0 },
          { c: 0, r: state.grid.rows - 1 },
          { c: state.grid.cols - 1, r: state.grid.rows - 1 },
        ]
      : [];
  const cornerCount = corners.filter((corner) => occupancy.has(keyOf(corner))).length;
  const allCorners = corners.length > 0 && cornerCount === corners.length;

  const surroundedEnemies = state.enemies.filter((enemy) => {
    const neighbors = getNeighbors(state.grid, enemy.pos);
    return neighbors.length === 4 && neighbors.every((cell) => occupancy.has(keyOf(cell)));
  }).length;

  const towerPositions = cells.filter((cell) => towerCells.has(keyOf(cell)));
  const towerAdjacentEnemies = state.enemies.filter((enemy) =>
    towerPositions.some((tower) => manhattan(tower, enemy.pos) === 1),
  ).length;

  return {
    linked,
    shieldWall: wallCells.size,
    battleSquare: squareCells.size,
    tower: towerCells.size,
    towerAdjacentEnemies,
    cornerCount,
    allCorners,
    surroundedEnemies,
  };
}

function formationValue(state: GameState, profile: FormationProfile): number {
  let value = 0;
  if (hasCatalyst(state, 'formation')) {
    value += getCatalystAmount(state, 'formation', profile.linked * 18);
  }
  if (hasCatalyst(state, 'shieldWall')) {
    value += getCatalystAmount(state, 'shieldWall', profile.shieldWall * 16);
  }
  if (hasCatalyst(state, 'battleSquare')) {
    value += getCatalystAmount(state, 'battleSquare', profile.battleSquare * 16);
  }
  if (hasCatalyst(state, 'siegeTower')) {
    value += getCatalystAmount(
      state,
      'siegeTower',
      profile.tower * 14 + profile.towerAdjacentEnemies * 22,
    );
  }
  if (hasCatalyst(state, 'encircle')) {
    value += getCatalystAmount(state, 'encircle', profile.surroundedEnemies * 55);
  }
  if (hasCatalyst(state, 'cornerBastion')) {
    value += getCatalystAmount(
      state,
      'cornerBastion',
      profile.allCorners ? 80 : profile.cornerCount * 8,
    );
  }
  if (hasCatalyst(state, 'cornerMight')) {
    value += getCatalystAmount(
      state,
      'cornerMight',
      profile.allCorners ? 80 : profile.cornerCount * 8,
    );
  }
  return value;
}

function formationBonusForPositions(
  state: GameState,
  context: ScoringContext,
  positions: readonly Pos[],
): number {
  if (!context.trackFormation) {
    return 0;
  }
  return formationValue(state, getFormationProfile(state, positions)) - context.baseFormationValue;
}

function createScoringContext(state: GameState): ScoringContext {
  const dangerCells = new Set<string>();
  for (const line of collectCoreThreatLines(state)) {
    for (const cell of line) {
      dangerCells.add(keyOf(cell));
    }
  }
  const baseFormationPositions = state.dice.map((die) => ({ ...die.pos }));
  const trackFormation = state.catalysts.some((id) =>
    FORMATION_SHAPE_CATALYSTS.includes(id as (typeof FORMATION_SHAPE_CATALYSTS)[number]),
  );
  const baseFormationValue = trackFormation
    ? formationValue(state, getFormationProfile(state, baseFormationPositions))
    : 0;
  return { dangerCells, baseFormationPositions, baseFormationValue, trackFormation };
}

function areaDamageValue(enemy: Enemy, damage: number): number {
  const dealt = Math.min(enemy.hp, damage);
  if (dealt <= 0) {
    return 0;
  }
  return dealt * 8 + (enemy.hp <= damage ? 75 : 0);
}

function enemiesInCells(state: GameState, cells: readonly Pos[]): Enemy[] {
  const keys = new Set(cells.map(keyOf));
  return state.enemies.filter((enemy) => keys.has(keyOf(enemy.pos)));
}

function getMoveTraits(state: GameState, die: PlayerDie, to: Pos): MoveTraits {
  const dc = to.c - die.pos.c;
  const dr = to.r - die.pos.r;
  const distance = Math.abs(dc) + Math.abs(dr);
  const straight = dc === 0 || dr === 0;
  const diagonal = !straight && Math.abs(dc) === 1 && Math.abs(dr) === 1;
  const crossed: Pos[] = [];
  const hoppedDice: PlayerDie[] = [];
  let hoppedCore = false;
  if (straight && distance >= 2) {
    const stepC = Math.sign(dc);
    const stepR = Math.sign(dr);
    for (let step = 1; step < distance; step += 1) {
      const cell = { c: die.pos.c + stepC * step, r: die.pos.r + stepR * step };
      crossed.push(cell);
      const hopped = findDieAt(state.dice, cell);
      if (hopped) {
        hoppedDice.push(hopped);
      }
      if (isSamePos(cell, state.core.pos)) {
        hoppedCore = true;
      }
    }
  }
  const firstStep = {
    c: die.pos.c + Math.sign(dc),
    r: die.pos.r + Math.sign(dr),
  };
  const defaultLeapfrog =
    straight &&
    distance === 2 &&
    (hoppedDice.length > 0 || hoppedCore) &&
    !isTerrainBlocked(state.terrain, firstStep) &&
    !isBombHazardAt(state, firstStep);
  const abilities = getDieAbilities(state, die);
  return {
    dc,
    dr,
    distance,
    straight,
    diagonal,
    crossed,
    hoppedDice,
    hoppedCore,
    isLeapfrog: straight && distance >= 2 && (hoppedDice.length > 0 || hoppedCore),
    isStride:
      straight &&
      distance >= 2 &&
      !defaultLeapfrog &&
      abilities.stride &&
      distance <= abilities.strideDistance,
  };
}

function scorePlacement(
  state: GameState,
  context: ScoringContext,
  level: number,
  pos: Pos,
): number {
  let score = 0;
  if (isGuardCell(state, pos)) {
    score += 320;
  }
  if (hasEqualAligned(state, pos, level)) {
    score += 140;
  }
  if (pos.r === state.grid.rows - 2) {
    score += 45;
  }
  score += 6 - Math.abs(pos.c - state.core.pos.c);
  if (isCarePackageAt(state, pos)) {
    score += 180;
  }
  const distance = nearestEnemyDistance(state, pos);
  if (Number.isFinite(distance)) {
    score += Math.max(0, 14 - distance) * 4;
  }
  if (context.dangerCells.has(keyOf(pos))) {
    score += 260;
  }
  if (hasHazardAt(state, pos)) {
    score -= 70;
  }
  score += level * 12;

  if (hasCatalyst(state, 'placementGuard')) {
    score += 12;
  }
  if (hasCatalyst(state, 'cornerPocket') && isCornerPos(state, pos)) {
    score += 16;
  }
  if (hasCatalyst(state, 'cornerStride') && isCornerPos(state, pos)) {
    score += 12;
  }
  if (hasCatalyst(state, 'cornerCut') && isCornerPos(state, pos)) {
    score += 8;
  }
  if (hasCatalyst(state, 'coreStride') && isAdjacentToCore(state, pos)) {
    score += 10;
  }
  if (hasCatalyst(state, 'coreSentinel') && isGuardCell(state, pos)) {
    score += 8;
  }
  score += formationBonusForPositions(state, context, [
    ...context.baseFormationPositions,
    pos,
  ]);
  return score;
}

function scoreMerge(
  state: GameState,
  context: ScoringContext,
  source: PlayerDie,
  target: PlayerDie,
): number {
  const newLevel = getMergeResultLevel(source, target, getMaxDieLevel(state));
  let score = newLevel * 30;
  if (isGuardCell(state, target.pos)) {
    score += 180;
  }
  score += (state.grid.rows - target.pos.r) * 6;
  if (hasHazardAt(state, target.pos)) {
    score -= 70;
  }
  if (hasHazardAt(state, source.pos)) {
    score += 30;
  }
  if (source.hp < source.level || target.hp < target.level) {
    score += 30;
  }

  let mergeCatalyst = false;
  if (hasCatalyst(state, 'mergePulse')) {
    score += getCatalystAmount(state, 'mergePulse', 28);
    mergeCatalyst = true;
  }
  if (hasCatalyst(state, 'mergeDeflect')) {
    score += getCatalystAmount(state, 'mergeDeflect', 24);
    mergeCatalyst = true;
  }
  if (hasCatalyst(state, 'mergeBlast')) {
    mergeCatalyst = true;
    const damage = getCatalystAmount(state, 'mergeBlast', TACTIC_TUNING.mergeBlastDamage);
    for (const enemy of enemiesInCells(state, getAdjacent8Cells(state.grid, target.pos))) {
      score += areaDamageValue(enemy, damage);
    }
  }
  if (hasCatalyst(state, 'mergeLine')) {
    mergeCatalyst = true;
    const axis = source.pos.r === target.pos.r ? 'row' : 'column';
    const damage = getCatalystAmount(state, 'mergeLine', TACTIC_TUNING.mergeLineDamage);
    for (const enemy of enemiesInCells(
      state,
      getAxisCellsUntilWall(state.grid, state.terrain, target.pos, axis),
    )) {
      score += areaDamageValue(enemy, damage);
    }
  }
  if (mergeCatalyst) {
    score += 40;
  }

  const remainingPositions = state.dice
    .filter((die) => die.id !== source.id)
    .map((die) => ({ ...die.pos }));
  score += formationBonusForPositions(state, context, remainingPositions);
  return score;
}

function scoreMove(
  state: GameState,
  context: ScoringContext,
  die: PlayerDie,
  to: Pos,
): number {
  const currentNearest = nearestEnemyDistance(state, die.pos);
  const nextNearest = nearestEnemyDistance(state, to);
  const currentThreat = cellThreatScore(state, die.pos);
  const nextThreat = cellThreatScore(state, to);
  const currentPackage = nearestCarePackageDistance(state, die.pos);
  const nextPackage = nearestCarePackageDistance(state, to);
  let score = 0;

  if (Number.isFinite(currentNearest) && Number.isFinite(nextNearest)) {
    score += (currentNearest - nextNearest) * 50;
  }
  if (Number.isFinite(nextNearest)) {
    score += Math.max(0, 14 - Math.min(14, nextNearest)) * 4;
    if (nextNearest === 1) {
      score += 60;
    }
  }
  score += (currentThreat - nextThreat) * 35;
  if (
    Number.isFinite(currentPackage) &&
    Number.isFinite(nextPackage) &&
    currentPackage > nextPackage
  ) {
    score += (currentPackage - nextPackage) * 18;
  }
  if (isGuardCell(state, die.pos) && !isGuardCell(state, to)) {
    score -= 40;
  }
  if (hasHazardAt(state, to)) {
    score -= 50;
  }
  score -= nextThreat * 20;
  if (context.dangerCells.has(keyOf(to))) {
    score += 500 + die.hp * 4;
  }
  if (isCarePackageAt(state, to)) {
    score += 170 + die.hp * 4 - nextThreat * 16;
  }
  if (hasCatalyst(state, 'cornerPocket') && isCornerPos(state, to)) {
    score += 14;
  }
  if (hasCatalyst(state, 'cornerStride') && isCornerPos(state, to)) {
    score += 12;
  }
  if (hasCatalyst(state, 'coreStride') && isAdjacentToCore(state, to)) {
    score += 12;
  }

  const traits = getMoveTraits(state, die, to);
  if (traits.diagonal && isCornerPos(state, die.pos) && hasCatalyst(state, 'cornerCut')) {
    score += 12;
  }

  if (traits.isLeapfrog) {
    const hasLeapfrogCatalyst =
      hasCatalyst(state, 'leapfrogMomentum') ||
      hasCatalyst(state, 'leapfrogShockwave') ||
      hasCatalyst(state, 'leapfrogVitality') ||
      hasCatalyst(state, 'leapfrogStep') ||
      hasCatalyst(state, 'leapfrogRelay') ||
      hasCatalyst(state, 'leapfrogLine');
    if (hasLeapfrogCatalyst) {
      score += 65;
    }
    if (hasCatalyst(state, 'leapfrogMomentum')) {
      score += getCatalystAmount(state, 'leapfrogMomentum', 30);
    }
    if (hasCatalyst(state, 'leapfrogShockwave') && traits.hoppedDice.length > 0) {
      score += getCatalystAmount(state, 'leapfrogShockwave', 22 * traits.hoppedDice.length);
    }
    if (hasCatalyst(state, 'leapfrogVitality')) {
      const missing =
        Math.max(0, die.level - die.hp) +
        traits.hoppedDice.reduce(
          (total, hopped) => total + Math.max(0, hopped.level - hopped.hp),
          0,
        );
      if (missing > 0) {
        score += Math.min(6, missing) * 8 + getCatalystAmount(state, 'leapfrogVitality', 20);
      }
    }
    if (hasCatalyst(state, 'leapfrogStep')) {
      score += getCatalystAmount(state, 'leapfrogStep', 22);
    }
    if (hasCatalyst(state, 'leapfrogRelay') && traits.hoppedDice.length > 0) {
      score += getCatalystAmount(state, 'leapfrogRelay', 18 * traits.hoppedDice.length);
    }
    if (hasCatalyst(state, 'leapfrogLine')) {
      const axis = traits.dc === 0 ? 'column' : 'row';
      const damage = getCatalystAmount(
        state,
        'leapfrogLine',
        TACTIC_TUNING.leapfrogLineDamage,
      );
      for (const enemy of enemiesInCells(
        state,
        getAxisCellsUntilWall(state.grid, state.terrain, to, axis),
      )) {
        score += areaDamageValue(enemy, damage);
      }
    }
  }

  if (traits.isStride && hasCatalyst(state, 'strideBy')) {
    const crossedEnemies = state.enemies.filter((enemy) =>
      traits.crossed.some((cell) => isSamePos(cell, enemy.pos)),
    );
    if (crossedEnemies.length > 0) {
      score += 30;
    }
    for (const enemy of crossedEnemies) {
      score += areaDamageValue(enemy, TACTIC_TUNING.strideByDamage);
    }
  }

  const afterPositions = state.dice.map((candidate) => ({
    ...(candidate.id === die.id ? to : candidate.pos),
  }));
  score += formationBonusForPositions(state, context, afterPositions);
  return score;
}

function scoreAttack(state: GameState, die: PlayerDie, preview: AttackPreview): number {
  const targets = isMultiAttackPreview(preview)
    ? preview.targets
    : [
        {
          enemyId: preview.enemyId,
          enemyPos: preview.enemyPos,
          enemyHpBefore: preview.enemyHpBefore,
          enemyHpAfter: preview.enemyHpAfter,
          enemyRemoved: preview.enemyRemoved,
        },
      ];
  let kills = 0;
  let score = 0;
  let anyAbove = false;
  let anyInside = false;
  let anyOutside = false;
  for (const target of targets) {
    const enemy = state.enemies.find((candidate) => candidate.id === target.enemyId);
    if (!enemy) {
      continue;
    }
    const dealt = target.enemyHpBefore - target.enemyHpAfter;
    score += dealt * 8;
    score += enemyThreatScore(state, enemy) * (target.enemyRemoved ? 1.1 : 0.25);
    if (target.enemyRemoved) {
      kills += 1;
      score += 100;
      if (hasCatalyst(state, 'soulHarvest')) {
        const adjacentAllies = state.dice.filter((other) => {
          if (other.id === die.id) {
            return false;
          }
          const dc = Math.abs(other.pos.c - enemy.pos.c);
          const dr = Math.abs(other.pos.r - enemy.pos.r);
          return dc <= 1 && dr <= 1 && (dc > 0 || dr > 0);
        }).length;
        score += adjacentAllies * 14;
      }
      if (hasCatalyst(state, 'intimidatingKill')) {
        const adjacentEnemies = state.enemies.filter((other) => {
          if (other.id === enemy.id) {
            return false;
          }
          const dc = Math.abs(other.pos.c - enemy.pos.c);
          const dr = Math.abs(other.pos.r - enemy.pos.r);
          return dc <= 1 && dr <= 1 && (dc > 0 || dr > 0);
        }).length;
        score += adjacentEnemies * 22;
      }
    }
    if (die.pos.r < enemy.pos.r) {
      anyAbove = true;
    }
    if (enemyIntentThreatensPos(enemy, die.pos)) {
      anyInside = true;
    } else {
      anyOutside = true;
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
  if (!dieLost && (safe || kills > 0)) {
    score += 320;
  }
  const advancePos = isMultiAttackPreview(preview)
    ? preview.dieTo
    : preview.dieAdvances
      ? preview.enemyPos
      : null;
  if (advancePos && isGuardCell(state, die.pos) && !isGuardCell(state, advancePos)) {
    score -= 35;
  }

  if (anyAbove) {
    if (hasCatalyst(state, 'highGround')) {
      score += 15;
    }
    if (hasCatalyst(state, 'highGuard')) {
      score += 18;
    }
  }
  if (anyOutside) {
    if (hasCatalyst(state, 'opportunist')) {
      score += 20;
    }
    if (hasCatalyst(state, 'sidestepGuard')) {
      score += 12;
    }
  }
  if (anyInside) {
    if (hasCatalyst(state, 'brawler')) {
      score += 22;
    }
    if (hasCatalyst(state, 'toeToToe')) {
      score += 18;
    }
    if (hasCatalyst(state, 'pressForward')) {
      score += 18;
    }
    if (hasCatalyst(state, 'intoTheBreach') && !state.catalystWaveFlags.intoTheBreachUsed) {
      score += 48;
    }
  }
  if (kills > 0) {
    if (hasCatalyst(state, 'executionersChain')) {
      score += 40;
    }
    if (hasCatalyst(state, 'killChain')) {
      score += 50;
    }
    if (hasCatalyst(state, 'killersStride')) {
      score += 22;
    }
    if (hasCatalyst(state, 'combatExperience') && die.level === 1) {
      score += 90;
    }
  }
  if (hasCatalyst(state, 'keenEdge') && die.hp === die.level) {
    score += 15;
  }
  if (
    hasCatalyst(state, 'rampage') &&
    die.level === 1 &&
    die.buffs.rampageStreak > 0
  ) {
    score += 12;
  }
  return score;
}

function scoreWait(state: GameState): number {
  let score = -20;
  const safeWindow = !state.enemies.some((enemy) => isEnemyDueThisTurn(enemy));
  if (!safeWindow) {
    return score;
  }
  if (
    hasCatalyst(state, 'patientEdge') &&
    state.dice.some((die) => die.pos.r === state.grid.rows - 1)
  ) {
    score += 55;
  }
  if (hasCatalyst(state, 'skyDive') && state.dice.some((die) => die.pos.r === 0)) {
    score += 55;
  }
  return score;
}

export function chooseTacticianAction(state: GameState): GameAction {
  if (state.phase !== 'playing') {
    return { type: 'wait' };
  }
  const context = createScoringContext(state);
  const best: { action: GameAction; score: number } = {
    action: { type: 'wait' },
    score: Number.NEGATIVE_INFINITY,
  };
  const consider = (action: GameAction, score: number): void => {
    if (score > best.score) {
      best.action = action;
      best.score = score;
    }
  };

  const readySlots = getReadyRackIndices(state)
    .map((slot) => ({ slot, die: state.rack[slot]?.die ?? 0 }))
    .sort((a, b) => b.die - a.die || a.slot - b.slot);
  const placementCells = getPlacementCells(state);
  for (const { slot, die } of readySlots) {
    for (const pos of placementCells) {
      consider(
        { type: 'placeRackDie', slot, pos: { ...pos } },
        scorePlacement(state, context, die, pos),
      );
    }
  }

  for (const die of state.dice) {
    for (const targetPos of getValidMergeTargets(state, die.pos)) {
      const pair = findMergePair(state, die.pos, targetPos);
      if (!pair) {
        continue;
      }
      if (isGuardCell(state, pair.source.pos) && !isGuardCell(state, pair.target.pos)) {
        continue;
      }
      consider(
        {
          type: 'swipeMerge',
          from: { ...pair.source.pos },
          to: { ...pair.target.pos },
        },
        scoreMerge(state, context, pair.source, pair.target),
      );
    }
  }

  for (const die of state.dice) {
    for (const targetPos of getValidMoveTargets(state, die.pos)) {
      consider(
        { type: 'moveDie', from: { ...die.pos }, to: { ...targetPos } },
        scoreMove(state, context, die, targetPos),
      );
    }
  }

  for (const die of state.dice) {
    const seenPierce = new Set<string>();
    for (const enemyPos of getValidAttackTargets(state, die.pos)) {
      const preview = previewPlayerAttack(state, die.pos, enemyPos);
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
      consider(
        { type: 'attackEnemy', from: { ...die.pos }, to: { ...enemyPos } },
        scoreAttack(state, die, preview),
      );
    }
  }

  consider({ type: 'wait' }, scoreWait(state));
  return best?.action ?? { type: 'wait' };
}

import { BALANCE, COMBAT_TUNING } from './balance';
import {
  findDieAt,
  findEnemyAt,
  getTridentCells,
  isAdjacent,
  isDiagonalAdjacent,
  isSamePos,
  rayCellsUntilWall,
} from './grid';
import type { Enemy, GameState, PlayerDie, Pos } from './types';
import {
  getDieAbilities,
  getDieBasePower,
  getFormationPowerCharge,
  getNextTurnPower,
  getTempCatalystResist,
  getTimedResist,
  getTotalArmor,
  hasCatalyst,
  hasNextAttackPower,
  isEndless,
  TACTIC_TUNING,
} from './tactics';

export interface PierceTargetPreview {
  enemyId: number;
  enemyPos: Pos;
  enemyAttack: number;
  enemyHpBefore: number;
  enemyHpAfter: number;
  attackDamage: number;
  returnDamage: number;
  enemyRemoved: boolean;
}

export interface SingleAttackPreview {
  kind: 'melee' | 'diagonal';
  enemyId: number;
  enemyPos: Pos;
  enemyAttack: number;
  enemyHpBefore: number;
  enemyHpAfter: number;
  dieAttack: number;
  returnDamage: number;
  dieHpAfter: number;
  safeWindow: boolean;
  enemyRemoved: boolean;
  dieRemoved: boolean;
  dieAdvances: boolean;
}

export interface PierceAttackPreview {
  kind: 'pierce';
  dir: Pos;
  targets: PierceTargetPreview[];
  totalReturnDamage: number;
  dieAttack: number;
  dieHpAfter: number;
  dieRemoved: boolean;
  dieAdvances: boolean;
  dieTo: Pos | null;
}

export type AttackPreview = SingleAttackPreview | PierceAttackPreview;

export interface LineTarget {
  pos: Pos;
  target: 'die' | 'core';
}

export interface AttackTargetStatus {
  pos: Pos;
  safe: boolean;
  lethal: boolean;
  preview: AttackPreview;
}

interface DefenseSnapshot {
  deflectCharges: number;
  blockNext: number;
  shoulderGuardBlock: number;
  shieldWallArmor: number;
  cornerBastionArmor: number;
  armor: number;
  abilityResist: number;
  timedResist: number;
  tempCatalystResist: number;
  catalystResist: number;
}

export interface IncomingDamageResolution {
  damage: number;
  absorbedBy: 'deflect' | 'block' | 'armor' | null;
  deflectConsumed: boolean;
  blockAbsorbed: number;
  armorAbsorbed: number;
  resistReduced: number;
  abilityResistReduced: number;
  timedResistReduced: number;
  tempCatalystReduced: number;
  catalystResistReduced: number;
}

function captureDefense(
  state: GameState,
  die: PlayerDie,
  options: { ignoreBattleFocus?: boolean } = {},
): DefenseSnapshot {
  const battleFocus =
    !options.ignoreBattleFocus &&
    isEndless(state) &&
    hasCatalyst(state, 'battleFocus') &&
    hasNextAttackPower(die)
      ? TACTIC_TUNING.battleFocusResist
      : 0;
  return {
    deflectCharges: die.buffs.deflectCharges,
    blockNext: die.buffs.blockNext,
    shoulderGuardBlock: die.buffs.shoulderGuardBlock,
    shieldWallArmor: die.buffs.shieldWallArmor,
    cornerBastionArmor: die.buffs.cornerBastionArmor,
    armor: die.buffs.armor,
    abilityResist: getDieAbilities(state, die).resist,
    timedResist: getTimedResist(die),
    tempCatalystResist: getTempCatalystResist(state),
    catalystResist: battleFocus,
  };
}

function applyDefenseToDie(die: PlayerDie, defense: DefenseSnapshot): void {
  die.buffs.deflectCharges = defense.deflectCharges;
  die.buffs.blockNext = defense.blockNext;
  if (defense.blockNext === 0) {
    die.buffs.centerBlockStacks = 0;
  }
  die.buffs.shoulderGuardBlock = defense.shoulderGuardBlock;
  die.buffs.shieldWallArmor = defense.shieldWallArmor;
  die.buffs.cornerBastionArmor = defense.cornerBastionArmor;
  die.buffs.armor = defense.armor;
}

function emptyDefenseResolution(): IncomingDamageResolution {
  return {
    damage: 0,
    absorbedBy: null,
    deflectConsumed: false,
    blockAbsorbed: 0,
    armorAbsorbed: 0,
    resistReduced: 0,
    abilityResistReduced: 0,
    timedResistReduced: 0,
    tempCatalystReduced: 0,
    catalystResistReduced: 0,
  };
}

/** Deflect → Block → Armor → Resist; mutates the supplied defense snapshot. */
function resolveDefenseDamage(defense: DefenseSnapshot, raw: number): IncomingDamageResolution {
  if (raw <= 0) {
    return emptyDefenseResolution();
  }
  if (defense.deflectCharges > 0) {
    defense.deflectCharges -= 1;
    return { ...emptyDefenseResolution(), absorbedBy: 'deflect', deflectConsumed: true };
  }

  let remaining = raw;
  let absorbedBy: IncomingDamageResolution['absorbedBy'] = null;
  let blockAbsorbed = 0;
  const totalBlock = defense.blockNext + defense.shoulderGuardBlock;
  if (totalBlock > 0) {
    blockAbsorbed = Math.min(remaining, totalBlock);
    remaining -= blockAbsorbed;
    defense.blockNext = 0;
    defense.shoulderGuardBlock = 0;
    absorbedBy = 'block';
  }

  let armorAbsorbed = 0;
  const totalArmor = defense.shieldWallArmor + defense.cornerBastionArmor + defense.armor;
  if (remaining > 0 && totalArmor > 0) {
    armorAbsorbed = Math.min(remaining, totalArmor);
    let armorToRemove = armorAbsorbed;
    const fromShieldWall = Math.min(defense.shieldWallArmor, armorToRemove);
    defense.shieldWallArmor -= fromShieldWall;
    armorToRemove -= fromShieldWall;
    const fromCornerBastion = Math.min(defense.cornerBastionArmor, armorToRemove);
    defense.cornerBastionArmor -= fromCornerBastion;
    armorToRemove -= fromCornerBastion;
    defense.armor -= armorToRemove;
    remaining -= armorAbsorbed;
    if (absorbedBy === null) {
      absorbedBy = 'armor';
    }
  }

  let abilityResistReduced = 0;
  let timedResistReduced = 0;
  let tempCatalystReduced = 0;
  if (remaining > 0) {
    abilityResistReduced = Math.min(remaining, defense.abilityResist);
    remaining -= abilityResistReduced;
  }
  if (remaining > 0) {
    timedResistReduced = Math.min(remaining, defense.timedResist);
    remaining -= timedResistReduced;
  }
  if (remaining > 0) {
    tempCatalystReduced = Math.min(remaining, defense.tempCatalystResist);
    remaining -= tempCatalystReduced;
  }

  let catalystResistReduced = 0;
  if (remaining > 0) {
    catalystResistReduced = Math.min(remaining, defense.catalystResist);
    remaining -= catalystResistReduced;
  }

  return {
    damage: remaining,
    absorbedBy,
    deflectConsumed: false,
    blockAbsorbed,
    armorAbsorbed,
    resistReduced:
      abilityResistReduced + timedResistReduced + tempCatalystReduced + catalystResistReduced,
    abilityResistReduced,
    timedResistReduced,
    tempCatalystReduced,
    catalystResistReduced,
  };
}

export function getIncomingDamage(
  state: GameState,
  die: PlayerDie,
  raw: number,
  options: { ignoreBattleFocus?: boolean } = {},
): number {
  return resolveDefenseDamage(captureDefense(state, die, options), raw).damage;
}

/** Final incoming damage plus the defensive layers consumed or reduced. */
export function absorbIncomingDamage(
  state: GameState,
  die: PlayerDie,
  raw: number,
): IncomingDamageResolution {
  const defense = captureDefense(state, die);
  const resolution = resolveDefenseDamage(defense, raw);
  applyDefenseToDie(die, defense);
  return resolution;
}

/** Player-initiated damage, including temporary buffs and catalysts. */
export function getDieAttackDamage(
  state: GameState,
  die: PlayerDie,
  enemy: Enemy,
  fromPos: Pos,
): number {
  let damage =
    getDieBasePower(state, die) +
    die.buffs.powerNext +
    getNextTurnPower(die) +
    getFormationPowerCharge(die);
  if (hasCatalyst(state, 'rampage') && die.level === 1) {
    damage += die.buffs.rampageStreak * TACTIC_TUNING.rampagePower;
  }
  if (die.buffs.backstabNext > 0 && !enemyIntentThreatensPos(enemy, fromPos)) {
    damage += die.buffs.backstabNext;
  }
  if (hasCatalyst(state, 'highGround') && fromPos.r < enemy.pos.r) {
    damage += TACTIC_TUNING.highGroundBonus;
  }
  if (
    hasCatalyst(state, 'giantSlayer') &&
    die.level <= TACTIC_TUNING.giantSlayerMaxDieLevel &&
    enemy.maxHp >= TACTIC_TUNING.giantSlayerMinEnemyMaxHp
  ) {
    damage += TACTIC_TUNING.giantSlayerPower;
  }
  if (isEndless(state)) {
    if (hasCatalyst(state, 'platedEdge')) {
      damage += Math.floor(getTotalArmor(die) / TACTIC_TUNING.platedEdgeArmorPerPower);
    }
    if (hasCatalyst(state, 'juggernaut')) {
      damage += Math.ceil(
        (die.buffs.blockNext + die.buffs.shoulderGuardBlock) /
          TACTIC_TUNING.juggernautBlockPerPower,
      );
    }
    if (hasCatalyst(state, 'brutality') && isEnemyStunned(enemy)) {
      damage += TACTIC_TUNING.brutalityPower;
    }
  }
  return damage;
}

/** True when the enemy kills the die in one exchange and survives the counterattack. */
export function canEnemyBeatDie(
  state: GameState,
  enemy: Pick<Enemy, 'attack' | 'hp'>,
  die: PlayerDie,
): boolean {
  return getIncomingDamage(state, die, enemy.attack) >= die.hp && getDieBasePower(state, die) < enemy.hp;
}

export function isEnemyStunned(enemy: Pick<Enemy, 'stunTurns'>): boolean {
  return (enemy.stunTurns ?? 0) > 0;
}

export function isEnemyDueThisTurn(enemy: Pick<Enemy, 'countdown' | 'stunTurns'>): boolean {
  return !isEnemyStunned(enemy) && enemy.countdown <= 1;
}

/** Whether the enemy's locked plan aims at this cell (move path, diagonal target, or firing lane). */
export function enemyIntentThreatensPos(
  enemy: Pick<Enemy, 'pos' | 'intent'>,
  pos: Pos,
): boolean {
  const plan = enemy.intent;
  if (!plan) {
    return false;
  }
  switch (plan.kind) {
    case 'move':
      return plan.path.some((cell) => isSamePos(cell, pos));
    case 'diagonal':
      return isSamePos(plan.target, pos);
    case 'trident':
      return getTridentCells(enemy.pos, plan.dir).some((cell) => isSamePos(cell, pos));
    case 'cross':
      return isAdjacent(enemy.pos, pos);
    case 'shoot':
    case 'launch':
    case 'flame': {
      const dc = Math.sign(plan.dir.c);
      const dr = Math.sign(plan.dir.r);
      const deltaC = pos.c - enemy.pos.c;
      const deltaR = pos.r - enemy.pos.r;
      if (dc !== 0 && dr === 0) {
        return deltaR === 0 && deltaC * dc > 0;
      }
      if (dr !== 0 && dc === 0) {
        return deltaC === 0 && deltaR * dr > 0;
      }
      return false;
    }
  }
}

function isDirectionallySafe(enemy: Enemy, die: PlayerDie): boolean {
  return !isEnemyDueThisTurn(enemy) || !enemyIntentThreatensPos(enemy, die.pos);
}

function enemyReturnDamage(
  state: GameState,
  enemy: Enemy,
  die: PlayerDie,
  ignoreBattleFocus = false,
): number {
  if (COMBAT_TUNING.safeWindow && isDirectionallySafe(enemy, die)) {
    return 0;
  }
  return getIncomingDamage(state, die, enemy.attack, { ignoreBattleFocus });
}

/** Pure single-hit defense simulation used when several counterattacks are previewed. */
function previewReturnDamage(defense: DefenseSnapshot, raw: number): number {
  return resolveDefenseDamage(defense, raw).damage;
}

function pierceDirection(from: Pos, to: Pos): Pos | null {
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if (dc !== 0 && dr !== 0) {
    return null;
  }
  const distance = Math.abs(dc) + Math.abs(dr);
  if (distance < 1 || distance > BALANCE.pierceLength) {
    return null;
  }
  return { c: Math.sign(dc), r: Math.sign(dr) };
}

function targetInCardinalRange(from: Pos, to: Pos, range: number): boolean {
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if (dc !== 0 && dr !== 0) {
    return false;
  }
  const distance = Math.abs(dc) + Math.abs(dr);
  return distance >= 1 && distance <= range;
}

/**
 * Pure preview of a player-initiated attack. Handles adjacent melee, unlocked
 * diagonal strikes, and unlocked piercing line attacks. Returns null if the
 * attack is not legal.
 */
export function previewPlayerAttack(state: GameState, from: Pos, to: Pos): AttackPreview | null {
  if (state.phase !== 'playing') {
    return null;
  }
  const die = findDieAt(state.dice, from);
  if (!die || isSamePos(from, to)) {
    return null;
  }
  const abilities = getDieAbilities(state, die);

  if (abilities.pierce) {
    const dir = pierceDirection(from, to);
    if (dir) {
      const enemies: Enemy[] = [];
      for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, dir, BALANCE.pierceLength)) {
        const enemy = findEnemyAt(state.enemies, cell);
        if (enemy) {
          enemies.push(enemy);
        }
      }
      if (enemies.length === 0) {
        return null;
      }
      const chosenEnemy = findEnemyAt(state.enemies, to);
      // Attacking consumes next-attack power buffs before the counterattack resolves,
      // so Battle Focus is inactive for return-damage previews.
      const defense = captureDefense(state, die, { ignoreBattleFocus: true });
      const targets = enemies.map((enemy): PierceTargetPreview => {
        const attackDamage = getDieAttackDamage(state, die, enemy, from);
        const enemyHpAfter = Math.max(0, enemy.hp - attackDamage);
        const returnRaw =
          COMBAT_TUNING.safeWindow && isDirectionallySafe(enemy, die) ? 0 : enemy.attack;
        return {
          enemyId: enemy.id,
          enemyPos: { ...enemy.pos },
          enemyAttack: enemy.attack,
          enemyHpBefore: enemy.hp,
          enemyHpAfter,
          attackDamage,
          returnDamage: previewReturnDamage(defense, returnRaw),
          enemyRemoved: enemyHpAfter <= 0,
        };
      });
      const totalReturnDamage = targets.reduce((total, target) => total + target.returnDamage, 0);
      const dieHpAfter = Math.max(0, die.hp - totalReturnDamage);
      const dieRemoved = dieHpAfter <= 0;
      const chosenTarget = chosenEnemy
        ? targets.find((target) => target.enemyId === chosenEnemy.id)
        : undefined;
      const dieAttack =
        chosenTarget?.attackDamage ?? targets[0]?.attackDamage ?? getDieBasePower(state, die);
      const chosenRemoved =
        chosenEnemy !== undefined &&
        targets.some((target) => target.enemyId === chosenEnemy.id && target.enemyRemoved);
      const dieAdvances = chosenRemoved && !dieRemoved;
      return {
        kind: 'pierce',
        dir,
        targets,
        totalReturnDamage,
        dieAttack,
        dieHpAfter,
        dieRemoved,
        dieAdvances,
        dieTo: dieAdvances ? { ...to } : null,
      };
    }
  }

  const diagonal = isDiagonalAdjacent(from, to);
  if (diagonal) {
    if (!abilities.diagonal) {
      return null;
    }
  } else if (!isAdjacent(from, to)) {
    return null;
  }
  const enemy = findEnemyAt(state.enemies, to);
  if (!enemy) {
    return null;
  }
  const dieAttack = getDieAttackDamage(state, die, enemy, from);
  const enemyHpAfter = Math.max(0, enemy.hp - dieAttack);
  const returnDamage = enemyReturnDamage(state, enemy, die, true);
  const dieHpAfter = Math.max(0, die.hp - returnDamage);
  const enemyRemoved = enemyHpAfter <= 0;
  return {
    kind: diagonal ? 'diagonal' : 'melee',
    enemyId: enemy.id,
    enemyPos: { ...enemy.pos },
    enemyAttack: enemy.attack,
    enemyHpBefore: enemy.hp,
    enemyHpAfter,
    dieAttack,
    returnDamage,
    dieHpAfter,
    safeWindow: COMBAT_TUNING.safeWindow && isDirectionallySafe(enemy, die),
    enemyRemoved,
    dieRemoved: dieHpAfter <= 0,
    dieAdvances: enemyRemoved && dieHpAfter > 0,
  };
}

/** Nearest legal enemy target along a swipe direction. */
export function findAttackTargetInDirection(
  state: GameState,
  from: Pos,
  direction: Pos,
): Pos | null {
  if (state.phase !== 'playing') {
    return null;
  }
  const die = findDieAt(state.dice, from);
  if (!die) {
    return null;
  }
  const dc = Math.sign(direction.c);
  const dr = Math.sign(direction.r);
  if (dc === 0 && dr === 0) {
    return null;
  }
  const abilities = getDieAbilities(state, die);
  if (dc !== 0 && dr !== 0) {
    if (!abilities.diagonal) {
      return null;
    }
    const target = { c: from.c + dc, r: from.r + dr };
    return findEnemyAt(state.enemies, target) ? target : null;
  }
  const limit = abilities.pierce ? BALANCE.pierceLength : 1;
  for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, { c: dc, r: dr }, limit)) {
    if (findEnemyAt(state.enemies, cell)) {
      return cell;
    }
  }
  return null;
}

/** Enemy cells a die at `from` can attack, including unlocked diagonal and pierce targets. */
export function getValidAttackTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing') {
    return [];
  }
  const die = findDieAt(state.dice, from);
  if (!die) {
    return [];
  }
  const abilities = getDieAbilities(state, die);
  return state.enemies
    .filter((enemy) => {
      if (isAdjacent(die.pos, enemy.pos)) {
        return true;
      }
      if (abilities.diagonal && isDiagonalAdjacent(die.pos, enemy.pos)) {
        return true;
      }
      return abilities.pierce && targetInCardinalRange(die.pos, enemy.pos, BALANCE.pierceLength);
    })
    .map((enemy) => ({ ...enemy.pos }));
}

export function getAttackTargetStatuses(state: GameState, from: Pos): AttackTargetStatus[] {
  const statuses: AttackTargetStatus[] = [];
  for (const pos of getValidAttackTargets(state, from)) {
    const preview = previewPlayerAttack(state, from, pos);
    if (!preview) {
      continue;
    }
    const safe =
      preview.kind === 'pierce'
        ? preview.targets.every((target) => target.returnDamage === 0)
        : preview.returnDamage === 0;
    const lethal =
      preview.kind === 'pierce'
        ? preview.targets.every((target) => target.enemyRemoved)
        : preview.enemyRemoved;
    statuses.push({ pos, safe, lethal, preview });
  }
  return statuses;
}

/**
 * First die or the Core along a straight cardinal ray. Enemies and hazards do
 * not block the ray; this is shared by gunner shots and projectile launches.
 */
export function findLineTarget(
  state: GameState,
  from: Pos,
  dir: Pos,
  maxSteps = Infinity,
): LineTarget | null {
  const dc = Math.sign(dir.c);
  const dr = Math.sign(dir.r);
  if ((dc === 0 && dr === 0) || (dc !== 0 && dr !== 0)) {
    return null;
  }
  for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, { c: dc, r: dr }, maxSteps)) {
    if (isSamePos(cell, state.core.pos)) {
      return { pos: cell, target: 'core' };
    }
    if (findDieAt(state.dice, cell)) {
      return { pos: cell, target: 'die' };
    }
  }
  return null;
}

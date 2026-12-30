import { BALANCE, COMBAT_TUNING } from './balance';
import {
  findDieAt,
  findEnemyAt,
  getAdjacent8Cells,
  getTridentCells,
  isAdjacent,
  isBombHazardAt,
  isDiagonalAdjacent,
  isInBounds,
  isSamePos,
  isTerrainBlocked,
  isWallAt,
  NEIGHBOR_ORDER,
  rayCellsUntilWall,
} from './grid';
import type { Enemy, GameState, PlayerDie, Pos } from './types';
import { hasSpecialAura, SPECIAL_TUNING } from './specials';
import {
  getDieAbilities,
  getDieBasePower,
  getFormationPowerCharge,
  getNextTurnPower,
  getPierceReach,
  getTempCatalystResist,
  getTimedResist,
  getCatalystAmount,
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
  kind: 'melee' | 'diagonal' | 'leapfrog';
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

export interface AreaAttackPreview {
  kind: 'trident' | 'spin';
  dir: Pos | null;
  cells: Pos[];
  targets: PierceTargetPreview[];
  totalReturnDamage: number;
  dieAttack: number;
  dieHpAfter: number;
  dieRemoved: boolean;
  dieAdvances: boolean;
  dieTo: Pos | null;
}

export type MultiAttackPreview = PierceAttackPreview | AreaAttackPreview;

export type AttackPreview = SingleAttackPreview | MultiAttackPreview;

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
  shieldWallArmor: number;
  shoulderGuardArmor: number;
  armor: number;
  abilityResist: number;
  timedResist: number;
  tempCatalystResist: number;
  catalystResist: number;
}

export interface DieDefenseSummary {
  /** Total depleting Armor pool (personal + formation). */
  armor: number;
  armorFromBuffs: number;
  armorFromFormation: number;
  deflect: number;
  /** Total flat reduction applied to each hit. */
  resist: number;
  abilityResist: number;
  wardenResist: number;
  timedResist: number;
  tempCatalystResist: number;
  catalystResist: number;
}

export interface DiePowerSummary {
  /** Always-on attack power (level in Classic/Legacy, catalyst-adjusted base in Endless). */
  base: number;
  powerNext: number;
  formationPower: number;
  nextTurn: number;
  rampage: number;
  /** Potential Backstab damage; applies whenever the attack comes from outside the target's path. */
  backstab: number;
  clericAura: number;
  /** Sum of all non-base attack bonuses included in effective power. */
  bonus: number;
  effective: number;
}

export interface DieCombatSummary {
  power: DiePowerSummary;
  defense: DieDefenseSummary;
}

export interface IncomingDamageResolution {
  damage: number;
  absorbedBy: 'deflect' | 'armor' | null;
  deflectConsumed: boolean;
  armorAbsorbed: number;
  resistReduced: number;
  abilityResistReduced: number;
  timedResistReduced: number;
  tempCatalystReduced: number;
  catalystResistReduced: number;
}

export function getDieDefenseSummary(
  state: GameState,
  die: PlayerDie,
  options: { ignoreBattleFocus?: boolean } = {},
): DieDefenseSummary {
  const battleFocus =
    !options.ignoreBattleFocus &&
    isEndless(state) &&
    hasCatalyst(state, 'battleFocus') &&
    hasNextAttackPower(die)
      ? TACTIC_TUNING.battleFocusResist
      : 0;
  const armorFromFormation = die.buffs.shieldWallArmor + die.buffs.shoulderGuardArmor;
  const abilityResist = getDieAbilities(state, die).resist;
  const wardenResist = hasSpecialAura(state, 'warden', die.pos) ? SPECIAL_TUNING.wardenResist : 0;
  const timedResist = getTimedResist(die);
  const tempCatalystResist = getTempCatalystResist(state);
  return {
    armor: die.buffs.armor + armorFromFormation,
    armorFromBuffs: die.buffs.armor,
    armorFromFormation,
    deflect: die.buffs.deflectCharges,
    resist: abilityResist + wardenResist + timedResist + tempCatalystResist + battleFocus,
    abilityResist,
    wardenResist,
    timedResist,
    tempCatalystResist,
    catalystResist: battleFocus,
  };
}

export function getDiePowerSummary(state: GameState, die: PlayerDie): DiePowerSummary {
  if (die.special !== undefined) {
    return {
      base: 0,
      powerNext: 0,
      formationPower: 0,
      nextTurn: 0,
      rampage: 0,
      backstab: 0,
      clericAura: 0,
      bonus: 0,
      effective: 0,
    };
  }
  const base = getDieBasePower(state, die);
  const powerNext = die.buffs.powerNext;
  const formationPower = getFormationPowerCharge(die);
  const nextTurn = getNextTurnPower(die);
  const rampage =
    hasCatalyst(state, 'rampage') && die.level === 1
      ? die.buffs.rampageStreak * TACTIC_TUNING.rampagePower
      : 0;
  const backstab = die.buffs.backstabNext;
  const clericAura = hasSpecialAura(state, 'cleric', die.pos) ? SPECIAL_TUNING.clericPower : 0;
  const bonus = powerNext + formationPower + nextTurn + rampage + backstab + clericAura;
  return {
    base,
    powerNext,
    formationPower,
    nextTurn,
    rampage,
    backstab,
    clericAura,
    bonus,
    effective: base + bonus,
  };
}

export function getDieCombatSummary(state: GameState, die: PlayerDie): DieCombatSummary {
  return {
    power: getDiePowerSummary(state, die),
    defense: getDieDefenseSummary(state, die),
  };
}

function captureDefense(
  state: GameState,
  die: PlayerDie,
  options: { ignoreBattleFocus?: boolean } = {},
): DefenseSnapshot {
  const summary = getDieDefenseSummary(state, die, options);
  return {
    deflectCharges: summary.deflect,
    shieldWallArmor: die.buffs.shieldWallArmor,
    shoulderGuardArmor: die.buffs.shoulderGuardArmor,
    armor: die.buffs.armor,
    abilityResist: summary.abilityResist + summary.wardenResist,
    timedResist: summary.timedResist,
    tempCatalystResist: summary.tempCatalystResist,
    catalystResist: summary.catalystResist,
  };
}

function applyDefenseToDie(die: PlayerDie, defense: DefenseSnapshot): void {
  die.buffs.deflectCharges = defense.deflectCharges;
  die.buffs.shieldWallArmor = defense.shieldWallArmor;
  die.buffs.shoulderGuardArmor = defense.shoulderGuardArmor;
  die.buffs.armor = defense.armor;
}

function emptyDefenseResolution(): IncomingDamageResolution {
  return {
    damage: 0,
    absorbedBy: null,
    deflectConsumed: false,
    armorAbsorbed: 0,
    resistReduced: 0,
    abilityResistReduced: 0,
    timedResistReduced: 0,
    tempCatalystReduced: 0,
    catalystResistReduced: 0,
  };
}

/** Deflect → Armor → Resist; mutates the supplied defense snapshot. */
function resolveDefenseDamage(
  defense: DefenseSnapshot,
  raw: number,
  options: { bypassArmor?: boolean; bypassResist?: boolean } = {},
): IncomingDamageResolution {
  if (raw <= 0) {
    return emptyDefenseResolution();
  }
  if (defense.deflectCharges > 0) {
    defense.deflectCharges -= 1;
    return { ...emptyDefenseResolution(), absorbedBy: 'deflect', deflectConsumed: true };
  }

  let remaining = raw;
  let absorbedBy: IncomingDamageResolution['absorbedBy'] = null;
  let armorAbsorbed = 0;
  const totalArmor =
    defense.shieldWallArmor + defense.shoulderGuardArmor + defense.armor;
  if (!options.bypassArmor && remaining > 0 && totalArmor > 0) {
    armorAbsorbed = Math.min(remaining, totalArmor);
    let armorToRemove = armorAbsorbed;
    const fromShieldWall = Math.min(defense.shieldWallArmor, armorToRemove);
    defense.shieldWallArmor -= fromShieldWall;
    armorToRemove -= fromShieldWall;
    const fromShoulderGuard = Math.min(defense.shoulderGuardArmor, armorToRemove);
    defense.shoulderGuardArmor -= fromShoulderGuard;
    armorToRemove -= fromShoulderGuard;
    defense.armor -= armorToRemove;
    remaining -= armorAbsorbed;
    if (absorbedBy === null) {
      absorbedBy = 'armor';
    }
  }

  let abilityResistReduced = 0;
  let timedResistReduced = 0;
  let tempCatalystReduced = 0;
  if (remaining > 0 && !options.bypassResist) {
    abilityResistReduced = Math.min(remaining, defense.abilityResist);
    remaining -= abilityResistReduced;
  }
  if (remaining > 0 && !options.bypassResist) {
    timedResistReduced = Math.min(remaining, defense.timedResist);
    remaining -= timedResistReduced;
  }
  if (remaining > 0 && !options.bypassResist) {
    tempCatalystReduced = Math.min(remaining, defense.tempCatalystResist);
    remaining -= tempCatalystReduced;
  }

  let catalystResistReduced = 0;
  if (remaining > 0 && !options.bypassResist) {
    catalystResistReduced = Math.min(remaining, defense.catalystResist);
    remaining -= catalystResistReduced;
  }

  return {
    damage: remaining,
    absorbedBy,
    deflectConsumed: false,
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
  options: { bypassArmor?: boolean; bypassResist?: boolean } = {},
): IncomingDamageResolution {
  const defense = captureDefense(state, die);
  const resolution = resolveDefenseDamage(defense, raw, options);
  applyDefenseToDie(die, defense);
  return resolution;
}

/** Fire/poison hazards bypass Armor and Resist; Deflect still negates the hit. */
export function absorbHazardDamage(
  state: GameState,
  die: PlayerDie,
  raw: number,
): IncomingDamageResolution {
  return absorbIncomingDamage(state, die, raw, { bypassArmor: true, bypassResist: true });
}

/** Player-initiated damage, including temporary buffs and catalysts. */
export function getDieAttackDamage(
  state: GameState,
  die: PlayerDie,
  enemy: Enemy,
  fromPos: Pos,
): number {
  if (die.special !== undefined) {
    return 0;
  }
  const power = getDiePowerSummary(state, die);
  let damage = power.effective;
  if (power.backstab > 0 && enemyIntentThreatensPos(enemy, fromPos)) {
    damage -= power.backstab;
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
  if (isEndless(state) && hasCatalyst(state, 'brutality') && isEnemyStunned(enemy)) {
    damage += TACTIC_TUNING.brutalityPower;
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

/** Whether defenders retaliate in this state. Puzzle keeps legacy rules for its deferred pass. */
export function counterattacksFor(state: GameState): boolean {
  return state.mode === 'puzzle' || COMBAT_TUNING.counterattack;
}

function enemyReturnDamage(
  state: GameState,
  enemy: Enemy,
  die: PlayerDie,
  ignoreBattleFocus = false,
): number {
  if (!counterattacksFor(state)) {
    return 0;
  }
  if (COMBAT_TUNING.safeWindow && isDirectionallySafe(enemy, die)) {
    return 0;
  }
  return getIncomingDamage(state, die, enemy.attack, { ignoreBattleFocus });
}

/** Pure single-hit defense simulation used when several counterattacks are previewed. */
function previewReturnDamage(defense: DefenseSnapshot, raw: number): number {
  return resolveDefenseDamage(defense, raw).damage;
}

function pierceDirection(from: Pos, to: Pos, range: number = BALANCE.pierceLength): Pos | null {
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if (dc !== 0 && dr !== 0) {
    return null;
  }
  const distance = Math.abs(dc) + Math.abs(dr);
  if (distance < 1 || distance > range) {
    return null;
  }
  return { c: Math.sign(dc), r: Math.sign(dr) };
}

function buildMultiTargetPreview(
  state: GameState,
  die: PlayerDie,
  from: Pos,
  enemies: readonly Enemy[],
  defense: DefenseSnapshot,
): Pick<
  PierceAttackPreview,
  'targets' | 'totalReturnDamage' | 'dieAttack' | 'dieHpAfter' | 'dieRemoved'
> {
  const targets = enemies.map((enemy): PierceTargetPreview => {
    const attackDamage = getDieAttackDamage(state, die, enemy, from);
    const enemyHpAfter = Math.max(0, enemy.hp - attackDamage);
    const returnRaw =
      !counterattacksFor(state) ||
      (COMBAT_TUNING.safeWindow && isDirectionallySafe(enemy, die))
        ? 0
        : enemy.attack;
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
  return {
    targets,
    totalReturnDamage,
    dieAttack: targets[0]?.attackDamage ?? getDieBasePower(state, die),
    dieHpAfter,
    dieRemoved: dieHpAfter <= 0,
  };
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

/** Whether `to` is an enemy reachable by leaping over an adjacent friendly die or the Core. */
export function isLeapfrogAttackTarget(state: GameState, die: PlayerDie, to: Pos): boolean {
  if (!isEndless(state) || !hasCatalyst(state, 'leapfrogAttack')) {
    return false;
  }
  if (!getDieAbilities(state, die).jump) {
    return false;
  }
  const from = die.pos;
  const dc = to.c - from.c;
  const dr = to.r - from.r;
  if ((dc !== 0 && dr !== 0) || Math.abs(dc) + Math.abs(dr) !== 2) {
    return false;
  }
  if (!isInBounds(state.grid, to)) {
    return false;
  }
  const mid = { c: from.c + Math.sign(dc), r: from.r + Math.sign(dr) };
  if (isTerrainBlocked(state.terrain, mid) || isBombHazardAt(state, mid)) {
    return false;
  }
  const hoppable = findDieAt(state.dice, mid) !== undefined || isSamePos(mid, state.core.pos);
  return hoppable && findEnemyAt(state.enemies, to) !== undefined;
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
  if (!die || die.special !== undefined || isSamePos(from, to)) {
    return null;
  }
  const abilities = getDieAbilities(state, die);
  const defense = captureDefense(state, die, { ignoreBattleFocus: true });

  if (die.buffs.spinSlashCharges > 0) {
    const spinCells = getAdjacent8Cells(state.grid, from);
    if (spinCells.some((cell) => isSamePos(cell, to))) {
      const spinEnemies = spinCells
        .map((cell) => findEnemyAt(state.enemies, cell))
        .filter((enemy): enemy is Enemy => enemy !== undefined);
      if (spinEnemies.length > 0) {
        const multi = buildMultiTargetPreview(state, die, from, spinEnemies, defense);
        return {
          kind: 'spin',
          dir: null,
          cells: spinCells,
          ...multi,
          dieAdvances: false,
          dieTo: null,
        };
      }
    }
  }

  if (die.buffs.tridentCharges > 0) {
    let best: { dir: Pos; cells: Pos[]; enemies: Enemy[] } | null = null;
    for (const dir of NEIGHBOR_ORDER) {
      const cells = getTridentCells(from, dir).filter(
        (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
      );
      if (!cells.some((cell) => isSamePos(cell, to))) {
        continue;
      }
      const enemies = cells
        .map((cell) => findEnemyAt(state.enemies, cell))
        .filter((enemy): enemy is Enemy => enemy !== undefined);
      if (enemies.length === 0) {
        continue;
      }
      if (!best || enemies.length > best.enemies.length) {
        best = { dir, cells, enemies };
      }
    }
    if (best) {
      const multi = buildMultiTargetPreview(state, die, from, best.enemies, defense);
      return {
        kind: 'trident',
        dir: best.dir,
        cells: best.cells,
        ...multi,
        dieAdvances: false,
        dieTo: null,
      };
    }
  }

  if (isLeapfrogAttackTarget(state, die, to)) {
    const enemy = findEnemyAt(state.enemies, to);
    if (enemy) {
      const bonus = getCatalystAmount(
        state,
        'leapfrogAttack',
        TACTIC_TUNING.leapfrogAttackPower,
      );
      const dieAttack = getDieAttackDamage(state, die, enemy, from) + bonus;
      const enemyHpAfter = Math.max(0, enemy.hp - dieAttack);
      const returnDamage = enemyReturnDamage(state, enemy, die, true);
      const dieHpAfter = Math.max(0, die.hp - returnDamage);
      const enemyRemoved = enemyHpAfter <= 0;
      return {
        kind: 'leapfrog',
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
  }

  if (abilities.pierce) {
    const range = getPierceReach(state, die);
    const dir = pierceDirection(from, to, range);
    if (dir) {
      const enemies: Enemy[] = [];
      for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, dir, range)) {
        const enemy = findEnemyAt(state.enemies, cell);
        if (enemy) {
          enemies.push(enemy);
        }
      }
      if (enemies.length === 0) {
        return null;
      }
      const chosenEnemy = findEnemyAt(state.enemies, to);
      const multi = buildMultiTargetPreview(state, die, from, enemies, defense);
      const chosenTarget = chosenEnemy
        ? multi.targets.find((target) => target.enemyId === chosenEnemy.id)
        : undefined;
      const dieAttack = chosenTarget?.attackDamage ?? multi.dieAttack;
      const chosenRemoved =
        chosenEnemy !== undefined &&
        multi.targets.some((target) => target.enemyId === chosenEnemy.id && target.enemyRemoved);
      const dieAdvances = chosenRemoved && !multi.dieRemoved;
      return {
        kind: 'pierce',
        dir,
        ...multi,
        dieAttack,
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

/** Whether a preview resolves against several targets at once. */
export function isMultiAttackPreview(preview: AttackPreview): preview is MultiAttackPreview {
  return preview.kind === 'pierce' || preview.kind === 'trident' || preview.kind === 'spin';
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
  const hasArea = die.buffs.spinSlashCharges > 0 || die.buffs.tridentCharges > 0;
  if (dc !== 0 && dr !== 0) {
    if (!abilities.diagonal && !hasArea) {
      return null;
    }
    const target = { c: from.c + dc, r: from.r + dr };
    return findEnemyAt(state.enemies, target) ? target : null;
  }
  const limit = abilities.pierce ? getPierceReach(state, die) : 1;
  for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, { c: dc, r: dr }, limit)) {
    if (findEnemyAt(state.enemies, cell)) {
      return cell;
    }
  }
  const leapfrogLanding = { c: from.c + dc * 2, r: from.r + dr * 2 };
  if (isLeapfrogAttackTarget(state, die, leapfrogLanding)) {
    return leapfrogLanding;
  }
  return null;
}

/** Enemy cells a die at `from` can attack, including unlocked diagonal and pierce targets. */
export function getValidAttackTargets(state: GameState, from: Pos): Pos[] {
  if (state.phase !== 'playing') {
    return [];
  }
  const die = findDieAt(state.dice, from);
  if (!die || die.special !== undefined) {
    return [];
  }
  const abilities = getDieAbilities(state, die);
  const hasArea = die.buffs.spinSlashCharges > 0 || die.buffs.tridentCharges > 0;
  const pierceRange = getPierceReach(state, die);
  return state.enemies
    .filter((enemy) => {
      if (isAdjacent(die.pos, enemy.pos)) {
        return true;
      }
      if ((abilities.diagonal || hasArea) && isDiagonalAdjacent(die.pos, enemy.pos)) {
        return true;
      }
      if (abilities.pierce && targetInCardinalRange(die.pos, enemy.pos, pierceRange)) {
        return true;
      }
      return isLeapfrogAttackTarget(state, die, enemy.pos);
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
    const safe = isMultiAttackPreview(preview)
      ? preview.targets.every((target) => target.returnDamage === 0)
      : preview.returnDamage === 0;
    const lethal = isMultiAttackPreview(preview)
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

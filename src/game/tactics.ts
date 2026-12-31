import { BALANCE, COMBAT_TUNING } from './balance';
import { dropCarePackage } from './carePackageBoard';
import {
  findDieAt,
  findEnemyAt,
  getDeployCells,
  isSamePos,
  isTerrainBlocked,
} from './grid';
import { isClassicMode, isEndlessMode } from './modes';
import { createLocalRng, nextRandom, rollDie } from './rng';
import {
  getClassicDieAbilities,
  getLegacyDieAbilities,
  type DieAbilities,
} from './upgrades';
import {
  applySpecialCommand,
  findSpecialTarget,
  SPECIAL_BY_COMMAND,
  SPECIAL_TUNING,
} from './specials';
import type {
  GameEvent,
  GameState,
  PlayerDie,
  Pos,
  TacticTriggerEffect,
  TacticTriggerEffectKind,
  TacticTriggerTarget,
} from './types';
import {
  coreTriggerTarget,
  dieTriggerTarget,
  positionTriggerTarget,
  pushTacticTrigger,
  rackTriggerTarget,
} from './triggers';
import {
  createHealingBatch,
  hasHealingEffect,
  healCore,
  healDie,
  recordConvertedHeal,
  recordPromotionHeal,
  type HealingEventBatch,
} from './healing';

export interface NextTurnPower {
  amount: number;
  expiresOnTurn: number;
}

export interface TimedResist {
  amount: number;
  expiresOnTurn: number;
}

export interface DieBuffs {
  /** Power added to the next player-initiated attack whenever it happens. */
  powerNext: number;
  /** Power valid only on the immediately following player turn. */
  powerNextTurn: NextTurnPower[];
  /** Consecutive player-initiated attacks by this level 1 die (Rampage). */
  rampageStreak: number;
  /** Power added to the next attack only if it comes from outside the target's locked path. */
  backstabNext: number;
  /** Depleting pool that absorbs damage one-for-one and carries the remainder forward. */
  armor: number;
  /** Number of upcoming damaging hits that are fully negated. */
  deflectCharges: number;
  /** Number of direct enemy attacks that trigger this die's Parry thorns damage. */
  parryCharges: number;
  /** Temporary per-hit damage reduction that expires on the player-action clock. */
  timedResist: TimedResist[];
  /** Next attack stuns every enemy hit for this many turns. */
  stunNext: number;
  /** Next attack heals the attacker for this much if damage is dealt. */
  leechNext: number;
  strideCharges: number;
  diagonalCharges: number;
  pierceCharges: number;
  /** One-use charges that make the next attack hit the three-cell Trident shape. */
  tridentCharges: number;
  /** One-use charges that make the next attack hit all 8 adjacent enemies. */
  spinSlashCharges: number;
  /** One-use charges allowing the next merge to combine any two levels. */
  wildMergeCharges: number;
  /** Refreshed per-turn formation charges; stripped as soon as their shape breaks. */
  shieldWallArmor: number;
  battleSquarePower: number;
  cornerMightPower: number;
  /** Cumulative Corner Bastion Armor granted to this die; drives the bonus cap. */
  cornerBastionGranted: number;
  /** Centerpiece contributions currently included in powerNext / armor. */
  centerPowerStacks: number;
  centerArmorStacks: number;
  /** Shoulder to Shoulder armor layer, refreshed at the start of each enemy phase while adjacent. */
  shoulderGuardArmor: number;
}

export function emptyDieBuffs(): DieBuffs {
  return {
    powerNext: 0,
    powerNextTurn: [],
    rampageStreak: 0,
    backstabNext: 0,
    armor: 0,
    deflectCharges: 0,
    parryCharges: 0,
    timedResist: [],
    stunNext: 0,
    leechNext: 0,
    strideCharges: 0,
    diagonalCharges: 0,
    pierceCharges: 0,
    tridentCharges: 0,
    spinSlashCharges: 0,
    wildMergeCharges: 0,
    shieldWallArmor: 0,
    battleSquarePower: 0,
    cornerMightPower: 0,
    cornerBastionGranted: 0,
    centerPowerStacks: 0,
    centerArmorStacks: 0,
    shoulderGuardArmor: 0,
  };
}

export type TacticCategory = 'catalyst' | 'command' | 'field' | 'tempCatalyst';

export type TacticRarity = 'common' | 'rare' | 'epic';

export type CatalystId =
  | 'leapfrogMomentum'
  | 'leapfrogShockwave'
  | 'leapfrogVitality'
  | 'leapfrogStep'
  | 'leapfrogRelay'
  | 'highGround'
  | 'highGuard'
  | 'formationDoctrine'
  | 'leapfrogMastery'
  | 'mergeMastery'
  | 'reaperDoctrine'
  | 'inspiringOrders'
  | 'reinforcements'
  | 'sixShooter'
  | 'loneWolves'
  | 'packTactics'
  | 'scatteredSteps'
  | 'executionersChain'
  | 'bloodiedFury'
  | 'mergePulse'
  | 'mergeBlast'
  | 'rampage'
  | 'counterweight'
  | 'soulHarvest'
  | 'deathThroes'
  | 'vengeance'
  | 'placementGuard'
  | 'opportunist'
  | 'keenEdge'
  | 'corePlating'
  | 'heavyPips'
  | 'reinforcedPips'
  | 'titanPips'
  | 'lastStand'
  | 'woundedPips'
  | 'waveRunner'
  | 'recoveryStride'
  | 'headStart'
  | 'killChain'
  | 'coreSurge'
  | 'coreStride'
  | 'cornerStride'
  | 'cornerCut'
  | 'sidestepGuard'
  | 'mergeDeflect'
  | 'cornerPocket'
  | 'killersStride'
  | 'intimidatingKill'
  | 'coreSentinel'
  | 'brawler'
  | 'toeToToe'
  | 'pressForward'
  | 'intoTheBreach'
  | 'combatExperience'
  | 'waveMending'
  | 'supplyDrop'
  | 'leapfrogLine'
  | 'mergeLine'
  | 'deathBlast'
  | 'formation'
  | 'strideBy'
  | 'salvage'
  | 'giantSlayer'
  | 'coreRetribution'
  | 'patientEdge'
  | 'skyDive'
  | 'siegeTower'
  | 'shieldWall'
  | 'battleSquare'
  | 'encircle'
  | 'cornerBastion'
  | 'cornerMight'
  | 'emberTrail'
  | 'giantLeap'
  | 'airMail'
  | 'leapfrogRhythm'
  | 'coreBoost'
  | 'concussiveMerge'
  | 'tempering'
  | 'linkedPips'
  | 'toppling'
  | 'shoulderGuard'
  | 'centerpiece'
  | 'concussiveShock'
  | 'rollCall'
  | 'coreCannon'
  | 'freshRoll'
  | 'drillSergeant'
  | 'leapfrogGambit'
  | 'leapfrogAttack'
  | 'mendingEdge'
  | 'cauterizingPulse'
  | 'renewal'
  | 'overflow'
  | 'secondWind'
  | 'sanguinePact'
  | 'extendedPierce'
  | 'slipstream'
  | 'brutality'
  | 'battleFocus'
  | 'shatterplate'
  | 'thornplate'
  | 'doubleTrouble'
  | 'warDrums'
  | 'razorPlate'
  | 'barbedShell'
  | 'spikedPlating'
  | 'brambleBurst';

export type CommandId =
  | 'battleCry'
  | 'bulwark'
  | 'aegis'
  | 'fieldMending'
  | 'staggeringBlow'
  | 'leechingStrike'
  | 'backstab'
  | 'freshEdge'
  | 'sharpenedPips'
  | 'rally'
  | 'fieldPromotion'
  | 'windStep'
  | 'longReach'
  | 'piercingTips'
  | 'holdTheLine'
  | 'lastPush'
  | 'cleanSlate'
  | 'dirtySlate'
  | 'airDrop'
  | 'wildMerge'
  | 'corneredFury'
  | 'phalanx'
  | 'barbedParry'
  | 'platedEdge'
  | 'tridentStrike'
  | 'spinSlash'
  | 'outpost'
  | 'cleric'
  | 'warden'
  | 'mender'
  | 'forgemaster'
  | 'martyr'
  | 'beacon'
  | 'timekeeper';

export type FieldId =
  | 'rackSurge'
  | 'loadedDice'
  | 'coreDeflect'
  | 'fieldRepair'
  | 'tacticalReserve'
  | 'rackTune'
  | 'fieldExpansion';

export type TempCatalystId = 'warpath' | 'ironhide' | 'sanguineRite';

export type OneTimeTacticId = CommandId | FieldId;

export type TacticId = CatalystId | CommandId | FieldId | TempCatalystId;

export interface TacticDef {
  id: TacticId;
  name: string;
  icon: string;
  category: TacticCategory;
  rarity: TacticRarity;
  description: string;
}

export const COMMAND_POWER_BY_RARITY: Record<TacticRarity, number> = {
  common: 2,
  rare: 5,
  epic: 5,
};

export const TACTIC_TUNING = {
  offerCount: 3,
  diagonalMinLevel: 2,
  pierceMinLevel: 3,
  tempStrideDistance: 3,
  positionalStrideDistance: 5,
  battleCryPower: COMMAND_POWER_BY_RARITY.common,
  bulwarkArmor: 3,
  aegisDeflect: 1,
  leapfrogMomentumPower: 2,
  leapfrogShockwavePower: 2,
  leapfrogVitalityHeal: 3,
  leapfrogStrideCharges: 1,
  leapfrogAttackPower: 1,
  waveRunnerStrideCharges: 1,
  recoveryStrideCharges: 1,
  headStartStunTurns: 1,
  killChainStunTurns: 1,
  coreSurgeStunTurns: 2,
  heavyPipsMinLevel: 3,
  heavyPipsPower: 1,
  reinforcedPipsMinLevel: 4,
  reinforcedPipsPower: 1,
  titanPipsMinLevel: 5,
  titanPipsPower: 1,
  lastStandMaxHp: 1,
  lastStandPower: 2,
  woundedPipsMissingHpStep: 2,
  woundedPipsPowerPerStep: 1,
  highGroundBonus: 3,
  highGuardArmor: 1,
  familyMasteryMultiplier: 2,
  smallSquadMaxDice: 3,
  largeSquadMinDice: 6,
  inspiringOrdersBonus: 1,
  reinforcementsLevel: 1,
  sixShooterMinLevel: 6,
  sixShooterDamage: 2,
  sixShooterRange: 4,
  loneWolvesPower: 1,
  packTacticsPower: 1,
  corneredFuryPower: 1,
  corneredFuryDeflect: 1,
  phalanxArmor: 1,
  executionersChainPower: 2,
  bloodiedFuryPower: 2,
  mergePulsePower: 3,
  mergeBlastDamage: 3,
  rampagePower: 1,
  counterweightPower: 2,
  soulHarvestPower: 2,
  deathThroesPower: 2,
  vengeancePower: 2,
  placementGuardArmor: 1,
  opportunistPower: 2,
  keenEdgePower: 2,
  backstabPower: COMMAND_POWER_BY_RARITY.common,
  freshEdgePower: COMMAND_POWER_BY_RARITY.common,
  sharpenedPipsPower: COMMAND_POWER_BY_RARITY.common,
  sharpenedPipsMinLevel: 3,
  rallyPower: COMMAND_POWER_BY_RARITY.common,
  rallyMaxLevel: 2,
  fieldPromotionMaxLevel: 3,
  staggeringBlowStunTurns: BALANCE.enemyStunTurns,
  leechingStrikeHeal: 4,
  corePlatingHeal: 3,
  corePlatingMaxHp: 1,
  fieldRepairHeal: 4,
  fieldExpansionIncrease: 1,
  coreDeflect: 1,
  sidestepGuardArmor: 1,
  mergeDeflectCharges: 1,
  cornerPocketPower: 1,
  killersStrideCharges: 1,
  intimidatingKillStunTurns: BALANCE.enemyStunTurns,
  coreSentinelArmor: 1,
  brawlerPower: 2,
  toeToToeArmor: 1,
  pressForwardStrideCharges: 1,
  intoTheBreachStunTurns: 1,
  holdTheLineArmor: 2,
  holdTheLineDeflect: 1,
  lastPushMaxHp: 1,
  lastPushPower: COMMAND_POWER_BY_RARITY.rare,
  lastPushArmor: 1,
  tacticalReserveStunTurns: 1,
  rackTuneValue: 3,
  loadedDiceValue: 4,
  cleanSlateRackValue: 4,
  dirtySlatePowerPerCleared: 1,
  carePackageOfferCount: 3,
  waveMendingHeal: 2,
  leapfrogLineDamage: 2,
  mergeLineDamage: 2,
  deathBlastMaxHp: 3,
  deathBlastDamage: 2,
  formationPower: 2,
  strideByDamage: 3,
  salvageRackSteps: 3,
  giantSlayerPower: 2,
  giantSlayerMaxDieLevel: 2,
  giantSlayerMinEnemyMaxHp: 3,
  coreRetributionDamage: 2,
  patientEdgePower: 2,
  skyDiveStrideCharges: 1,
  siegeTowerDamage: 2,
  shieldWallArmor: 2,
  battleSquarePower: 3,
  encircleDamage: 4,
  cornerBastionArmor: 3,
  cornerBastionArmorCap: 10,
  cornerMightPower: 4,
  combatExperienceTargetLevel: 1,
  wildMergeCharges: 1,
  expansionOfferChance: 0.15,
  warpathPower: 2,
  ironhideResist: 1,
  sanguineRiteHeal: 2,
  emberTrailMinLevel: 2,
  leapfrogRhythmInterval: 3,
  leapfrogRhythmStrideCharges: 1,
  coreBoostLevels: 1,
  concussiveMergeStunTurns: 1,
  temperingInterval: 3,
  temperingArmor: 2,
  linkedPipsMinLevel: 3,
  linkedPipsDamage: 1,
  topplingDivisor: 2,
  topplingMinDamage: 1,
  shoulderGuardArmor: 1,
  centerpiecePower: 1,
  centerpieceArmor: 1,
  concussiveShockDamage: 1,
  rollCallLevel: 1,
  coreCannonDamage: 2,
  freshRollPower: 1,
  leapfrogGambitMinLevel: 1,
  leapfrogGambitMaxLevel: 6,
  mendingEdgePower: 1,
  cauterizingPulseDamage: 2,
  renewalInterval: 3,
  renewalStunTurns: 1,
  overflowArmor: 1,
  secondWindPower: 2,
  sanguinePactPowerCap: 2,
  platedEdgeArmorPerPower: 2,
  extendedPierceBonus: 1,
  tridentStrikeCharges: 1,
  spinSlashCharges: 1,
  armorCapPerLevel: 2,
  slipstreamPower: 2,
  brutalityPower: 2,
  battleFocusResist: 1,
  shatterplatePower: 3,
  thornplateDamage: 1,
  warDrumsPower: 2,
  warDrumsRadius: 2,
  razorPlateDamage: 1,
  barbedShellDamage: 1,
  spikedPlatingDamage: 2,
  brambleBurstDamage: 1,
  barbedParryCharges: 2,
  barbedParryDamage: 1,
} as const;

export const TACTIC_CATEGORY_LABELS: Record<TacticCategory, string> = {
  catalyst: 'Catalyst',
  command: 'Command',
  field: 'Field',
  tempCatalyst: 'Temporary Catalyst',
};

export const TACTIC_RARITY_LABELS: Record<TacticRarity, string> = {
  common: 'Common',
  rare: 'Rare',
  epic: 'Epic',
};

export const TACTIC_RARITY_WEIGHTS: Record<TacticRarity, number> = {
  common: 60,
  rare: 30,
  epic: 10,
};

const TACTIC_OFFER_WEIGHT_MULTIPLIER: Partial<Record<TacticId, number>> = {
  fieldExpansion: 3,
};

export function getTacticOfferWeight(def: TacticDef): number {
  return (
    TACTIC_RARITY_WEIGHTS[def.rarity] * (TACTIC_OFFER_WEIGHT_MULTIPLIER[def.id] ?? 1)
  );
}

const TACTIC_SEEDS: readonly Omit<TacticDef, 'rarity'>[] = [
  {
    id: 'leapfrogMomentum',
    name: 'Leapfrog Momentum',
    icon: '⤴',
    category: 'catalyst',
    description: `On Leapfrog: jumper gains +${TACTIC_TUNING.leapfrogMomentumPower} next-attack power.`,
  },
  {
    id: 'leapfrogShockwave',
    name: 'Leapfrog Shockwave',
    icon: '⚡',
    category: 'catalyst',
    description: `On Leapfrog over a friendly die: each hopped die gains +${TACTIC_TUNING.leapfrogShockwavePower} next-attack power.`,
  },
  {
    id: 'leapfrogVitality',
    name: 'Leapfrog Vitality',
    icon: '💚',
    category: 'catalyst',
    description: `On Leapfrog: jumper and hopped dice heal ${TACTIC_TUNING.leapfrogVitalityHeal} HP (Core Leapfrog: jumper only).`,
  },
  {
    id: 'highGround',
    name: 'High Ground',
    icon: '⛰️',
    category: 'catalyst',
    description: `On attack from above: +${TACTIC_TUNING.highGroundBonus} damage per target.`,
  },
  {
    id: 'highGuard',
    name: 'High Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `On attack from above: gain Armor ${TACTIC_TUNING.highGuardArmor}.`,
  },
  {
    id: 'formationDoctrine',
    name: 'Formation Doctrine',
    icon: '🏛️',
    category: 'catalyst',
    description: `Formation catalysts are twice as effective.`,
  },
  {
    id: 'leapfrogMastery',
    name: 'Leapfrog Mastery',
    icon: '🦘',
    category: 'catalyst',
    description: `Leapfrog catalysts are twice as effective.`,
  },
  {
    id: 'mergeMastery',
    name: 'Merge Mastery',
    icon: '🧬',
    category: 'catalyst',
    description: `Merge catalysts are twice as effective.`,
  },
  {
    id: 'reaperDoctrine',
    name: "Reaper's Doctrine",
    icon: '⚰️',
    category: 'catalyst',
    description: `Kill and death catalysts are twice as effective.`,
  },
  {
    id: 'inspiringOrders',
    name: 'Inspiring Orders',
    icon: '📜',
    category: 'catalyst',
    description: `Commands grant +${TACTIC_TUNING.inspiringOrdersBonus} to each combat buff and ability charge.`,
  },
  {
    id: 'reinforcements',
    name: 'Reinforcements',
    icon: '🪖',
    category: 'catalyst',
    description: `Wave start: place a level ${TACTIC_TUNING.reinforcementsLevel} die on a random free deploy tile if below the field-dice cap.`,
  },
  {
    id: 'sixShooter',
    name: 'Six-Shooter',
    icon: '💥',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.sixShooterMinLevel}+ dice: after moving, fire a ${TACTIC_TUNING.sixShooterDamage}-damage shot ${TACTIC_TUNING.sixShooterRange} cells in that direction; stops at first enemy or wall.`,
  },
  {
    id: 'loneWolves',
    name: 'Lone Wolves',
    icon: '🐺',
    category: 'catalyst',
    description: `With 3 or fewer live dice: all dice gain +${TACTIC_TUNING.loneWolvesPower} power.`,
  },
  {
    id: 'packTactics',
    name: 'Pack Tactics',
    icon: '🐾',
    category: 'catalyst',
    description: `With 6 or more live dice: all dice gain +${TACTIC_TUNING.packTacticsPower} power.`,
  },
  {
    id: 'scatteredSteps',
    name: 'Scattered Steps',
    icon: '↗',
    category: 'catalyst',
    description: `With 3 or fewer live dice: all dice can move and attack diagonally.`,
  },
  {
    id: 'executionersChain',
    name: "Executioner's Chain",
    icon: '⛓️',
    category: 'catalyst',
    description: `On kill: killer gains +${TACTIC_TUNING.executionersChainPower} next-attack power.`,
  },
  {
    id: 'bloodiedFury',
    name: 'Bloodied Fury',
    icon: '🔥',
    category: 'catalyst',
    description: `On damage taken: +${TACTIC_TUNING.bloodiedFuryPower} next-attack power.`,
  },
  {
    id: 'mergePulse',
    name: 'Merge Pulse',
    icon: '💥',
    category: 'catalyst',
    description: `On merge: merged die gains +${TACTIC_TUNING.mergePulsePower} power on its next-turn attack.`,
  },
  {
    id: 'mergeBlast',
    name: 'Merge Blast',
    icon: '💢',
    category: 'catalyst',
    description: `On merge: deal ${TACTIC_TUNING.mergeBlastDamage} damage to 8-adjacent enemies.`,
  },
  {
    id: 'rampage',
    name: 'Rampage',
    icon: '💪',
    category: 'catalyst',
    description: `Level 1 dice: +${TACTIC_TUNING.rampagePower} power per consecutive attack; resets after a turn without attacking.`,
  },
  {
    id: 'counterweight',
    name: 'Counterweight',
    icon: '⚖️',
    category: 'catalyst',
    description: `When Armor or Deflect prevents damage: +${TACTIC_TUNING.counterweightPower} next-attack power.`,
  },
  {
    id: 'soulHarvest',
    name: 'Soul Harvest',
    icon: '🌾',
    category: 'catalyst',
    description: `On enemy death: 8-adjacent dice gain +${TACTIC_TUNING.soulHarvestPower} next-attack power.`,
  },
  {
    id: 'deathThroes',
    name: 'Death Throes',
    icon: '☠️',
    category: 'catalyst',
    description: `On friendly die death: 8-adjacent dice gain +${TACTIC_TUNING.deathThroesPower} next-attack power.`,
  },
  {
    id: 'vengeance',
    name: 'Vengeance',
    icon: '⚔️',
    category: 'catalyst',
    description: `On friendly die death: other dice gain +${TACTIC_TUNING.vengeancePower} next-attack power.`,
  },
  {
    id: 'placementGuard',
    name: 'Placement Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `On rack placement: gain Armor ${TACTIC_TUNING.placementGuardArmor}.`,
  },
  {
    id: 'opportunist',
    name: 'Opportunist',
    icon: '🗡️',
    category: 'catalyst',
    description: `Attack from outside the target's path: +${TACTIC_TUNING.opportunistPower} next-attack power.`,
  },
  {
    id: 'keenEdge',
    name: 'Keen Edge',
    icon: '✨',
    category: 'catalyst',
    description: `On attack at full HP: +${TACTIC_TUNING.keenEdgePower} next-attack power.`,
  },
  {
    id: 'corePlating',
    name: 'Core Plating',
    icon: '🧱',
    category: 'catalyst',
    description: `On wave clear: Core max HP +1 and heals 3 HP.`,
  },
  {
    id: 'heavyPips',
    name: 'Heavy Pips',
    icon: '🎲',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.heavyPipsMinLevel}+ dice gain +${TACTIC_TUNING.heavyPipsPower} power.`,
  },
  {
    id: 'reinforcedPips',
    name: 'Reinforced Pips',
    icon: '⚙️',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.reinforcedPipsMinLevel}+ dice gain +${TACTIC_TUNING.reinforcedPipsPower} power.`,
  },
  {
    id: 'titanPips',
    name: 'Titan Pips',
    icon: '💎',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.titanPipsMinLevel}+ dice gain +${TACTIC_TUNING.titanPipsPower} power.`,
  },
  {
    id: 'lastStand',
    name: 'Last Stand',
    icon: '💀',
    category: 'catalyst',
    description: `At ${TACTIC_TUNING.lastStandMaxHp} HP: +${TACTIC_TUNING.lastStandPower} power on attacks.`,
  },
  {
    id: 'woundedPips',
    name: 'Wounded Pips',
    icon: '🩹',
    category: 'catalyst',
    description: `Wounded dice: +${TACTIC_TUNING.woundedPipsPowerPerStep} power per ${TACTIC_TUNING.woundedPipsMissingHpStep} missing HP (rounded up).`,
  },
  {
    id: 'leapfrogStep',
    name: 'Leapfrog Step',
    icon: '⤴',
    category: 'catalyst',
    description: `On Leapfrog: jumper gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
  },
  {
    id: 'leapfrogRelay',
    name: 'Leapfrog Relay',
    icon: '⚡',
    category: 'catalyst',
    description: `On Leapfrog over a friendly die: each hopped die gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
  },
  {
    id: 'waveRunner',
    name: 'Wave Runner',
    icon: '🌊',
    category: 'catalyst',
    description: `Wave start: all dice gain ${TACTIC_TUNING.waveRunnerStrideCharges} Stride charge.`,
  },
  {
    id: 'recoveryStride',
    name: 'Recovery Stride',
    icon: '👟',
    category: 'catalyst',
    description: `On damage taken: gain ${TACTIC_TUNING.recoveryStrideCharges} Stride charge.`,
  },
  {
    id: 'headStart',
    name: 'Head Start',
    icon: '⚡',
    category: 'catalyst',
    description: `Wave start: stun all enemies for ${TACTIC_TUNING.headStartStunTurns} ${TACTIC_TUNING.headStartStunTurns === 1 ? 'turn' : 'turns'}.`,
  },
  {
    id: 'killChain',
    name: 'Kill Chain',
    icon: '⛓️',
    category: 'catalyst',
    description: `On kill: stun 8-adjacent enemies for ${TACTIC_TUNING.killChainStunTurns} turn.`,
  },
  {
    id: 'coreSurge',
    name: 'Core Surge',
    icon: '💥',
    category: 'catalyst',
    description: `On Core damage: stun all enemies for ${TACTIC_TUNING.coreSurgeStunTurns} turns.`,
  },
  {
    id: 'coreStride',
    name: 'Core Stride',
    icon: '👟',
    category: 'catalyst',
    description: `Dice 8-adjacent to the Core have Stride ${TACTIC_TUNING.positionalStrideDistance}.`,
  },
  {
    id: 'cornerStride',
    name: 'Corner Stride',
    icon: '📐',
    category: 'catalyst',
    description: `While on a corner: the die has Stride ${TACTIC_TUNING.positionalStrideDistance}.`,
  },
  {
    id: 'cornerCut',
    name: 'Corner Cut',
    icon: '↗',
    category: 'catalyst',
    description: `Corner dice can move 1 cell diagonally.`,
  },
  {
    id: 'sidestepGuard',
    name: 'Sidestep Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `Attack from outside the target's path: gain Armor ${TACTIC_TUNING.sidestepGuardArmor}.`,
  },
  {
    id: 'mergeDeflect',
    name: 'Merge Deflect',
    icon: '🔮',
    category: 'catalyst',
    description: `On merge: merged die gains Deflect ${TACTIC_TUNING.mergeDeflectCharges}.`,
  },
  {
    id: 'cornerPocket',
    name: 'Corner Pocket',
    icon: '🎯',
    category: 'catalyst',
    description: `Corner dice: +${TACTIC_TUNING.cornerPocketPower} power on attacks.`,
  },
  {
    id: 'killersStride',
    name: "Killer's Stride",
    icon: '👟',
    category: 'catalyst',
    description: `On kill: killer gains ${TACTIC_TUNING.killersStrideCharges} Stride charge (once per attack).`,
  },
  {
    id: 'intimidatingKill',
    name: 'Intimidating Kill',
    icon: '💫',
    category: 'catalyst',
    description: `On kill: 8-adjacent enemies gain Stun ${TACTIC_TUNING.intimidatingKillStunTurns}.`,
  },
  {
    id: 'coreSentinel',
    name: 'Core Sentinel',
    icon: '🏰',
    category: 'catalyst',
    description: `Wave start: dice 8-adjacent to the Core gain Armor ${TACTIC_TUNING.coreSentinelArmor}.`,
  },
  {
    id: 'brawler',
    name: 'Brawler',
    icon: '🥊',
    category: 'catalyst',
    description: `Attack from inside the target's path: +${TACTIC_TUNING.brawlerPower} next-attack power.`,
  },
  {
    id: 'toeToToe',
    name: 'Toe to Toe',
    icon: '🛡️',
    category: 'catalyst',
    description: `Attack from inside the target's path: gain Armor ${TACTIC_TUNING.toeToToeArmor}.`,
  },
  {
    id: 'pressForward',
    name: 'Press Forward',
    icon: '👟',
    category: 'catalyst',
    description: `Attack from inside the target's path: gain ${TACTIC_TUNING.pressForwardStrideCharges} Stride charge.`,
  },
  {
    id: 'intoTheBreach',
    name: 'Into the Breach',
    icon: '🚀',
    category: 'catalyst',
    description: `Attack from inside the target's path: once per wave, stun all enemies for ${TACTIC_TUNING.intoTheBreachStunTurns} turn.`,
  },
  {
    id: 'combatExperience',
    name: 'Combat Experience',
    icon: '🎖️',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.combatExperienceTargetLevel} dice: first direct kill promotes to level ${TACTIC_TUNING.combatExperienceTargetLevel + 1} and heals to full.`,
  },
  {
    id: 'waveMending',
    name: 'Wave Mending',
    icon: '🌙',
    category: 'catalyst',
    description: `On wave clear: each live die heals ${TACTIC_TUNING.waveMendingHeal} HP.`,
  },
  {
    id: 'supplyDrop',
    name: 'Supply Drop',
    icon: '📦',
    category: 'catalyst',
    description: `Wave start: care package on a random free tile; reach it for a ${TACTIC_TUNING.carePackageOfferCount}-Command pick.`,
  },
  {
    id: 'leapfrogLine',
    name: 'Leapfrog Quake',
    icon: '🌪️',
    category: 'catalyst',
    description: `On Leapfrog: deal ${TACTIC_TUNING.leapfrogLineDamage} damage along the landing row (sideways) or column (vertical), both ways; walls block.`,
  },
  {
    id: 'mergeLine',
    name: 'Merge Fault',
    icon: '📏',
    category: 'catalyst',
    description: `On merge: deal ${TACTIC_TUNING.mergeLineDamage} damage along the merge row or column; walls block.`,
  },
  {
    id: 'deathBlast',
    name: 'Chain Reaction',
    icon: '💥',
    category: 'catalyst',
    description: `Enemy with max HP ${TACTIC_TUNING.deathBlastMaxHp}+ dies: deal ${TACTIC_TUNING.deathBlastDamage} damage to 8-adjacent enemies; can chain.`,
  },
  {
    id: 'formation',
    name: 'Formation',
    icon: '🧱',
    category: 'catalyst',
    description: `With a friendly die in the same row, column, or diagonal: +${TACTIC_TUNING.formationPower} power.`,
  },
  {
    id: 'siegeTower',
    name: 'Siege Tower',
    icon: '🗼',
    category: 'catalyst',
    description: `While 3+ dice form a vertical tower: at enemy-phase start, deal ${TACTIC_TUNING.siegeTowerDamage} damage to 4-adjacent enemies.`,
  },
  {
    id: 'shieldWall',
    name: 'Shield Wall',
    icon: '🛡️',
    category: 'catalyst',
    description: `While 3+ dice form a horizontal wall: members gain Armor ${TACTIC_TUNING.shieldWallArmor}, refreshed each turn.`,
  },
  {
    id: 'battleSquare',
    name: 'Battle Square',
    icon: '🔲',
    category: 'catalyst',
    description: `While 4 dice fill a 2x2 square: members gain +${TACTIC_TUNING.battleSquarePower} next-attack power, refreshed each turn.`,
  },
  {
    id: 'encircle',
    name: 'Encircle',
    icon: '⭕',
    category: 'catalyst',
    description: `Enemy surrounded on all 4 sides: takes ${TACTIC_TUNING.encircleDamage} damage each enemy phase (also immediately if surrounded during an enemy phase).`,
  },
  {
    id: 'cornerBastion',
    name: 'Corner Bastion',
    icon: '🏰',
    category: 'catalyst',
    description: `Once per wave, first time all 4 corners hold dice: every die gains persistent Armor ${TACTIC_TUNING.cornerBastionArmor} (max ${TACTIC_TUNING.cornerBastionArmorCap} from this catalyst).`,
  },
  {
    id: 'cornerMight',
    name: 'Corner Might',
    icon: '🔱',
    category: 'catalyst',
    description: `While all 4 corners hold a die: every die gains +${TACTIC_TUNING.cornerMightPower} next-attack power, refreshed each turn.`,
  },
  {
    id: 'strideBy',
    name: 'Stride-By',
    icon: '💨',
    category: 'catalyst',
    description: `On Stride: deal ${TACTIC_TUNING.strideByDamage} damage to each crossed enemy.`,
  },
  {
    id: 'salvage',
    name: 'Rack Salvage',
    icon: '♻️',
    category: 'catalyst',
    description: `On friendly die death: advance the rack ${TACTIC_TUNING.salvageRackSteps} fill steps.`,
  },
  {
    id: 'giantSlayer',
    name: 'Giant Slayer',
    icon: '🏹',
    category: 'catalyst',
    description: `Level 1–${TACTIC_TUNING.giantSlayerMaxDieLevel} dice: +${TACTIC_TUNING.giantSlayerPower} power against enemies with max HP ${TACTIC_TUNING.giantSlayerMinEnemyMaxHp}+.`,
  },
  {
    id: 'coreRetribution',
    name: 'Core Retribution',
    icon: '⚡',
    category: 'catalyst',
    description: `On Core damage: deal ${TACTIC_TUNING.coreRetributionDamage} damage to 8-adjacent enemies.`,
  },
  {
    id: 'patientEdge',
    name: 'Patient Edge',
    icon: '🧘',
    category: 'catalyst',
    description: `On Wait: a random bottom-row die gains +${TACTIC_TUNING.patientEdgePower} next-attack power.`,
  },
  {
    id: 'skyDive',
    name: 'Sky Dive',
    icon: '🪂',
    category: 'catalyst',
    description: `On Wait: a random top-row die gains ${TACTIC_TUNING.skyDiveStrideCharges} Stride charge (Stride ${TACTIC_TUNING.tempStrideDistance}).`,
  },
  {
    id: 'emberTrail',
    name: 'Ember Trail',
    icon: '🔥',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.emberTrailMinLevel}+ dice leave ${BALANCE.fireDamage}-damage fire for ${BALANCE.fireDuration} turns on spaces they leave or cross (not landing); hurts enemies only.`,
  },
  {
    id: 'giantLeap',
    name: 'Giant Leap',
    icon: '🦘',
    category: 'catalyst',
    description: `Dice can Leapfrog over enemies.`,
  },
  {
    id: 'airMail',
    name: 'Air Mail',
    icon: '📦',
    category: 'catalyst',
    description: `Once per wave, first Leapfrog: drop a care package on the origin tile.`,
  },
  {
    id: 'leapfrogRhythm',
    name: 'Leapfrog Rhythm',
    icon: '🎵',
    category: 'catalyst',
    description: `Every ${TACTIC_TUNING.leapfrogRhythmInterval}rd Leapfrog: a random live die gains ${TACTIC_TUNING.leapfrogRhythmStrideCharges} Stride charge (Stride ${TACTIC_TUNING.tempStrideDistance}).`,
  },
  {
    id: 'coreBoost',
    name: 'Core Boost',
    icon: '⬆️',
    category: 'catalyst',
    description: `Once per wave, first Core Leapfrog: jumper gains +${TACTIC_TUNING.coreBoostLevels} level (HP set to new level).`,
  },
  {
    id: 'concussiveMerge',
    name: 'Concussive Merge',
    icon: '💫',
    category: 'catalyst',
    description: `On merge: stun 4-adjacent enemies for ${TACTIC_TUNING.concussiveMergeStunTurns} turn.`,
  },
  {
    id: 'tempering',
    name: 'Tempering',
    icon: '🔨',
    category: 'catalyst',
    description: `Every ${TACTIC_TUNING.temperingInterval}rd merge: a random live die gains Armor ${TACTIC_TUNING.temperingArmor}.`,
  },
  {
    id: 'linkedPips',
    name: 'Linked Pips',
    icon: '⚡',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.linkedPipsMinLevel}+ dice in a row or column with no wall between form a beam: enemies between take ${TACTIC_TUNING.linkedPipsDamage} damage on entry or each enemy phase.`,
  },
  {
    id: 'toppling',
    name: 'Toppling',
    icon: '💥',
    category: 'catalyst',
    description: `Direct attacks splash half damage (min ${TACTIC_TUNING.topplingMinDamage}) to 8-adjacent enemies; no chaining.`,
  },
  {
    id: 'shoulderGuard',
    name: 'Shoulder to Shoulder',
    icon: '🛡️',
    category: 'catalyst',
    description: `While 4-adjacent to another die: Armor ${TACTIC_TUNING.shoulderGuardArmor}, refreshed each enemy phase.`,
  },
  {
    id: 'centerpiece',
    name: 'Centerpiece',
    icon: '🎯',
    category: 'catalyst',
    description: `Grid center: each player turn, the die there gains stacking +${TACTIC_TUNING.centerpiecePower} next-attack power and +${TACTIC_TUNING.centerpieceArmor} Armor; clears on leaving.`,
  },
  {
    id: 'concussiveShock',
    name: 'Concussive Shock',
    icon: '💢',
    category: 'catalyst',
    description: `Player-caused stuns also deal ${TACTIC_TUNING.concussiveShockDamage} damage.`,
  },
  {
    id: 'rollCall',
    name: 'Roll Call',
    icon: '🎲',
    category: 'catalyst',
    description: `When no dice remain: place a level ${TACTIC_TUNING.rollCallLevel} die on a free deploy tile.`,
  },
  {
    id: 'coreCannon',
    name: 'Core Cannon',
    icon: '🏹',
    category: 'catalyst',
    description: `On Wait: the Core fires up its column for ${TACTIC_TUNING.coreCannonDamage} damage to the first enemy; walls block.`,
  },
  {
    id: 'freshRoll',
    name: 'Fresh Roll',
    icon: '🎲',
    category: 'catalyst',
    description: `Rack slot fills: a random live die gains +${TACTIC_TUNING.freshRollPower} next-attack power.`,
  },
  {
    id: 'drillSergeant',
    name: 'Drill Sergeant',
    icon: '📣',
    category: 'catalyst',
    description: `Command grants of next-attack power, Armor, or Stride charges: +ceil(die level / 2) per die.`,
  },
  {
    id: 'leapfrogGambit',
    name: 'Leapfrog Gambit',
    icon: '🎲',
    category: 'catalyst',
    description: `On Leapfrog: jumper's level becomes random ${TACTIC_TUNING.leapfrogGambitMinLevel}–${TACTIC_TUNING.leapfrogGambitMaxLevel} (full HP).`,
  },
  {
    id: 'leapfrogAttack',
    name: 'Leapfrog Attack',
    icon: '⚔️',
    category: 'catalyst',
    description: `Leapfrog over a 4-adjacent die or the Core to attack an enemy 2 cells away: +${TACTIC_TUNING.leapfrogAttackPower} power. On kill, take its space; otherwise return.`,
  },
  {
    id: 'doubleTrouble',
    name: 'Double Trouble',
    icon: '🔀',
    category: 'catalyst',
    description: `Merges trigger Leapfrog catalysts; Leapfrogs trigger Merge catalysts.`,
  },
  {
    id: 'warDrums',
    name: 'War Drums',
    icon: '🥁',
    category: 'catalyst',
    description: `After a kill: dice within ${TACTIC_TUNING.warDrumsRadius} tiles gain +${TACTIC_TUNING.warDrumsPower} power next turn.`,
  },
  {
    id: 'razorPlate',
    name: 'Razor Plate',
    icon: '🦔',
    category: 'catalyst',
    description: `On gaining Armor: deal ${TACTIC_TUNING.razorPlateDamage} damage to 8-adjacent enemies.`,
  },
  {
    id: 'mendingEdge',
    name: 'Mending Edge',
    icon: '✨',
    category: 'catalyst',
    description: `On heal: each healed die gains +${TACTIC_TUNING.mendingEdgePower} next-attack power.`,
  },
  {
    id: 'cauterizingPulse',
    name: 'Cauterizing Pulse',
    icon: '♨️',
    category: 'catalyst',
    description: `On heal: deal ${TACTIC_TUNING.cauterizingPulseDamage} damage to enemies 8-adjacent to the healed die (once per heal).`,
  },
  {
    id: 'renewal',
    name: 'Renewal',
    icon: '♻️',
    category: 'catalyst',
    description: `Every ${TACTIC_TUNING.renewalInterval}rd heal: stun all enemies for ${TACTIC_TUNING.renewalStunTurns} turn.`,
  },
  {
    id: 'overflow',
    name: 'Overflow',
    icon: 'ðŸ›¡ï¸',
    category: 'catalyst',
    description: `On heal at full HP: target gains Armor ${TACTIC_TUNING.overflowArmor} (up to its armor cap).`,
  },
  {
    id: 'secondWind',
    name: 'Second Wind',
    icon: 'ðŸ’¨',
    category: 'catalyst',
    description: `On heal to full HP: gains +${TACTIC_TUNING.secondWindPower} next-attack power.`,
  },
  {
    id: 'sanguinePact',
    name: 'Sanguine Pact',
    icon: 'ðŸ©¸',
    category: 'catalyst',
    description: `On heal: gains +1 next-attack power per healed pip (max +${TACTIC_TUNING.sanguinePactPowerCap}) instead.`,
  },
  {
    id: 'extendedPierce',
    name: 'Extended Reach',
    icon: '➤',
    category: 'catalyst',
    description: `Pierce attacks reach ${TACTIC_TUNING.extendedPierceBonus} cell further.`,
  },
  {
    id: 'slipstream',
    name: 'Slipstream',
    icon: '💨',
    category: 'catalyst',
    description: `On spending a Stride charge: gain +${TACTIC_TUNING.slipstreamPower} next-attack power.`,
  },
  {
    id: 'brutality',
    name: 'Brutality',
    icon: '🥊',
    category: 'catalyst',
    description: `Attacks against stunned enemies: +${TACTIC_TUNING.brutalityPower} power.`,
  },
  {
    id: 'battleFocus',
    name: 'Battle Focus',
    icon: '🧘',
    category: 'catalyst',
    description: `While the die has next-attack power: Resist ${TACTIC_TUNING.battleFocusResist}.`,
  },
  {
    id: 'shatterplate',
    name: 'Shatterplate',
    icon: '💢',
    category: 'catalyst',
    description: `When Armor drops to 0 from a hit: gain +${TACTIC_TUNING.shatterplatePower} next-attack power.`,
  },
  {
    id: 'thornplate',
    name: 'Thornplate',
    icon: '🌵',
    category: 'catalyst',
    description: `On Armor absorbing a hit: deal ${TACTIC_TUNING.thornplateDamage} damage to 8-adjacent enemies.`,
  },
  {
    id: 'barbedShell',
    name: 'Barbed Shell',
    icon: '🐚',
    category: 'catalyst',
    description: `When directly attacked: attacker takes ${TACTIC_TUNING.barbedShellDamage} Thorns damage.`,
  },
  {
    id: 'spikedPlating',
    name: 'Spiked Plating',
    icon: '🧱',
    category: 'catalyst',
    description: `When directly attacked while having Armor: attacker takes ${TACTIC_TUNING.spikedPlatingDamage} Thorns damage.`,
  },
  {
    id: 'brambleBurst',
    name: 'Bramble Burst',
    icon: '🌿',
    category: 'catalyst',
    description: `When directly attacked: attacker and other enemies 8-adjacent to it take ${TACTIC_TUNING.brambleBurstDamage} Thorns damage each.`,
  },
  {
    id: 'warpath',
    name: 'Warpath',
    icon: '⚔️',
    category: 'tempCatalyst',
    description: `All dice gain +${TACTIC_TUNING.warpathPower} power on every attack.`,
  },
  {
    id: 'ironhide',
    name: 'Ironhide',
    icon: '🛡️',
    category: 'tempCatalyst',
    description: `All dice gain Resist ${TACTIC_TUNING.ironhideResist}.`,
  },
  {
    id: 'sanguineRite',
    name: 'Sanguine Rite',
    icon: '🩸',
    category: 'tempCatalyst',
    description: `On attack: attacker heals ${TACTIC_TUNING.sanguineRiteHeal} HP if damage is dealt.`,
  },
  {
    id: 'battleCry',
    name: 'Battle Cry',
    icon: '📣',
    category: 'command',
    description: `All live dice gain +${TACTIC_TUNING.battleCryPower} power on their next attack.`,
  },
  {
    id: 'bulwark',
    name: 'Bulwark',
    icon: '🛡️',
    category: 'command',
    description: `All live dice gain Armor ${TACTIC_TUNING.bulwarkArmor}.`,
  },
  {
    id: 'aegis',
    name: 'Aegis',
    icon: '✨',
    category: 'command',
    description: `All live dice gain Deflect ${TACTIC_TUNING.aegisDeflect}.`,
  },
  {
    id: 'fieldMending',
    name: 'Field Mending',
    icon: '🩹',
    category: 'command',
    description: `Heal all live dice to full.`,
  },
  {
    id: 'staggeringBlow',
    name: 'Staggering Blow',
    icon: '💫',
    category: 'command',
    description: `Each live die's next attack: Stun ${TACTIC_TUNING.staggeringBlowStunTurns} on enemies hit.`,
  },
  {
    id: 'leechingStrike',
    name: 'Leeching Strike',
    icon: '🩸',
    category: 'command',
    description: `All live dice heal ${TACTIC_TUNING.leechingStrikeHeal} HP on their next attack.`,
  },
  {
    id: 'backstab',
    name: 'Backstab',
    icon: '🗡️',
    category: 'command',
    description: `Each live die's next attack: +${TACTIC_TUNING.backstabPower} power from outside the target's path.`,
  },
  {
    id: 'freshEdge',
    name: 'Fresh Edge',
    icon: '✨',
    category: 'command',
    description: `Full-HP live dice gain +${TACTIC_TUNING.freshEdgePower} power on their next attack.`,
  },
  {
    id: 'sharpenedPips',
    name: 'Sharpened Pips',
    icon: '✳',
    category: 'command',
    description: `Level ${TACTIC_TUNING.sharpenedPipsMinLevel}+ live dice gain +${TACTIC_TUNING.sharpenedPipsPower} power on their next attack.`,
  },
  {
    id: 'rally',
    name: 'Rally',
    icon: '📣',
    category: 'command',
    description: `Level 1–${TACTIC_TUNING.rallyMaxLevel} live dice gain +${TACTIC_TUNING.rallyPower} power on their next attack.`,
  },
  {
    id: 'fieldPromotion',
    name: 'Field Promotion',
    icon: '⬆️',
    category: 'command',
    description: `Live dice below level ${TACTIC_TUNING.fieldPromotionMaxLevel} gain 1 level and heal to full.`,
  },
  {
    id: 'windStep',
    name: 'Wind Step',
    icon: '👟',
    category: 'command',
    description: `All live dice gain 1 Stride charge (Stride ${TACTIC_TUNING.tempStrideDistance}).`,
  },
  {
    id: 'longReach',
    name: 'Long Reach',
    icon: '↗',
    category: 'command',
    description: `All live dice gain 1 diagonal-attack charge (usable at level ${TACTIC_TUNING.diagonalMinLevel}+).`,
  },
  {
    id: 'piercingTips',
    name: 'Piercing Tips',
    icon: '➤',
    category: 'command',
    description: `All live dice gain 1 Pierce charge (usable at level ${TACTIC_TUNING.pierceMinLevel}+).`,
  },
  {
    id: 'holdTheLine',
    name: 'Hold the Line',
    icon: '🛡️',
    category: 'command',
    description: `Live dice 8-adjacent to the Core gain Armor ${TACTIC_TUNING.holdTheLineArmor} and Deflect ${TACTIC_TUNING.holdTheLineDeflect}.`,
  },
  {
    id: 'lastPush',
    name: 'Last Push',
    icon: '💥',
    category: 'command',
    description: `Live dice at ${TACTIC_TUNING.lastPushMaxHp} HP: +${TACTIC_TUNING.lastPushPower} power on their next attack and Armor ${TACTIC_TUNING.lastPushArmor}.`,
  },
  {
    id: 'cleanSlate',
    name: 'Clean Slate',
    icon: '🧹',
    category: 'command',
    description: `Destroy all live dice; every rack slot becomes a level ${TACTIC_TUNING.cleanSlateRackValue} die.`,
  },
  {
    id: 'dirtySlate',
    name: 'Dirty Slate',
    icon: '🧺',
    category: 'command',
    description: `Clear all ready rack dice; all lowest-level live dice gain +${TACTIC_TUNING.dirtySlatePowerPerCleared} next-attack power per cleared die.`,
  },
  {
    id: 'airDrop',
    name: 'Air Drop',
    icon: '🚁',
    category: 'command',
    description: `Drop a care package on a random free tile; reaching it opens a ${TACTIC_TUNING.carePackageOfferCount}-Command pick.`,
  },
  {
    id: 'wildMerge',
    name: 'Wild Merge',
    icon: '🔀',
    category: 'command',
    description: `Lowest-level live die gains one Wild Merge: its next merge can combine any two levels and raises the higher by 1.`,
  },
  {
    id: 'corneredFury',
    name: 'Cornered Fury',
    icon: '🔥',
    category: 'command',
    description: `Requires ${TACTIC_TUNING.smallSquadMaxDice} or fewer dice on the field: all live dice gain +${TACTIC_TUNING.corneredFuryPower} power on their next attack and Deflect ${TACTIC_TUNING.corneredFuryDeflect}.`,
  },
  {
    id: 'phalanx',
    name: 'Phalanx',
    icon: '🛡️',
    category: 'command',
    description: `Requires ${TACTIC_TUNING.largeSquadMinDice} or more dice on the field: all live dice gain Armor ${TACTIC_TUNING.phalanxArmor}.`,
  },
  {
    id: 'barbedParry',
    name: 'Barbed Parry',
    icon: '🤺',
    category: 'command',
    description: `All live dice gain ${TACTIC_TUNING.barbedParryCharges} Parry charges. When defending against a direct enemy attack: spend 1 charge to deal ${TACTIC_TUNING.barbedParryDamage} Thorns damage to the attacker.`,
  },
  {
    id: 'platedEdge',
    name: 'Plated Edge',
    icon: '🛡️',
    category: 'command',
    description: `All live dice gain +1 power on their next attack per ${TACTIC_TUNING.platedEdgeArmorPerPower} Armor they have (rounded down).`,
  },
  {
    id: 'tridentStrike',
    name: 'Trident Strike',
    icon: '🔱',
    category: 'command',
    description: `All live dice gain ${TACTIC_TUNING.tridentStrikeCharges} Trident charge: next attack hits the 3-cell Trident shape in a cardinal direction.`,
  },
  {
    id: 'spinSlash',
    name: 'Spin Slash',
    icon: '🌀',
    category: 'command',
    description: `All live dice gain ${TACTIC_TUNING.spinSlashCharges} Spin Slash charge: next attack hits all 8-adjacent enemies.`,
  },
  {
    id: 'outpost',
    name: 'Outpost',
    icon: '🚩',
    category: 'command',
    description: `Place a permanent deploy spot on a random free tile in the middle or top third. Repeatable.`,
  },
  {
    id: 'cleric',
    name: 'Cleric',
    icon: '✝',
    category: 'command',
    description: `Lowest-level die becomes a Cleric (0 power, cannot attack); friendly dice in the 5x5 around it gain +${SPECIAL_TUNING.clericPower} power.`,
  },
  {
    id: 'warden',
    name: 'Warden',
    icon: '🛡️',
    category: 'command',
    description: `Lowest-level die becomes a Warden (0 power, cannot attack); friendly dice in the 5x5 around it gain Resist ${SPECIAL_TUNING.wardenResist}.`,
  },
  {
    id: 'mender',
    name: 'Mender',
    icon: '🩹',
    category: 'command',
    description: `Lowest-level die becomes a Mender (0 power, cannot attack); friendly dice in the 5x5 around it heal ${SPECIAL_TUNING.menderHeal} HP at each wave start.`,
  },
  {
    id: 'forgemaster',
    name: 'Forgemaster',
    icon: '⚒️',
    category: 'command',
    description: `Lowest-level die becomes a Forgemaster (0 power, cannot attack); a merge in the 5x5 around it raises the merged die by ${SPECIAL_TUNING.forgemasterBonusLevels} extra level.`,
  },
  {
    id: 'martyr',
    name: 'Martyr',
    icon: '💀',
    category: 'command',
    description: `Lowest-level die becomes a Martyr (0 power, cannot attack); on death, enemies in the 5x5 around it take ${SPECIAL_TUNING.martyrDamage} damage and are stunned ${SPECIAL_TUNING.martyrStun} turn.`,
  },
  {
    id: 'beacon',
    name: 'Beacon',
    icon: '🚩',
    category: 'command',
    description: `Lowest-level die becomes a Beacon (0 power, cannot attack); friendly dice in the 5x5 around it gain ${SPECIAL_TUNING.beaconStrideCharges} Stride charge at each wave start.`,
  },
  {
    id: 'timekeeper',
    name: 'Timekeeper',
    icon: '⏳',
    category: 'command',
    description: `Lowest-level die becomes a Timekeeper (0 power, cannot attack); enemies in the 5x3 around it act 1 turn slower.`,
  },
  {
    id: 'rackSurge',
    name: 'Rack Surge',
    icon: '⚡',
    category: 'field',
    description: `Fill all empty rack slots.`,
  },
  {
    id: 'loadedDice',
    name: 'Loaded Dice',
    icon: '🎲',
    category: 'field',
    description: `Fill the first empty rack slot with a ${TACTIC_TUNING.loadedDiceValue}.`,
  },
  {
    id: 'coreDeflect',
    name: 'Core Deflect',
    icon: '🛡️',
    category: 'field',
    description: `The Core gains Deflect 1.`,
  },
  {
    id: 'fieldRepair',
    name: 'Field Repair',
    icon: '🩹',
    category: 'field',
    description: `Heal the Core ${TACTIC_TUNING.fieldRepairHeal} HP.`,
  },
  {
    id: 'tacticalReserve',
    name: 'Tactical Reserve',
    icon: '⚡',
    category: 'field',
    description: `Next wave: stun all enemies for ${TACTIC_TUNING.tacticalReserveStunTurns} turn.`,
  },
  {
    id: 'rackTune',
    name: 'Rack Tune',
    icon: '🎲',
    category: 'field',
    description: `Upgrade the first ready rack die below ${TACTIC_TUNING.rackTuneValue} to ${TACTIC_TUNING.rackTuneValue}.`,
  },
  {
    id: 'fieldExpansion',
    name: 'Field Expansion',
    icon: 'âž•',
    category: 'field',
    description: `Max dice on the field +1. Repeatable.`,
  },
];

export const TACTIC_RARITY_BY_ID: Record<TacticId, TacticRarity> = {
  leapfrogMomentum: 'common',
  leapfrogShockwave: 'rare',
  leapfrogVitality: 'rare',
  leapfrogStep: 'common',
  leapfrogRelay: 'common',
  highGround: 'common',
  highGuard: 'common',
  formationDoctrine: 'rare',
  leapfrogMastery: 'rare',
  mergeMastery: 'rare',
  reaperDoctrine: 'rare',
  inspiringOrders: 'rare',
  reinforcements: 'rare',
  sixShooter: 'rare',
  loneWolves: 'rare',
  packTactics: 'rare',
  scatteredSteps: 'rare',
  executionersChain: 'rare',
  bloodiedFury: 'common',
  mergePulse: 'common',
  mergeBlast: 'rare',
  rampage: 'common',
  counterweight: 'rare',
  soulHarvest: 'rare',
  deathThroes: 'rare',
  vengeance: 'rare',
  placementGuard: 'common',
  opportunist: 'common',
  keenEdge: 'common',
  corePlating: 'epic',
  heavyPips: 'rare',
  reinforcedPips: 'common',
  titanPips: 'common',
  lastStand: 'rare',
  woundedPips: 'rare',
  waveRunner: 'rare',
  recoveryStride: 'common',
  headStart: 'epic',
  killChain: 'epic',
  coreSurge: 'rare',
  coreStride: 'rare',
  cornerStride: 'rare',
  cornerCut: 'rare',
  sidestepGuard: 'rare',
  mergeDeflect: 'rare',
  cornerPocket: 'common',
  killersStride: 'rare',
  intimidatingKill: 'epic',
  coreSentinel: 'rare',
  brawler: 'common',
  toeToToe: 'rare',
  pressForward: 'rare',
  intoTheBreach: 'epic',
  combatExperience: 'rare',
  waveMending: 'rare',
  supplyDrop: 'rare',
  leapfrogLine: 'rare',
  mergeLine: 'rare',
  deathBlast: 'rare',
  formation: 'rare',
  siegeTower: 'rare',
  shieldWall: 'rare',
  battleSquare: 'rare',
  encircle: 'rare',
  cornerBastion: 'epic',
  cornerMight: 'epic',
  strideBy: 'rare',
  salvage: 'rare',
  giantSlayer: 'rare',
  coreRetribution: 'rare',
  patientEdge: 'rare',
  skyDive: 'rare',
  emberTrail: 'rare',
  giantLeap: 'rare',
  airMail: 'rare',
  leapfrogRhythm: 'rare',
  coreBoost: 'rare',
  concussiveMerge: 'common',
  tempering: 'rare',
  linkedPips: 'epic',
  toppling: 'rare',
  shoulderGuard: 'common',
  centerpiece: 'rare',
  concussiveShock: 'common',
  rollCall: 'rare',
  coreCannon: 'rare',
  freshRoll: 'common',
  drillSergeant: 'epic',
  leapfrogGambit: 'rare',
  leapfrogAttack: 'common',
  mendingEdge: 'common',
  cauterizingPulse: 'rare',
  renewal: 'rare',
  overflow: 'common',
  secondWind: 'rare',
  sanguinePact: 'rare',
  extendedPierce: 'rare',
  platedEdge: 'rare',
  tridentStrike: 'rare',
  spinSlash: 'rare',
  outpost: 'rare',
  slipstream: 'rare',
  brutality: 'rare',
  battleFocus: 'common',
  shatterplate: 'rare',
  thornplate: 'rare',
  doubleTrouble: 'rare',
  warDrums: 'rare',
  razorPlate: 'rare',
  barbedShell: 'common',
  spikedPlating: 'rare',
  brambleBurst: 'rare',
  warpath: 'epic',
  ironhide: 'rare',
  sanguineRite: 'rare',
  battleCry: 'common',
  bulwark: 'common',
  aegis: 'rare',
  fieldMending: 'rare',
  staggeringBlow: 'common',
  leechingStrike: 'common',
  backstab: 'common',
  freshEdge: 'common',
  sharpenedPips: 'common',
  rally: 'common',
  fieldPromotion: 'rare',
  windStep: 'common',
  longReach: 'common',
  piercingTips: 'rare',
  holdTheLine: 'rare',
  lastPush: 'rare',
  cleanSlate: 'rare',
  dirtySlate: 'rare',
  airDrop: 'rare',
  wildMerge: 'rare',
  corneredFury: 'rare',
  phalanx: 'common',
  barbedParry: 'common',
  cleric: 'rare',
  warden: 'rare',
  mender: 'common',
  forgemaster: 'rare',
  martyr: 'rare',
  beacon: 'common',
  timekeeper: 'rare',
  rackSurge: 'common',
  loadedDice: 'common',
  coreDeflect: 'rare',
  fieldRepair: 'common',
  tacticalReserve: 'rare',
  rackTune: 'common',
  fieldExpansion: 'common',
};

export const TACTIC_DEFS: readonly TacticDef[] = TACTIC_SEEDS.map((def) => ({
  ...def,
  rarity: TACTIC_RARITY_BY_ID[def.id],
}));

export function getTacticDef(id: TacticId): TacticDef {
  const def = TACTIC_DEFS.find((candidate) => candidate.id === id);
  if (!def) {
    throw new Error(`Unknown tactic: ${id}`);
  }
  return def;
}

export function hasCatalyst(state: Pick<GameState, 'catalysts'>, id: CatalystId): boolean {
  return state.catalysts.includes(id);
}

export function healDieWithCatalysts(
  state: GameState,
  die: PlayerDie,
  amount: number,
  events: GameEvent[],
  batch: HealingEventBatch,
): number {
  if (amount <= 0 || die.hp <= 0) {
    return 0;
  }
  if (isEndless(state) && hasCatalyst(state, 'sanguinePact')) {
    const wouldHeal = Math.min(amount, die.level - die.hp);
    if (wouldHeal > 0) {
      const power = Math.min(TACTIC_TUNING.sanguinePactPowerCap, wouldHeal);
      die.buffs.powerNext += power;
      recordConvertedHeal(batch, die, wouldHeal, power);
      return 0;
    }
  }
  return healDie(die, amount, events, batch);
}

export type CatalystFamily = 'formation' | 'leapfrog' | 'merge' | 'killDeath';

export const CATALYST_FAMILY_BY_ID: Readonly<Partial<Record<CatalystId, CatalystFamily>>> = {
  formation: 'formation',
  siegeTower: 'formation',
  shieldWall: 'formation',
  battleSquare: 'formation',
  encircle: 'formation',
  cornerBastion: 'formation',
  cornerMight: 'formation',
  leapfrogMomentum: 'leapfrog',
  leapfrogShockwave: 'leapfrog',
  leapfrogVitality: 'leapfrog',
  leapfrogStep: 'leapfrog',
  leapfrogRelay: 'leapfrog',
  leapfrogLine: 'leapfrog',
  mergePulse: 'merge',
  mergeBlast: 'merge',
  mergeLine: 'merge',
  mergeDeflect: 'merge',
  executionersChain: 'killDeath',
  soulHarvest: 'killDeath',
  deathThroes: 'killDeath',
  vengeance: 'killDeath',
  killersStride: 'killDeath',
  intimidatingKill: 'killDeath',
  deathBlast: 'killDeath',
  killChain: 'killDeath',
  leapfrogRhythm: 'leapfrog',
  leapfrogAttack: 'leapfrog',
  tempering: 'merge',
  concussiveMerge: 'merge',
  linkedPips: 'formation',
  shoulderGuard: 'formation',
};

const CATALYST_MASTERY_BY_FAMILY: Record<CatalystFamily, CatalystId> = {
  formation: 'formationDoctrine',
  leapfrog: 'leapfrogMastery',
  merge: 'mergeMastery',
  killDeath: 'reaperDoctrine',
};

export function getCatalystFamilyMultiplier(
  state: Pick<GameState, 'catalysts'>,
  id: CatalystId,
): number {
  const family = CATALYST_FAMILY_BY_ID[id];
  if (!family) {
    return 1;
  }
  return hasCatalyst(state, CATALYST_MASTERY_BY_FAMILY[family])
    ? TACTIC_TUNING.familyMasteryMultiplier
    : 1;
}

export function getCatalystAmount(
  state: Pick<GameState, 'catalysts'>,
  id: CatalystId,
  baseAmount: number,
): number {
  return baseAmount * getCatalystFamilyMultiplier(state, id);
}

export function getCommandBuffAmount(
  state: Pick<GameState, 'catalysts'>,
  baseAmount: number,
): number {
  return baseAmount + (hasCatalyst(state, 'inspiringOrders') ? TACTIC_TUNING.inspiringOrdersBonus : 0);
}

export function isSmallSquad(state: Pick<GameState, 'dice'>): boolean {
  return state.dice.length <= TACTIC_TUNING.smallSquadMaxDice;
}

export function isLargeSquad(state: Pick<GameState, 'dice'>): boolean {
  return state.dice.length >= TACTIC_TUNING.largeSquadMinDice;
}

export function isScatteredStepsActive(
  state: Pick<GameState, 'mode' | 'dice' | 'catalysts'>,
): boolean {
  return (
    isEndless(state) &&
    hasCatalyst(state, 'scatteredSteps') &&
    isSmallSquad(state)
  );
}

export function hasTempCatalyst(
  state: Pick<GameState, 'tempCatalysts'>,
  id: TempCatalystId,
): boolean {
  return state.tempCatalysts.includes(id);
}

export function getTempCatalystResist(state: GameState): number {
  return isEndless(state) && hasTempCatalyst(state, 'ironhide')
    ? TACTIC_TUNING.ironhideResist
    : 0;
}

export function getTempCatalystLeechHeal(state: GameState): number {
  return isEndless(state) && hasTempCatalyst(state, 'sanguineRite')
    ? TACTIC_TUNING.sanguineRiteHeal
    : 0;
}

function getOfferRng(seed: number, waveIndex: number): () => number {
  let rngState = (seed ^ Math.imul(waveIndex + 1, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  return () => {
    const step = nextRandom(rngState);
    rngState = step.state;
    return step.value;
  };
}

export const THORNS_UPGRADE_IDS: ReadonlySet<TacticId> = new Set<TacticId>([
  'barbedShell',
  'spikedPlating',
  'brambleBurst',
  'barbedParry',
]);

export function isTacticAvailable(state: GameState, def: TacticDef): boolean {
  if (COMBAT_TUNING.counterattack && THORNS_UPGRADE_IDS.has(def.id)) {
    return false;
  }
  if (def.category === 'catalyst') {
    return !state.catalysts.includes(def.id as CatalystId);
  }
  if (SPECIAL_BY_COMMAND[def.id as CommandId]) {
    return findSpecialTarget(state) !== null;
  }
  switch (def.id) {
    case 'fieldRepair':
      return state.core.hp < state.core.maxHp;
    case 'fieldExpansion':
      return (
        isEndlessMode(state) &&
        state.maxFieldDice <
          getDeployCells(state.grid, state.core.pos).length + state.deploySpots.length
      );
    case 'outpost':
      return isEndlessMode(state) && hasFreeOutpostSpot(state);
    case 'rackSurge':
    case 'loadedDice':
      return state.rack.some((slot) => slot.die === null);
    case 'rackTune':
      return state.rack.some(
        (slot) => slot.die !== null && slot.die < TACTIC_TUNING.rackTuneValue,
      );
    case 'fieldMending':
      return state.dice.some((die) => die.hp < die.level);
    case 'wildMerge':
      return state.dice.length > 0;
    case 'dirtySlate':
      return (
        state.rack.some((slot) => slot.die !== null) &&
        state.dice.some((die) => die.special === undefined)
      );
    case 'corneredFury':
      return isEndlessMode(state) && isSmallSquad(state);
    case 'phalanx':
      return isEndlessMode(state) && isLargeSquad(state);
    default:
      return true;
  }
}

/**
 * Deterministic pick-3 tactical offers for the just-cleared wave.
 * Uses a local RNG so rack rolls are unaffected and undo reproduces the same offers.
 */
const EXPANSION_TACTIC_IDS: ReadonlySet<TacticId> = new Set<TacticId>([
  'combatExperience',
  'waveMending',
  'supplyDrop',
  'leapfrogLine',
  'mergeLine',
  'deathBlast',
  'formation',
  'siegeTower',
  'shieldWall',
  'battleSquare',
  'encircle',
  'cornerBastion',
  'cornerMight',
  'strideBy',
  'salvage',
  'giantSlayer',
  'coreRetribution',
  'patientEdge',
  'skyDive',
  'airDrop',
  'wildMerge',
  'warpath',
  'ironhide',
  'sanguineRite',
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
  'corneredFury',
  'phalanx',
  'cleric',
  'warden',
  'mender',
  'forgemaster',
  'martyr',
  'beacon',
  'timekeeper',
]);

export function getTacticOffers(state: GameState): TacticId[] {
  const available = TACTIC_DEFS.filter((def) => isTacticAvailable(state, def));
  const target = Math.min(TACTIC_TUNING.offerCount, available.length);
  if (target === 0) {
    return [];
  }
  const next = getOfferRng(state.seed, state.waveIndex);
  const coreAvailable = available.filter((def) => !EXPANSION_TACTIC_IDS.has(def.id));
  const expansionAvailable = available.filter((def) => EXPANSION_TACTIC_IDS.has(def.id));
  const canUseCorePool =
    coreAvailable.length >= target &&
    coreAvailable.some((def) => def.category === 'catalyst') &&
    coreAvailable.some((def) => def.category !== 'catalyst');
  const pool = canUseCorePool ? coreAvailable : available;
  const remaining = [...pool];
  const selected: TacticDef[] = [];

  const pickWeighted = (candidates: readonly TacticDef[]): TacticDef | null => {
    if (candidates.length === 0) {
      return null;
    }
    const totalWeight = candidates.reduce(
      (total, def) => total + getTacticOfferWeight(def),
      0,
    );
    let roll = next() * totalWeight;
    for (const def of candidates) {
      roll -= getTacticOfferWeight(def);
      if (roll < 0) {
        return def;
      }
    }
    return candidates[candidates.length - 1] ?? null;
  };

  const takeWeighted = (predicate: (def: TacticDef) => boolean): TacticDef | null => {
    const candidates = remaining.filter(predicate);
    const picked = pickWeighted(candidates);
    if (!picked) {
      return null;
    }
    const index = remaining.findIndex((def) => def.id === picked.id);
    if (index >= 0) {
      remaining.splice(index, 1);
    }
    return picked;
  };

  const catalystPick = takeWeighted((def) => def.category === 'catalyst');
  if (catalystPick) {
    selected.push(catalystPick);
  }
  const nonCatalystPick = takeWeighted((def) => def.category !== 'catalyst');
  if (nonCatalystPick) {
    selected.push(nonCatalystPick);
  }
  while (selected.length < target) {
    const wildcard = takeWeighted(() => true);
    if (!wildcard) {
      break;
    }
    selected.push(wildcard);
  }

  if (canUseCorePool && selected.length === target && expansionAvailable.length > 0) {
    const expansionNext = getOfferRng((state.seed ^ 0x51f15e1d) >>> 0, state.waveIndex);
    if (expansionNext() < TACTIC_TUNING.expansionOfferChance) {
      const expansionTotalWeight = expansionAvailable.reduce(
        (total, def) => total + getTacticOfferWeight(def),
        0,
      );
      let roll = expansionNext() * expansionTotalWeight;
      let expansionPick = expansionAvailable[expansionAvailable.length - 1];
      for (const def of expansionAvailable) {
        roll -= getTacticOfferWeight(def);
        if (roll < 0) {
          expansionPick = def;
          break;
        }
      }
      if (expansionPick) {
        selected[selected.length - 1] = expansionPick;
      }
    }
  }

  for (let index = selected.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(next() * (index + 1));
    const current = selected[index];
    const other = selected[swapIndex];
    if (current && other) {
      selected[index] = other;
      selected[swapIndex] = current;
    }
  }
  return selected.map((def) => def.id);
}

export type HealingBatchHandler = (batch: HealingEventBatch) => void;

/** Commands whose power/attack or level buffs never apply to specialist dice. */
const SPECIAL_LOCKED_COMMANDS: ReadonlySet<TacticId> = new Set<TacticId>([
  'battleCry',
  'backstab',
  'freshEdge',
  'sharpenedPips',
  'rally',
  'corneredFury',
  'lastPush',
  'fieldPromotion',
  'dirtySlate',
]);

/** Applies a drafted tactic to an already-cloned state. */
export function applyTactic(
  state: GameState,
  tacticId: TacticId,
  events: GameEvent[],
  onHeal?: HealingBatchHandler,
  onArmorGain?: (die: PlayerDie) => void,
): void {
  const def = getTacticDef(tacticId);
  if (def.category === 'catalyst') {
    if (!state.catalysts.includes(tacticId as CatalystId)) {
      state.catalysts.push(tacticId as CatalystId);
      state.tacticHistory.push(tacticId);
    }
    return;
  }
  if (def.category === 'tempCatalyst') {
    const tempId = tacticId as TempCatalystId;
    if (!state.tempCatalysts.includes(tempId)) {
      state.tempCatalysts.push(tempId);
      state.tacticHistory.push(tacticId);
    }
    return;
  }

  state.pickHistory.push(tacticId as OneTimeTacticId);
  state.tacticHistory.push(tacticId);

  if (tacticId === 'outpost') {
    const spot = pickOutpostSpot(state);
    if (spot) {
      state.deploySpots.push(spot);
      pushTacticTrigger(events, { kind: 'tactic', id: 'outpost' }, [
        {
          kind: 'reinforce',
          targets: [positionTriggerTarget('tile', spot, undefined, 'Deploy spot')],
        },
      ]);
    }
    return;
  }

  const grouped = new Map<TacticTriggerEffectKind, TacticTriggerTarget[]>();
  const healBatch = createHealingBatch();
  const addTarget = (kind: TacticTriggerEffectKind, target: TacticTriggerTarget): void => {
    const existing = grouped.get(kind);
    if (existing) {
      existing.push(target);
    } else {
      grouped.set(kind, [target]);
    }
  };
  const clearedRackDice = state.rack.filter((slot) => slot.die !== null).length;
  const nonSpecialLevels = state.dice
    .filter((die) => die.special === undefined)
    .map((die) => die.level);
  const lowestLevel = nonSpecialLevels.length > 0 ? Math.min(...nonSpecialLevels) : null;

  for (const die of state.dice) {
    if (die.special !== undefined && SPECIAL_LOCKED_COMMANDS.has(tacticId)) {
      continue;
    }
    const drillBonus = hasCatalyst(state, 'drillSergeant') ? Math.ceil(die.level / 2) : 0;
    switch (tacticId) {
      case 'battleCry': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.battleCryPower) + drillBonus;
        die.buffs.powerNext += amount;
        addTarget('power', dieTriggerTarget(die, amount));
        break;
      }
      case 'bulwark': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.bulwarkArmor) + drillBonus;
        const gained = addArmorToDie(die, amount);
        if (gained > 0) {
          addTarget('armor', dieTriggerTarget(die, gained));
          onArmorGain?.(die);
        }
        break;
      }
      case 'aegis': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.aegisDeflect);
        die.buffs.deflectCharges += amount;
        addTarget('deflect', dieTriggerTarget(die, amount));
        break;
      }
      case 'fieldMending': {
        const healed = healDieWithCatalysts(state, die, die.level, events, healBatch);
        if (healed > 0) {
          addTarget('heal', dieTriggerTarget(die, healed));
        }
        break;
      }
      case 'staggeringBlow': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.staggeringBlowStunTurns);
        die.buffs.stunNext += amount;
        addTarget('stun', dieTriggerTarget(die, amount));
        break;
      }
      case 'leechingStrike': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.leechingStrikeHeal);
        die.buffs.leechNext += amount;
        addTarget('leech', dieTriggerTarget(die, amount));
        break;
      }
      case 'backstab': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.backstabPower) + drillBonus;
        die.buffs.backstabNext += amount;
        addTarget('backstab', dieTriggerTarget(die, amount));
        break;
      }
      case 'freshEdge': {
        if (die.hp === die.level) {
          const amount = getCommandBuffAmount(state, TACTIC_TUNING.freshEdgePower) + drillBonus;
          die.buffs.powerNext += amount;
          addTarget('power', dieTriggerTarget(die, amount));
        }
        break;
      }
      case 'sharpenedPips': {
        if (die.level >= TACTIC_TUNING.sharpenedPipsMinLevel) {
          const amount = getCommandBuffAmount(state, TACTIC_TUNING.sharpenedPipsPower) + drillBonus;
          die.buffs.powerNext += amount;
          addTarget('power', dieTriggerTarget(die, amount));
        }
        break;
      }
      case 'rally': {
        if (die.level <= TACTIC_TUNING.rallyMaxLevel) {
          const amount = getCommandBuffAmount(state, TACTIC_TUNING.rallyPower) + drillBonus;
          die.buffs.powerNext += amount;
          addTarget('power', dieTriggerTarget(die, amount));
        }
        break;
      }
      case 'fieldPromotion':
        if (die.level < TACTIC_TUNING.fieldPromotionMaxLevel) {
          const hpBefore = die.hp;
          die.level += 1;
          die.hp = die.level;
          die.buffs.rampageStreak = 0;
          recordPromotionHeal(healBatch, die, hpBefore);
          addTarget('promote', dieTriggerTarget(die, die.level));
        }
        break;
      case 'holdTheLine':
        if (isAdjacentToCore(state, die.pos)) {
          const armor = getCommandBuffAmount(state, TACTIC_TUNING.holdTheLineArmor) + drillBonus;
          const deflect = getCommandBuffAmount(state, TACTIC_TUNING.holdTheLineDeflect);
          const gained = addArmorToDie(die, armor);
          die.buffs.deflectCharges += deflect;
          if (gained > 0) {
            addTarget('armor', dieTriggerTarget(die, gained));
            onArmorGain?.(die);
          }
          addTarget('deflect', dieTriggerTarget(die, deflect));
        }
        break;
      case 'lastPush':
        if (die.hp <= TACTIC_TUNING.lastPushMaxHp) {
          const power = getCommandBuffAmount(state, TACTIC_TUNING.lastPushPower) + drillBonus;
          const armor = getCommandBuffAmount(state, TACTIC_TUNING.lastPushArmor) + drillBonus;
          die.buffs.powerNext += power;
          const gained = addArmorToDie(die, armor);
          addTarget('power', dieTriggerTarget(die, power));
          if (gained > 0) {
            addTarget('armor', dieTriggerTarget(die, gained));
            onArmorGain?.(die);
          }
        }
        break;
      case 'windStep': {
        const amount = getCommandBuffAmount(state, 1) + drillBonus;
        die.buffs.strideCharges += amount;
        addTarget('stride', dieTriggerTarget(die, amount, `Stride ×${amount}`));
        break;
      }
      case 'longReach': {
        const amount = getCommandBuffAmount(state, 1);
        die.buffs.diagonalCharges += amount;
        addTarget('diagonal', dieTriggerTarget(die, amount, `Diagonal ×${amount}`));
        break;
      }
      case 'piercingTips': {
        const amount = getCommandBuffAmount(state, 1);
        die.buffs.pierceCharges += amount;
        addTarget('pierce', dieTriggerTarget(die, amount, `Pierce ×${amount}`));
        break;
      }
      case 'corneredFury': {
        const power = getCommandBuffAmount(state, TACTIC_TUNING.corneredFuryPower) + drillBonus;
        const deflect = getCommandBuffAmount(state, TACTIC_TUNING.corneredFuryDeflect);
        die.buffs.powerNext += power;
        die.buffs.deflectCharges += deflect;
        addTarget('power', dieTriggerTarget(die, power));
        addTarget('deflect', dieTriggerTarget(die, deflect));
        break;
      }
      case 'phalanx': {
        const armor = getCommandBuffAmount(state, TACTIC_TUNING.phalanxArmor) + drillBonus;
        const gained = addArmorToDie(die, armor);
        if (gained > 0) {
          addTarget('armor', dieTriggerTarget(die, gained));
          onArmorGain?.(die);
        }
        break;
      }
      case 'platedEdge': {
        const amount = Math.floor(getTotalArmor(die) / TACTIC_TUNING.platedEdgeArmorPerPower);
        if (amount > 0) {
          die.buffs.powerNext += amount;
          addTarget('power', dieTriggerTarget(die, amount));
        }
        break;
      }
      case 'tridentStrike': {
        die.buffs.tridentCharges += TACTIC_TUNING.tridentStrikeCharges;
        addTarget('pierce', dieTriggerTarget(die, TACTIC_TUNING.tridentStrikeCharges, 'Trident'));
        break;
      }
      case 'spinSlash': {
        die.buffs.spinSlashCharges += TACTIC_TUNING.spinSlashCharges;
        addTarget('damage', dieTriggerTarget(die, TACTIC_TUNING.spinSlashCharges, 'Spin Slash'));
        break;
      }
      case 'barbedParry': {
        const amount = getCommandBuffAmount(state, TACTIC_TUNING.barbedParryCharges);
        die.buffs.parryCharges += amount;
        addTarget('parry', dieTriggerTarget(die, amount, `Parry ×${amount}`));
        break;
      }
      case 'dirtySlate': {
        if (lowestLevel !== null && die.level === lowestLevel) {
          const amount =
            getCommandBuffAmount(
              state,
              clearedRackDice * TACTIC_TUNING.dirtySlatePowerPerCleared,
            ) + drillBonus;
          die.buffs.powerNext += amount;
          addTarget('power', dieTriggerTarget(die, amount));
        }
        break;
      }
      default:
        break;
    }
  }

  switch (tacticId) {
    case 'rackSurge': {
      state.rack.forEach((slot, index) => {
        if (!slot || slot.die !== null) {
          return;
        }
        const roll = rollDie(state.rngState);
        state.rngState = roll.state;
        slot.die = roll.value;
        slot.fillTurns = 0;
        events.push({ type: 'rackSlotFilled', slot: index, value: roll.value });
        applyRackReadyCatalyst(state, events, index);
        addTarget('rackFill', rackTriggerTarget(index, roll.value));
      });
      break;
    }
    case 'loadedDice': {
      const slotIndex = state.rack.findIndex((slot) => slot.die === null);
      const slot = state.rack[slotIndex];
      if (slot) {
        slot.die = TACTIC_TUNING.loadedDiceValue;
        slot.fillTurns = 0;
        events.push({
          type: 'rackSlotFilled',
          slot: slotIndex,
          value: TACTIC_TUNING.loadedDiceValue,
        });
        applyRackReadyCatalyst(state, events, slotIndex);
        addTarget('rackFill', rackTriggerTarget(slotIndex, TACTIC_TUNING.loadedDiceValue));
      }
      break;
    }
    case 'coreDeflect':
      state.core.deflectCharges += TACTIC_TUNING.coreDeflect;
      addTarget('deflect', coreTriggerTarget(state.core.pos, TACTIC_TUNING.coreDeflect));
      break;
    case 'fieldExpansion':
      state.maxFieldDice += TACTIC_TUNING.fieldExpansionIncrease;
      break;
    case 'fieldRepair': {
      const healed = healCore(state, TACTIC_TUNING.fieldRepairHeal, events, healBatch);
      if (healed > 0) {
        addTarget('heal', coreTriggerTarget(state.core.pos, healed));
      }
      break;
    }
    case 'tacticalReserve':
      state.pendingWaveStunTurns += TACTIC_TUNING.tacticalReserveStunTurns;
      break;
    case 'rackTune': {
      const slotIndex = state.rack.findIndex(
        (slot) => slot.die !== null && slot.die < TACTIC_TUNING.rackTuneValue,
      );
      const slot = state.rack[slotIndex];
      if (slot) {
        slot.die = TACTIC_TUNING.rackTuneValue;
        slot.fillTurns = 0;
        events.push({
          type: 'rackSlotFilled',
          slot: slotIndex,
          value: TACTIC_TUNING.rackTuneValue,
        });
        applyRackReadyCatalyst(state, events, slotIndex);
        addTarget('rackFill', rackTriggerTarget(slotIndex, TACTIC_TUNING.rackTuneValue));
      }
      break;
    }
    case 'cleanSlate': {
      if (state.dice.length > 0) {
        const dieIds = state.dice.map((die) => die.id);
        state.dice = [];
        events.push({ type: 'diceDestroyed', dieIds });
      }
      for (let index = 0; index < state.rack.length; index += 1) {
        const slot = state.rack[index];
        if (!slot) {
          continue;
        }
        if (slot.die === TACTIC_TUNING.cleanSlateRackValue && slot.fillTurns === 0) {
          continue;
        }
        slot.die = TACTIC_TUNING.cleanSlateRackValue;
        slot.fillTurns = 0;
        events.push({
          type: 'rackSlotFilled',
          slot: index,
          value: TACTIC_TUNING.cleanSlateRackValue,
        });
        applyRackReadyCatalyst(state, events, index);
        addTarget('rackFill', rackTriggerTarget(index, TACTIC_TUNING.cleanSlateRackValue));
      }
      break;
    }
    case 'dirtySlate': {
      for (let index = 0; index < state.rack.length; index += 1) {
        const slot = state.rack[index];
        if (!slot || slot.die === null) {
          continue;
        }
        const value = slot.die;
        slot.die = null;
        slot.fillTurns = 0;
        events.push({ type: 'rackSlotCleared', slot: index, value });
      }
      break;
    }
    case 'airDrop': {
      const dropped = dropCarePackage(state, events);
      if (dropped) {
        addTarget(
          'carePackage',
          positionTriggerTarget('tile', dropped.pos, undefined, 'Care package'),
        );
      }
      break;
    }
    case 'wildMerge': {
      const target = [...state.dice].sort((a, b) => a.level - b.level || a.id - b.id)[0];
      if (target) {
        target.buffs.wildMergeCharges += TACTIC_TUNING.wildMergeCharges;
        addTarget(
          'wildMerge',
          dieTriggerTarget(target, TACTIC_TUNING.wildMergeCharges, 'Wild merge'),
        );
      }
      break;
    }
    default: {
      const specialDef = SPECIAL_BY_COMMAND[tacticId as CommandId];
      if (specialDef) {
        const target = applySpecialCommand(state, specialDef);
        if (target) {
          addTarget('specialize', dieTriggerTarget(target, undefined, specialDef.name));
        }
      }
      break;
    }
  }

  if (grouped.size > 0) {
    const effects: TacticTriggerEffect[] = [];
    for (const [kind, targets] of grouped) {
      effects.push({ kind, targets });
    }
    pushTacticTrigger(events, { kind: 'tactic', id: tacticId }, effects);
  }
  if (hasHealingEffect(healBatch)) {
    onHeal?.(healBatch);
  }
}

export function addNextTurnPower(die: PlayerDie, amount: number, expiresOnTurn: number): void {
  if (amount <= 0) {
    return;
  }
  const existing = die.buffs.powerNextTurn.find((entry) => entry.expiresOnTurn === expiresOnTurn);
  if (existing) {
    existing.amount += amount;
  } else {
    die.buffs.powerNextTurn.push({ amount, expiresOnTurn });
  }
}

export function addTimedResist(die: PlayerDie, amount: number, expiresOnTurn: number): void {
  if (amount <= 0) {
    return;
  }
  const existing = die.buffs.timedResist.find((entry) => entry.expiresOnTurn === expiresOnTurn);
  if (existing) {
    existing.amount += amount;
  } else {
    die.buffs.timedResist.push({ amount, expiresOnTurn });
  }
}

export function getTimedResist(die: PlayerDie): number {
  return die.buffs.timedResist.reduce((total, entry) => total + entry.amount, 0);
}

export function getTimedResistTurnsLeft(die: PlayerDie, actionsTaken: number): number {
  return die.buffs.timedResist.reduce(
    (longest, entry) => Math.max(longest, entry.expiresOnTurn - actionsTaken),
    0,
  );
}

export function getNextTurnPower(die: PlayerDie): number {
  return die.buffs.powerNextTurn.reduce((total, entry) => total + entry.amount, 0);
}

export function getFormationPowerCharge(die: PlayerDie): number {
  return die.buffs.battleSquarePower + die.buffs.cornerMightPower;
}

export function getFormationArmorCharge(die: PlayerDie): number {
  return die.buffs.shieldWallArmor + die.buffs.shoulderGuardArmor;
}

export function getTotalArmor(die: PlayerDie): number {
  return die.buffs.armor + getFormationArmorCharge(die);
}

export function getArmorCap(die: PlayerDie): number {
  return die.level * TACTIC_TUNING.armorCapPerLevel;
}

/** Adds armor up to the die's total-armor cap; returns the amount actually gained. */
export function addArmorToDie(die: PlayerDie, amount: number): number {
  if (amount <= 0) {
    return 0;
  }
  const gained = Math.min(amount, Math.max(0, getArmorCap(die) - getTotalArmor(die)));
  die.buffs.armor += gained;
  return gained;
}

/** Trims armor (base pool first) back under the cap after level changes or merges. */
export function clampArmorToCap(die: PlayerDie): void {
  const total = getTotalArmor(die);
  const cap = getArmorCap(die);
  if (total > cap) {
    die.buffs.armor = Math.max(0, die.buffs.armor - (total - cap));
  }
}

export function hasFreeOutpostSpot(state: GameState): boolean {
  return getOutpostCandidates(state).length > 0;
}

function getOutpostCandidates(state: GameState): Pos[] {
  const candidates: Pos[] = [];
  const maxRow = state.grid.rows - BALANCE.deployRows;
  for (let r = 0; r < maxRow; r += 1) {
    for (let c = 0; c < state.grid.cols; c += 1) {
      const pos = { c, r };
      if (isSamePos(pos, state.core.pos)) {
        continue;
      }
      if (isTerrainBlocked(state.terrain, pos)) {
        continue;
      }
      if (findDieAt(state.dice, pos) || findEnemyAt(state.enemies, pos)) {
        continue;
      }
      if (state.deploySpots.some((spot) => isSamePos(spot, pos))) {
        continue;
      }
      if (state.hazards.some((hazard) => isSamePos(hazard.pos, pos))) {
        continue;
      }
      if (state.projectiles.some((projectile) => isSamePos(projectile.pos, pos))) {
        continue;
      }
      if (state.carePackages.some((pkg) => isSamePos(pkg.pos, pos))) {
        continue;
      }
      candidates.push(pos);
    }
  }
  return candidates;
}

function pickOutpostSpot(state: GameState): Pos | null {
  const candidates = getOutpostCandidates(state);
  if (candidates.length === 0) {
    return null;
  }
  const rng = createLocalRng(
    state.seed,
    state.waveIndex,
    state.actionsTaken,
    state.nextId,
    0x6f757470,
  );
  const index = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[index] ?? null;
}

export function hasNextAttackPower(die: PlayerDie): boolean {
  return (
    die.buffs.powerNext > 0 ||
    getNextTurnPower(die) > 0 ||
    die.buffs.backstabNext > 0 ||
    getFormationPowerCharge(die) > 0
  );
}

/** Merges buffs from source into target; armor keeps the higher total instead of adding. */
export function combineDieBuffs(target: PlayerDie, source: PlayerDie): void {
  const a = target.buffs;
  const b = source.buffs;
  const carriedArmor = Math.max(getTotalArmor(target), getTotalArmor(source));
  a.powerNext += b.powerNext;
  a.backstabNext += b.backstabNext;
  a.parryCharges += b.parryCharges;
  a.armor = carriedArmor;
  a.shieldWallArmor = 0;
  a.shoulderGuardArmor = 0;
  a.deflectCharges += b.deflectCharges;
  for (const entry of b.timedResist) {
    addTimedResist(target, entry.amount, entry.expiresOnTurn);
  }
  a.stunNext += b.stunNext;
  a.leechNext += b.leechNext;
  a.strideCharges += b.strideCharges;
  a.diagonalCharges += b.diagonalCharges;
  a.pierceCharges += b.pierceCharges;
  a.tridentCharges += b.tridentCharges;
  a.spinSlashCharges += b.spinSlashCharges;
  a.wildMergeCharges += b.wildMergeCharges;
  a.centerPowerStacks += b.centerPowerStacks;
  a.centerArmorStacks += b.centerArmorStacks;
  a.cornerBastionGranted = Math.min(
    TACTIC_TUNING.cornerBastionArmorCap,
    a.cornerBastionGranted + b.cornerBastionGranted,
  );
  for (const entry of b.powerNextTurn) {
    addNextTurnPower(target, entry.amount, entry.expiresOnTurn);
  }
}

/** Clears all attack buffs consumed by one player-initiated attack. */
export function consumeAttackBuffs(die: PlayerDie): void {
  die.buffs.powerNext = 0;
  die.buffs.centerPowerStacks = 0;
  die.buffs.powerNextTurn = [];
  die.buffs.backstabNext = 0;
  die.buffs.stunNext = 0;
  die.buffs.leechNext = 0;
  die.buffs.battleSquarePower = 0;
  die.buffs.cornerMightPower = 0;
}

export function pickRandomLiveDie(
  state: Pick<GameState, 'seed' | 'waveIndex' | 'actionsTaken' | 'nextId' | 'dice'>,
  salt: number,
): PlayerDie | null {
  if (state.dice.length === 0) {
    return null;
  }
  const rng = createLocalRng(
    state.seed,
    state.waveIndex,
    state.actionsTaken,
    state.nextId,
    salt,
  );
  return state.dice[Math.min(state.dice.length - 1, Math.floor(rng() * state.dice.length))] ?? null;
}

export function applyRackReadyCatalyst(
  state: GameState,
  events: GameEvent[],
  slotIndex: number,
): void {
  if (!isEndless(state) || !hasCatalyst(state, 'freshRoll')) {
    return;
  }
  const die = pickRandomLiveDie(
    state,
    0x66726573 ^ Math.imul(slotIndex + 1, 0x9e3779b1),
  );
  if (!die) {
    return;
  }
  const amount = TACTIC_TUNING.freshRollPower;
  die.buffs.powerNext += amount;
  pushTacticTrigger(
    events,
    { kind: 'catalyst', id: 'freshRoll' },
    [{ kind: 'power', targets: [dieTriggerTarget(die, amount)] }],
    { kind: 'die', id: die.id, pos: { ...die.pos } },
  );
}

/** Drops next-turn buffs once their target turn has ended. */
export function expireNextTurnBuffs(state: GameState): void {
  for (const die of state.dice) {
    die.buffs.powerNextTurn = die.buffs.powerNextTurn.filter(
      (entry) => entry.expiresOnTurn > state.actionsTaken,
    );
    die.buffs.timedResist = die.buffs.timedResist.filter(
      (entry) => entry.expiresOnTurn > state.actionsTaken,
    );
  }
}

export function isEndless(state: Pick<GameState, 'mode'>): boolean {
  return isEndlessMode(state);
}

export function isCornerPos(state: Pick<GameState, 'grid'>, pos: Pos): boolean {
  const cornerCol = pos.c === 0 || pos.c === state.grid.cols - 1;
  const cornerRow = pos.r === 0 || pos.r === state.grid.rows - 1;
  return cornerCol && cornerRow;
}

export function isAdjacentToCore(state: Pick<GameState, 'core'>, pos: Pos): boolean {
  const dc = Math.abs(pos.c - state.core.pos.c);
  const dr = Math.abs(pos.r - state.core.pos.r);
  return dc <= 1 && dr <= 1 && (dc > 0 || dr > 0);
}

function getPositionalStrideDistance(state: GameState, die: PlayerDie): number {
  if (!isEndless(state)) {
    return 0;
  }
  const fromCore =
    hasCatalyst(state, 'coreStride') && isAdjacentToCore(state, die.pos)
      ? TACTIC_TUNING.positionalStrideDistance
      : 0;
  const fromCorner =
    hasCatalyst(state, 'cornerStride') && isCornerPos(state, die.pos)
      ? TACTIC_TUNING.positionalStrideDistance
      : 0;
  return Math.max(fromCore, fromCorner);
}

export function canCornerDiagonalMove(state: GameState, die: PlayerDie): boolean {
  return isEndless(state) && hasCatalyst(state, 'cornerCut') && isCornerPos(state, die.pos);
}

export function canDiagonalStepMove(state: GameState, die: PlayerDie): boolean {
  if (!isEndless(state)) {
    return false;
  }
  return isScatteredStepsActive(state) || canCornerDiagonalMove(state, die);
}

/** Always-on base-power catalysts shown as a persistent +power badge on dice. */
export const PERSISTENT_POWER_CATALYSTS: readonly CatalystId[] = [
  'heavyPips',
  'reinforcedPips',
  'titanPips',
  'lastStand',
  'woundedPips',
  'cornerPocket',
  'formation',
  'loneWolves',
  'packTactics',
];

/** Passive per-hit catalysts that only flash their catalyst-rack chip. */
export const QUIET_TRIGGER_CATALYSTS: ReadonlySet<CatalystId> = new Set<CatalystId>([
  ...PERSISTENT_POWER_CATALYSTS,
  'highGround',
  'rampage',
  'giantSlayer',
  'battleSquare',
  'cornerMight',
  'brutality',
]);

export function hasFormationAlly(state: Pick<GameState, 'dice'>, die: PlayerDie): boolean {
  return state.dice.some((other) => {
    if (other.id === die.id) {
      return false;
    }
    const dc = Math.abs(other.pos.c - die.pos.c);
    const dr = Math.abs(other.pos.r - die.pos.r);
    return other.pos.c === die.pos.c || other.pos.r === die.pos.r || (dc === 1 && dr === 1);
  });
}

export function getWoundedPipsPower(die: Pick<PlayerDie, 'level' | 'hp'>): number {
  const missingHp = die.level - die.hp;
  if (missingHp <= 0) {
    return 0;
  }
  return (
    Math.ceil(missingHp / TACTIC_TUNING.woundedPipsMissingHpStep) *
    TACTIC_TUNING.woundedPipsPowerPerStep
  );
}

export function getDieBasePower(state: GameState, die: PlayerDie): number {
  if (die.special !== undefined) {
    return 0;
  }
  if (!isEndless(state)) {
    return die.level;
  }
  let power = BALANCE.endlessDieBaseDamage;
  if (hasCatalyst(state, 'heavyPips') && die.level >= TACTIC_TUNING.heavyPipsMinLevel) {
    power += TACTIC_TUNING.heavyPipsPower;
  }
  if (hasCatalyst(state, 'reinforcedPips') && die.level >= TACTIC_TUNING.reinforcedPipsMinLevel) {
    power += TACTIC_TUNING.reinforcedPipsPower;
  }
  if (hasCatalyst(state, 'titanPips') && die.level >= TACTIC_TUNING.titanPipsMinLevel) {
    power += TACTIC_TUNING.titanPipsPower;
  }
  if (hasCatalyst(state, 'lastStand') && die.hp <= TACTIC_TUNING.lastStandMaxHp) {
    power += TACTIC_TUNING.lastStandPower;
  }
  if (hasCatalyst(state, 'woundedPips')) {
    power += getWoundedPipsPower(die);
  }
  if (hasCatalyst(state, 'cornerPocket') && isCornerPos(state, die.pos)) {
    power += TACTIC_TUNING.cornerPocketPower;
  }
  if (hasCatalyst(state, 'formation') && hasFormationAlly(state, die)) {
    power += getCatalystAmount(state, 'formation', TACTIC_TUNING.formationPower);
  }
  if (hasCatalyst(state, 'loneWolves') && isSmallSquad(state)) {
    power += TACTIC_TUNING.loneWolvesPower;
  }
  if (hasCatalyst(state, 'packTactics') && isLargeSquad(state)) {
    power += TACTIC_TUNING.packTacticsPower;
  }
  if (hasTempCatalyst(state, 'warpath')) {
    power += TACTIC_TUNING.warpathPower;
  }
  return power;
}

/** Base-power bonus from always-on catalysts and temporary wave catalysts, for die badges and tooltips. */
export function getDiePersistentPowerBonus(state: GameState, die: PlayerDie): number {
  if (die.special !== undefined || !isEndless(state)) {
    return 0;
  }
  return Math.max(0, getDieBasePower(state, die) - BALANCE.endlessDieBaseDamage);
}

export function getDieAbilities(state: GameState, die: PlayerDie): DieAbilities {
  if (isClassicMode(state)) {
    return getClassicDieAbilities(die.level);
  }
  if (!isEndless(state)) {
    return getLegacyDieAbilities(die.level);
  }
  const hasStrideCharge = die.buffs.strideCharges > 0;
  const positionalStride = getPositionalStrideDistance(state, die);
  const stride = hasStrideCharge || positionalStride > 0;
  const scatteredDiagonal = isScatteredStepsActive(state);
  return {
    jump: true,
    diagonal:
      scatteredDiagonal ||
      (die.buffs.diagonalCharges > 0 && die.level >= TACTIC_TUNING.diagonalMinLevel),
    pierce: die.buffs.pierceCharges > 0 && die.level >= TACTIC_TUNING.pierceMinLevel,
    resist: 0,
    stride,
    strideDistance: stride
      ? Math.max(hasStrideCharge ? TACTIC_TUNING.tempStrideDistance : 0, positionalStride)
      : 0,
  };
}

/** Pierce reach in cells, including the Extended Reach catalyst. */
export function getPierceReach(state: GameState, _die: PlayerDie): number {
  return (
    BALANCE.pierceLength +
    (isEndless(state) && hasCatalyst(state, 'extendedPierce') ? TACTIC_TUNING.extendedPierceBonus : 0)
  );
}

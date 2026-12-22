import { BALANCE } from './balance';
import { dropCarePackage } from './carePackageBoard';
import { isClassicMode, isEndlessMode } from './modes';
import { nextRandom, rollDie } from './rng';
import {
  getClassicDieAbilities,
  getLegacyDieAbilities,
  type DieAbilities,
} from './upgrades';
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
  actionTriggerTarget,
  coreTriggerTarget,
  dieTriggerTarget,
  positionTriggerTarget,
  pushTacticTrigger,
  rackTriggerTarget,
} from './triggers';

export interface NextTurnPower {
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
  /** Flat reduction applied to the next damaging hit, then cleared. */
  blockNext: number;
  /** Number of upcoming damaging hits that are fully negated. */
  wardNext: number;
  /** Next attack adds this much countdown to every enemy hit. */
  staggerNext: number;
  /** Next attack heals the attacker for this much if damage is dealt. */
  leechNext: number;
  strideCharges: number;
  diagonalCharges: number;
  pierceCharges: number;
  /** One-use charges allowing the next merge to combine any two levels. */
  wildMergeCharges: number;
}

export function emptyDieBuffs(): DieBuffs {
  return {
    powerNext: 0,
    powerNextTurn: [],
    rampageStreak: 0,
    backstabNext: 0,
    blockNext: 0,
    wardNext: 0,
    staggerNext: 0,
    leechNext: 0,
    strideCharges: 0,
    diagonalCharges: 0,
    pierceCharges: 0,
    wildMergeCharges: 0,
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
  | 'plunge'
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
  | 'waveRunner'
  | 'recoveryStride'
  | 'headStart'
  | 'killChain'
  | 'coreSurge'
  | 'coreStride'
  | 'cornerStride'
  | 'cornerCut'
  | 'sidestepGuard'
  | 'mergeWard'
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
  | 'skyDive';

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
  | 'airDrop'
  | 'wildMerge';

export type FieldId =
  | 'rackSurge'
  | 'loadedDice'
  | 'coreWard'
  | 'fieldRepair'
  | 'tacticalReserve'
  | 'rackTune';

export type TempCatalystId = 'warpath' | 'ironhide' | 'sanguineRite';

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
  bulwarkBlock: 4,
  aegisWard: 1,
  leapfrogMomentumPower: 2,
  leapfrogShockwavePower: 2,
  leapfrogVitalityHeal: 3,
  leapfrogStrideCharges: 1,
  waveRunnerStrideCharges: 1,
  recoveryStrideCharges: 1,
  headStartExtraActions: 2,
  killChainExtraActions: 1,
  coreSurgeExtraActions: 1,
  heavyPipsMinLevel: 3,
  heavyPipsPower: 1,
  reinforcedPipsMinLevel: 4,
  reinforcedPipsPower: 1,
  titanPipsMinLevel: 5,
  titanPipsPower: 1,
  lastStandMaxHp: 1,
  lastStandPower: 2,
  highGroundBonus: 2,
  plungeHeal: 2,
  executionersChainPower: 2,
  bloodiedFuryPower: 2,
  mergePulsePower: 3,
  mergeBlastDamage: 2,
  rampagePower: 1,
  counterweightPower: 2,
  soulHarvestPower: 2,
  deathThroesPower: 2,
  vengeancePower: 2,
  placementGuardBlock: 2,
  opportunistPower: 2,
  keenEdgePower: 2,
  backstabPower: COMMAND_POWER_BY_RARITY.common,
  freshEdgePower: COMMAND_POWER_BY_RARITY.common,
  sharpenedPipsPower: COMMAND_POWER_BY_RARITY.common,
  sharpenedPipsMinLevel: 3,
  rallyPower: COMMAND_POWER_BY_RARITY.common,
  rallyMaxLevel: 2,
  fieldPromotionMaxLevel: 3,
  staggeringDelay: 2,
  leechingStrikeHeal: 4,
  corePlatingHeal: 3,
  corePlatingMaxHp: 1,
  fieldRepairHeal: 4,
  coreWard: 1,
  sidestepGuardBlock: 1,
  mergeWardCharges: 1,
  cornerPocketPower: 1,
  killersStrideCharges: 1,
  intimidatingKillStagger: 2,
  coreSentinelBlock: 2,
  brawlerPower: 2,
  toeToToeBlock: 2,
  pressForwardStrideCharges: 1,
  intoTheBreachExtraActions: 1,
  holdTheLineBlock: 3,
  holdTheLineWard: 1,
  lastPushMaxHp: 1,
  lastPushPower: COMMAND_POWER_BY_RARITY.rare,
  lastPushBlock: 2,
  tacticalReserveExtraActions: 1,
  rackTuneValue: 3,
  cleanSlateRackValue: 3,
  carePackageOfferCount: 3,
  waveMendingHeal: 1,
  leapfrogLineDamage: 1,
  mergeLineDamage: 1,
  deathBlastMaxHp: 3,
  deathBlastDamage: 1,
  formationPower: 2,
  strideByDamage: 2,
  salvageRackSteps: 2,
  giantSlayerPower: 2,
  giantSlayerMaxDieLevel: 2,
  giantSlayerMinEnemyMaxHp: 3,
  coreRetributionDamage: 2,
  patientEdgePower: 1,
  skyDiveStrideCharges: 1,
  combatExperienceTargetLevel: 1,
  wildMergeCharges: 1,
  expansionOfferChance: 0.15,
  warpathPower: 2,
  ironhideDamageReduction: 1,
  sanguineRiteHeal: 2,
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

const TACTIC_SEEDS: readonly Omit<TacticDef, 'rarity'>[] = [
  {
    id: 'leapfrogMomentum',
    name: 'Leapfrog Momentum',
    icon: '⤴',
    category: 'catalyst',
    description: `On jump: jumper gains +${TACTIC_TUNING.leapfrogMomentumPower} power on its next attack.`,
  },
  {
    id: 'leapfrogShockwave',
    name: 'Leapfrog Shockwave',
    icon: '⚡',
    category: 'catalyst',
    description: `On jump over a friendly die: each hopped die gains +${TACTIC_TUNING.leapfrogShockwavePower} power on its next attack.`,
  },
  {
    id: 'leapfrogVitality',
    name: 'Leapfrog Vitality',
    icon: '💚',
    category: 'catalyst',
    description: `On jump: heal the jumper and hopped dice ${TACTIC_TUNING.leapfrogVitalityHeal} HP; Core jumps heal only the jumper.`,
  },
  {
    id: 'highGround',
    name: 'High Ground',
    icon: '⛰️',
    category: 'catalyst',
    description: `Attacks from above: +${TACTIC_TUNING.highGroundBonus} damage per target.`,
  },
  {
    id: 'plunge',
    name: 'Plunge',
    icon: '🗡️',
    category: 'catalyst',
    description: `On attack from above: heal ${TACTIC_TUNING.plungeHeal} HP.`,
  },
  {
    id: 'executionersChain',
    name: "Executioner's Chain",
    icon: '⛓️',
    category: 'catalyst',
    description: `On kill: killer gains +${TACTIC_TUNING.executionersChainPower} power on its next attack.`,
  },
  {
    id: 'bloodiedFury',
    name: 'Bloodied Fury',
    icon: '🔥',
    category: 'catalyst',
    description: `On damage taken: +${TACTIC_TUNING.bloodiedFuryPower} power on the die's next attack.`,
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
    description: `On merge: deal ${TACTIC_TUNING.mergeBlastDamage} damage to enemies in the 8 adjacent cells.`,
  },
  {
    id: 'rampage',
    name: 'Rampage',
    icon: '💪',
    category: 'catalyst',
    description: `Level 1 dice: +${TACTIC_TUNING.rampagePower} power for each consecutive attack; resets on a turn without attacking.`,
  },
  {
    id: 'counterweight',
    name: 'Counterweight',
    icon: '⚖️',
    category: 'catalyst',
    description: `When Block or Ward absorbs a hit: +${TACTIC_TUNING.counterweightPower} power on the die's next attack.`,
  },
  {
    id: 'soulHarvest',
    name: 'Soul Harvest',
    icon: '🌾',
    category: 'catalyst',
    description: `On enemy death: dice on the 8 adjacent cells gain +${TACTIC_TUNING.soulHarvestPower} power on their next attack.`,
  },
  {
    id: 'deathThroes',
    name: 'Death Throes',
    icon: '☠️',
    category: 'catalyst',
    description: `On friendly die death: dice on the 8 adjacent cells gain +${TACTIC_TUNING.deathThroesPower} power on their next attack.`,
  },
  {
    id: 'vengeance',
    name: 'Vengeance',
    icon: '⚔️',
    category: 'catalyst',
    description: `On friendly die death: other dice gain +${TACTIC_TUNING.vengeancePower} power on their next attack.`,
  },
  {
    id: 'placementGuard',
    name: 'Placement Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `On rack placement: Block ${TACTIC_TUNING.placementGuardBlock} on the die's next hit.`,
  },
  {
    id: 'opportunist',
    name: 'Opportunist',
    icon: '🗡️',
    category: 'catalyst',
    description: `Attack from outside the target's path: +${TACTIC_TUNING.opportunistPower} power on the die's next attack.`,
  },
  {
    id: 'keenEdge',
    name: 'Keen Edge',
    icon: '✨',
    category: 'catalyst',
    description: `On attack at full HP: +${TACTIC_TUNING.keenEdgePower} power on the die's next attack.`,
  },
  {
    id: 'corePlating',
    name: 'Core Plating',
    icon: '🧱',
    category: 'catalyst',
    description: 'On wave clear: Core max HP +1 and heals 3 HP.',
  },
  {
    id: 'heavyPips',
    name: 'Heavy Pips',
    icon: '🎲',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.heavyPipsMinLevel}+ dice get +${TACTIC_TUNING.heavyPipsPower} power.`,
  },
  {
    id: 'reinforcedPips',
    name: 'Reinforced Pips',
    icon: '⚙️',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.reinforcedPipsMinLevel}+ dice get +${TACTIC_TUNING.reinforcedPipsPower} power.`,
  },
  {
    id: 'titanPips',
    name: 'Titan Pips',
    icon: '💎',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.titanPipsMinLevel}+ dice get +${TACTIC_TUNING.titanPipsPower} power.`,
  },
  {
    id: 'lastStand',
    name: 'Last Stand',
    icon: '💀',
    category: 'catalyst',
    description: `At ${TACTIC_TUNING.lastStandMaxHp} HP: +${TACTIC_TUNING.lastStandPower} power on attacks.`,
  },
  {
    id: 'leapfrogStep',
    name: 'Leapfrog Step',
    icon: '⤴',
    category: 'catalyst',
    description: `On jump: jumper gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
  },
  {
    id: 'leapfrogRelay',
    name: 'Leapfrog Relay',
    icon: '⚡',
    category: 'catalyst',
    description: `On jump over a friendly die: each hopped die gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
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
    description: `Wave start: ${TACTIC_TUNING.headStartExtraActions} extra actions before enemies count down.`,
  },
  {
    id: 'killChain',
    name: 'Kill Chain',
    icon: '⛓️',
    category: 'catalyst',
    description: `On kill: gain ${TACTIC_TUNING.killChainExtraActions} extra action.`,
  },
  {
    id: 'coreSurge',
    name: 'Core Surge',
    icon: '💥',
    category: 'catalyst',
    description: `On Core damage: gain ${TACTIC_TUNING.coreSurgeExtraActions} extra action.`,
  },
  {
    id: 'coreStride',
    name: 'Core Stride',
    icon: '👟',
    category: 'catalyst',
    description: `Dice adjacent to the Core have Stride ${TACTIC_TUNING.positionalStrideDistance}.`,
  },
  {
    id: 'cornerStride',
    name: 'Corner Stride',
    icon: '📐',
    category: 'catalyst',
    description: `Corner dice have Stride ${TACTIC_TUNING.positionalStrideDistance}.`,
  },
  {
    id: 'cornerCut',
    name: 'Corner Cut',
    icon: '↗',
    category: 'catalyst',
    description: 'Corner dice can move 1 cell diagonally.',
  },
  {
    id: 'sidestepGuard',
    name: 'Sidestep Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `Attack from outside the target's path: Block ${TACTIC_TUNING.sidestepGuardBlock} on the die's next hit.`,
  },
  {
    id: 'mergeWard',
    name: 'Merge Ward',
    icon: '🔮',
    category: 'catalyst',
    description: `On merge: merged die gains Ward ${TACTIC_TUNING.mergeWardCharges}.`,
  },
  {
    id: 'cornerPocket',
    name: 'Corner Pocket',
    icon: '🎯',
    category: 'catalyst',
    description: `Corner dice get +${TACTIC_TUNING.cornerPocketPower} power on attacks.`,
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
    description: `On kill: enemies on the 8 adjacent cells gain +${TACTIC_TUNING.intimidatingKillStagger} countdown.`,
  },
  {
    id: 'coreSentinel',
    name: 'Core Sentinel',
    icon: '🏰',
    category: 'catalyst',
    description: `Wave start: dice adjacent to the Core gain Block ${TACTIC_TUNING.coreSentinelBlock} on their next hit.`,
  },
  {
    id: 'brawler',
    name: 'Brawler',
    icon: '🥊',
    category: 'catalyst',
    description: `Attack from inside the target's path: +${TACTIC_TUNING.brawlerPower} power on the die's next attack.`,
  },
  {
    id: 'toeToToe',
    name: 'Toe to Toe',
    icon: '🛡️',
    category: 'catalyst',
    description: `Attack from inside the target's path: Block ${TACTIC_TUNING.toeToToeBlock} on the die's next hit.`,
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
    description: `Attack from inside the target's path: gain ${TACTIC_TUNING.intoTheBreachExtraActions} extra action (once per attack).`,
  },
  {
    id: 'combatExperience',
    name: 'Combat Experience',
    icon: '🎖️',
    category: 'catalyst',
    description: `Level ${TACTIC_TUNING.combatExperienceTargetLevel} dice: a direct kill raises them to level ${TACTIC_TUNING.combatExperienceTargetLevel + 1} and heals to full (once per die).`,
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
    description: `Wave start: drop a care package on a random free tile. A die that reaches it opens a ${TACTIC_TUNING.carePackageOfferCount}-Command pick.`,
  },
  {
    id: 'leapfrogLine',
    name: 'Leapfrog Quake',
    icon: '🌪️',
    category: 'catalyst',
    description: `On leapfrog: deal ${TACTIC_TUNING.leapfrogLineDamage} damage to enemies in the full row or column of the leap; walls block it.`,
  },
  {
    id: 'mergeLine',
    name: 'Merge Fault',
    icon: '📏',
    category: 'catalyst',
    description: `On merge: deal ${TACTIC_TUNING.mergeLineDamage} damage to enemies in the full row or column in the merge direction; walls block it.`,
  },
  {
    id: 'deathBlast',
    name: 'Chain Reaction',
    icon: '💥',
    category: 'catalyst',
    description: `On death of an enemy with max HP ${TACTIC_TUNING.deathBlastMaxHp}+: deal ${TACTIC_TUNING.deathBlastDamage} damage to enemies in the 8 adjacent cells; this can chain.`,
  },
  {
    id: 'formation',
    name: 'Formation',
    icon: '🧱',
    category: 'catalyst',
    description: `Dice with another friendly die in their row, column, or adjacent cell get +${TACTIC_TUNING.formationPower} power.`,
  },
  {
    id: 'strideBy',
    name: 'Stride-By',
    icon: '💨',
    category: 'catalyst',
    description: `On a Stride move: deal ${TACTIC_TUNING.strideByDamage} damage to each enemy crossed.`,
  },
  {
    id: 'salvage',
    name: 'Rack Salvage',
    icon: '♻️',
    category: 'catalyst',
    description: `On friendly die death: advance the rack by ${TACTIC_TUNING.salvageRackSteps} fill step.`,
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
    description: `On Core damage: deal ${TACTIC_TUNING.coreRetributionDamage} damage to enemies in the 8 adjacent cells.`,
  },
  {
    id: 'patientEdge',
    name: 'Patient Edge',
    icon: '🧘',
    category: 'catalyst',
    description: `On wait: one random die on the bottom row gains +${TACTIC_TUNING.patientEdgePower} power on its next attack.`,
  },
  {
    id: 'skyDive',
    name: 'Sky Dive',
    icon: '🪂',
    category: 'catalyst',
    description: `On wait: one random die on the top row gains ${TACTIC_TUNING.skyDiveStrideCharges} Stride charge (Stride ${TACTIC_TUNING.tempStrideDistance}).`,
  },
  {
    id: 'warpath',
    name: 'Warpath',
    icon: '⚔️',
    category: 'tempCatalyst',
    description: `All dice gain +${TACTIC_TUNING.warpathPower} power on every attack until the wave ends.`,
  },
  {
    id: 'ironhide',
    name: 'Ironhide',
    icon: '🛡️',
    category: 'tempCatalyst',
    description: `All dice take ${TACTIC_TUNING.ironhideDamageReduction} less damage from every hit until the wave ends.`,
  },
  {
    id: 'sanguineRite',
    name: 'Sanguine Rite',
    icon: '🩸',
    category: 'tempCatalyst',
    description: `On attack: the attacker heals ${TACTIC_TUNING.sanguineRiteHeal} HP if damage is dealt, until the wave ends.`,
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
    description: `All live dice gain Block ${TACTIC_TUNING.bulwarkBlock} on their next hit.`,
  },
  {
    id: 'aegis',
    name: 'Aegis',
    icon: '✨',
    category: 'command',
    description: `All live dice gain Ward ${TACTIC_TUNING.aegisWard}.`,
  },
  {
    id: 'fieldMending',
    name: 'Field Mending',
    icon: '🩹',
    category: 'command',
    description: 'Heal all live dice to full.',
  },
  {
    id: 'staggeringBlow',
    name: 'Staggering Blow',
    icon: '💫',
    category: 'command',
    description: `Each live die's next attack adds +${TACTIC_TUNING.staggeringDelay} countdown to enemies hit.`,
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
    description: `Each live die's next attack only: +${TACTIC_TUNING.backstabPower} power from outside the target's path.`,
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
    description: `All live dice gain 1 Stride charge: move up to ${TACTIC_TUNING.tempStrideDistance} cells in a line; only walls block.`,
  },
  {
    id: 'longReach',
    name: 'Long Reach',
    icon: '↗',
    category: 'command',
    description: `All live dice gain 1 diagonal-attack charge; usable at level ${TACTIC_TUNING.diagonalMinLevel}+.`,
  },
  {
    id: 'piercingTips',
    name: 'Piercing Tips',
    icon: '➤',
    category: 'command',
    description: `All live dice gain 1 Pierce charge; usable at level ${TACTIC_TUNING.pierceMinLevel}+.`,
  },
  {
    id: 'holdTheLine',
    name: 'Hold the Line',
    icon: '🛡️',
    category: 'command',
    description: `Live dice adjacent to the Core gain Block ${TACTIC_TUNING.holdTheLineBlock} and Ward ${TACTIC_TUNING.holdTheLineWard} on their next hit.`,
  },
  {
    id: 'lastPush',
    name: 'Last Push',
    icon: '💥',
    category: 'command',
    description: `Live dice at ${TACTIC_TUNING.lastPushMaxHp} HP: +${TACTIC_TUNING.lastPushPower} power on their next attack and Block ${TACTIC_TUNING.lastPushBlock} on their next hit.`,
  },
  {
    id: 'cleanSlate',
    name: 'Clean Slate',
    icon: '🧹',
    category: 'command',
    description: `Destroy all live dice; every rack slot becomes a level ${TACTIC_TUNING.cleanSlateRackValue} die.`,
  },
  {
    id: 'airDrop',
    name: 'Air Drop',
    icon: '🚁',
    category: 'command',
    description: `Drop a care package on a random free tile; a die that reaches it opens a ${TACTIC_TUNING.carePackageOfferCount}-Command pick.`,
  },
  {
    id: 'wildMerge',
    name: 'Wild Merge',
    icon: '🔀',
    category: 'command',
    description: `The lowest-level live die gains one Wild Merge: its next merge can combine any two levels and raises the higher level by 1.`,
  },
  {
    id: 'rackSurge',
    name: 'Rack Surge',
    icon: '⚡',
    category: 'field',
    description: 'Advance each empty rack slot by 1 fill step.',
  },
  {
    id: 'loadedDice',
    name: 'Loaded Dice',
    icon: '🎲',
    category: 'field',
    description: 'Fill the first empty rack slot with a 3.',
  },
  {
    id: 'coreWard',
    name: 'Core Ward',
    icon: '🛡️',
    category: 'field',
    description: 'The Core gains Ward 1.',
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
    description: `Gain ${TACTIC_TUNING.tacticalReserveExtraActions} extra action for the next wave.`,
  },
  {
    id: 'rackTune',
    name: 'Rack Tune',
    icon: '🎲',
    category: 'field',
    description: `Upgrade the first ready rack die below ${TACTIC_TUNING.rackTuneValue} to ${TACTIC_TUNING.rackTuneValue}.`,
  },
];

export const TACTIC_RARITY_BY_ID: Record<TacticId, TacticRarity> = {
  leapfrogMomentum: 'common',
  leapfrogShockwave: 'rare',
  leapfrogVitality: 'rare',
  leapfrogStep: 'common',
  leapfrogRelay: 'common',
  highGround: 'common',
  plunge: 'common',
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
  waveRunner: 'rare',
  recoveryStride: 'common',
  headStart: 'epic',
  killChain: 'epic',
  coreSurge: 'rare',
  coreStride: 'rare',
  cornerStride: 'rare',
  cornerCut: 'rare',
  sidestepGuard: 'rare',
  mergeWard: 'rare',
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
  strideBy: 'rare',
  salvage: 'rare',
  giantSlayer: 'rare',
  coreRetribution: 'rare',
  patientEdge: 'rare',
  skyDive: 'rare',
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
  airDrop: 'rare',
  wildMerge: 'rare',
  rackSurge: 'common',
  loadedDice: 'common',
  coreWard: 'rare',
  fieldRepair: 'common',
  tacticalReserve: 'rare',
  rackTune: 'common',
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

export function hasTempCatalyst(
  state: Pick<GameState, 'tempCatalysts'>,
  id: TempCatalystId,
): boolean {
  return state.tempCatalysts.includes(id);
}

export function getTempCatalystDamageReduction(state: GameState): number {
  return isEndless(state) && hasTempCatalyst(state, 'ironhide')
    ? TACTIC_TUNING.ironhideDamageReduction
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

export function isTacticAvailable(state: GameState, def: TacticDef): boolean {
  if (def.category === 'catalyst') {
    return !state.catalysts.includes(def.id as CatalystId);
  }
  switch (def.id) {
    case 'fieldRepair':
      return state.core.hp < state.core.maxHp;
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
      (total, def) => total + TACTIC_RARITY_WEIGHTS[def.rarity],
      0,
    );
    let roll = next() * totalWeight;
    for (const def of candidates) {
      roll -= TACTIC_RARITY_WEIGHTS[def.rarity];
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
        (total, def) => total + TACTIC_RARITY_WEIGHTS[def.rarity],
        0,
      );
      let roll = expansionNext() * expansionTotalWeight;
      let expansionPick = expansionAvailable[expansionAvailable.length - 1];
      for (const def of expansionAvailable) {
        roll -= TACTIC_RARITY_WEIGHTS[def.rarity];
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

function advanceRackStep(state: GameState, slotIndex: number, events: GameEvent[]): void {
  const slot = state.rack[slotIndex];
  if (!slot || slot.die !== null) {
    return;
  }
  slot.fillTurns = Math.min(BALANCE.rackFillTurns, slot.fillTurns + 1);
  if (slot.fillTurns >= BALANCE.rackFillTurns) {
    const roll = rollDie(state.rngState);
    state.rngState = roll.state;
    slot.die = roll.value;
    slot.fillTurns = 0;
    events.push({ type: 'rackSlotFilled', slot: slotIndex, value: roll.value });
  }
}

/** Applies a drafted tactic to an already-cloned state. */
export function applyTactic(state: GameState, tacticId: TacticId, events: GameEvent[]): void {
  const def = getTacticDef(tacticId);
  if (def.category === 'catalyst') {
    if (!state.catalysts.includes(tacticId as CatalystId)) {
      state.catalysts.push(tacticId as CatalystId);
    }
    return;
  }
  if (def.category === 'tempCatalyst') {
    const tempId = tacticId as TempCatalystId;
    if (!state.tempCatalysts.includes(tempId)) {
      state.tempCatalysts.push(tempId);
    }
    return;
  }

  const grouped = new Map<TacticTriggerEffectKind, TacticTriggerTarget[]>();
  const addTarget = (kind: TacticTriggerEffectKind, target: TacticTriggerTarget): void => {
    const existing = grouped.get(kind);
    if (existing) {
      existing.push(target);
    } else {
      grouped.set(kind, [target]);
    }
  };

  for (const die of state.dice) {
    switch (tacticId) {
      case 'battleCry':
        die.buffs.powerNext += TACTIC_TUNING.battleCryPower;
        addTarget('power', dieTriggerTarget(die, TACTIC_TUNING.battleCryPower));
        break;
      case 'bulwark':
        die.buffs.blockNext += TACTIC_TUNING.bulwarkBlock;
        addTarget('block', dieTriggerTarget(die, TACTIC_TUNING.bulwarkBlock));
        break;
      case 'aegis':
        die.buffs.wardNext += TACTIC_TUNING.aegisWard;
        addTarget('ward', dieTriggerTarget(die, TACTIC_TUNING.aegisWard));
        break;
      case 'fieldMending': {
        const healed = die.level - die.hp;
        die.hp = die.level;
        if (healed > 0) {
          addTarget('heal', dieTriggerTarget(die, healed));
        }
        break;
      }
      case 'staggeringBlow':
        die.buffs.staggerNext += TACTIC_TUNING.staggeringDelay;
        addTarget('stagger', dieTriggerTarget(die, TACTIC_TUNING.staggeringDelay));
        break;
      case 'leechingStrike':
        die.buffs.leechNext += TACTIC_TUNING.leechingStrikeHeal;
        addTarget('leech', dieTriggerTarget(die, TACTIC_TUNING.leechingStrikeHeal));
        break;
      case 'backstab':
        die.buffs.backstabNext += TACTIC_TUNING.backstabPower;
        addTarget('backstab', dieTriggerTarget(die, TACTIC_TUNING.backstabPower));
        break;
      case 'freshEdge':
        if (die.hp === die.level) {
          die.buffs.powerNext += TACTIC_TUNING.freshEdgePower;
          addTarget('power', dieTriggerTarget(die, TACTIC_TUNING.freshEdgePower));
        }
        break;
      case 'sharpenedPips':
        if (die.level >= TACTIC_TUNING.sharpenedPipsMinLevel) {
          die.buffs.powerNext += TACTIC_TUNING.sharpenedPipsPower;
          addTarget('power', dieTriggerTarget(die, TACTIC_TUNING.sharpenedPipsPower));
        }
        break;
      case 'rally':
        if (die.level <= TACTIC_TUNING.rallyMaxLevel) {
          die.buffs.powerNext += TACTIC_TUNING.rallyPower;
          addTarget('power', dieTriggerTarget(die, TACTIC_TUNING.rallyPower));
        }
        break;
      case 'fieldPromotion':
        if (die.level < TACTIC_TUNING.fieldPromotionMaxLevel) {
          die.level += 1;
          die.hp = die.level;
          die.buffs.rampageStreak = 0;
          addTarget('promote', dieTriggerTarget(die, die.level));
        }
        break;
      case 'holdTheLine':
        if (isAdjacentToCore(state, die.pos)) {
          die.buffs.blockNext += TACTIC_TUNING.holdTheLineBlock;
          die.buffs.wardNext += TACTIC_TUNING.holdTheLineWard;
          addTarget('block', dieTriggerTarget(die, TACTIC_TUNING.holdTheLineBlock));
          addTarget('ward', dieTriggerTarget(die, TACTIC_TUNING.holdTheLineWard));
        }
        break;
      case 'lastPush':
        if (die.hp <= TACTIC_TUNING.lastPushMaxHp) {
          die.buffs.powerNext += TACTIC_TUNING.lastPushPower;
          die.buffs.blockNext += TACTIC_TUNING.lastPushBlock;
          addTarget('power', dieTriggerTarget(die, TACTIC_TUNING.lastPushPower));
          addTarget('block', dieTriggerTarget(die, TACTIC_TUNING.lastPushBlock));
        }
        break;
      case 'windStep':
        die.buffs.strideCharges += 1;
        addTarget('stride', dieTriggerTarget(die, 1, 'Stride ×1'));
        break;
      case 'longReach':
        die.buffs.diagonalCharges += 1;
        addTarget('diagonal', dieTriggerTarget(die, 1, 'Diagonal ×1'));
        break;
      case 'piercingTips':
        die.buffs.pierceCharges += 1;
        addTarget('pierce', dieTriggerTarget(die, 1, 'Pierce ×1'));
        break;
      default:
        break;
    }
  }

  switch (tacticId) {
    case 'rackSurge': {
      const before = state.rack.map((slot) => ({ ...slot }));
      for (let index = 0; index < state.rack.length; index += 1) {
        advanceRackStep(state, index, events);
      }
      state.rack.forEach((slot, index) => {
        const previous = before[index];
        if (
          !slot ||
          !previous ||
          (slot.die === previous.die && slot.fillTurns === previous.fillTurns)
        ) {
          return;
        }
        addTarget('rackFill', rackTriggerTarget(index, slot.die ?? undefined));
      });
      break;
    }
    case 'loadedDice': {
      const slotIndex = state.rack.findIndex((slot) => slot.die === null);
      const slot = state.rack[slotIndex];
      if (slot) {
        slot.die = 3;
        slot.fillTurns = 0;
        events.push({ type: 'rackSlotFilled', slot: slotIndex, value: 3 });
        addTarget('rackFill', rackTriggerTarget(slotIndex, 3));
      }
      break;
    }
    case 'coreWard':
      state.core.wardNext += TACTIC_TUNING.coreWard;
      addTarget('ward', coreTriggerTarget(state.core.pos, TACTIC_TUNING.coreWard));
      break;
    case 'fieldRepair': {
      const before = state.core.hp;
      state.core.hp = Math.min(state.core.maxHp, state.core.hp + TACTIC_TUNING.fieldRepairHeal);
      const healed = state.core.hp - before;
      if (healed > 0) {
        addTarget('heal', coreTriggerTarget(state.core.pos, healed));
      }
      break;
    }
    case 'tacticalReserve':
      state.extraActions += TACTIC_TUNING.tacticalReserveExtraActions;
      addTarget('extraAction', actionTriggerTarget(TACTIC_TUNING.tacticalReserveExtraActions));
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
        addTarget('rackFill', rackTriggerTarget(index, TACTIC_TUNING.cleanSlateRackValue));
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
    default:
      break;
  }

  if (grouped.size > 0) {
    const effects: TacticTriggerEffect[] = [];
    for (const [kind, targets] of grouped) {
      effects.push({ kind, targets });
    }
    pushTacticTrigger(events, { kind: 'tactic', id: tacticId }, effects);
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

export function getNextTurnPower(die: PlayerDie): number {
  return die.buffs.powerNextTurn.reduce((total, entry) => total + entry.amount, 0);
}

/** Merges all temporary buffs from source into target, uncapped. */
export function combineDieBuffs(target: PlayerDie, source: PlayerDie): void {
  const a = target.buffs;
  const b = source.buffs;
  a.powerNext += b.powerNext;
  a.backstabNext += b.backstabNext;
  a.blockNext += b.blockNext;
  a.wardNext += b.wardNext;
  a.staggerNext += b.staggerNext;
  a.leechNext += b.leechNext;
  a.strideCharges += b.strideCharges;
  a.diagonalCharges += b.diagonalCharges;
  a.pierceCharges += b.pierceCharges;
  a.wildMergeCharges += b.wildMergeCharges;
  for (const entry of b.powerNextTurn) {
    addNextTurnPower(target, entry.amount, entry.expiresOnTurn);
  }
}

/** Clears all attack buffs consumed by one player-initiated attack. */
export function consumeAttackBuffs(die: PlayerDie): void {
  die.buffs.powerNext = 0;
  die.buffs.powerNextTurn = [];
  die.buffs.backstabNext = 0;
  die.buffs.staggerNext = 0;
  die.buffs.leechNext = 0;
}

/** Drops next-turn buffs once their target turn has ended. */
export function expireNextTurnBuffs(state: GameState): void {
  for (const die of state.dice) {
    die.buffs.powerNextTurn = die.buffs.powerNextTurn.filter(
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

/** Always-on base-power catalysts shown as a persistent +power badge on dice. */
export const PERSISTENT_POWER_CATALYSTS: readonly CatalystId[] = [
  'heavyPips',
  'reinforcedPips',
  'titanPips',
  'lastStand',
  'cornerPocket',
  'formation',
];

/** Passive per-hit catalysts that only flash their catalyst-rack chip. */
export const QUIET_TRIGGER_CATALYSTS: ReadonlySet<CatalystId> = new Set<CatalystId>([
  ...PERSISTENT_POWER_CATALYSTS,
  'highGround',
  'rampage',
  'giantSlayer',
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

export function getDieBasePower(state: GameState, die: PlayerDie): number {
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
  if (hasCatalyst(state, 'cornerPocket') && isCornerPos(state, die.pos)) {
    power += TACTIC_TUNING.cornerPocketPower;
  }
  if (hasCatalyst(state, 'formation') && hasFormationAlly(state, die)) {
    power += TACTIC_TUNING.formationPower;
  }
  if (hasTempCatalyst(state, 'warpath')) {
    power += TACTIC_TUNING.warpathPower;
  }
  return power;
}

/** Base-power bonus from always-on catalysts and temporary wave catalysts, for die badges and tooltips. */
export function getDiePersistentPowerBonus(state: GameState, die: PlayerDie): number {
  if (!isEndless(state)) {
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
  return {
    jump: true,
    diagonal:
      die.buffs.diagonalCharges > 0 && die.level >= TACTIC_TUNING.diagonalMinLevel,
    pierce: die.buffs.pierceCharges > 0 && die.level >= TACTIC_TUNING.pierceMinLevel,
    armor: 0,
    stride,
    strideDistance: stride
      ? Math.max(hasStrideCharge ? TACTIC_TUNING.tempStrideDistance : 0, positionalStride)
      : 0,
  };
}

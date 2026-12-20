import { BALANCE } from './balance';
import { nextRandom, rollDie } from './rng';
import { getLegacyDieAbilities, type DieAbilities } from './upgrades';
import type { GameEvent, GameState, PlayerDie, Pos } from './types';

export interface NextTurnPower {
  amount: number;
  expiresOnTurn: number;
}

export interface DieBuffs {
  /** Power added to the next player-initiated attack whenever it happens. */
  powerNext: number;
  /** Power valid only on the immediately following player turn. */
  powerNextTurn: NextTurnPower[];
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
}

export function emptyDieBuffs(): DieBuffs {
  return {
    powerNext: 0,
    powerNextTurn: [],
    backstabNext: 0,
    blockNext: 0,
    wardNext: 0,
    staggerNext: 0,
    leechNext: 0,
    strideCharges: 0,
    diagonalCharges: 0,
    pierceCharges: 0,
  };
}

export type TacticCategory = 'catalyst' | 'command' | 'field';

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
  | 'intoTheBreach';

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
  | 'lastPush';

export type FieldId =
  | 'rackSurge'
  | 'loadedDice'
  | 'coreWard'
  | 'fieldRepair'
  | 'tacticalReserve'
  | 'rackTune';

export type TacticId = CatalystId | CommandId | FieldId;

export interface TacticDef {
  id: TacticId;
  name: string;
  icon: string;
  category: TacticCategory;
  rarity: TacticRarity;
  description: string;
}

export const TACTIC_TUNING = {
  offerCount: 3,
  diagonalMinLevel: 2,
  pierceMinLevel: 3,
  tempStrideDistance: 3,
  positionalStrideDistance: 5,
  battleCryPower: 4,
  bulwarkBlock: 4,
  aegisWard: 1,
  leapfrogMomentumPower: 6,
  leapfrogShockwavePower: 6,
  leapfrogVitalityHeal: 3,
  leapfrogStrideCharges: 1,
  waveRunnerStrideCharges: 1,
  recoveryStrideCharges: 1,
  headStartExtraActions: 2,
  killChainExtraActions: 1,
  coreSurgeExtraActions: 1,
  heavyPipsMinLevel: 3,
  heavyPipsPower: 1,
  lastStandMaxHp: 1,
  lastStandPower: 2,
  highGroundBonus: 2,
  plungeHeal: 2,
  executionersChainPower: 3,
  bloodiedFuryPower: 4,
  mergePulsePower: 3,
  rampagePower: 3,
  counterweightPower: 4,
  soulHarvestPower: 3,
  deathThroesPower: 4,
  vengeancePower: 3,
  placementGuardBlock: 2,
  opportunistPower: 3,
  keenEdgePower: 3,
  backstabPower: 5,
  freshEdgePower: 5,
  sharpenedPipsPower: 5,
  sharpenedPipsMinLevel: 3,
  rallyPower: 5,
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
  lastPushPower: 4,
  lastPushBlock: 2,
  tacticalReserveExtraActions: 1,
  rackTuneValue: 3,
} as const;

export const TACTIC_CATEGORY_LABELS: Record<TacticCategory, string> = {
  catalyst: 'Catalyst',
  command: 'Command',
  field: 'Field',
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
    description: `When a die jumps over a die or the Core, the jumper gains +${TACTIC_TUNING.leapfrogMomentumPower} power on its next attack.`,
  },
  {
    id: 'leapfrogShockwave',
    name: 'Leapfrog Shockwave',
    icon: '⚡',
    category: 'catalyst',
    description: `When a die jumps over a friendly die, the hopped-over die gains +${TACTIC_TUNING.leapfrogShockwavePower} power on its next attack.`,
  },
  {
    id: 'leapfrogVitality',
    name: 'Leapfrog Vitality',
    icon: '💚',
    category: 'catalyst',
    description: `When a die jumps, heal the jumper ${TACTIC_TUNING.leapfrogVitalityHeal} HP and the hopped-over friendly die ${TACTIC_TUNING.leapfrogVitalityHeal} HP. Jumping over the Core heals only the jumper.`,
  },
  {
    id: 'highGround',
    name: 'High Ground',
    icon: '⛰️',
    category: 'catalyst',
    description: `Player-initiated attacks against enemies below the attacker (larger row index) deal +${TACTIC_TUNING.highGroundBonus} damage per target.`,
  },
  {
    id: 'plunge',
    name: 'Plunge',
    icon: '🗡️',
    category: 'catalyst',
    description: `When a die attacks an enemy from above, heal the attacker ${TACTIC_TUNING.plungeHeal} HP if it survives.`,
  },
  {
    id: 'executionersChain',
    name: "Executioner's Chain",
    icon: '⛓️',
    category: 'catalyst',
    description: `When a die’s player-initiated attack kills an enemy, the killer gains +${TACTIC_TUNING.executionersChainPower} power on its next attack per kill.`,
  },
  {
    id: 'bloodiedFury',
    name: 'Bloodied Fury',
    icon: '🔥',
    category: 'catalyst',
    description: `When a die takes damage and survives, it gains +${TACTIC_TUNING.bloodiedFuryPower} power on its next attack.`,
  },
  {
    id: 'mergePulse',
    name: 'Merge Pulse',
    icon: '💥',
    category: 'catalyst',
    description: `When two dice merge, the merged die gains +${TACTIC_TUNING.mergePulsePower} power on its next-turn attack.`,
  },
  {
    id: 'rampage',
    name: 'Rampage',
    icon: '💪',
    category: 'catalyst',
    description: `When a die makes a player-initiated attack and survives, it gains +${TACTIC_TUNING.rampagePower} power on its next attack.`,
  },
  {
    id: 'counterweight',
    name: 'Counterweight',
    icon: '⚖️',
    category: 'catalyst',
    description: `When a die’s Block or Ward absorbs a damaging hit, that die gains +${TACTIC_TUNING.counterweightPower} power on its next attack.`,
  },
  {
    id: 'soulHarvest',
    name: 'Soul Harvest',
    icon: '🌾',
    category: 'catalyst',
    description: `When any enemy dies, dice on the 8 adjacent cells gain +${TACTIC_TUNING.soulHarvestPower} power on their next attack.`,
  },
  {
    id: 'deathThroes',
    name: 'Death Throes',
    icon: '☠️',
    category: 'catalyst',
    description: `When any friendly die dies, dice on the 8 adjacent cells gain +${TACTIC_TUNING.deathThroesPower} power on their next attack.`,
  },
  {
    id: 'vengeance',
    name: 'Vengeance',
    icon: '⚔️',
    category: 'catalyst',
    description: `When any friendly die dies, all remaining dice gain +${TACTIC_TUNING.vengeancePower} power on their next attack.`,
  },
  {
    id: 'placementGuard',
    name: 'Placement Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `When a die is placed from the rack, it gains Block ${TACTIC_TUNING.placementGuardBlock} on its next damaging hit.`,
  },
  {
    id: 'opportunist',
    name: 'Opportunist',
    icon: '🗡️',
    category: 'catalyst',
    description: `When a die attacks an enemy from outside that enemy’s locked attack path, it gains +${TACTIC_TUNING.opportunistPower} power on its next attack.`,
  },
  {
    id: 'keenEdge',
    name: 'Keen Edge',
    icon: '✨',
    category: 'catalyst',
    description: `When a die at full HP attacks, it gains +${TACTIC_TUNING.keenEdgePower} power on its next attack.`,
  },
  {
    id: 'corePlating',
    name: 'Core Plating',
    icon: '🧱',
    category: 'catalyst',
    description: 'When a wave is cleared, Core max HP +1 and the Core heals 3 HP.',
  },
  {
    id: 'heavyPips',
    name: 'Heavy Pips',
    icon: '🎲',
    category: 'catalyst',
    description: `Dice of level ${TACTIC_TUNING.heavyPipsMinLevel}+ get +${TACTIC_TUNING.heavyPipsPower} power.`,
  },
  {
    id: 'lastStand',
    name: 'Last Stand',
    icon: '💀',
    category: 'catalyst',
    description: `While a die has ${TACTIC_TUNING.lastStandMaxHp} HP left, it gets +${TACTIC_TUNING.lastStandPower} power on attacks.`,
  },
  {
    id: 'leapfrogStep',
    name: 'Leapfrog Step',
    icon: '⤴',
    category: 'catalyst',
    description: `When a die leapfrogs, the jumper gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
  },
  {
    id: 'leapfrogRelay',
    name: 'Leapfrog Relay',
    icon: '⚡',
    category: 'catalyst',
    description: `When a die leapfrogs over a friendly die, the hopped-over die gains ${TACTIC_TUNING.leapfrogStrideCharges} Stride charge.`,
  },
  {
    id: 'waveRunner',
    name: 'Wave Runner',
    icon: '🌊',
    category: 'catalyst',
    description: `At the start of each wave, all live dice gain ${TACTIC_TUNING.waveRunnerStrideCharges} Stride charge.`,
  },
  {
    id: 'recoveryStride',
    name: 'Recovery Stride',
    icon: '👟',
    category: 'catalyst',
    description: `When a die takes damage and survives, it gains ${TACTIC_TUNING.recoveryStrideCharges} Stride charge.`,
  },
  {
    id: 'headStart',
    name: 'Head Start',
    icon: '⚡',
    category: 'catalyst',
    description: `At the start of each wave, you get ${TACTIC_TUNING.headStartExtraActions} extra actions before enemies count down.`,
  },
  {
    id: 'killChain',
    name: 'Kill Chain',
    icon: '⛓️',
    category: 'catalyst',
    description: `When a die’s attack kills an enemy, you get ${TACTIC_TUNING.killChainExtraActions} extra action per enemy killed.`,
  },
  {
    id: 'coreSurge',
    name: 'Core Surge',
    icon: '💥',
    category: 'catalyst',
    description: `When the Core takes damage, you get ${TACTIC_TUNING.coreSurgeExtraActions} extra action per damaging hit.`,
  },
  {
    id: 'coreStride',
    name: 'Core Stride',
    icon: '👟',
    category: 'catalyst',
    description: `Dice adjacent to the Core have a Stride charge with distance ${TACTIC_TUNING.positionalStrideDistance} while standing there.`,
  },
  {
    id: 'cornerStride',
    name: 'Corner Stride',
    icon: '📐',
    category: 'catalyst',
    description: `Dice in grid corners have a Stride charge with distance ${TACTIC_TUNING.positionalStrideDistance} while standing there.`,
  },
  {
    id: 'cornerCut',
    name: 'Corner Cut',
    icon: '↗',
    category: 'catalyst',
    description: 'Dice in grid corners can move one cell diagonally into a valid empty cell.',
  },
  {
    id: 'sidestepGuard',
    name: 'Sidestep Guard',
    icon: '🛡️',
    category: 'catalyst',
    description: `When a die attacks an enemy from outside that enemy’s locked attack path and survives, it gains Block ${TACTIC_TUNING.sidestepGuardBlock} on its next damaging hit.`,
  },
  {
    id: 'mergeWard',
    name: 'Merge Ward',
    icon: '🔮',
    category: 'catalyst',
    description: `When two dice merge, the merged die gains Ward ${TACTIC_TUNING.mergeWardCharges}: fully negate its next damaging hit once.`,
  },
  {
    id: 'cornerPocket',
    name: 'Corner Pocket',
    icon: '🎯',
    category: 'catalyst',
    description: `Dice in grid corners get +${TACTIC_TUNING.cornerPocketPower} power on attacks.`,
  },
  {
    id: 'killersStride',
    name: "Killer's Stride",
    icon: '👟',
    category: 'catalyst',
    description: `When a die’s player-initiated attack kills at least one enemy and the die survives, it gains ${TACTIC_TUNING.killersStrideCharges} Stride charge (once per attack).`,
  },
  {
    id: 'intimidatingKill',
    name: 'Intimidating Kill',
    icon: '💫',
    category: 'catalyst',
    description: `When a die’s attack kills an enemy, other enemies on the 8 adjacent cells gain +${TACTIC_TUNING.intimidatingKillStagger} countdown.`,
  },
  {
    id: 'coreSentinel',
    name: 'Core Sentinel',
    icon: '🏰',
    category: 'catalyst',
    description: `At the start of each wave, live dice adjacent to the Core gain Block ${TACTIC_TUNING.coreSentinelBlock} on their next damaging hit.`,
  },
  {
    id: 'brawler',
    name: 'Brawler',
    icon: '🥊',
    category: 'catalyst',
    description: `When a die attacks an enemy inside that enemy’s locked attack path and survives, it gains +${TACTIC_TUNING.brawlerPower} power on its next attack.`,
  },
  {
    id: 'toeToToe',
    name: 'Toe to Toe',
    icon: '🛡️',
    category: 'catalyst',
    description: `When a die attacks an enemy inside that enemy’s locked attack path and survives, it gains Block ${TACTIC_TUNING.toeToToeBlock} on its next damaging hit.`,
  },
  {
    id: 'pressForward',
    name: 'Press Forward',
    icon: '👟',
    category: 'catalyst',
    description: `When a die attacks an enemy inside that enemy’s locked attack path and survives, it gains ${TACTIC_TUNING.pressForwardStrideCharges} Stride charge.`,
  },
  {
    id: 'intoTheBreach',
    name: 'Into the Breach',
    icon: '🚀',
    category: 'catalyst',
    description: `When a die attacks an enemy inside that enemy’s locked attack path and survives, you get ${TACTIC_TUNING.intoTheBreachExtraActions} extra action (once per attack).`,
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
    description: `All live dice gain Block ${TACTIC_TUNING.bulwarkBlock} on their next damaging hit.`,
  },
  {
    id: 'aegis',
    name: 'Aegis',
    icon: '✨',
    category: 'command',
    description: `All live dice gain Ward ${TACTIC_TUNING.aegisWard}: fully negate their next damaging hit once.`,
  },
  {
    id: 'fieldMending',
    name: 'Field Mending',
    icon: '🩹',
    category: 'command',
    description: 'Heal all live dice to full HP.',
  },
  {
    id: 'staggeringBlow',
    name: 'Staggering Blow',
    icon: '💫',
    category: 'command',
    description: `Each die’s next attack adds +${TACTIC_TUNING.staggeringDelay} countdown to every enemy it hits.`,
  },
  {
    id: 'leechingStrike',
    name: 'Leeching Strike',
    icon: '🩸',
    category: 'command',
    description: `Each die’s next attack heals the attacker ${TACTIC_TUNING.leechingStrikeHeal} HP if it deals damage (once per attack, if the attacker survives).`,
  },
  {
    id: 'backstab',
    name: 'Backstab',
    icon: '🗡️',
    category: 'command',
    description: `Each die’s next attack gets +${TACTIC_TUNING.backstabPower} power if made from outside the target’s locked attack path; consumed on the next attack regardless.`,
  },
  {
    id: 'freshEdge',
    name: 'Fresh Edge',
    icon: '✨',
    category: 'command',
    description: `Full-health live dice gain +${TACTIC_TUNING.freshEdgePower} power on their next attack.`,
  },
  {
    id: 'sharpenedPips',
    name: 'Sharpened Pips',
    icon: '✳',
    category: 'command',
    description: `Live dice with power ${TACTIC_TUNING.sharpenedPipsMinLevel}+ gain +${TACTIC_TUNING.sharpenedPipsPower} power on their next attack.`,
  },
  {
    id: 'rally',
    name: 'Rally',
    icon: '📣',
    category: 'command',
    description: `Live dice with power 1–${TACTIC_TUNING.rallyMaxLevel} gain +${TACTIC_TUNING.rallyPower} power on their next attack.`,
  },
  {
    id: 'fieldPromotion',
    name: 'Field Promotion',
    icon: '⬆️',
    category: 'command',
    description: `Upgrade all live dice below level ${TACTIC_TUNING.fieldPromotionMaxLevel} by 1 level and repair them to full HP.`,
  },
  {
    id: 'windStep',
    name: 'Wind Step',
    icon: '👟',
    category: 'command',
    description: `All live dice gain 1 Stride charge: move up to ${TACTIC_TUNING.tempStrideDistance} cells in a straight line through a clear path.`,
  },
  {
    id: 'longReach',
    name: 'Long Reach',
    icon: '↗',
    category: 'command',
    description: `All live dice gain 1 diagonal-attack charge; usable by dice with power ${TACTIC_TUNING.diagonalMinLevel}+.`,
  },
  {
    id: 'piercingTips',
    name: 'Piercing Tips',
    icon: '➤',
    category: 'command',
    description: `All live dice gain 1 Pierce-attack charge; usable by dice with power ${TACTIC_TUNING.pierceMinLevel}+.`,
  },
  {
    id: 'holdTheLine',
    name: 'Hold the Line',
    icon: '🛡️',
    category: 'command',
    description: `Live dice adjacent to the Core gain Block ${TACTIC_TUNING.holdTheLineBlock} and Ward ${TACTIC_TUNING.holdTheLineWard} on their next damaging hit.`,
  },
  {
    id: 'lastPush',
    name: 'Last Push',
    icon: '💥',
    category: 'command',
    description: `Live dice with ${TACTIC_TUNING.lastPushMaxHp} HP left gain +${TACTIC_TUNING.lastPushPower} power on their next attack and Block ${TACTIC_TUNING.lastPushBlock} on their next damaging hit.`,
  },
  {
    id: 'rackSurge',
    name: 'Rack Surge',
    icon: '⚡',
    category: 'field',
    description: 'Advance every empty rack slot by 1 fill step; completed slots roll normally.',
  },
  {
    id: 'loadedDice',
    name: 'Loaded Dice',
    icon: '🎲',
    category: 'field',
    description: 'Immediately fill the first empty rack slot with a 3.',
  },
  {
    id: 'coreWard',
    name: 'Core Ward',
    icon: '🛡️',
    category: 'field',
    description: 'The Core negates its next damaging hit once.',
  },
  {
    id: 'fieldRepair',
    name: 'Field Repair',
    icon: '🩹',
    category: 'field',
    description: `Heal the Core ${TACTIC_TUNING.fieldRepairHeal} HP. Only offered while the Core is damaged.`,
  },
  {
    id: 'tacticalReserve',
    name: 'Tactical Reserve',
    icon: '⚡',
    category: 'field',
    description: `Gain ${TACTIC_TUNING.tacticalReserveExtraActions} extra action.`,
  },
  {
    id: 'rackTune',
    name: 'Rack Tune',
    icon: '🎲',
    category: 'field',
    description: `Upgrade the first ready rack die below ${TACTIC_TUNING.rackTuneValue} to ${TACTIC_TUNING.rackTuneValue}. Only offered while one exists.`,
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
    default:
      return true;
  }
}

/**
 * Deterministic pick-3 tactical offers for the just-cleared wave.
 * Uses a local RNG so rack rolls are unaffected and undo reproduces the same offers.
 */
export function getTacticOffers(state: GameState): TacticId[] {
  const available = TACTIC_DEFS.filter((def) => isTacticAvailable(state, def));
  const target = Math.min(TACTIC_TUNING.offerCount, available.length);
  if (target === 0) {
    return [];
  }
  const next = getOfferRng(state.seed, state.waveIndex);
  const remaining = [...available];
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

  for (const die of state.dice) {
    switch (tacticId) {
      case 'battleCry':
        die.buffs.powerNext += TACTIC_TUNING.battleCryPower;
        break;
      case 'bulwark':
        die.buffs.blockNext += TACTIC_TUNING.bulwarkBlock;
        break;
      case 'aegis':
        die.buffs.wardNext += TACTIC_TUNING.aegisWard;
        break;
      case 'fieldMending':
        die.hp = die.level;
        break;
      case 'staggeringBlow':
        die.buffs.staggerNext += TACTIC_TUNING.staggeringDelay;
        break;
      case 'leechingStrike':
        die.buffs.leechNext += TACTIC_TUNING.leechingStrikeHeal;
        break;
      case 'backstab':
        die.buffs.backstabNext += TACTIC_TUNING.backstabPower;
        break;
      case 'freshEdge':
        if (die.hp === die.level) {
          die.buffs.powerNext += TACTIC_TUNING.freshEdgePower;
        }
        break;
      case 'sharpenedPips':
        if (die.level >= TACTIC_TUNING.sharpenedPipsMinLevel) {
          die.buffs.powerNext += TACTIC_TUNING.sharpenedPipsPower;
        }
        break;
      case 'rally':
        if (die.level <= TACTIC_TUNING.rallyMaxLevel) {
          die.buffs.powerNext += TACTIC_TUNING.rallyPower;
        }
        break;
      case 'fieldPromotion':
        if (die.level < TACTIC_TUNING.fieldPromotionMaxLevel) {
          die.level += 1;
          die.hp = die.level;
        }
        break;
      case 'holdTheLine':
        if (isAdjacentToCore(state, die.pos)) {
          die.buffs.blockNext += TACTIC_TUNING.holdTheLineBlock;
          die.buffs.wardNext += TACTIC_TUNING.holdTheLineWard;
        }
        break;
      case 'lastPush':
        if (die.hp <= TACTIC_TUNING.lastPushMaxHp) {
          die.buffs.powerNext += TACTIC_TUNING.lastPushPower;
          die.buffs.blockNext += TACTIC_TUNING.lastPushBlock;
        }
        break;
      case 'windStep':
        die.buffs.strideCharges += 1;
        break;
      case 'longReach':
        die.buffs.diagonalCharges += 1;
        break;
      case 'piercingTips':
        die.buffs.pierceCharges += 1;
        break;
      default:
        break;
    }
  }

  switch (tacticId) {
    case 'rackSurge':
      for (let index = 0; index < state.rack.length; index += 1) {
        advanceRackStep(state, index, events);
      }
      break;
    case 'loadedDice': {
      const slotIndex = state.rack.findIndex((slot) => slot.die === null);
      const slot = state.rack[slotIndex];
      if (slot) {
        slot.die = 3;
        slot.fillTurns = 0;
        events.push({ type: 'rackSlotFilled', slot: slotIndex, value: 3 });
      }
      break;
    }
    case 'coreWard':
      state.core.wardNext += TACTIC_TUNING.coreWard;
      break;
    case 'fieldRepair':
      state.core.hp = Math.min(state.core.maxHp, state.core.hp + TACTIC_TUNING.fieldRepairHeal);
      break;
    case 'tacticalReserve':
      state.extraActions += TACTIC_TUNING.tacticalReserveExtraActions;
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
      }
      break;
    }
    default:
      break;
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

export function isEndless(state: Pick<GameState, 'puzzleId' | 'labMode'>): boolean {
  return state.puzzleId === null && !state.labMode;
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

export function getDieBasePower(state: GameState, die: PlayerDie): number {
  if (!isEndless(state)) {
    return die.level;
  }
  let power = BALANCE.endlessDieBaseDamage;
  if (hasCatalyst(state, 'heavyPips') && die.level >= TACTIC_TUNING.heavyPipsMinLevel) {
    power += TACTIC_TUNING.heavyPipsPower;
  }
  if (hasCatalyst(state, 'lastStand') && die.hp <= TACTIC_TUNING.lastStandMaxHp) {
    power += TACTIC_TUNING.lastStandPower;
  }
  if (hasCatalyst(state, 'cornerPocket') && isCornerPos(state, die.pos)) {
    power += TACTIC_TUNING.cornerPocketPower;
  }
  return power;
}

export function getDieAbilities(state: GameState, die: PlayerDie): DieAbilities {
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

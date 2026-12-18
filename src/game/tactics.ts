import { BALANCE } from './balance';
import { nextRandom, rollDie } from './rng';
import { getLegacyDieAbilities, type DieAbilities } from './upgrades';
import type { GameEvent, GameState, PlayerDie } from './types';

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
  jumpCharges: number;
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
    jumpCharges: 0,
    strideCharges: 0,
    diagonalCharges: 0,
    pierceCharges: 0,
  };
}

export type TacticCategory = 'catalyst' | 'command' | 'ability' | 'field';

export type CatalystId =
  | 'leapfrogMomentum'
  | 'leapfrogShockwave'
  | 'leapfrogVitality'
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
  | 'corePlating';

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
  | 'rally';

export type AbilityId = 'windStep' | 'leapfrogBoots' | 'longReach' | 'piercingTips';

export type FieldId = 'rackSurge' | 'loadedDice' | 'coreWard' | 'fieldRepair' | 'hazardPurge';

export type TacticId = CatalystId | CommandId | AbilityId | FieldId;

export interface TacticDef {
  id: TacticId;
  name: string;
  icon: string;
  category: TacticCategory;
  description: string;
}

export const TACTIC_TUNING = {
  offerCount: 3,
  diagonalMinLevel: 2,
  pierceMinLevel: 3,
  tempStrideDistance: 3,
  battleCryPower: 4,
  bulwarkBlock: 4,
  aegisWard: 1,
  leapfrogMomentumPower: 4,
  leapfrogShockwavePower: 4,
  leapfrogVitalityHeal: 2,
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
  staggeringDelay: 2,
  leechingStrikeHeal: 4,
  corePlatingHeal: 3,
  corePlatingMaxHp: 1,
  fieldRepairHeal: 4,
  coreWard: 1,
} as const;

export const TACTIC_CATEGORY_LABELS: Record<TacticCategory, string> = {
  catalyst: 'Catalyst',
  command: 'Command',
  ability: 'Ability',
  field: 'Field',
};

export const TACTIC_DEFS: readonly TacticDef[] = [
  {
    id: 'leapfrogMomentum',
    name: 'Leapfrog Momentum',
    icon: '⤴',
    category: 'catalyst',
    description: `When a die jumps over a die or the Core, the jumper gains +${TACTIC_TUNING.leapfrogMomentumPower} power on its next-turn attack.`,
  },
  {
    id: 'leapfrogShockwave',
    name: 'Leapfrog Shockwave',
    icon: '⚡',
    category: 'catalyst',
    description: `When a die jumps over a friendly die, the hopped-over die gains +${TACTIC_TUNING.leapfrogShockwavePower} power on its next-turn attack.`,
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
    description: `When a die’s player-initiated attack kills an enemy, the killer gains +${TACTIC_TUNING.executionersChainPower} power on its next-turn attack per kill.`,
  },
  {
    id: 'bloodiedFury',
    name: 'Bloodied Fury',
    icon: '🔥',
    category: 'catalyst',
    description: `When a die takes damage and survives, it gains +${TACTIC_TUNING.bloodiedFuryPower} power on its next-turn attack.`,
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
    description: `When a die makes a player-initiated attack and survives, it gains +${TACTIC_TUNING.rampagePower} power on its next-turn attack.`,
  },
  {
    id: 'counterweight',
    name: 'Counterweight',
    icon: '⚖️',
    category: 'catalyst',
    description: `When a die’s Block or Ward absorbs a damaging hit, that die gains +${TACTIC_TUNING.counterweightPower} power on its next-turn attack.`,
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
    description: `When a die attacks an enemy from outside that enemy’s locked attack path, it gains +${TACTIC_TUNING.opportunistPower} power on its next-turn attack.`,
  },
  {
    id: 'keenEdge',
    name: 'Keen Edge',
    icon: '✨',
    category: 'catalyst',
    description: `When a die at full HP attacks, it gains +${TACTIC_TUNING.keenEdgePower} power on its next-turn attack.`,
  },
  {
    id: 'corePlating',
    name: 'Core Plating',
    icon: '🧱',
    category: 'catalyst',
    description: 'When a wave is cleared, Core max HP +1 and the Core heals 3 HP.',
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
    id: 'windStep',
    name: 'Wind Step',
    icon: '👟',
    category: 'ability',
    description: `All live dice gain 1 Stride charge: move up to ${TACTIC_TUNING.tempStrideDistance} cells in a straight line through a clear path.`,
  },
  {
    id: 'leapfrogBoots',
    name: 'Leapfrog Boots',
    icon: '⤴',
    category: 'ability',
    description:
      'All live dice gain 1 Jump charge: jump over an adjacent die or the Core into the empty cell beyond.',
  },
  {
    id: 'longReach',
    name: 'Long Reach',
    icon: '↗',
    category: 'ability',
    description: `All live dice gain 1 diagonal-attack charge; usable by dice with power ${TACTIC_TUNING.diagonalMinLevel}+.`,
  },
  {
    id: 'piercingTips',
    name: 'Piercing Tips',
    icon: '➤',
    category: 'ability',
    description: `All live dice gain 1 Pierce-attack charge; usable by dice with power ${TACTIC_TUNING.pierceMinLevel}+.`,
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
    id: 'hazardPurge',
    name: 'Hazard Purge',
    icon: '💨',
    category: 'field',
    description:
      'Remove all fire, poison, and bomb hazards immediately. Only offered while hazards exist.',
  },
];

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

function isTacticAvailable(state: GameState, def: TacticDef): boolean {
  if (def.category === 'catalyst') {
    return !state.catalysts.includes(def.id as CatalystId);
  }
  switch (def.id) {
    case 'fieldRepair':
      return state.core.hp < state.core.maxHp;
    case 'hazardPurge':
      return state.hazards.length > 0;
    case 'rackSurge':
    case 'loadedDice':
      return state.rack.some((slot) => slot.die === null);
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
  const next = getOfferRng(state.seed, state.waveIndex);
  for (let index = available.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(next() * (index + 1));
    const current = available[index];
    const other = available[swapIndex];
    if (current && other) {
      available[index] = other;
      available[swapIndex] = current;
    }
  }
  return available
    .slice(0, Math.min(TACTIC_TUNING.offerCount, available.length))
    .map((def) => def.id);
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
      case 'windStep':
        die.buffs.strideCharges += 1;
        break;
      case 'leapfrogBoots':
        die.buffs.jumpCharges += 1;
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
    case 'hazardPurge':
      for (const hazard of state.hazards) {
        events.push({
          type: 'hazardExpired',
          hazardId: hazard.id,
          kind: hazard.kind,
          pos: { ...hazard.pos },
        });
      }
      state.hazards = [];
      break;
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
  a.jumpCharges += b.jumpCharges;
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

export function getDieAbilities(state: GameState, die: PlayerDie): DieAbilities {
  if (state.puzzleId !== null || state.labMode) {
    return getLegacyDieAbilities(die.level);
  }
  const stride = die.buffs.strideCharges > 0;
  return {
    jump: die.buffs.jumpCharges > 0,
    diagonal:
      die.buffs.diagonalCharges > 0 && die.level >= TACTIC_TUNING.diagonalMinLevel,
    pierce: die.buffs.pierceCharges > 0 && die.level >= TACTIC_TUNING.pierceMinLevel,
    armor: 0,
    stride,
    strideDistance: stride ? TACTIC_TUNING.tempStrideDistance : 0,
  };
}

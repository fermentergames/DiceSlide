import type { GameEvent, GameState, PlayerDie } from './types';

export interface ConvertedHeal {
  die: PlayerDie;
  wouldHeal: number;
  power: number;
}

export interface HealingEventBatch {
  healedDice: PlayerDie[];
  fullHealedDice: PlayerDie[];
  atFullDice: PlayerDie[];
  convertedDice: ConvertedHeal[];
  coreHealed: boolean;
  coreAtFull: boolean;
}

export function createHealingBatch(): HealingEventBatch {
  return {
    healedDice: [],
    fullHealedDice: [],
    atFullDice: [],
    convertedDice: [],
    coreHealed: false,
    coreAtFull: false,
  };
}

export function hasRestoredHealing(batch: HealingEventBatch): boolean {
  return batch.healedDice.length > 0 || batch.convertedDice.length > 0 || batch.coreHealed;
}

export function hasHealingEffect(batch: HealingEventBatch): boolean {
  return (
    hasRestoredHealing(batch) ||
    batch.fullHealedDice.length > 0 ||
    batch.atFullDice.length > 0 ||
    batch.coreAtFull
  );
}

function recordUniqueDie(dice: PlayerDie[], die: PlayerDie): void {
  if (!dice.some((candidate) => candidate.id === die.id)) {
    dice.push(die);
  }
}

export function recordDieHeal(batch: HealingEventBatch, die: PlayerDie): void {
  recordUniqueDie(batch.healedDice, die);
}

export function recordFullHeal(batch: HealingEventBatch, die: PlayerDie): void {
  recordUniqueDie(batch.fullHealedDice, die);
}

export function recordAtFullHeal(batch: HealingEventBatch, die: PlayerDie): void {
  recordUniqueDie(batch.atFullDice, die);
}

export function recordConvertedHeal(
  batch: HealingEventBatch,
  die: PlayerDie,
  wouldHeal: number,
  power: number,
): void {
  if (wouldHeal <= 0) {
    return;
  }
  const existing = batch.convertedDice.find((entry) => entry.die.id === die.id);
  if (existing) {
    existing.wouldHeal += wouldHeal;
    existing.power += power;
  } else {
    batch.convertedDice.push({ die, wouldHeal, power });
  }
}

export function recordCoreHeal(batch: HealingEventBatch): void {
  batch.coreHealed = true;
}

export function recordCoreAtFull(batch: HealingEventBatch): void {
  batch.coreAtFull = true;
}

export function recordPromotionHeal(
  batch: HealingEventBatch,
  die: PlayerDie,
  hpBefore: number,
): void {
  if (die.hp > hpBefore) {
    recordDieHeal(batch, die);
    if (die.hp >= die.level) {
      recordFullHeal(batch, die);
    }
  }
}

export function healDie(
  die: PlayerDie,
  amount: number,
  events: GameEvent[],
  batch?: HealingEventBatch,
): number {
  if (amount <= 0 || die.hp <= 0) {
    return 0;
  }
  if (die.hp >= die.level) {
    if (batch) {
      recordAtFullHeal(batch, die);
    }
    return 0;
  }
  const before = die.hp;
  die.hp = Math.min(die.level, die.hp + amount);
  const healed = die.hp - before;
  if (healed > 0) {
    events.push({ type: 'dieHealed', dieId: die.id, pos: { ...die.pos }, amount: healed, hp: die.hp });
    if (batch) {
      recordDieHeal(batch, die);
      if (die.hp >= die.level) {
        recordFullHeal(batch, die);
      }
    }
  }
  return healed;
}

export function healCore(
  state: Pick<GameState, 'core'>,
  amount: number,
  events: GameEvent[],
  batch?: HealingEventBatch,
): number {
  if (amount <= 0) {
    return 0;
  }
  if (state.core.hp >= state.core.maxHp) {
    if (batch) {
      recordCoreAtFull(batch);
    }
    return 0;
  }
  const before = state.core.hp;
  state.core.hp = Math.min(state.core.maxHp, state.core.hp + amount);
  const healed = state.core.hp - before;
  if (healed > 0) {
    events.push({ type: 'coreHealed', amount: healed, hp: state.core.hp });
    if (batch) {
      recordCoreHeal(batch);
    }
  }
  return healed;
}

import type { GameEvent, GameState, PlayerDie } from './types';

export interface HealingEventBatch {
  healedDice: PlayerDie[];
  coreHealed: boolean;
}

export function createHealingBatch(): HealingEventBatch {
  return { healedDice: [], coreHealed: false };
}

export function hasHealing(batch: HealingEventBatch): boolean {
  return batch.healedDice.length > 0 || batch.coreHealed;
}

export function recordDieHeal(batch: HealingEventBatch, die: PlayerDie): void {
  if (!batch.healedDice.some((candidate) => candidate.id === die.id)) {
    batch.healedDice.push(die);
  }
}

export function recordCoreHeal(batch: HealingEventBatch): void {
  batch.coreHealed = true;
}

export function recordPromotionHeal(
  batch: HealingEventBatch,
  die: PlayerDie,
  hpBefore: number,
): void {
  if (die.hp > hpBefore) {
    recordDieHeal(batch, die);
  }
}

export function healDie(
  die: PlayerDie,
  amount: number,
  events: GameEvent[],
  batch?: HealingEventBatch,
): number {
  if (amount <= 0 || die.hp <= 0 || die.hp >= die.level) {
    return 0;
  }
  const before = die.hp;
  die.hp = Math.min(die.level, die.hp + amount);
  const healed = die.hp - before;
  if (healed > 0) {
    events.push({ type: 'dieHealed', dieId: die.id, pos: { ...die.pos }, amount: healed, hp: die.hp });
    if (batch) {
      recordDieHeal(batch, die);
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
  if (amount <= 0 || state.core.hp >= state.core.maxHp) {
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

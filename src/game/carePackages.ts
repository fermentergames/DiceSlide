import { findCarePackageAt } from './carePackageBoard';
import { createLocalRng } from './rng';
import {
  applyTactic,
  getTacticOfferWeight,
  isTacticAvailable,
  TACTIC_DEFS,
  TACTIC_TUNING,
  type CommandId,
  type HealingBatchHandler,
  type TacticDef,
} from './tactics';
import type { GameEvent, GameState, PlayerDie } from './types';

const airDropExcluded = new Set<string>(['airDrop']);

function getCarePackageCommandCandidates(state: GameState): TacticDef[] {
  return TACTIC_DEFS.filter(
    (def) =>
      def.category === 'command' &&
      !airDropExcluded.has(def.id) &&
      isTacticAvailable(state, def),
  );
}

export function getCarePackageCommandOffers(
  state: GameState,
  packageId: number,
  dieId: number,
): CommandId[] {
  const candidates = getCarePackageCommandCandidates(state);
  const target = Math.min(TACTIC_TUNING.carePackageOfferCount, candidates.length);
  if (target === 0) {
    return [];
  }
  const next = createLocalRng(state.seed, state.waveIndex, state.actionsTaken, packageId, dieId);
  const remaining = [...candidates];
  const offers: CommandId[] = [];
  while (offers.length < target && remaining.length > 0) {
    const totalWeight = remaining.reduce(
      (total, def) => total + getTacticOfferWeight(def),
      0,
    );
    let roll = next() * totalWeight;
    let pickedIndex = remaining.length - 1;
    for (let index = 0; index < remaining.length; index += 1) {
      const def = remaining[index];
      if (!def) {
        continue;
      }
      roll -= getTacticOfferWeight(def);
      if (roll < 0) {
        pickedIndex = index;
        break;
      }
    }
    const [picked] = remaining.splice(pickedIndex, 1);
    if (picked) {
      offers.push(picked.id as CommandId);
    }
  }
  return offers;
}

/** Removes a package under a die and opens the pending Command pick if needed. */
export function collectCarePackageAt(
  state: GameState,
  die: PlayerDie,
  events: GameEvent[],
): boolean {
  if (state.pendingCarePackage !== null) {
    return false;
  }
  const carePackage = findCarePackageAt(state, die.pos);
  if (!carePackage) {
    return false;
  }
  const pos = { ...carePackage.pos };
  state.carePackages = state.carePackages.filter((entry) => entry.id !== carePackage.id);
  const offers = getCarePackageCommandOffers(state, carePackage.id, die.id);
  events.push({
    type: 'carePackageCollected',
    packageId: carePackage.id,
    pos,
    dieId: die.id,
  });
  if (offers.length === 0) {
    return true;
  }
  state.pendingCarePackage = {
    packageId: carePackage.id,
    pos,
    dieId: die.id,
    offers,
  };
  return true;
}

/** Applies the player's chosen Command from the pending care package pick. */
export function chooseCarePackageCommand(
  state: GameState,
  commandId: CommandId,
  events: GameEvent[],
  onHeal?: HealingBatchHandler,
  onArmorGain?: (die: PlayerDie) => void,
): boolean {
  const pending = state.pendingCarePackage;
  if (!pending || !pending.offers.includes(commandId)) {
    return false;
  }
  state.pendingCarePackage = null;
  events.push({
    type: 'carePackageOpened',
    packageId: pending.packageId,
    pos: { ...pending.pos },
    dieId: pending.dieId,
    commandId,
  });
  applyTactic(state, commandId, events, onHeal, onArmorGain);
  return true;
}

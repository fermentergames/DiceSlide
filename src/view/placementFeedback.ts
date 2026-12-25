import { isPuzzleMode } from '../game/modes';
import type { GameState } from '../game/types';

export type BlockedPlacementReason = 'rackFilling' | 'fieldFull' | 'zoneFull';

export function getBlockedPlacementMessage(
  state: GameState,
  reason: BlockedPlacementReason,
): string | null {
  if (state.phase !== 'playing' || isPuzzleMode(state)) {
    return null;
  }
  switch (reason) {
    case 'rackFilling':
      return 'Rack is filling — move, merge, attack, or Wait to fill the next slot.';
    case 'fieldFull':
      return `Field at its ${state.maxFieldDice}-die limit — merge or clear dice, or pick Field Expansion.`;
    case 'zoneFull':
      return 'Place zone is full — merge dice to make room.';
  }
}

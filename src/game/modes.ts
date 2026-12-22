import { CLASSIC_BALANCE } from './balance';
import type { GameState } from './types';

type ModeState = Pick<GameState, 'mode'>;

export function isEndlessMode(state: ModeState): boolean {
  return state.mode === 'endless';
}

export function isClassicMode(state: ModeState): boolean {
  return state.mode === 'classic';
}

export function isPuzzleMode(state: ModeState): boolean {
  return state.mode === 'puzzle';
}

export function isLabMode(state: ModeState): boolean {
  return state.mode === 'lab';
}

/** Classic, puzzle, and the lab use die.level as base attack power instead of the endless 1 damage. */
export function usesLevelPowerRules(state: ModeState): boolean {
  return state.mode !== 'endless';
}

/** Classic, puzzle, and the lab use fixed level-based abilities rather than drafted charges. */
export function usesAutomaticAbilities(state: ModeState): boolean {
  return state.mode !== 'endless';
}

export function getMaxDieLevel(state: ModeState): number {
  return state.mode === 'classic' ? CLASSIC_BALANCE.maxDieLevel : Number.POSITIVE_INFINITY;
}

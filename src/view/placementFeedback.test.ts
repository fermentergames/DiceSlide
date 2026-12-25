import { describe, expect, it } from 'vitest';
import { createInitialState } from '../game/rules';
import { getBlockedPlacementMessage } from './placementFeedback';

describe('blocked placement feedback', () => {
  it('explains that the rack is filling', () => {
    expect(getBlockedPlacementMessage(createInitialState(1), 'rackFilling')).toBe(
      'Rack is filling — move, merge, attack, or Wait to fill the next slot.',
    );
  });

  it('uses the field die cap in the field-full message', () => {
    const state = { ...createInitialState(1), maxFieldDice: 4 };
    expect(getBlockedPlacementMessage(state, 'fieldFull')).toBe(
      'Field at its 4-die limit — merge or clear dice, or pick Field Expansion.',
    );
  });

  it('explains when the place zone is full', () => {
    expect(getBlockedPlacementMessage(createInitialState(1), 'zoneFull')).toBe(
      'Place zone is full — merge dice to make room.',
    );
  });

  it('stays silent outside active play or in puzzle mode', () => {
    const reward = { ...createInitialState(1), phase: 'reward' as const };
    expect(getBlockedPlacementMessage(reward, 'rackFilling')).toBeNull();
    const puzzle = { ...createInitialState(1), mode: 'puzzle' as const };
    expect(getBlockedPlacementMessage(puzzle, 'rackFilling')).toBeNull();
    expect(getBlockedPlacementMessage(puzzle, 'fieldFull')).toBeNull();
    expect(getBlockedPlacementMessage(puzzle, 'zoneFull')).toBeNull();
  });
});

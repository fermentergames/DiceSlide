import { describe, expect, it } from 'vitest';
import { createPuzzleState, generatePuzzleCandidate, getPuzzleCatalog, solvePuzzle } from './puzzles';
import { dispatch, eventsDamagePlayer } from './rules';
import type { PuzzleDef } from './types';

describe('generated zero-damage puzzles', () => {
  it('generates deterministic puzzles and validates each with a zero-damage solution', () => {
    const catalog = getPuzzleCatalog(3);
    expect(catalog.length).toBeGreaterThanOrEqual(2);
    expect(getPuzzleCatalog(3).map((puzzle) => puzzle.id)).toEqual(catalog.map((puzzle) => puzzle.id));
    expect(generatePuzzleCandidate(7)).toEqual(generatePuzzleCandidate(7));

    for (const puzzle of catalog) {
      const solved = solvePuzzle(puzzle, 4, 12000);
      expect(solved, `puzzle ${puzzle.id} should be solvable`).not.toBeNull();
      expect(solved?.actions.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('replays every generated solution through the real reducer with zero damage', () => {
    for (const puzzle of getPuzzleCatalog(3)) {
      const solved = solvePuzzle(puzzle, 4, 12000);
      expect(solved).not.toBeNull();
      let state = createPuzzleState(puzzle);
      for (const action of solved?.actions ?? []) {
        const result = dispatch(state, action);
        expect(result.changed).toBe(true);
        expect(eventsDamagePlayer(result.events)).toBe(false);
        state = result.state;
      }
      expect(state.phase).toBe('victory');
      expect(state.core.hp).toBe(state.core.maxHp);
      expect(state.enemies).toHaveLength(0);
      expect(state.waveIndex).toBe(0);
    }
  });

  it('has a fixed rack that does not refill in puzzle mode', () => {
    const def: PuzzleDef = {
      id: 'rack-test',
      title: 'Rack test',
      description: 'test',
      grid: 'tiny',
      dice: [],
      enemies: [{ kind: 'grunt', pos: { c: 0, r: 0 }, countdown: 99 }],
      rack: [2, null, null],
    };
    const state = createPuzzleState(def);
    expect(state.puzzleId).toBe('rack-test');
    expect(state.rack).toEqual([
      { die: 2, fillTurns: 0 },
      { die: null, fillTurns: 0 },
      { die: null, fillTurns: 0 },
    ]);
    const waited = dispatch(state, { type: 'wait' });
    expect(waited.state.rack).toEqual(state.rack);
  });

  it('fails immediately when a puzzle action causes player damage', () => {
    const def: PuzzleDef = {
      id: 'fail-test',
      title: 'Fail test',
      description: 'test',
      grid: 'small',
      dice: [{ pos: { c: 2, r: 3 }, level: 1 }],
      enemies: [{ kind: 'grunt', pos: { c: 2, r: 4 }, hp: 5, attack: 2, countdown: 1 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(eventsDamagePlayer(result.events)).toBe(true);
    expect(result.state.phase).toBe('defeat');
    expect(result.events.some((event) => event.type === 'defeat')).toBe(true);
  });

  it('wins immediately when the last enemy is killed without damage', () => {
    const def: PuzzleDef = {
      id: 'win-test',
      title: 'Win test',
      description: 'test',
      grid: 'small',
      dice: [{ pos: { c: 2, r: 3 }, level: 3 }],
      enemies: [{ kind: 'grunt', pos: { c: 2, r: 4 }, hp: 2, attack: 2, countdown: 2 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(eventsDamagePlayer(result.events)).toBe(false);
    expect(result.state.phase).toBe('victory');
    expect(result.state.waveIndex).toBe(0);
    expect(result.state.enemies).toHaveLength(0);
    expect(result.events.some((event) => event.type === 'victory')).toBe(true);
  });
});

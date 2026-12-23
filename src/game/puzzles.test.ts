import { describe, expect, it } from 'vitest';
import { ENEMY_STATS } from './balance';
import { getCorePos } from './grid';
import {
  analyzePuzzle,
  createPuzzleState,
  findIgnoredDieWin,
  findWinWithoutMechanic,
  findWinWithinMergeLimit,
  generatePuzzleCandidate,
  getPuzzleCatalog,
  getPuzzleTierSearchOptions,
  meetsPuzzleTierCriteria,
  resolvePuzzleGrid,
  solvePuzzle,
} from './puzzles';
import { dispatch, eventsDamageCore, eventsDamagePlayer } from './rules';
import type { PuzzleDef, PuzzleDifficulty } from './types';

const CATALOG_TEST_TIMEOUT = 120_000;

describe('generated puzzle catalog', () => {
  it('has a deterministic twelve-puzzle catalog with tiered puzzles', () => {
    const catalog = getPuzzleCatalog();
    expect(catalog).toHaveLength(12);
    expect(getPuzzleCatalog().map((puzzle) => puzzle.id)).toEqual(catalog.map((puzzle) => puzzle.id));
    expect(generatePuzzleCandidate(7)).toEqual(generatePuzzleCandidate(7));

    const byDifficulty = (difficulty: PuzzleDifficulty) =>
      catalog.filter((puzzle) => puzzle.difficulty === difficulty);
    expect(byDifficulty('easy')).toHaveLength(2);
    expect(byDifficulty('medium').length).toBeGreaterThanOrEqual(4);
    expect(byDifficulty('hard').length).toBeGreaterThanOrEqual(2);

    for (const puzzle of catalog) {
      const grid = resolvePuzzleGrid(puzzle);
      expect(grid.rows * grid.cols).toBeLessThanOrEqual(16);
      expect(puzzle.coreHp).toBe(1);
    }

    const coreSpots = new Set(
      catalog.map((puzzle) => {
        const grid = resolvePuzzleGrid(puzzle);
        const core = puzzle.corePos ?? getCorePos(grid);
        return `${grid.cols}x${grid.rows}:${core.c},${core.r}`;
      }),
    );
    expect(coreSpots.size).toBeGreaterThanOrEqual(4);
  });

  it(
    'validates each catalog puzzle against its tier criteria',
    () => {
      for (const puzzle of getPuzzleCatalog()) {
        const difficulty = puzzle.difficulty ?? 'medium';
        const analysis = analyzePuzzle(puzzle, getPuzzleTierSearchOptions(difficulty));
        expect(analysis.solvable, `${puzzle.id} should be solvable`).toBe(true);
        expect(analysis.capped, `${puzzle.id} should finish searching`).toBe(false);
        expect(meetsPuzzleTierCriteria(analysis, difficulty), `${puzzle.id} should meet ${difficulty}`).toBe(true);
        if (difficulty === 'hard') {
          expect(analysis.winningFirstActions, `${puzzle.id} needs one winning first move`).toBe(1);
          expect(analysis.waitWins, `${puzzle.id} should not allow waiting to solve it`).toBe(false);
          expect(analysis.waitImmediateCoreLoss, `${puzzle.id} should threaten the Core immediately`).toBe(true);
        }
      }
    },
    CATALOG_TEST_TIMEOUT,
  );

  it(
    'replays every catalog solution through the real reducer without Core damage',
    () => {
      for (const puzzle of getPuzzleCatalog()) {
        const difficulty = puzzle.difficulty ?? 'medium';
        const analysis = analyzePuzzle(puzzle, getPuzzleTierSearchOptions(difficulty));
        expect(analysis.actions.length).toBeGreaterThanOrEqual(3);
        let state = createPuzzleState(puzzle);
        for (const action of analysis.actions) {
          const result = dispatch(state, action);
          expect(result.changed).toBe(true);
          expect(eventsDamageCore(result.events)).toBe(false);
          state = result.state;
        }
        expect(state.phase).toBe('victory');
        expect(state.core.hp).toBe(state.core.maxHp);
        expect(state.enemies).toHaveLength(0);
        expect(state.waveIndex).toBe(0);
      }
    },
    CATALOG_TEST_TIMEOUT,
  );

  it(
    'requires every starting die in every winning line',
    () => {
      for (const puzzle of getPuzzleCatalog()) {
        const options = getPuzzleTierSearchOptions(puzzle.difficulty ?? 'medium');
        const analysis = analyzePuzzle(puzzle, options);
        expect(analysis.usesAllDice, `${puzzle.id} shortest line should use every die`).toBe(true);
        const ignored = findIgnoredDieWin(puzzle, options);
        expect(ignored.capped, `${puzzle.id} die-usage search should finish`).toBe(false);
        expect(ignored.ignoredDieIndex, `${puzzle.id} should not allow skipping a die`).toBeNull();
      }
    },
    CATALOG_TEST_TIMEOUT,
  );

  it('requires the mechanic promised by the puzzle theme', () => {
    const requirements: Record<string, Array<'merge' | 'move' | 'sacrifice' | 'jump' | 'longMerge' | 'coreJump'>> = {
      p1: ['merge'],
      p2: ['move'],
      p3: ['merge', 'move'],
      p5: ['sacrifice'],
      p6: ['sacrifice'],
      p7: ['jump'],
      p8: ['longMerge'],
      p9: ['jump', 'coreJump'],
    };
    for (const puzzle of getPuzzleCatalog()) {
      const options = getPuzzleTierSearchOptions(puzzle.difficulty ?? 'medium');
      for (const mechanic of requirements[puzzle.id] ?? []) {
        const check = findWinWithoutMechanic(puzzle, mechanic, options);
        expect(check.capped, `${puzzle.id} mechanic search should finish`).toBe(false);
        expect(check.found, `${puzzle.id} should require ${mechanic}`).toBe(false);
      }
    }
  });

  it('requires multiple merges in the chain-merge puzzle', () => {
    const puzzle = getPuzzleCatalog().find((entry) => entry.id === 'p10');
    expect(puzzle).toBeDefined();
    const options = getPuzzleTierSearchOptions(puzzle?.difficulty ?? 'medium');
    const analysis = analyzePuzzle(puzzle!, options);
    expect(analysis.usesMerge).toBe(true);
    const oneMerge = findWinWithinMergeLimit(puzzle!, 1, options);
    expect(oneMerge.capped).toBe(false);
    expect(oneMerge.found).toBe(false);
  });

  it('includes one void showcase puzzle and one wall showcase puzzle', () => {
    const catalog = getPuzzleCatalog();
    const voidPuzzle = catalog.find((puzzle) =>
      puzzle.terrain?.some((tile) => tile.kind === 'void'),
    );
    const wallPuzzle = catalog.find((puzzle) =>
      puzzle.terrain?.some((tile) => tile.kind === 'wall'),
    );
    expect(voidPuzzle).toBeDefined();
    expect(wallPuzzle).toBeDefined();
    expect(voidPuzzle?.id).not.toBe(wallPuzzle?.id);
    if (voidPuzzle && wallPuzzle) {
      expect(
        createPuzzleState(voidPuzzle).terrain.some((tile) => tile.kind === 'void'),
      ).toBe(true);
      expect(
        createPuzzleState(wallPuzzle).terrain.some((tile) => tile.kind === 'wall'),
      ).toBe(true);
    }
  });

  it('uses the normal enemy cast stats for every puzzle enemy', () => {
    for (const puzzle of getPuzzleCatalog()) {
      const state = createPuzzleState(puzzle);
      for (const enemy of state.enemies) {
        const stats = ENEMY_STATS[enemy.kind];
        expect(enemy.hp).toBe(stats.hp);
        expect(enemy.maxHp).toBe(stats.hp);
        expect(enemy.attack).toBe(stats.attack);
        expect(enemy.speed).toBe(stats.speed);
      }
    }
  });

  it('still exposes the simple solve wrapper', () => {
    const solved = solvePuzzle(getPuzzleCatalog()[0]!, 6, 14000);
    expect(solved).not.toBeNull();
    expect(solved?.actions.length).toBeGreaterThanOrEqual(3);
  });
});

describe('puzzle rules', () => {
  it('supports a custom small grid and custom Core position', () => {
    const def: PuzzleDef = {
      id: 'custom-core',
      title: 'Custom core',
      description: 'test',
      grid: { cols: 3, rows: 3 },
      corePos: { c: 0, r: 0 },
      dice: [{ pos: { c: 2, r: 2 }, level: 2 }],
      enemies: [{ kind: 'runner', pos: { c: 1, r: 2 }, countdown: 2 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    expect(state.grid).toEqual({ cols: 3, rows: 3 });
    expect(state.core).toEqual({ pos: { c: 0, r: 0 }, hp: 1, maxHp: 1, deflectCharges: 0 });
    expect(state.puzzleDiceLost).toBe(0);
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

  it('allows a die to fall without failing the puzzle', () => {
    const def: PuzzleDef = {
      id: 'sacrifice-test',
      title: 'Sacrifice test',
      description: 'test',
      grid: { cols: 3, rows: 3 },
      corePos: { c: 0, r: 2 },
      dice: [{ pos: { c: 2, r: 2 }, level: 1 }],
      enemies: [{ kind: 'grunt', pos: { c: 2, r: 1 }, countdown: 1 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 1 },
    });
    expect(result.changed).toBe(true);
    expect(eventsDamagePlayer(result.events)).toBe(true);
    expect(eventsDamageCore(result.events)).toBe(false);
    expect(result.state.phase).toBe('playing');
    expect(result.state.dice).toHaveLength(0);
    expect(result.state.puzzleDiceLost).toBe(1);
  });

  it('fails immediately when the Core takes damage', () => {
    const def: PuzzleDef = {
      id: 'core-fail-test',
      title: 'Core fail test',
      description: 'test',
      grid: { cols: 3, rows: 3 },
      corePos: { c: 0, r: 0 },
      dice: [{ pos: { c: 2, r: 2 }, level: 1 }],
      enemies: [{ kind: 'runner', pos: { c: 1, r: 0 }, countdown: 1 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    const result = dispatch(state, { type: 'wait' });
    expect(eventsDamageCore(result.events)).toBe(true);
    expect(result.state.phase).toBe('defeat');
    expect(result.events.some((event) => event.type === 'defeat')).toBe(true);
  });

  it('wins immediately when the last enemy dies while the Core is untouched', () => {
    const def: PuzzleDef = {
      id: 'win-test',
      title: 'Win test',
      description: 'test',
      grid: 'small',
      dice: [{ pos: { c: 2, r: 3 }, level: 3 }],
      enemies: [{ kind: 'grunt', pos: { c: 2, r: 4 }, countdown: 2 }],
      rack: [null, null, null],
    };
    const state = createPuzzleState(def);
    const result = dispatch(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(eventsDamageCore(result.events)).toBe(false);
    expect(result.state.phase).toBe('victory');
    expect(result.state.waveIndex).toBe(0);
    expect(result.state.enemies).toHaveLength(0);
    expect(result.state.puzzleDiceLost).toBe(0);
    expect(result.events.some((event) => event.type === 'victory')).toBe(true);
  });
});

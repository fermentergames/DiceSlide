import { isWallAt } from './grid';
import { getCatalystAmount, hasCatalyst, TACTIC_TUNING } from './tactics';
import type { GameState, PlayerDie, Pos } from './types';

export interface LinkedPipsBeam {
  axis: 'row' | 'column';
  /** Cells strictly between the two connected dice. */
  cells: Pos[];
  dieIds: [number, number];
  diePositions: [Pos, Pos];
  damage: number;
}

function cellsBetween(a: Pos, b: Pos): Pos[] | null {
  if (a.r === b.r) {
    const step = Math.sign(b.c - a.c);
    const cells: Pos[] = [];
    for (let c = a.c + step; c !== b.c; c += step) {
      cells.push({ c, r: a.r });
    }
    return cells;
  }
  if (a.c === b.c) {
    const step = Math.sign(b.r - a.r);
    const cells: Pos[] = [];
    for (let r = a.r + step; r !== b.r; r += step) {
      cells.push({ c: a.c, r });
    }
    return cells;
  }
  return null;
}

/**
 * Active Linked Pips beams. Consecutive level 3+ dice in a row/column connect
 * unless a wall lies between them; the beam covers the cells strictly between
 * the pair. Derived purely from the current dice and terrain.
 */
export function getLinkedPipsBeams(state: GameState): LinkedPipsBeam[] {
  if (!hasCatalyst(state, 'linkedPips')) {
    return [];
  }
  const minLevel = TACTIC_TUNING.linkedPipsMinLevel;
  const damage = getCatalystAmount(state, 'linkedPips', TACTIC_TUNING.linkedPipsDamage);
  const beams: LinkedPipsBeam[] = [];

  const addAxis = (axis: 'row' | 'column', dice: PlayerDie[]): void => {
    const sorted = [...dice].sort((a, b) =>
      axis === 'row'
        ? a.pos.c - b.pos.c || a.id - b.id
        : a.pos.r - b.pos.r || a.id - b.id,
    );
    for (let index = 0; index + 1 < sorted.length; index += 1) {
      const first = sorted[index];
      const second = sorted[index + 1];
      if (!first || !second) {
        continue;
      }
      const cells = cellsBetween(first.pos, second.pos);
      if (!cells || cells.some((cell) => isWallAt(state.terrain, cell))) {
        continue;
      }
      beams.push({
        axis,
        cells: cells.map((cell) => ({ ...cell })),
        dieIds: [first.id, second.id],
        diePositions: [{ ...first.pos }, { ...second.pos }],
        damage,
      });
    }
  };

  for (let r = 0; r < state.grid.rows; r += 1) {
    addAxis(
      'row',
      state.dice.filter((die) => die.pos.r === r && die.level >= minLevel),
    );
  }
  for (let c = 0; c < state.grid.cols; c += 1) {
    addAxis(
      'column',
      state.dice.filter((die) => die.pos.c === c && die.level >= minLevel),
    );
  }
  return beams;
}

import { getLinkedPipsBeams } from '../game/beams';
import {
  getAdjacent8Cells,
  getAxisCellsUntilWall,
  getCellsInManhattanRadius,
  getCrossCells,
  getGridCenter,
  isSamePos,
  isVoidAt,
  isWallAt,
} from '../game/grid';
import {
  areAllCornersOccupied,
  getBattleSquareDice,
  getShieldWallDice,
  getSurroundedEnemies,
  getTowerAdjacentTiles,
  getTowerDice,
} from '../game/formations';
import { TACTIC_TUNING, hasFormationAlly, type CatalystId, type TempCatalystId } from '../game/tactics';
import type { GameState, Pos, TacticTriggerEffectKind } from '../game/types';
import type { BuffIconKey } from './buffIcons';
import { getTriggerEffectColor, getTriggerEffectIconKey } from './triggerMeta';

export interface CatalystPreview {
  cells: Pos[];
  iconCells: Pos[];
  color: string;
  iconKey: BuffIconKey;
}

function uniqueCells(cells: readonly Pos[]): Pos[] {
  const seen = new Set<string>();
  const result: Pos[] = [];
  for (const cell of cells) {
    const key = `${cell.c},${cell.r}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({ ...cell });
  }
  return result;
}

function isOpenCell(state: Pick<GameState, 'terrain'>, pos: Pos): boolean {
  return !isWallAt(state.terrain, pos) && !isVoidAt(state.terrain, pos);
}

function makePreview(
  state: Pick<GameState, 'terrain'>,
  cells: readonly Pos[],
  iconCells: readonly Pos[],
  kind: TacticTriggerEffectKind,
  iconKey: BuffIconKey | null = getTriggerEffectIconKey(kind),
): CatalystPreview | null {
  const filtered = uniqueCells(cells).filter((cell) => isOpenCell(state, cell));
  if (filtered.length === 0 || iconKey === null) {
    return null;
  }
  return {
    cells: filtered,
    iconCells: uniqueCells(iconCells).filter((cell) => isOpenCell(state, cell)),
    color: getTriggerEffectColor(kind),
    iconKey,
  };
}

function enemiesIn(state: GameState, cells: readonly Pos[]): Pos[] {
  return state.enemies
    .filter((enemy) => cells.some((cell) => isSamePos(cell, enemy.pos)))
    .map((enemy) => ({ ...enemy.pos }));
}

function diceIn(state: GameState, cells: readonly Pos[]): Pos[] {
  return state.dice
    .filter((die) => cells.some((cell) => isSamePos(cell, die.pos)))
    .map((die) => ({ ...die.pos }));
}

/** Spatial influence footprint for the catalyst strip's hover/focus preview. */
export function getCatalystPreview(
  state: GameState,
  catalystId: CatalystId | TempCatalystId,
): CatalystPreview | null {
  if (!state.catalysts.includes(catalystId as CatalystId)) {
    return null;
  }

  switch (catalystId) {
    case 'shoulderGuard': {
      const cells = state.dice.flatMap((die) => getCrossCells(die.pos));
      const qualifying = state.dice
        .filter((die) => hasAdjacentAlly(state, die))
        .map((die) => ({ ...die.pos }));
      return makePreview(state, cells, qualifying, 'armor');
    }
    case 'formation': {
      const cells = state.dice
        .filter((die) => hasFormationAlly(state, die))
        .map((die) => ({ ...die.pos }));
      return makePreview(state, cells, cells, 'power');
    }
    case 'battleSquare': {
      const cells = getBattleSquareDice(state).map((die) => ({ ...die.pos }));
      return makePreview(state, cells, cells, 'power');
    }
    case 'shieldWall': {
      const cells = getShieldWallDice(state).map((die) => ({ ...die.pos }));
      return makePreview(state, cells, cells, 'armor');
    }
    case 'soulHarvest': {
      const cells = state.enemies.flatMap((enemy) => getAdjacent8Cells(state.grid, enemy.pos));
      const iconCells = state.dice
        .filter((die) => cells.some((cell) => isSamePos(cell, die.pos)))
        .map((die) => ({ ...die.pos }));
      return makePreview(state, cells, iconCells, 'power');
    }
    case 'warDrums': {
      const cells = state.enemies.flatMap((enemy) =>
        getCellsInManhattanRadius(state.grid, enemy.pos, TACTIC_TUNING.warDrumsRadius),
      );
      const iconCells = state.dice
        .filter((die) => cells.some((cell) => isSamePos(cell, die.pos)))
        .map((die) => ({ ...die.pos }));
      return makePreview(state, cells, iconCells, 'nextTurnPower');
    }
    case 'siegeTower': {
      const tower = getTowerDice(state);
      const cells = tower.length > 0 ? getTowerAdjacentTiles(state) : [];
      return makePreview(state, cells, enemiesIn(state, cells), 'damage', 'rampage');
    }
    case 'encircle': {
      const enemies = getSurroundedEnemies(state);
      const cells = enemies.flatMap((enemy) => getCrossCells(enemy.pos));
      return makePreview(
        state,
        cells,
        enemies.map((enemy) => ({ ...enemy.pos })),
        'damage',
        'rampage',
      );
    }
    case 'coreRetribution': {
      const cells = getAdjacent8Cells(state.grid, state.core.pos);
      return makePreview(state, cells, enemiesIn(state, cells), 'damage', 'rampage');
    }
    case 'razorPlate': {
      const cells = state.dice.flatMap((die) => getAdjacent8Cells(state.grid, die.pos));
      return makePreview(state, cells, enemiesIn(state, cells), 'damage', 'rampage');
    }
    case 'toppling': {
      const cells = state.enemies.flatMap((enemy) => getAdjacent8Cells(state.grid, enemy.pos));
      return makePreview(
        state,
        cells,
        state.enemies.map((enemy) => ({ ...enemy.pos })),
        'damage',
        'rampage',
      );
    }
    case 'concussiveMerge': {
      const cells = state.dice.flatMap((die) => getCrossCells(die.pos));
      return makePreview(state, cells, enemiesIn(state, cells), 'stun');
    }
    case 'centerpiece': {
      const center = getGridCenter(state.grid);
      return makePreview(state, [center], diceIn(state, [center]), 'power');
    }
    case 'linkedPips': {
      const cells = getLinkedPipsBeams(state).flatMap((beam) => beam.cells);
      return makePreview(state, cells, enemiesIn(state, cells), 'damage', 'pierce');
    }
    case 'coreCannon': {
      const cells = getAxisCellsUntilWall(state.grid, state.terrain, state.core.pos, 'column');
      return makePreview(state, cells, enemiesIn(state, cells), 'pierce');
    }
    case 'cornerStride':
    case 'cornerCut':
    case 'cornerMight':
    case 'cornerBastion': {
      if (!areAllCornersOccupied(state) && catalystId !== 'cornerStride' && catalystId !== 'cornerCut') {
        return null;
      }
      const corners = [
        { c: 0, r: 0 },
        { c: state.grid.cols - 1, r: 0 },
        { c: 0, r: state.grid.rows - 1 },
        { c: state.grid.cols - 1, r: state.grid.rows - 1 },
      ];
      return makePreview(
        state,
        corners,
        diceIn(state, corners),
        catalystId === 'cornerStride' || catalystId === 'cornerCut' ? 'stride' : 'armor',
      );
    }
    default:
      return null;
  }
}

function hasAdjacentAlly(state: GameState, die: GameState['dice'][number]): boolean {
  return getCrossCells(die.pos).some((cell) =>
    state.dice.some((other) => other.id !== die.id && isSamePos(other.pos, cell)),
  );
}

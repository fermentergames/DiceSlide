import { CLASSIC_BALANCE, ENEMY_STATS, GRID_PRESETS, MAJOR_ENEMY_KINDS, type ClassicEnemyKind } from './balance';
import { getCorePos, keyOf, manhattan } from './grid';
import { nextRandom } from './rng';
import type { GridPresetName, GridSize, Pos, WaveDef, WaveSpawnDef } from './types';
import { getEdgeSpawnCells, isRangedSpawnKind } from './waveDirector';

interface ClassicRng {
  next: () => number;
  pick: <T>(items: readonly T[]) => T;
  shuffle: <T>(items: T[]) => T[];
}

function makeClassicRng(seed: number, cycle: number): ClassicRng {
  let state = (seed ^ Math.imul(cycle + 1, 0x9e3779b1) ^ 0x3c6ef372) >>> 0;
  const next = (): number => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const shuffle = <T>(items: T[]): T[] => {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const a = items[i];
      const b = items[j];
      if (a !== undefined && b !== undefined) {
        items[i] = b;
        items[j] = a;
      }
    }
    return items;
  };
  return { next, pick, shuffle };
}

export function getClassicGridForCycle(cycle: number): GridPresetName {
  let grid: GridPresetName = CLASSIC_BALANCE.startGrid;
  for (const step of CLASSIC_BALANCE.growth) {
    if (cycle >= step.cycle) {
      grid = step.grid;
    }
  }
  return grid;
}

export function getClassicSpawnInterval(cycle: number): number {
  return cycle >= CLASSIC_BALANCE.lateSpawnFromCycle
    ? CLASSIC_BALANCE.lateSpawnInterval
    : CLASSIC_BALANCE.spawnInterval;
}

export function getClassicLiveCap(grid: GridSize): number {
  for (const preset of Object.keys(GRID_PRESETS) as GridPresetName[]) {
    const size = GRID_PRESETS[preset];
    if (size.cols === grid.cols && size.rows === grid.rows) {
      return CLASSIC_BALANCE.liveCap[preset];
    }
  }
  return CLASSIC_BALANCE.liveCap.small;
}

function assignPositions(
  grid: GridPresetName,
  kinds: readonly ClassicEnemyKind[],
  rng: ClassicRng,
): WaveSpawnDef[] {
  const size = GRID_PRESETS[grid];
  const core = getCorePos(size);
  const coreParity = (core.c + core.r) % 2;
  const candidates = rng.shuffle(
    getEdgeSpawnCells(grid).filter((pos) => manhattan(pos, core) >= 3),
  );
  const maxSpawns = Math.max(1, candidates.length - 2);
  const kept = kinds.slice(0, maxSpawns);
  const order = kept
    .map((kind, index) => ({
      kind,
      index,
      priority: MAJOR_ENEMY_KINDS.includes(kind) ? 1 : 2,
    }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index);
  const positions = new Map<number, Pos>();
  const used = new Set<string>();
  for (const entry of order) {
    const needsParity = ENEMY_STATS[entry.kind].diagonalMovement;
    const available = candidates.filter((cell) => {
      if (used.has(keyOf(cell))) {
        return false;
      }
      if (needsParity && (cell.c + cell.r) % 2 !== coreParity) {
        return false;
      }
      return true;
    });
    let pool =
      available.length > 0
        ? available
        : candidates.filter((cell) => !used.has(keyOf(cell)));
    if (isRangedSpawnKind(entry.kind)) {
      const offColumn = pool.filter((cell) => cell.c !== core.c);
      if (offColumn.length > 0) {
        pool = offColumn;
      }
    }
    const chosen = pool[0];
    if (!chosen) {
      continue;
    }
    used.add(keyOf(chosen));
    positions.set(entry.index, chosen);
  }
  const result: WaveSpawnDef[] = [];
  for (let index = 0; index < kept.length; index += 1) {
    const pos = positions.get(index);
    if (pos) {
      result.push({ kind: kept[index]!, pos: { ...pos } });
    }
  }
  return result;
}

function weightedPick(
  rng: ClassicRng,
  kinds: readonly ClassicEnemyKind[],
  weights: readonly number[],
): ClassicEnemyKind {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rng.next() * total;
  for (let index = 0; index < kinds.length; index += 1) {
    roll -= weights[index] ?? 0;
    if (roll <= 0) {
      return kinds[index] as ClassicEnemyKind;
    }
  }
  return kinds[kinds.length - 1] as ClassicEnemyKind;
}

const CLASSIC_KINDS: readonly ClassicEnemyKind[] = [
  'grunt',
  'runner',
  'crawler',
  'dasher',
  'striker',
  'gunner',
  'launcher',
  'brute',
];

const CLASSIC_KIND_CAPS: Record<ClassicEnemyKind, number> = {
  grunt: 3,
  runner: 3,
  crawler: 3,
  dasher: 2,
  striker: 2,
  gunner: 2,
  launcher: 2,
  brute: 1,
};

/**
 * Deterministic Classic spawn group for a run seed and 0-based spawn cycle.
 * Cycle 0 is the fixed opening surge; later cycles grow a threat budget while
 * opening new kinds on their unlock cycle.
 */
export function getClassicSpawnGroup(seed: number, cycle: number): WaveDef {
  const normalizedSeed = seed >>> 0;
  const safeCycle = Math.max(0, Math.floor(cycle));
  const grid = getClassicGridForCycle(safeCycle);
  const rng = makeClassicRng(normalizedSeed, safeCycle);

  let kinds: ClassicEnemyKind[];
  if (safeCycle === 0) {
    kinds = ['grunt', 'runner'];
  } else {
    const unlocked = CLASSIC_KINDS.filter(
      (kind) => CLASSIC_BALANCE.unlockCycle[kind] <= safeCycle,
    );
    const budget = Math.min(
      CLASSIC_BALANCE.groupBudgetMax,
      Math.floor(CLASSIC_BALANCE.groupBudgetBase + safeCycle * CLASSIC_BALANCE.groupBudgetPerCycle),
    );
    const counts = new Map<ClassicEnemyKind, number>();
    kinds = [];
    let remaining = budget;
    const newlyUnlocked = unlocked.find(
      (kind) => CLASSIC_BALANCE.unlockCycle[kind] === safeCycle,
    );
    if (newlyUnlocked && CLASSIC_BALANCE.costs[newlyUnlocked] <= remaining) {
      kinds.push(newlyUnlocked);
      counts.set(newlyUnlocked, 1);
      remaining -= CLASSIC_BALANCE.costs[newlyUnlocked];
    }
    while (kinds.length < CLASSIC_BALANCE.groupSizeMax) {
      const options = unlocked.filter((kind) => {
        const used = counts.get(kind) ?? 0;
        return used < CLASSIC_KIND_CAPS[kind] && CLASSIC_BALANCE.costs[kind] <= remaining;
      });
      if (options.length === 0) {
        break;
      }
      const weights = options.map((kind) => {
        const base = kind === 'brute' ? 0.35 : 1;
        return base / (1 + (counts.get(kind) ?? 0));
      });
      const picked = weightedPick(rng, options, weights);
      kinds.push(picked);
      counts.set(picked, (counts.get(picked) ?? 0) + 1);
      remaining -= CLASSIC_BALANCE.costs[picked];
    }
    if (kinds.length === 0) {
      kinds = ['grunt'];
    }
  }

  const hpTier = Math.floor(safeCycle / CLASSIC_BALANCE.statHpEveryCycles);
  const attackTier = Math.floor(safeCycle / CLASSIC_BALANCE.statAttackEveryCycles);
  const spawns = assignPositions(grid, kinds, rng).map((spawn) => ({
    ...spawn,
    hpBonus:
      hpTier + (spawn.kind === 'brute' ? CLASSIC_BALANCE.bruteHpBonus : 0),
    attackBonus:
      attackTier + (spawn.kind === 'brute' ? CLASSIC_BALANCE.bruteAttackBonus : 0),
  }));

  return {
    label: `Surge ${safeCycle + 1}`,
    grid,
    expandAfterClear: false,
    spawns,
    isBoss: false,
    twist: null,
  };
}

import { ENEMY_STATS, GRID_PRESETS, MAJOR_ENEMY_BONUS } from './balance';
import { getCorePos, isDeployCell, isInBounds, keyOf, manhattan } from './grid';
import { nextRandom } from './rng';
import type {
  EnemyKind,
  GridPresetName,
  GridSize,
  Pos,
  WaveDef,
  WaveSpawnDef,
} from './types';

interface WaveRng {
  next: () => number;
  int: (maxExclusive: number) => number;
  pick: <T>(items: readonly T[]) => T;
  shuffle: <T>(items: T[]) => T[];
}

function makeWaveRng(seed: number, waveIndex: number): WaveRng {
  let state = (seed ^ Math.imul(waveIndex + 1, 0x9e3779b1) ^ 0xa5a5a5a5) >>> 0;
  const next = (): number => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
  const int = (maxExclusive: number): number =>
    maxExclusive <= 0 ? 0 : Math.floor(next() * maxExclusive);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  const shuffle = <T>(items: T[]): T[] => {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      const a = items[i];
      const b = items[j];
      if (a !== undefined && b !== undefined) {
        items[i] = b;
        items[j] = a;
      }
    }
    return items;
  };
  return { next, int, pick, shuffle };
}

function gridSize(grid: GridPresetName | GridSize): GridSize {
  return typeof grid === 'string' ? GRID_PRESETS[grid] : grid;
}

function isEdgeCell(size: GridSize, pos: Pos): boolean {
  if (!isInBounds(size, pos)) {
    return false;
  }
  return pos.c === 0 || pos.r === 0 || pos.c === size.cols - 1 || pos.r === size.rows - 1;
}

/** Edge cells that can hold a wave spawn: outside the deploy zone and not the Core. */
export function getEdgeSpawnCells(grid: GridPresetName | GridSize): Pos[] {
  const size = gridSize(grid);
  const core = getCorePos(size);
  const cells: Pos[] = [];
  for (let r = 0; r < size.rows; r += 1) {
    for (let c = 0; c < size.cols; c += 1) {
      const pos = { c, r };
      if (!isEdgeCell(size, pos) || isDeployCell(size, core, pos)) {
        continue;
      }
      if (pos.c === core.c && pos.r === core.r) {
        continue;
      }
      cells.push(pos);
    }
  }
  return cells;
}

interface IntroSpec {
  grid: GridPresetName;
  expandAfterClear: boolean;
  isBoss: boolean;
  leader?: { kind: EnemyKind; hpBonus: number; attackBonus: number };
  counts: Partial<Record<EnemyKind, number>>;
  unlocked: EnemyKind[];
}

const INTRO_SPECS: readonly IntroSpec[] = [
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: false,
    counts: { runner: 1, grunt: 1 },
    unlocked: ['grunt', 'runner'],
  },
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: false,
    counts: { grunt: 3 },
    unlocked: ['grunt'],
  },
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'grunt', hpBonus: 2, attackBonus: 1 },
    counts: {},
    unlocked: ['grunt'],
  },
  {
    grid: 'tiny',
    expandAfterClear: true,
    isBoss: false,
    counts: { grunt: 1, runner: 2 },
    unlocked: ['grunt', 'runner'],
  },
  {
    grid: 'small',
    expandAfterClear: false,
    isBoss: false,
    counts: { grunt: 2, runner: 2 },
    unlocked: ['grunt', 'runner'],
  },
  {
    grid: 'small',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'brute', hpBonus: 2, attackBonus: 1 },
    counts: {},
    unlocked: ['grunt', 'runner', 'brute'],
  },
  {
    grid: 'small',
    expandAfterClear: false,
    isBoss: false,
    counts: { grunt: 1, runner: 1, brute: 1 },
    unlocked: ['grunt', 'runner', 'brute'],
  },
  {
    grid: 'small',
    expandAfterClear: true,
    isBoss: false,
    counts: { grunt: 1, runner: 1, dasher: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'dasher', hpBonus: 3, attackBonus: 1 },
    counts: {},
    unlocked: ['grunt', 'runner', 'brute', 'dasher'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { striker: 2, grunt: 2, runner: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { striker: 1, grunt: 2, runner: 2, dasher: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'gunner', hpBonus: 3, attackBonus: 2 },
    counts: { grunt: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker', 'gunner'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { grunt: 2, runner: 2, dasher: 1, striker: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker', 'gunner'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { launcher: 2, grunt: 2, runner: 1, dasher: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker', 'gunner', 'launcher'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'brute', hpBonus: 4, attackBonus: 2 },
    counts: { grunt: 1 },
    unlocked: ['grunt', 'runner', 'brute', 'dasher', 'striker', 'gunner', 'launcher'],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { torch: 2, grunt: 2, runner: 1, launcher: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { torch: 1, striker: 1, gunner: 1, runner: 2, grunt: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'toxic', hpBonus: 4, attackBonus: 2 },
    counts: { runner: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { bombDropper: 2, grunt: 1, runner: 1, dasher: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { bombDropper: 1, torch: 1, launcher: 1, runner: 2 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'trident', hpBonus: 4, attackBonus: 2 },
    counts: { grunt: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { flameThrower: 2, grunt: 2, runner: 1, bombDropper: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { flameThrower: 1, trident: 1, gunner: 1, runner: 2 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'cross', hpBonus: 4, attackBonus: 2 },
    counts: { grunt: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { mother: 1, runner: 2, grunt: 1, bombDropper: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
      'mother',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { mother: 1, cross: 1, flameThrower: 1, runner: 2 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
      'mother',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'mother', hpBonus: 4, attackBonus: 2 },
    counts: { runner: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
      'mother',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { teleporter: 2, grunt: 2, runner: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
      'mother',
      'teleporter',
    ],
  },
  {
    grid: 'large',
    expandAfterClear: false,
    isBoss: false,
    counts: { rhino: 2, grunt: 2, runner: 1 },
    unlocked: [
      'grunt',
      'runner',
      'brute',
      'dasher',
      'striker',
      'gunner',
      'launcher',
      'torch',
      'toxic',
      'bombDropper',
      'trident',
      'flameThrower',
      'cross',
      'mother',
      'rhino',
    ],
  },
];

export const INTRO_WAVE_COUNT = INTRO_SPECS.length;

interface WaveTwist {
  id: string;
  label: string;
  bias: Partial<Record<EnemyKind, number>>;
}

const WAVE_TWISTS: readonly WaveTwist[] = [
  { id: 'ranged', label: 'Ranged lanes', bias: { gunner: 3, launcher: 3, flameThrower: 2 } },
  { id: 'swarm', label: 'Swarm rush', bias: { runner: 4, dasher: 2, mother: 1 } },
  {
    id: 'hazards',
    label: 'Hazardous ground',
    bias: { torch: 3, toxic: 3, bombDropper: 3, flameThrower: 2 },
  },
  { id: 'heavy', label: 'Heavy column', bias: { brute: 3, grunt: 2, cross: 2, trident: 2 } },
];

const ENEMY_KINDS: readonly EnemyKind[] = [
  'grunt',
  'runner',
  'brute',
  'dasher',
  'striker',
  'gunner',
  'launcher',
  'torch',
  'toxic',
  'bombDropper',
  'flameThrower',
  'trident',
  'cross',
  'mother',
  'teleporter',
  'rhino',
];

const ENEMY_COST: Record<EnemyKind, number> = {
  grunt: 1,
  runner: 1,
  brute: 5,
  dasher: 2,
  striker: 2,
  gunner: 3,
  launcher: 3,
  torch: 2,
  toxic: 2,
  bombDropper: 2,
  flameThrower: 4,
  trident: 2,
  cross: 2,
  mother: 4,
  teleporter: 2,
  rhino: 4,
};

const ENEMY_KIND_CAP: Record<EnemyKind, number> = {
  grunt: 6,
  runner: 6,
  dasher: 4,
  striker: 2,
  torch: 2,
  toxic: 2,
  bombDropper: 2,
  trident: 2,
  cross: 2,
  teleporter: 2,
  brute: 1,
  gunner: 1,
  launcher: 1,
  flameThrower: 1,
  mother: 1,
  rhino: 1,
};

const ENEMY_BASE_WEIGHT: Record<EnemyKind, number> = {
  grunt: 1.8,
  runner: 2,
  dasher: 1.3,
  striker: 0.6,
  torch: 0.6,
  toxic: 0.6,
  bombDropper: 0.6,
  trident: 0.6,
  cross: 0.6,
  teleporter: 0.6,
  brute: 0.4,
  gunner: 0.4,
  launcher: 0.4,
  flameThrower: 0.3,
  mother: 0.3,
  rhino: 0.4,
};

const ENDLESS_SUPPORT_BUDGET_BASE = 7;
const ENDLESS_SUPPORT_BUDGET_GROWTH = 0.25;
const ENDLESS_SUPPORT_BUDGET_CAP = 16;
const ENDLESS_BOSS_HP_BASE = 2;
const ENDLESS_BOSS_HP_PER_TIER = 2;
const ENDLESS_BOSS_HP_CAP = 16;
const ENDLESS_BOSS_ATTACK_BASE = 1;
const ENDLESS_BOSS_ATTACK_PER_TIER = 0.5;
const ENDLESS_BOSS_ATTACK_CAP = 5;

const LEADER_KINDS: readonly EnemyKind[] = [
  'brute',
  'gunner',
  'launcher',
  'torch',
  'toxic',
  'striker',
  'dasher',
  'bombDropper',
  'flameThrower',
  'trident',
  'cross',
  'mother',
  'teleporter',
  'rhino',
];

function assignPositions(
  grid: GridPresetName,
  defs: WaveSpawnDef[],
  rng: WaveRng,
): WaveSpawnDef[] {
  const candidates = rng.shuffle([...getEdgeSpawnCells(grid)]);
  const core = getCorePos(GRID_PRESETS[grid]);
  const coreParity = (core.c + core.r) % 2;
  const maxSpawns = Math.max(1, candidates.length - 2);
  const kept = defs.slice(0, maxSpawns);
  const used = new Set<string>();
  const assigned: WaveSpawnDef[] = [];
  for (const def of kept) {
    const needsParity = ENEMY_STATS[def.kind].diagonalMovement;
    let chosen = candidates.find(
      (cell) =>
        !used.has(keyOf(cell)) &&
        (!needsParity || (cell.c + cell.r) % 2 === coreParity),
    );
    chosen ??= candidates.find((cell) => !used.has(keyOf(cell)));
    if (!chosen) {
      break;
    }
    used.add(keyOf(chosen));
    assigned.push({ ...def, pos: { ...chosen } });
  }
  return assigned;
}

function makeIntroWave(seed: number, waveIndex: number, spec: IntroSpec): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const defs: WaveSpawnDef[] = [];
  if (spec.leader) {
    defs.push({
      kind: spec.leader.kind,
      pos: { c: 0, r: 0 },
      elite: true,
      hpBonus: spec.leader.hpBonus,
      attackBonus: spec.leader.attackBonus,
    });
  }
  const entries = Object.entries(spec.counts) as Array<[EnemyKind, number]>;
  for (const [kind, count] of entries) {
    for (let i = 0; i < count; i += 1) {
      const bonus = MAJOR_ENEMY_BONUS[kind];
      defs.push(bonus ? { kind, pos: { c: 0, r: 0 }, ...bonus } : { kind, pos: { c: 0, r: 0 } });
    }
  }
  const extraCap = Math.min(2, Math.max(0, getEdgeSpawnCells(spec.grid).length - 2 - defs.length));
  const extras = waveIndex >= 3 && !spec.isBoss ? Math.min(extraCap, rng.int(2)) : 0;
  for (let i = 0; i < extras; i += 1) {
    const kind = rng.pick(spec.unlocked);
    const bonus = MAJOR_ENEMY_BONUS[kind];
    defs.push(bonus ? { kind, pos: { c: 0, r: 0 }, ...bonus } : { kind, pos: { c: 0, r: 0 } });
  }
  const spawns = assignPositions(spec.grid, defs, rng);
  const waveNumber = waveIndex + 1;
  const label = spec.leader
    ? `Wave ${waveNumber} — Boss: ${ENEMY_STATS[spec.leader.kind].name}`
    : `Wave ${waveNumber}`;
  return {
    label,
    grid: spec.grid,
    expandAfterClear: spec.expandAfterClear,
    spawns,
    isBoss: spec.isBoss,
    twist: null,
  };
}

function pickWeightedKind(
  rng: WaveRng,
  counts: Partial<Record<EnemyKind, number>>,
  twist: WaveTwist | null,
  remainingBudget: number,
): EnemyKind {
  const affordable = ENEMY_KINDS.filter((kind) => {
    const used = counts[kind] ?? 0;
    return ENEMY_COST[kind] <= remainingBudget && used < ENEMY_KIND_CAP[kind];
  });
  const fodderFallback = ENEMY_KINDS.filter(
    (kind) =>
      (kind === 'grunt' || kind === 'runner') &&
      (counts[kind] ?? 0) < ENEMY_KIND_CAP[kind],
  );
  const pool: EnemyKind[] =
    affordable.length > 0
      ? affordable
      : fodderFallback.length > 0
        ? fodderFallback
        : ['grunt'];
  const weights = pool.map((kind) => {
    const bias = twist?.bias[kind] ?? 0;
    return ENEMY_BASE_WEIGHT[kind] + bias * 2;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rng.next() * total;
  for (let index = 0; index < pool.length; index += 1) {
    roll -= weights[index] ?? 0;
    if (roll <= 0) {
      return pool[index] ?? 'grunt';
    }
  }
  return pool[pool.length - 1] ?? 'grunt';
}

function makeEndlessWave(seed: number, waveIndex: number): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const waveNumber = waveIndex + 1;
  const grid: GridPresetName = 'large';
  const endlessOffset = Math.max(0, waveNumber - (INTRO_SPECS.length + 1));
  const isBoss = waveNumber % 3 === 0;
  const twist = !isBoss && waveNumber % 2 === 0 ? rng.pick(WAVE_TWISTS) : null;
  const defs: WaveSpawnDef[] = [];
  const counts: Partial<Record<EnemyKind, number>> = {};
  let leaderKind: EnemyKind | null = null;

  if (isBoss) {
    leaderKind = rng.pick(LEADER_KINDS);
    const bossTier = Math.floor(endlessOffset / 6);
    defs.push({
      kind: leaderKind,
      pos: { c: 0, r: 0 },
      elite: true,
      hpBonus: Math.min(ENDLESS_BOSS_HP_CAP, ENDLESS_BOSS_HP_BASE + bossTier * ENDLESS_BOSS_HP_PER_TIER),
      attackBonus: Math.min(
        ENDLESS_BOSS_ATTACK_CAP,
        ENDLESS_BOSS_ATTACK_BASE + Math.floor(bossTier * ENDLESS_BOSS_ATTACK_PER_TIER),
      ),
    });
    counts[leaderKind] = 1;
  }

  const edgeCap = Math.max(1, getEdgeSpawnCells(grid).length - 2);
  const targetCount = Math.min(
    12,
    edgeCap,
    isBoss ? 4 + Math.floor(endlessOffset / 4) : 5 + Math.floor(endlessOffset / 3),
  );
  let remainingBudget = Math.min(
    ENDLESS_SUPPORT_BUDGET_CAP,
    ENDLESS_SUPPORT_BUDGET_BASE +
      Math.floor(endlessOffset * ENDLESS_SUPPORT_BUDGET_GROWTH),
  );
  const supportTarget = Math.max(0, targetCount - defs.length);
  for (let i = 0; i < supportTarget; i += 1) {
    const kind = pickWeightedKind(rng, counts, twist, remainingBudget);
    const bonus = MAJOR_ENEMY_BONUS[kind];
    defs.push(bonus ? { kind, pos: { c: 0, r: 0 }, ...bonus } : { kind, pos: { c: 0, r: 0 } });
    counts[kind] = (counts[kind] ?? 0) + 1;
    remainingBudget -= ENEMY_COST[kind];
  }

  const spawns = assignPositions(grid, defs, rng);
  let label = `Wave ${waveNumber}`;
  if (leaderKind) {
    label += ` — Boss: ${ENEMY_STATS[leaderKind].name}`;
  } else if (twist) {
    label += ` — ${twist.label}`;
  }
  return {
    label,
    grid,
    expandAfterClear: false,
    spawns,
    isBoss,
    twist: twist?.id ?? null,
  };
}

export interface WaveValidation {
  ok: boolean;
  reason: string | null;
}

export function validateWave(wave: WaveDef): WaveValidation {
  const size = GRID_PRESETS[wave.grid];
  const core = getCorePos(size);
  const candidates = getEdgeSpawnCells(wave.grid);
  const candidateKeys = new Set(candidates.map((pos) => keyOf(pos)));
  if (wave.spawns.length === 0) {
    return { ok: false, reason: 'empty wave' };
  }
  if (wave.spawns.length > Math.max(1, candidates.length - 2)) {
    return { ok: false, reason: 'too many spawns for available edge cells' };
  }
  const seen = new Set<string>();
  for (const spawn of wave.spawns) {
    if (!isEdgeCell(size, spawn.pos) || !candidateKeys.has(keyOf(spawn.pos))) {
      return { ok: false, reason: 'spawn is not a valid edge cell' };
    }
    if (seen.has(keyOf(spawn.pos))) {
      return { ok: false, reason: 'duplicate spawn position' };
    }
    if (manhattan(spawn.pos, core) < 3) {
      return { ok: false, reason: 'spawn too close to Core for an opening action' };
    }
    if (
      ENEMY_STATS[spawn.kind].diagonalMovement &&
      (spawn.pos.c + spawn.pos.r) % 2 !== (core.c + core.r) % 2
    ) {
      return { ok: false, reason: 'diagonal walker spawn cannot reach the Core' };
    }
    seen.add(keyOf(spawn.pos));
  }
  return { ok: true, reason: null };
}

function fallbackWave(seed: number, waveIndex: number): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const defs: WaveSpawnDef[] = [
    { kind: 'grunt', pos: { c: 0, r: 0 } },
    { kind: 'grunt', pos: { c: 0, r: 0 } },
    { kind: 'runner', pos: { c: 0, r: 0 } },
    { kind: 'runner', pos: { c: 0, r: 0 } },
  ];
  return {
    label: `Wave ${waveIndex + 1}`,
    grid: 'large',
    expandAfterClear: false,
    spawns: assignPositions('large', defs, rng),
    isBoss: false,
    twist: null,
  };
}

/**
 * Deterministic wave for a run seed and wave index. Early waves are authored
 * introductions; later waves are seeded endless compositions with boss waves
 * every third wave and periodic twists.
 */
export function getWaveForRun(seed: number, waveIndex: number): WaveDef {
  const normalizedSeed = seed >>> 0;
  const safeIndex = Math.max(0, Math.floor(waveIndex));
  if (safeIndex < INTRO_SPECS.length) {
    const spec = INTRO_SPECS[safeIndex];
    if (spec) {
      return makeIntroWave(normalizedSeed, safeIndex, spec);
    }
  }
  const generated = makeEndlessWave(normalizedSeed, safeIndex);
  if (validateWave(generated).ok) {
    return generated;
  }
  return fallbackWave(normalizedSeed, safeIndex);
}

import { ENEMY_STATS, GRID_PRESETS, MAJOR_ENEMY_BONUS, MAJOR_ENEMY_KINDS } from './balance';
import { getCorePos, getEnemySpawnMaxRow, isDeployCell, isInBounds, keyOf, manhattan } from './grid';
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

/** Ranged enemies spawn away from the core column when possible. */
export function isRangedSpawnKind(kind: EnemyKind): boolean {
  const behavior = ENEMY_STATS[kind].behavior;
  return behavior === 'gunner' || behavior === 'launcher' || behavior === 'flamer';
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

/**
 * Edge cells that can hold a wave spawn: outside the deploy zone, not the Core,
 * and inside the top third of the board (never the row just above the deploy zone).
 */
export function getEdgeSpawnCells(grid: GridPresetName | GridSize): Pos[] {
  const size = gridSize(grid);
  const core = getCorePos(size);
  const maxRow = getEnemySpawnMaxRow(size);
  const cells: Pos[] = [];
  for (let r = 0; r <= maxRow; r += 1) {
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
}

const OPENING_SPECS: readonly IntroSpec[] = [
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: false,
    counts: { runner: 1, grunt: 1 },
  },
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: false,
    counts: { grunt: 3 },
  },
  {
    grid: 'tiny',
    expandAfterClear: false,
    isBoss: true,
    leader: { kind: 'grunt', hpBonus: 2, attackBonus: 1 },
    counts: {},
  },
];

export const INTRO_WAVE_COUNT = 23;

const OPENING_WAVE_COUNT = OPENING_SPECS.length;

interface WaveTwist {
  id: string;
  label: string;
  bias: Partial<Record<EnemyKind, number>>;
}

const WAVE_TWISTS: readonly WaveTwist[] = [
  { id: 'ranged', label: 'Ranged lanes', bias: { gunner: 3, launcher: 3, flameThrower: 2 } },
  { id: 'swarm', label: 'Swarm rush', bias: { runner: 4, crawler: 4, dasher: 2, mother: 1 } },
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
  'crawler',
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
  crawler: 1,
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
  crawler: 6,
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
  crawler: 2.1,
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

interface BossBonus {
  hpBonus: number;
  attackBonus: number;
}

const INTRO_START_WAVE = OPENING_WAVE_COUNT + 1;
const INTRO_PLAN_RNG_SALT = 0x6d2b79f5;
const INTRO_TARGET_UNIQUE_MIN = 8;
const INTRO_TARGET_UNIQUE_SPREAD = 4;
const INTRO_OPENING_KINDS: readonly EnemyKind[] = ['grunt', 'runner', 'crawler'];
const INTRO_DEBUT_CANDIDATES: readonly EnemyKind[] = ENEMY_KINDS.filter(
  (kind) => !INTRO_OPENING_KINDS.includes(kind),
);
const INTRO_MIN_DEBUT_WAVE: Record<EnemyKind, number> = {
  grunt: 0,
  runner: 0,
  crawler: 0,
  dasher: 4,
  striker: 4,
  torch: 4,
  toxic: 4,
  bombDropper: 4,
  gunner: 6,
  launcher: 6,
  teleporter: 6,
  trident: 6,
  cross: 6,
  brute: 9,
  flameThrower: 9,
  mother: 9,
  rhino: 9,
};
const INTRO_EARLY_BOSS_POOL: readonly EnemyKind[] = [
  'grunt',
  'dasher',
  'striker',
  'torch',
  'toxic',
  'bombDropper',
];
const INTRO_MID_BOSS_POOL: readonly EnemyKind[] = [
  'grunt',
  'dasher',
  'striker',
  'torch',
  'toxic',
  'bombDropper',
  'brute',
  'gunner',
  'launcher',
  'teleporter',
  'trident',
  'cross',
];
const INTRO_LATE_BOSS_POOL: readonly EnemyKind[] = ENEMY_KINDS.filter(
  (kind) => kind !== 'runner' && kind !== 'crawler',
);
const INTRO_FODDER_KINDS: readonly EnemyKind[] = ['grunt', 'runner', 'crawler', 'dasher'];
const INTRO_BOSS_BONUSES: readonly BossBonus[] = [
  { hpBonus: 2, attackBonus: 1 },
  { hpBonus: 2, attackBonus: 1 },
  { hpBonus: 3, attackBonus: 1 },
  { hpBonus: 3, attackBonus: 2 },
  { hpBonus: 4, attackBonus: 2 },
  { hpBonus: 4, attackBonus: 2 },
  { hpBonus: 4, attackBonus: 2 },
];
const INTRO_BUDGET_BASE = 2;
const INTRO_BUDGET_PER_WAVE = 0.5;
const INTRO_BUDGET_CAP = 12;
const INTRO_SPAWN_BASE = 2;
const INTRO_SPAWN_CAP = 7;

interface IntroWavePlan {
  unlocked: readonly EnemyKind[];
  debutKind: EnemyKind | null;
  leader: { kind: EnemyKind; hpBonus: number; attackBonus: number } | null;
  isBoss: boolean;
  grid: GridPresetName;
  expandAfterClear: boolean;
}

function introGridForWave(waveNumber: number): GridPresetName {
  if (waveNumber <= 4) return 'tiny';
  if (waveNumber <= 12) return 'small';
  return 'large';
}

function introExpandAfterClear(waveNumber: number): boolean {
  return waveNumber === 4 || waveNumber === 12;
}

function introBossPool(waveNumber: number): readonly EnemyKind[] {
  if (waveNumber <= 6) return INTRO_EARLY_BOSS_POOL;
  if (waveNumber <= 12) return INTRO_MID_BOSS_POOL;
  return INTRO_LATE_BOSS_POOL;
}

function introBossBonus(waveNumber: number): BossBonus {
  const index = Math.max(0, Math.floor(waveNumber / 3) - 1);
  return (
    INTRO_BOSS_BONUSES[Math.min(index, INTRO_BOSS_BONUSES.length - 1)] ?? {
      hpBonus: 2,
      attackBonus: 1,
    }
  );
}

function introWaveBudget(waveNumber: number): number {
  return Math.min(
    INTRO_BUDGET_CAP,
    INTRO_BUDGET_BASE + Math.floor((waveNumber - INTRO_START_WAVE) * INTRO_BUDGET_PER_WAVE),
  );
}

function introTargetCount(waveNumber: number): number {
  return Math.min(
    INTRO_SPAWN_CAP,
    INTRO_SPAWN_BASE + Math.floor((waveNumber - INTRO_START_WAVE) / 3),
  );
}

function introCompositionWeight(kind: EnemyKind): number {
  if (kind === 'grunt' || kind === 'runner') return 1.5;
  if (kind === 'crawler') return 1.6;
  if (kind === 'dasher') return 1.2;
  return Math.max(0.7, ENEMY_BASE_WEIGHT[kind] * 2.2);
}

function introDebutWaveWeight(waveNumber: number): number {
  const progress = (waveNumber - INTRO_START_WAVE) / (INTRO_WAVE_COUNT - INTRO_START_WAVE);
  return 3 - progress * 1.5 + (waveNumber % 3 === 0 ? 2.5 : 0);
}

function chooseIntroDebutWaves(rng: WaveRng, count: number): Set<number> {
  const selected = new Set<number>();
  if (count <= 0) return selected;
  const firstWave = rng.next() < 0.6 ? 4 : 5;
  selected.add(firstWave);
  const candidates: Array<{ waveNumber: number; weight: number }> = [];
  for (let waveNumber = INTRO_START_WAVE; waveNumber <= INTRO_WAVE_COUNT; waveNumber += 1) {
    if (waveNumber === firstWave) continue;
    candidates.push({ waveNumber, weight: introDebutWaveWeight(waveNumber) });
  }
  while (selected.size < count && candidates.length > 0) {
    const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
    let roll = rng.next() * total;
    let chosenIndex = candidates.length - 1;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (!candidate) continue;
      roll -= candidate.weight;
      if (roll <= 0) {
        chosenIndex = index;
        break;
      }
    }
    const chosen = candidates[chosenIndex];
    if (!chosen) break;
    selected.add(chosen.waveNumber);
    candidates.splice(chosenIndex, 1);
  }
  return selected;
}

function pickWeightedFromPool(
  rng: WaveRng,
  pool: readonly EnemyKind[],
  weight: (kind: EnemyKind) => number = (kind) => ENEMY_BASE_WEIGHT[kind],
): EnemyKind | null {
  if (pool.length === 0) return null;
  const weights = pool.map((kind) => Math.max(0, weight(kind)));
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return rng.pick(pool);
  let roll = rng.next() * total;
  for (let index = 0; index < pool.length; index += 1) {
    roll -= weights[index] ?? 0;
    if (roll <= 0) return pool[index] ?? null;
  }
  return pool[pool.length - 1] ?? null;
}

function buildIntroPlan(seed: number, throughWaveIndex: number): IntroWavePlan[] {
  const planRng = makeWaveRng(seed, INTRO_PLAN_RNG_SALT);
  const targetUnique = INTRO_TARGET_UNIQUE_MIN + planRng.int(INTRO_TARGET_UNIQUE_SPREAD);
  const debutWaves = chooseIntroDebutWaves(
    planRng,
    Math.max(0, targetUnique - INTRO_OPENING_KINDS.length),
  );
  const unlocked: EnemyKind[] = [...INTRO_OPENING_KINDS];
  const plan: IntroWavePlan[] = [];
  const lastWaveNumber = Math.min(INTRO_WAVE_COUNT, throughWaveIndex + 1);
  for (let waveNumber = INTRO_START_WAVE; waveNumber <= lastWaveNumber; waveNumber += 1) {
    const isBoss = waveNumber % 3 === 0;
    let debutKind: EnemyKind | null = null;
    if (debutWaves.has(waveNumber)) {
      const eligible = INTRO_DEBUT_CANDIDATES.filter(
        (kind) => !unlocked.includes(kind) && INTRO_MIN_DEBUT_WAVE[kind] <= waveNumber,
      );
      const bossEligible = eligible.filter((kind) => introBossPool(waveNumber).includes(kind));
      const pool = isBoss && bossEligible.length > 0 ? bossEligible : eligible;
      debutKind = pickWeightedFromPool(planRng, pool);
      if (debutKind) unlocked.push(debutKind);
    }
    let leader: IntroWavePlan['leader'] = null;
    if (isBoss) {
      const pool = introBossPool(waveNumber);
      const unlockedBossKinds = pool.filter(
        (kind) => kind !== 'grunt' && unlocked.includes(kind),
      );
      const fallbackKinds = pool.filter((kind) => unlocked.includes(kind));
      const leaderKind =
        debutKind ??
        pickWeightedFromPool(
          planRng,
          unlockedBossKinds.length > 0 ? unlockedBossKinds : fallbackKinds,
          () => 1,
        ) ??
        'grunt';
      leader = { kind: leaderKind, ...introBossBonus(waveNumber) };
    }
    plan.push({
      unlocked: [...unlocked],
      debutKind,
      leader,
      isBoss,
      grid: introGridForWave(waveNumber),
      expandAfterClear: introExpandAfterClear(waveNumber),
    });
  }
  return plan;
}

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
  const size = GRID_PRESETS[grid];
  const candidates = rng.shuffle([...getEdgeSpawnCells(grid)]);
  const core = getCorePos(size);
  const coreParity = (core.c + core.r) % 2;
  const maxSpawns = Math.max(1, candidates.length - 2);
  const kept = defs.slice(0, maxSpawns);
  const priorityOf = (def: WaveSpawnDef): number =>
    def.elite === true ? 0 : MAJOR_ENEMY_KINDS.includes(def.kind) ? 1 : 2;
  const order = kept
    .map((def, index) => ({ def, index, priority: priorityOf(def) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index);
  const positions = new Map<number, Pos>();
  const used = new Set<string>();
  for (const entry of order) {
    const needsParity = ENEMY_STATS[entry.def.kind].diagonalMovement;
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
    if (isRangedSpawnKind(entry.def.kind)) {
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
  const assigned: WaveSpawnDef[] = [];
  for (let index = 0; index < kept.length; index += 1) {
    const pos = positions.get(index);
    if (pos) {
      assigned.push({ ...kept[index]!, pos: { ...pos } });
    }
  }
  return assigned;
}

function makeSpawnDef(kind: EnemyKind, elite = false, bonus?: BossBonus): WaveSpawnDef {
  const def: WaveSpawnDef = { kind, pos: { c: 0, r: 0 } };
  if (elite) {
    def.elite = true;
    if (bonus) {
      def.hpBonus = bonus.hpBonus;
      def.attackBonus = bonus.attackBonus;
    }
    return def;
  }
  const majorBonus = MAJOR_ENEMY_BONUS[kind];
  if (majorBonus) {
    def.hpBonus = majorBonus.hpBonus;
    def.attackBonus = majorBonus.attackBonus;
  }
  return def;
}

function makeOpeningWave(seed: number, waveIndex: number, spec: IntroSpec): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const defs: WaveSpawnDef[] = [];
  if (spec.leader) {
    defs.push(makeSpawnDef(spec.leader.kind, true, spec.leader));
  }
  const entries = Object.entries(spec.counts) as Array<[EnemyKind, number]>;
  for (const [kind, count] of entries) {
    for (let i = 0; i < count; i += 1) {
      defs.push(makeSpawnDef(kind));
    }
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

function makeSeededIntroWave(seed: number, waveIndex: number, plan: IntroWavePlan): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const waveNumber = waveIndex + 1;
  const defs: WaveSpawnDef[] = [];
  const counts: Partial<Record<EnemyKind, number>> = {};

  if (plan.isBoss) {
    const leader = plan.leader ?? { kind: 'grunt' as EnemyKind, ...introBossBonus(waveNumber) };
    defs.push(makeSpawnDef(leader.kind, true, leader));
    counts[leader.kind] = 1;

    const minSupport = waveNumber >= 6 ? 1 : 0;
    const maxSupport = waveNumber >= 18 ? 3 : waveNumber >= 9 ? 2 : 1;
    const supportCount = minSupport + rng.int(maxSupport - minSupport + 1);
    const supportPool = INTRO_FODDER_KINDS.filter(
      (kind) => kind !== leader.kind && plan.unlocked.includes(kind),
    );
    for (let i = 0; i < supportCount; i += 1) {
      const kind = pickWeightedKind(rng, counts, null, 99, supportPool);
      defs.push(makeSpawnDef(kind));
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
  } else {
    const targetCount = Math.min(
      introTargetCount(waveNumber),
      Math.max(1, getEdgeSpawnCells(plan.grid).length - 2),
    );
    let remainingBudget = introWaveBudget(waveNumber);
    if (plan.debutKind) {
      defs.push(makeSpawnDef(plan.debutKind));
      counts[plan.debutKind] = 1;
      remainingBudget -= ENEMY_COST[plan.debutKind];
    }
    while (defs.length < targetCount && remainingBudget > 0) {
      const kind = pickWeightedKind(
        rng,
        counts,
        null,
        remainingBudget,
        plan.unlocked,
        introCompositionWeight,
      );
      const cost = ENEMY_COST[kind];
      if (cost > remainingBudget || (counts[kind] ?? 0) >= ENEMY_KIND_CAP[kind]) break;
      defs.push(makeSpawnDef(kind));
      counts[kind] = (counts[kind] ?? 0) + 1;
      remainingBudget -= cost;
    }
    const minimumCount = waveNumber >= 7 ? targetCount : Math.min(2, targetCount);
    const fillPool = INTRO_FODDER_KINDS.filter((kind) => plan.unlocked.includes(kind));
    while (defs.length < minimumCount) {
      const kind = pickWeightedKind(rng, counts, null, 99, fillPool);
      if ((counts[kind] ?? 0) >= ENEMY_KIND_CAP[kind]) break;
      defs.push(makeSpawnDef(kind));
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
  }

  const spawns = assignPositions(plan.grid, defs, rng);
  const label = plan.leader
    ? `Wave ${waveNumber} — Boss: ${ENEMY_STATS[plan.leader.kind].name}`
    : `Wave ${waveNumber}`;
  return {
    label,
    grid: plan.grid,
    expandAfterClear: plan.expandAfterClear,
    spawns,
    isBoss: plan.isBoss,
    twist: null,
  };
}

function fallbackIntroWave(seed: number, waveIndex: number): WaveDef {
  const rng = makeWaveRng(seed, waveIndex);
  const waveNumber = waveIndex + 1;
  const grid = introGridForWave(waveNumber);
  const isBoss = waveNumber % 3 === 0;
  const defs: WaveSpawnDef[] = isBoss
    ? [makeSpawnDef('grunt', true, introBossBonus(waveNumber))]
    : [makeSpawnDef('grunt'), makeSpawnDef('runner')];
  return {
    label: isBoss ? `Wave ${waveNumber} — Boss: ${ENEMY_STATS.grunt.name}` : `Wave ${waveNumber}`,
    grid,
    expandAfterClear: introExpandAfterClear(waveNumber),
    spawns: assignPositions(grid, defs, rng),
    isBoss,
    twist: null,
  };
}

function pickWeightedKind(
  rng: WaveRng,
  counts: Partial<Record<EnemyKind, number>>,
  twist: WaveTwist | null,
  remainingBudget: number,
  allowedKinds: readonly EnemyKind[] = ENEMY_KINDS,
  weightOf?: (kind: EnemyKind) => number,
): EnemyKind {
  const affordable = allowedKinds.filter((kind) => {
    const used = counts[kind] ?? 0;
    return ENEMY_COST[kind] <= remainingBudget && used < ENEMY_KIND_CAP[kind];
  });
  const fodderFallback = allowedKinds.filter(
    (kind) =>
      (kind === 'grunt' || kind === 'runner' || kind === 'crawler') &&
      (counts[kind] ?? 0) < ENEMY_KIND_CAP[kind],
  );
  const pool: EnemyKind[] =
    affordable.length > 0
      ? affordable
      : fodderFallback.length > 0
        ? fodderFallback
        : allowedKinds.length > 0
          ? [...allowedKinds]
          : [...ENEMY_KINDS];
  const weights = pool.map((kind) => {
    if (weightOf) return weightOf(kind);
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
  const endlessOffset = Math.max(0, waveNumber - (INTRO_WAVE_COUNT + 1));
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
    if (spawn.pos.r > getEnemySpawnMaxRow(size)) {
      return { ok: false, reason: 'spawn outside the top third' };
    }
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
 * Deterministic wave for a run seed and wave index. The first three waves are
 * a fixed opening; Waves 4–23 use a seeded intro plan with randomized enemy
 * introductions and boss leaders; later waves are seeded endless compositions
 * with boss waves every third wave and periodic twists.
 */
export function getWaveForRun(seed: number, waveIndex: number): WaveDef {
  const normalizedSeed = seed >>> 0;
  const safeIndex = Math.max(0, Math.floor(waveIndex));
  if (safeIndex < OPENING_WAVE_COUNT) {
    const spec = OPENING_SPECS[safeIndex];
    if (spec) {
      return makeOpeningWave(normalizedSeed, safeIndex, spec);
    }
  }
  if (safeIndex < INTRO_WAVE_COUNT) {
    const plan = buildIntroPlan(normalizedSeed, safeIndex);
    const decision = plan[safeIndex - OPENING_WAVE_COUNT];
    if (decision) {
      const introWave = makeSeededIntroWave(normalizedSeed, safeIndex, decision);
      if (validateWave(introWave).ok) {
        return introWave;
      }
    }
    return fallbackIntroWave(normalizedSeed, safeIndex);
  }
  const generated = makeEndlessWave(normalizedSeed, safeIndex);
  if (validateWave(generated).ok) {
    return generated;
  }
  return fallbackWave(normalizedSeed, safeIndex);
}

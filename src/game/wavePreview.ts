import { ENEMY_STATS } from './balance';
import { isEndlessMode } from './modes';
import type { EnemyKind, GameState, WaveDef } from './types';
import { getWaveForRun } from './waveDirector';

export const ENEMY_PREVIEW_ORDER: readonly EnemyKind[] = [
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

const ENEMY_PREVIEW_RANK = new Map(
  ENEMY_PREVIEW_ORDER.map((kind, index) => [kind, index] as const),
);

export interface EnemyPreviewEntry {
  kind: EnemyKind;
  count: number;
  /** True when this entry represents an empowered boss/elite spawn. */
  elite: boolean;
  hp: number;
  attack: number;
}

export interface NextWavePreview {
  nextWaveIndex: number;
  waveNumber: number;
  label: string;
  isBoss: boolean;
  twist: string | null;
  enemies: EnemyPreviewEntry[];
}

/** Aggregates a wave's spawns by kind while keeping elite leaders distinct. */
export function getWaveEnemyComposition(wave: WaveDef): EnemyPreviewEntry[] {
  const groups = new Map<string, EnemyPreviewEntry>();
  for (const spawn of wave.spawns) {
    const elite = spawn.elite === true;
    const key = `${spawn.kind}:${elite ? 'elite' : 'base'}`;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      const base = ENEMY_STATS[spawn.kind];
      groups.set(key, {
        kind: spawn.kind,
        count: 1,
        elite,
        hp: base.hp + (spawn.hpBonus ?? 0),
        attack: base.attack + (spawn.attackBonus ?? 0),
      });
    }
  }
  return [...groups.values()].sort((a, b) => {
    const rankDelta = (ENEMY_PREVIEW_RANK.get(a.kind) ?? 0) - (ENEMY_PREVIEW_RANK.get(b.kind) ?? 0);
    return rankDelta !== 0 ? rankDelta : Number(b.elite) - Number(a.elite);
  });
}

/**
 * Deterministic preview of the next Endless wave. Returns null outside
 * Endless or outside the playing/reward phases where the next wave is pending.
 */
export function getNextWavePreview(
  state: Pick<GameState, 'mode' | 'phase' | 'seed' | 'waveIndex'>,
): NextWavePreview | null {
  if (!isEndlessMode(state) || (state.phase !== 'playing' && state.phase !== 'reward')) {
    return null;
  }
  const nextWaveIndex = Math.max(0, Math.floor(state.waveIndex)) + 1;
  const wave = getWaveForRun(state.seed, nextWaveIndex);
  return {
    nextWaveIndex,
    waveNumber: nextWaveIndex + 1,
    label: wave.label,
    isBoss: wave.isBoss === true,
    twist: wave.twist ?? null,
    enemies: getWaveEnemyComposition(wave),
  };
}

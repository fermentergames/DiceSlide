import { describe, expect, it } from 'vitest';
import { ENEMY_STATS } from './balance';
import type { GameMode, Phase } from './types';
import { getNextWavePreview, getWaveEnemyComposition } from './wavePreview';
import { getWaveForRun, INTRO_WAVE_COUNT } from './waveDirector';

describe('next wave preview', () => {
  it('aggregates identical enemies and keeps an elite boss separate', () => {
    const wave = getWaveForRun(2, 11);
    const composition = getWaveEnemyComposition(wave);

    expect(composition).toHaveLength(2);
    expect(composition[0]).toMatchObject({ kind: 'grunt', count: 1, elite: false });
    expect(composition[1]).toMatchObject({ kind: 'gunner', count: 1, elite: true });
    expect(composition[1]?.attack).toBeGreaterThan(ENEMY_STATS.gunner.attack);
    expect(composition[1]?.hp).toBeGreaterThan(ENEMY_STATS.gunner.hp);
    expect(composition.reduce((total, entry) => total + entry.count, 0)).toBe(wave.spawns.length);
  });

  it('collapses multiple identical spawns into one counted entry', () => {
    const wave = getWaveForRun(2, 1);
    const composition = getWaveEnemyComposition(wave);

    expect(composition).toHaveLength(1);
    expect(composition[0]).toMatchObject({ kind: 'grunt', count: 3, elite: false });
    expect(composition[0]?.count).toBe(wave.spawns.length);
  });

  it('previews the deterministic next wave and its boss caption from a reward state', () => {
    const seed = 2;
    const clearedIndex = 11;
    const expected = getWaveForRun(seed, clearedIndex + 1);
    const preview = getNextWavePreview({
      mode: 'endless',
      phase: 'reward',
      seed,
      waveIndex: clearedIndex,
    });

    expect(preview).not.toBeNull();
    expect(preview?.nextWaveIndex).toBe(clearedIndex + 1);
    expect(preview?.waveNumber).toBe(clearedIndex + 2);
    expect(preview?.label).toBe(expected.label);
    expect(preview?.isBoss).toBe(expected.isBoss === true);
    expect(preview?.twist).toBe(expected.twist ?? null);
    expect(preview?.enemies).toEqual(getWaveEnemyComposition(expected));
  });

  it('surfaces twist metadata while playing', () => {
    const seed = 11;
    const clearedIndex = INTRO_WAVE_COUNT + 1;
    const expected = getWaveForRun(seed, clearedIndex + 1);
    const preview = getNextWavePreview({
      mode: 'endless',
      phase: 'playing',
      seed,
      waveIndex: clearedIndex,
    });

    expect(expected.twist).not.toBeNull();
    expect(preview?.twist).toBe(expected.twist);
    expect(preview?.label).toBe(expected.label);
    expect(preview?.isBoss).toBe(false);
  });

  it.each(['classic', 'lab', 'puzzle'] as const)('returns null in %s mode', (mode: GameMode) => {
    const preview = getNextWavePreview({
      mode,
      phase: 'playing',
      seed: 2,
      waveIndex: 0,
    });
    expect(preview).toBeNull();
  });

  it.each(['transition', 'victory', 'defeat'] as const)(
    'returns null during the %s phase',
    (phase: Phase) => {
      const preview = getNextWavePreview({
        mode: 'endless',
        phase,
        seed: 2,
        waveIndex: 0,
      });
      expect(preview).toBeNull();
    },
  );
});

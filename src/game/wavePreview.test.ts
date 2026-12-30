import { describe, expect, it } from 'vitest';
import { ENEMY_STATS } from './balance';
import type { GameMode, Phase } from './types';
import { getNextWavePreview, getWaveEnemyComposition } from './wavePreview';
import { getWaveForRun, INTRO_WAVE_COUNT } from './waveDirector';

describe('next wave preview', () => {
  it('aggregates identical enemies and keeps an elite boss separate', () => {
    const wave = getWaveForRun(2, 11);
    expect(wave.isBoss).toBe(true);
    const composition = getWaveEnemyComposition(wave);

    const eliteEntry = composition.find((entry) => entry.elite);
    const supportEntries = composition.filter((entry) => !entry.elite);
    const supportSpawns = wave.spawns.filter((spawn) => spawn.elite !== true);
    expect(eliteEntry).toBeDefined();
    expect(supportEntries.length).toBeGreaterThanOrEqual(1);
    expect(composition).toHaveLength(1 + supportEntries.length);
    if (!eliteEntry) {
      return;
    }
    const eliteSpawn = wave.spawns.find((spawn) => spawn.elite === true);
    expect(eliteSpawn).toBeDefined();
    if (!eliteSpawn) {
      return;
    }
    const base = ENEMY_STATS[eliteSpawn.kind];
    expect(eliteEntry.count).toBe(1);
    expect(supportEntries.reduce((total, entry) => total + entry.count, 0)).toBe(
      supportSpawns.length,
    );
    expect(eliteEntry.kind).toBe(eliteSpawn.kind);
    expect(eliteEntry.hp).toBe(base.hp + (eliteSpawn.hpBonus ?? 0));
    expect(eliteEntry.attack).toBe(base.attack + (eliteSpawn.attackBonus ?? 0));
    expect(eliteEntry.hp).toBeGreaterThan(base.hp);
    expect(eliteEntry.attack).toBeGreaterThan(base.attack);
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

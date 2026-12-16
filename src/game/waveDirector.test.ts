import { describe, expect, it } from 'vitest';
import { getWaveForRun, INTRO_WAVE_COUNT, validateWave } from './waveDirector';

describe('endless wave director', () => {
  it('is deterministic for a run seed and wave index', () => {
    expect(getWaveForRun(1234, 17)).toEqual(getWaveForRun(1234, 17));
    expect(getWaveForRun(1234, 4)).toEqual(getWaveForRun(1234, 4));
  });

  it('introduces exactly one new enemy kind at a time through the intro waves', () => {
    const seen = new Set<string>();
    for (let waveIndex = 0; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
      const wave = getWaveForRun(2, waveIndex);
      const kinds = new Set(wave.spawns.map((spawn) => spawn.kind));
      const newKinds = [...kinds].filter((kind) => !seen.has(kind));
      expect(newKinds).toHaveLength(1);
      for (const kind of kinds) {
        seen.add(kind);
      }
    }
    expect(seen.size).toBe(9);
  });

  it('marks every third wave as a boss wave, including the intro and endless tails', () => {
    for (let waveIndex = 0; waveIndex < 30; waveIndex += 1) {
      const wave = getWaveForRun(7, waveIndex);
      const shouldBeBoss = (waveIndex + 1) % 3 === 0;
      expect(wave.isBoss === true).toBe(shouldBeBoss);
      expect(wave.spawns.some((spawn) => spawn.elite === true)).toBe(shouldBeBoss);
    }
  });

  it('adds periodic twists to later non-boss waves', () => {
    const twistWaves = [9, 13, 15, 19].map((waveIndex) => getWaveForRun(11, waveIndex));
    expect(twistWaves.every((wave) => wave.twist !== null)).toBe(true);
    expect(getWaveForRun(11, 10).twist).toBeNull();
    expect(getWaveForRun(11, 12).twist).toBeNull();
  });

  it('keeps every generated wave valid and within fairness caps', () => {
    for (const seed of [1, 2, 3, 17, 99, 2026]) {
      for (let waveIndex = 0; waveIndex < 80; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        const validation = validateWave(wave);
        expect(validation, `seed ${seed} wave ${waveIndex + 1}: ${validation.reason}`).toMatchObject({
          ok: true,
        });
        expect(wave.spawns.length).toBeLessThanOrEqual(12);
      }
    }
  });
});

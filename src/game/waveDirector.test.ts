import { describe, expect, it } from 'vitest';
import { ENEMY_STATS, FODDER_ENEMY_KINDS, GRID_PRESETS, MAJOR_ENEMY_BONUS, MAJOR_ENEMY_KINDS } from './balance';
import { getCorePos, keyOf } from './grid';
import type { EnemyKind } from './types';
import { getEdgeSpawnCells, getWaveForRun, INTRO_WAVE_COUNT, validateWave } from './waveDirector';

describe('endless wave director', () => {
  it('is deterministic for a run seed and wave index', () => {
    expect(getWaveForRun(1234, 17)).toEqual(getWaveForRun(1234, 17));
    expect(getWaveForRun(1234, 4)).toEqual(getWaveForRun(1234, 4));
  });

  it('opens with one Grunt and one Runner, then introduces at most one new enemy kind at a time', () => {
    const first = getWaveForRun(2, 0);
    expect(first.spawns.filter((spawn) => spawn.kind === 'grunt')).toHaveLength(1);
    expect(first.spawns.filter((spawn) => spawn.kind === 'runner')).toHaveLength(1);
    const seen = new Set<string>(first.spawns.map((spawn) => spawn.kind));
    for (let waveIndex = 1; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
      const wave = getWaveForRun(2, waveIndex);
      const kinds = new Set(wave.spawns.map((spawn) => spawn.kind));
      const newKinds = [...kinds].filter((kind) => !seen.has(kind));
      expect(newKinds.length).toBeLessThanOrEqual(1);
      for (const kind of kinds) {
        seen.add(kind);
      }
    }
    expect(seen.size).toBe(16);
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
    const base = INTRO_WAVE_COUNT;
    const twistWave = getWaveForRun(11, base + 2);
    expect(twistWave.isBoss).not.toBe(true);
    expect(twistWave.twist).not.toBeNull();
    expect(getWaveForRun(11, base).isBoss).toBe(true);
    expect(getWaveForRun(11, base).twist).toBeNull();
    expect(getWaveForRun(11, base + 1).isBoss).not.toBe(true);
    expect(getWaveForRun(11, base + 1).twist).toBeNull();
  });

  it('places diagonal walkers on Core-parity cells and rejects mismatched spawns', () => {
    for (let seed = 0; seed < 12; seed += 1) {
      for (let waveIndex = 0; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        const core = getCorePos(GRID_PRESETS[wave.grid]);
        for (const spawn of wave.spawns) {
          if (!ENEMY_STATS[spawn.kind].diagonalMovement) {
            continue;
          }
          expect((spawn.pos.c + spawn.pos.r) % 2).toBe((core.c + core.r) % 2);
        }
      }
    }

    const grid = 'large' as const;
    const core = getCorePos(GRID_PRESETS[grid]);
    const wrong = getEdgeSpawnCells(grid).find(
      (cell) => (cell.c + cell.r) % 2 !== (core.c + core.r) % 2,
    );
    expect(wrong).toBeDefined();
    if (!wrong) {
      return;
    }
    const validCell = getEdgeSpawnCells(grid).find(
      (cell) =>
        keyOf(cell) !== keyOf(wrong) &&
        (cell.c + cell.r) % 2 === (core.c + core.r) % 2,
    );
    expect(validCell).toBeDefined();
    if (!validCell) {
      return;
    }
    const check = validateWave({
      label: 'parity check',
      grid,
      expandAfterClear: false,
      spawns: [
        { kind: 'striker', pos: { ...validCell } },
        { kind: 'striker', pos: { ...wrong } },
      ],
    });
    expect(check.ok).toBe(false);
  });

  it('makes boss leaders tougher and harder-hitting than their base kind and scales in the endless tail', () => {
    for (const seed of [1, 2, 7, 11]) {
      for (let waveIndex = 0; waveIndex < 90; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        if (wave.isBoss !== true) {
          continue;
        }
        const leader = wave.spawns.find((spawn) => spawn.elite === true);
        expect(leader, `seed ${seed} wave ${waveIndex + 1} should have a boss leader`).toBeDefined();
        if (!leader) {
          continue;
        }
        const base = ENEMY_STATS[leader.kind];
        expect(base.hp + (leader.hpBonus ?? 0)).toBeGreaterThan(base.hp);
        expect(base.attack + (leader.attackBonus ?? 0)).toBeGreaterThan(base.attack);
      }
    }

    const earlyBoss = getWaveForRun(7, 29).spawns.find((spawn) => spawn.elite === true);
    const lateBoss = getWaveForRun(7, 77).spawns.find((spawn) => spawn.elite === true);
    expect(earlyBoss).toBeDefined();
    expect(lateBoss).toBeDefined();
    expect(lateBoss?.hpBonus ?? 0).toBeGreaterThan(earlyBoss?.hpBonus ?? 0);
    expect(lateBoss?.attackBonus ?? 0).toBeGreaterThan(earlyBoss?.attackBonus ?? 0);
  });

  it('keeps fodder common and major threats rare in the endless tail', () => {
    const fodderKinds = new Set<EnemyKind>(FODDER_ENEMY_KINDS);
    const majorKinds = new Set<EnemyKind>(MAJOR_ENEMY_KINDS);
    let tailSpawns = 0;
    let tailFodder = 0;
    let tailMajor = 0;

    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      for (let waveIndex = 0; waveIndex < 90; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        for (const spawn of wave.spawns) {
          if (spawn.elite === true) {
            continue;
          }
          if (majorKinds.has(spawn.kind)) {
            const bonus = MAJOR_ENEMY_BONUS[spawn.kind];
            expect(bonus).toBeDefined();
            expect(spawn.hpBonus).toBe(bonus?.hpBonus);
            expect(spawn.attackBonus).toBe(bonus?.attackBonus);
          }
          if (waveIndex < 29) {
            continue;
          }
          tailSpawns += 1;
          if (fodderKinds.has(spawn.kind)) {
            tailFodder += 1;
          } else if (majorKinds.has(spawn.kind)) {
            tailMajor += 1;
          }
        }
      }
    }

    expect(tailSpawns).toBeGreaterThan(0);
    expect(tailFodder / tailSpawns).toBeGreaterThanOrEqual(0.55);
    expect(tailMajor / tailSpawns).toBeGreaterThan(0);
    expect(tailMajor / tailSpawns).toBeLessThanOrEqual(0.2);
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

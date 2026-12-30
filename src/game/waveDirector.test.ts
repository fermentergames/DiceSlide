import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, FODDER_ENEMY_KINDS, GRID_PRESETS, MAJOR_ENEMY_BONUS, MAJOR_ENEMY_KINDS } from './balance';
import { getCorePos, getEnemySpawnMaxRow, keyOf } from './grid';
import type { EnemyKind } from './types';
import { getEdgeSpawnCells, getWaveForRun, INTRO_WAVE_COUNT, validateWave } from './waveDirector';

function collectIntroDebutWaves(seed: number): Map<EnemyKind, number> {
  const firstWaves = new Map<EnemyKind, number>();
  for (let waveIndex = 0; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
    const wave = getWaveForRun(seed, waveIndex);
    for (const spawn of wave.spawns) {
      if (!firstWaves.has(spawn.kind)) {
        firstWaves.set(spawn.kind, waveIndex + 1);
      }
    }
  }
  return firstWaves;
}

describe('endless wave director', () => {
  it('is deterministic and prefix-consistent for a run seed and wave index', () => {
    const later = getWaveForRun(1234, 17);
    expect(later).toEqual(getWaveForRun(1234, 17));
    expect(getWaveForRun(1234, 4)).toEqual(getWaveForRun(1234, 4));
    getWaveForRun(1234, 9);
    expect(getWaveForRun(1234, 17)).toEqual(later);
  });

  it('keeps Waves 1-3 as the fixed opening across seeds', () => {
    for (const seed of [1, 2, 7, 99, 2026]) {
      const wave1 = getWaveForRun(seed, 0);
      expect(wave1.grid).toBe('tiny');
      expect(wave1.isBoss).not.toBe(true);
      expect(wave1.expandAfterClear).toBe(false);
      expect(wave1.spawns.filter((spawn) => spawn.kind === 'grunt')).toHaveLength(1);
      expect(wave1.spawns.filter((spawn) => spawn.kind === 'runner')).toHaveLength(1);

      const wave2 = getWaveForRun(seed, 1);
      expect(wave2.grid).toBe('tiny');
      expect(wave2.isBoss).not.toBe(true);
      expect(wave2.spawns).toHaveLength(3);
      expect(wave2.spawns.every((spawn) => spawn.kind === 'grunt' && spawn.elite !== true)).toBe(
        true,
      );

      const wave3 = getWaveForRun(seed, 2);
      expect(wave3.grid).toBe('tiny');
      expect(wave3.isBoss).toBe(true);
      expect(wave3.expandAfterClear).toBe(false);
      expect(wave3.spawns).toHaveLength(1);
      expect(wave3.spawns[0]).toMatchObject({
        kind: 'grunt',
        elite: true,
        hpBonus: 2,
        attackBonus: 1,
      });
    }
  });

  it('randomizes intro debuts across seeds while keeping the curve varied and bounded', () => {
    const signatures = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 7, 11, 14, 21, 42, 99, 2026]) {
      const firstWaves = collectIntroDebutWaves(seed);
      expect(firstWaves.size).toBeGreaterThanOrEqual(8);
      expect(firstWaves.size).toBeLessThanOrEqual(11);
      expect(firstWaves.get('grunt')).toBe(1);
      expect(firstWaves.get('runner')).toBe(1);

      const openingKinds = new Set<EnemyKind>(['grunt', 'runner', 'crawler']);
      const seen = new Set<EnemyKind>(openingKinds);
      for (let waveIndex = 1; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        const kinds = new Set(wave.spawns.map((spawn) => spawn.kind));
        const newKinds = [...kinds].filter((kind) => !seen.has(kind));
        expect(newKinds.length, `seed ${seed} wave ${waveIndex + 1}`).toBeLessThanOrEqual(1);
        for (const kind of kinds) {
          seen.add(kind);
        }
      }

      const firstNewWave = Math.min(
        ...[...firstWaves.entries()]
          .filter(([kind]) => !openingKinds.has(kind))
          .map(([, waveNumber]) => waveNumber),
      );
      expect(firstNewWave).toBeLessThanOrEqual(5);

      const signature = [...firstWaves.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([kind, waveNumber]) => `${kind}@${waveNumber}`)
        .join(',');
      signatures.add(signature);
    }
    expect(signatures.size).toBeGreaterThanOrEqual(4);
  });

  it('keeps the tiny and small arenas through Wave 12 and grows to large at Wave 13', () => {
    for (const seed of [1, 2, 7, 99, 2026]) {
      const wave4 = getWaveForRun(seed, 3);
      expect(wave4.grid).toBe('tiny');
      expect(wave4.expandAfterClear).toBe(true);
      for (let waveIndex = 4; waveIndex < 11; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        expect(wave.grid).toBe('small');
        expect(wave.expandAfterClear).toBe(false);
      }
      const wave12 = getWaveForRun(seed, 11);
      expect(wave12.grid).toBe('small');
      expect(wave12.isBoss).toBe(true);
      expect(wave12.expandAfterClear).toBe(true);
      for (let waveIndex = 12; waveIndex < INTRO_WAVE_COUNT; waveIndex += 1) {
        expect(getWaveForRun(seed, waveIndex).grid).toBe('large');
      }
      expect(getWaveForRun(seed, INTRO_WAVE_COUNT).grid).toBe('large');
    }
  });

  it('marks every third wave as a boss wave, including the intro and endless tails', () => {
    for (let waveIndex = 0; waveIndex < 30; waveIndex += 1) {
      const wave = getWaveForRun(7, waveIndex);
      const shouldBeBoss = (waveIndex + 1) % 3 === 0;
      expect(wave.isBoss === true).toBe(shouldBeBoss);
      expect(wave.spawns.some((spawn) => spawn.elite === true)).toBe(shouldBeBoss);
    }
  });

  it('gives intro boss waves an escalating elite leader with capped support', () => {
    const expectedBossBonuses: Record<number, { hpBonus: number; attackBonus: number }> = {
      6: { hpBonus: 2, attackBonus: 1 },
      9: { hpBonus: 3, attackBonus: 1 },
      12: { hpBonus: 3, attackBonus: 2 },
      15: { hpBonus: 4, attackBonus: 2 },
      18: { hpBonus: 4, attackBonus: 2 },
      21: { hpBonus: 4, attackBonus: 2 },
    };
    for (const seed of [1, 2, 7, 11, 99]) {
      for (const [waveNumberKey, expected] of Object.entries(expectedBossBonuses)) {
        const waveNumber = Number(waveNumberKey);
        const wave = getWaveForRun(seed, waveNumber - 1);
        expect(wave.isBoss, `seed ${seed} wave ${waveNumber}`).toBe(true);
        const leaders = wave.spawns.filter((spawn) => spawn.elite === true);
        expect(leaders, `seed ${seed} wave ${waveNumber}`).toHaveLength(1);
        const leader = leaders[0];
        expect(leader?.hpBonus).toBe(expected.hpBonus);
        expect(leader?.attackBonus).toBe(expected.attackBonus);
        expect(wave.spawns.length).toBeLessThanOrEqual(4);
        expect(wave.spawns.filter((spawn) => spawn.kind === leader?.kind)).toHaveLength(1);
      }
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

  it('spawns every wave enemy inside the top third and never on the row above the deploy zone', () => {
    for (const seed of [1, 2, 3, 7, 11]) {
      for (let waveIndex = 0; waveIndex < 80; waveIndex += 1) {
        const wave = getWaveForRun(seed, waveIndex);
        const size = GRID_PRESETS[wave.grid];
        const forbiddenRow = size.rows - BALANCE.deployRows - 1;
        const topThirdMaxRow = getEnemySpawnMaxRow(size);
        for (const spawn of wave.spawns) {
          expect(
            spawn.pos.r,
            `seed ${seed} wave ${waveIndex + 1} ${spawn.kind} at row ${spawn.pos.r}`,
          ).toBeLessThanOrEqual(topThirdMaxRow);
          expect(spawn.pos.r).toBeLessThan(forbiddenRow);
        }
      }
    }
  });

  it('rejects a spawn placed below the top-third spawn zone', () => {
    const size = GRID_PRESETS.small;
    const belowTopThird = { c: 0, r: getEnemySpawnMaxRow(size) + 1 };
    const check = validateWave({
      label: 'below the zone',
      grid: 'small',
      expandAfterClear: false,
      spawns: [{ kind: 'grunt', pos: belowTopThird }],
    });
    expect(check).toEqual({ ok: false, reason: 'spawn outside the top third' });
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

    const earlyBoss = getWaveForRun(7, INTRO_WAVE_COUNT).spawns.find((spawn) => spawn.elite === true);
    const lateBoss = getWaveForRun(7, INTRO_WAVE_COUNT + 60).spawns.find(
      (spawn) => spawn.elite === true,
    );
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
          if (waveIndex < INTRO_WAVE_COUNT) {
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

  it('defines the Crawler as 1 HP / 1 attack / 2 countdown fodder', () => {
    expect(ENEMY_STATS.crawler).toMatchObject({
      hp: 1,
      attack: 1,
      speed: 2,
      huntsDice: false,
      behavior: 'walker',
    });
    expect(FODDER_ENEMY_KINDS).toContain('crawler');
  });

  it('fills wave 7+ non-boss intro waves to target count and adds fodder to boss waves', () => {
    let sawCrawler = false;
    for (const seed of [1, 2, 7, 99, 2026]) {
      for (let waveNumber = 7; waveNumber <= INTRO_WAVE_COUNT; waveNumber += 1) {
        const wave = getWaveForRun(seed, waveNumber - 1);
        expect(validateWave(wave).ok, `seed ${seed} wave ${waveNumber}`).toBe(true);
        if (wave.spawns.some((spawn) => spawn.kind === 'crawler')) {
          sawCrawler = true;
        }
        if (wave.isBoss === true) {
          const supports = wave.spawns.filter((spawn) => spawn.elite !== true);
          expect(supports.length, `seed ${seed} wave ${waveNumber}`).toBeGreaterThanOrEqual(1);
          expect(supports.length, `seed ${seed} wave ${waveNumber}`).toBeLessThanOrEqual(3);
          expect(
            supports.some((spawn) => FODDER_ENEMY_KINDS.includes(spawn.kind)),
            `seed ${seed} wave ${waveNumber} fodder support`,
          ).toBe(true);
        } else {
          const target = Math.min(
            7,
            2 + Math.floor((waveNumber - 4) / 3),
            Math.max(1, getEdgeSpawnCells(wave.grid).length - 2),
          );
          expect(wave.spawns.length, `seed ${seed} wave ${waveNumber}`).toBeGreaterThanOrEqual(
            target,
          );
        }
      }
    }
    expect(sawCrawler).toBe(true);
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

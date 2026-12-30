import { describe, expect, it } from 'vitest';
import { COMBAT_ENEMY_DEATH_MS } from './combatPresentation';
import {
  ENEMY_DEATH_FX_MS,
  ENEMY_DEATH_SHAKE_MS,
  ENEMY_HURT_FX_MS,
  ENEMY_SPAWN_FX_MS,
  enemyDeathFxFrame,
  enemyDeathShakeAmount,
  enemyHurtFxFrame,
  enemySpawnFxFrame,
} from './enemyVfx';

describe('enemyHurtFxFrame', () => {
  it('expands and fades the impact ring and sparks over the hurt window', () => {
    expect(enemyHurtFxFrame(-1)).toBeNull();
    expect(enemyHurtFxFrame(ENEMY_HURT_FX_MS)).toBeNull();

    const start = enemyHurtFxFrame(0)!;
    const mid = enemyHurtFxFrame(ENEMY_HURT_FX_MS / 2)!;
    const nearEnd = enemyHurtFxFrame(ENEMY_HURT_FX_MS - 1)!;

    expect(mid.ringRadius).toBeGreaterThan(start.ringRadius);
    expect(mid.ringAlpha).toBeLessThan(start.ringAlpha);
    expect(mid.sparkReach).toBeGreaterThan(start.sparkReach);
    expect(mid.sparkWidth).toBeLessThan(start.sparkWidth);
    expect(nearEnd.ringAlpha).toBeLessThan(0.05);
    expect(nearEnd.sparkAlpha).toBeLessThan(0.05);
  });
});

describe('enemySpawnFxFrame', () => {
  it('pops, hops, and fades out within the spawn window', () => {
    expect(enemySpawnFxFrame(-1)).toBeNull();
    expect(enemySpawnFxFrame(ENEMY_SPAWN_FX_MS)).toBeNull();

    const start = enemySpawnFxFrame(0)!;
    const hopPeak = enemySpawnFxFrame(Math.round(ENEMY_SPAWN_FX_MS * 0.27))!;
    const settled = enemySpawnFxFrame(Math.round(ENEMY_SPAWN_FX_MS * 0.8))!;
    const nearEnd = enemySpawnFxFrame(ENEMY_SPAWN_FX_MS - 1)!;

    expect(start.hop).toBeCloseTo(0);
    expect(hopPeak.hop).toBeGreaterThan(0.05);
    expect(settled.hop).toBeLessThan(0.02);
    expect(nearEnd.ringAlpha).toBeLessThan(0.05);
    expect(nearEnd.puffAlpha).toBeLessThan(0.05);
    expect(nearEnd.sparkleAlpha).toBeLessThan(0.05);
    expect(start.ringRadius).toBeLessThan(nearEnd.ringRadius);
  });

  it('scales elite spawn effects up', () => {
    const normal = enemySpawnFxFrame(80)!;
    const elite = enemySpawnFxFrame(80, true)!;
    expect(elite.ringRadius).toBeGreaterThan(normal.ringRadius);
    expect(elite.puffRadius).toBeGreaterThan(normal.puffRadius);
    expect(elite.hop).toBeGreaterThan(normal.hop);
  });
});

describe('enemyDeathFxFrame', () => {
  it('matches the battle death beat so the burst is not clipped', () => {
    expect(ENEMY_DEATH_FX_MS).toBe(COMBAT_ENEMY_DEATH_MS);
  });

  it('flashes immediately, then expands the burst and rings while fading', () => {
    expect(enemyDeathFxFrame(-1)).toBeNull();
    expect(enemyDeathFxFrame(ENEMY_DEATH_FX_MS)).toBeNull();

    const start = enemyDeathFxFrame(0)!;
    const flashEnd = enemyDeathFxFrame(Math.round(ENEMY_DEATH_FX_MS / 3))!;
    const mid = enemyDeathFxFrame(ENEMY_DEATH_FX_MS / 2)!;
    const nearEnd = enemyDeathFxFrame(ENEMY_DEATH_FX_MS - 1)!;

    expect(start.flashAlpha).toBeGreaterThan(0.9);
    expect(flashEnd.flashAlpha).toBeCloseTo(0);
    expect(flashEnd.coreAlpha).toBeCloseTo(0);
    expect(start.burstRadius).toBeLessThan(mid.burstRadius);
    expect(mid.burstAlpha).toBeLessThan(start.burstAlpha);
    expect(mid.ringRadius).toBeGreaterThan(start.ringRadius);
    expect(nearEnd.burstAlpha).toBeLessThan(0.05);
    expect(nearEnd.ringAlpha).toBeLessThan(0.05);
    expect(nearEnd.ring2Alpha).toBeLessThan(0.05);
  });

  it('makes elite death effects larger', () => {
    const normal = enemyDeathFxFrame(70)!;
    const elite = enemyDeathFxFrame(70, true)!;
    expect(elite.flashRadius).toBeGreaterThan(normal.flashRadius);
    expect(elite.burstRadius).toBeGreaterThan(normal.burstRadius);
    expect(elite.ringRadius).toBeGreaterThan(normal.ringRadius);
  });

  it('keeps the boom within a tile for normal enemies', () => {
    let maxFlash = 0;
    let maxBurst = 0;
    let maxRing = 0;
    for (let elapsed = 0; elapsed < ENEMY_DEATH_FX_MS; elapsed += 10) {
      const frame = enemyDeathFxFrame(elapsed)!;
      maxFlash = Math.max(maxFlash, frame.flashRadius);
      maxBurst = Math.max(maxBurst, frame.burstRadius);
      maxRing = Math.max(maxRing, frame.ringRadius, frame.ring2Radius);
    }
    expect(maxFlash).toBeLessThanOrEqual(0.6);
    expect(maxBurst).toBeLessThanOrEqual(0.72);
    expect(maxRing).toBeLessThanOrEqual(0.85);
  });
});

describe('enemyDeathShakeAmount', () => {
  it('decays to zero within the shake window and is stronger for elites', () => {
    expect(enemyDeathShakeAmount(-1)).toBe(0);
    expect(enemyDeathShakeAmount(ENEMY_DEATH_SHAKE_MS)).toBe(0);
    expect(enemyDeathShakeAmount(0, true)).toBeGreaterThan(enemyDeathShakeAmount(0));
    expect(enemyDeathShakeAmount(120)).toBeLessThan(enemyDeathShakeAmount(0));
    expect(enemyDeathShakeAmount(120, true)).toBeGreaterThan(enemyDeathShakeAmount(120));
  });
});

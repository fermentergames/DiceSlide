import { COMBAT_ENEMY_DEATH_MS } from './combatPresentation';
import { clamp01, easeOutCubic, lerp } from './tween';

export const ENEMY_HURT_FX_MS = 280;
export const ENEMY_SPAWN_FX_MS = 480;
export const ENEMY_DEATH_FX_MS = COMBAT_ENEMY_DEATH_MS;
export const ENEMY_DEATH_SHAKE_MS = 300;

export interface EnemyHurtFxFrame {
  ringRadius: number;
  ringAlpha: number;
  sparkReach: number;
  sparkAlpha: number;
  sparkWidth: number;
}

export function enemyHurtFxFrame(elapsed: number): EnemyHurtFxFrame | null {
  if (elapsed < 0 || elapsed >= ENEMY_HURT_FX_MS) {
    return null;
  }
  const p = elapsed / ENEMY_HURT_FX_MS;
  const out = easeOutCubic(p);
  return {
    ringRadius: lerp(0.16, 0.5, out),
    ringAlpha: (1 - out) * 0.95,
    sparkReach: lerp(0.3, 0.56, out),
    sparkAlpha: 1 - easeOutCubic(clamp01(p * 1.1)),
    sparkWidth: lerp(0.075, 0.02, out),
  };
}

export interface EnemySpawnFxFrame {
  ringRadius: number;
  ringAlpha: number;
  puffRadius: number;
  puffAlpha: number;
  sparkleRadius: number;
  sparkleAlpha: number;
  hop: number;
}

export function enemySpawnFxFrame(elapsed: number, elite = false): EnemySpawnFxFrame | null {
  if (elapsed < 0 || elapsed >= ENEMY_SPAWN_FX_MS) {
    return null;
  }
  const p = elapsed / ENEMY_SPAWN_FX_MS;
  const out = easeOutCubic(p);
  const hopWindow = clamp01(elapsed / 340);
  const grow = elite ? 1.15 : 1;
  return {
    ringRadius: lerp(0.2, 0.72, easeOutCubic(clamp01(elapsed / 400))) * grow,
    ringAlpha: Math.pow(1 - clamp01(p * 1.1), 1.5),
    puffRadius: lerp(0.2, 0.55, out) * grow,
    puffAlpha: (1 - out) * 0.55,
    sparkleRadius: lerp(0.36, 0.68, out) * grow,
    sparkleAlpha: 1 - out,
    hop: Math.sin(hopWindow * Math.PI) * (elite ? 0.12 : 0.085),
  };
}

export interface EnemyDeathFxFrame {
  flashRadius: number;
  flashAlpha: number;
  burstRadius: number;
  burstAlpha: number;
  burstRotation: number;
  ringRadius: number;
  ringAlpha: number;
  ring2Radius: number;
  ring2Alpha: number;
  coreRadius: number;
  coreAlpha: number;
}

export function enemyDeathFxFrame(elapsed: number, elite = false): EnemyDeathFxFrame | null {
  if (elapsed < 0 || elapsed >= ENEMY_DEATH_FX_MS) {
    return null;
  }
  const scale = elite ? 1.12 : 1;
  const flashOut = easeOutCubic(clamp01(elapsed / 130));
  const burstP = clamp01(elapsed / ENEMY_DEATH_FX_MS);
  const burstOut = easeOutCubic(clamp01(burstP * 1.55));
  const burstAlpha = 1 - easeOutCubic(clamp01((burstP - 0.3) / 0.7));
  const ringP = easeOutCubic(clamp01(elapsed / 360));
  const ring2P = easeOutCubic(clamp01((elapsed - 45) / 330));
  const coreOut = easeOutCubic(clamp01(elapsed / 160));
  return {
    flashRadius: lerp(0.16, 0.56, flashOut) * scale,
    flashAlpha: (1 - flashOut) * 0.95,
    burstRadius: lerp(0.18, 0.68, burstOut) * scale,
    burstAlpha,
    burstRotation: elapsed * 0.0022 + (elite ? 0.35 : 0),
    ringRadius: lerp(0.18, 0.8, ringP) * scale,
    ringAlpha: (1 - ringP) * 0.95,
    ring2Radius: lerp(0.14, 0.62, ring2P) * scale,
    ring2Alpha: (1 - ring2P) * 0.75,
    coreRadius: lerp(0.2, 0.44, coreOut) * scale,
    coreAlpha: 1 - flashOut,
  };
}

export function enemyDeathShakeAmount(elapsed: number, elite = false): number {
  if (elapsed < 0 || elapsed >= ENEMY_DEATH_SHAKE_MS) {
    return 0;
  }
  const p = elapsed / ENEMY_DEATH_SHAKE_MS;
  return Math.pow(1 - p, 1.6) * (elite ? 0.12 : 0.08);
}

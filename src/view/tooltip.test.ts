import { describe, expect, it } from 'vitest';
import type { Enemy } from '../game/types';
import { buildCoreTooltip, buildDieTooltip, buildEnemyTooltip } from './tooltip';

describe('tooltip content', () => {
  it('summarizes enemy stats and gimmick concisely', () => {
    const toxic: Enemy = {
      id: 1,
      kind: 'toxic',
      pos: { c: 0, r: 0 },
      hp: 1,
      maxHp: 3,
      attack: 2,
      speed: 2,
      countdown: 2,
      intent: null,
    };
    const tip = buildEnemyTooltip(toxic);
    expect(tip.title).toBe('Toxic');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['⚔2', '♥1/3', '⏱2']);
    expect(tip.note?.text).toBe('Poison cloud on death');
    expect(tip.chips).toEqual([]);
  });

  it('summarizes the Core with its HP and a plea to protect it', () => {
    const tip = buildCoreTooltip({ pos: { c: 1, r: 4 }, hp: 7, maxHp: 10 });
    expect(tip.title).toBe('Core');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['♥7/10']);
    expect(tip.note?.text).toBe('Protect me!');
    expect(tip.chips).toEqual([]);
  });

  it('lists cumulative unlocks for the die level', () => {
    const level1 = buildDieTooltip({ id: 1, pos: { c: 0, r: 0 }, level: 1, hp: 1 });
    expect(level1.chips).toEqual(['🔒 None']);

    const level4 = buildDieTooltip({ id: 2, pos: { c: 0, r: 0 }, level: 4, hp: 2 });
    expect(level4.badge).toBe('Lv 4');
    expect(level4.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['⚔4', '♥2/4']);
    expect(level4.chips).toEqual(['⤴ Jump', '↗ Diag', '➤ Pierce 3']);

    const level8 = buildDieTooltip({ id: 3, pos: { c: 0, r: 0 }, level: 8, hp: 8 });
    expect(level8.chips).toEqual([
      '⤴ Jump',
      '↗ Diag',
      '➤ Pierce 3',
      '🛡 Armor 1',
      '⇥ Stride 2',
    ]);
  });
});

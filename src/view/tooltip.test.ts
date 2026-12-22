import { describe, expect, it } from 'vitest';
import { createClassicState, createInitialState } from '../game/rules';
import { emptyDieBuffs, TACTIC_TUNING, type DieBuffs } from '../game/tactics';
import type { Enemy } from '../game/types';
import { buildCoreTooltip, buildDieTooltip, buildEnemyTooltip } from './tooltip';

function makeDie(
  id: number,
  level: number,
  hp: number,
  buffs: Partial<DieBuffs> = {},
): { id: number; pos: { c: number; r: number }; level: number; hp: number; buffs: DieBuffs } {
  return { id, pos: { c: 0, r: 0 }, level, hp, buffs: { ...emptyDieBuffs(), ...buffs } };
}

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
    const tip = buildCoreTooltip({ pos: { c: 1, r: 4 }, hp: 7, maxHp: 10, wardNext: 0 });
    expect(tip.title).toBe('Core');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['♥7/10']);
    expect(tip.note?.text).toBe('Protect me!');
    expect(tip.chips).toEqual([]);
  });

  it('lists cumulative fixed unlocks in puzzles and the lab', () => {
    const legacyState = { ...createInitialState(1), mode: 'puzzle' as const, puzzleId: 'legacy' };
    const level1 = buildDieTooltip(legacyState, makeDie(1, 1, 1));
    expect(level1.chips).toEqual(['🔒 None']);

    const level4 = buildDieTooltip(legacyState, makeDie(2, 4, 2));
    expect(level4.badge).toBe('Lv 4');
    expect(level4.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['⚔4', '♥2/4']);
    expect(level4.chips).toEqual(['⤴ Jump', '↗ Diag', '➤ Pierce 3']);

    const level8 = buildDieTooltip(legacyState, makeDie(3, 8, 8));
    expect(level8.chips).toEqual([
      '⤴ Jump',
      '↗ Diag',
      '➤ Pierce 3',
      '🛡 Armor 1',
      '⇥ Stride 2',
    ]);
  });

  it('lists the Classic unlock ladder with its shifted thresholds', () => {
    const classicState = createClassicState(1);
    expect(buildDieTooltip(classicState, makeDie(1, 1, 1)).chips).toEqual(['⤴ Leapfrog']);
    expect(buildDieTooltip(classicState, makeDie(2, 3, 3)).chips).toEqual([
      '⤴ Leapfrog',
      '↗ Diag',
    ]);
    expect(buildDieTooltip(classicState, makeDie(3, 4, 4)).chips).toEqual([
      '⤴ Leapfrog',
      '↗ Diag',
      '⇥ Stride 2',
    ]);
    const max = buildDieTooltip(classicState, makeDie(4, 6, 6));
    expect(max.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['⚔6', '♥6/6']);
    expect(max.chips).toEqual([
      '⤴ Leapfrog',
      '↗ Diag',
      '⇥ Stride 2',
      '🛡 Armor 1',
      '➤ Pierce 3',
    ]);
  });

  it('shows persistent catalyst power as a die tooltip chip', () => {
    const state = createInitialState(1);
    state.catalysts = ['heavyPips', 'reinforcedPips'];
    const tip = buildDieTooltip(state, makeDie(2, 4, 4));
    expect(tip.chipsTitle).toBe('✦ Power & buffs');
    expect(tip.chips).toEqual(['⚔ Base power +2']);
    expect(tip.stats[0]?.text).toBe('3');
  });

  it('shows active temporary catalyst effects in die tooltips', () => {
    const state = createInitialState(1);
    state.tempCatalysts = ['warpath', 'ironhide', 'sanguineRite'];
    const tip = buildDieTooltip(state, makeDie(2, 2, 2));
    expect(tip.chipsTitle).toBe('✦ Power & buffs');
    expect(tip.chips).toEqual(['⚔ Base power +2', '🛡 Wave guard -1', '🩸 Wave leech 2']);
    expect(tip.stats[0]?.text).toBe('3');
  });

  it('lists temporary buffs and ability charges in endless instead of automatic level unlocks', () => {
    const bare = createInitialState(1);
    const unbuffed = buildDieTooltip(bare, makeDie(1, 8, 8));
    expect(unbuffed.chipsTitle).toBe('✦ Temporary buffs');
    expect(unbuffed.chips).toEqual(['— None']);

    const buffed = makeDie(2, 4, 2, {
      powerNext: 3,
      powerNextTurn: [{ amount: 2, expiresOnTurn: 3 }],
      rampageStreak: 2,
      backstabNext: 3,
      blockNext: 2,
      wardNext: 1,
      staggerNext: 1,
      leechNext: 2,
      strideCharges: 1,
      diagonalCharges: 1,
      pierceCharges: 1,
    });
    const tip = buildDieTooltip(bare, buffed);
    expect(tip.chips).toEqual([
      '⚔ Next attack +3',
      '💥 Rampage +2',
      '⏳ Next-turn attack +2',
      '🗡 Backstab +3',
      '🛡 Block 2',
      '✨ Ward ×1',
      '💫 Stagger +1',
      '🩸 Leech 2',
      `👟 Stride ${TACTIC_TUNING.tempStrideDistance} ×1`,
      '↗ Diagonal ×1',
      '➤ Pierce ×1',
    ]);

    const low = makeDie(3, 2, 2, { diagonalCharges: 1, pierceCharges: 1 });
    expect(buildDieTooltip(bare, low).chips).toEqual([
      '↗ Diagonal ×1',
      `➤ Pierce ×1 (needs Lv${TACTIC_TUNING.pierceMinLevel})`,
    ]);
  });
});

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
    expect(tip.titleIcon).toBe('enemy');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual([
      'attack2',
      'hp1/3',
      'speed2',
    ]);
    expect(tip.note?.text).toBe('Poison cloud on death');
    expect(tip.chips).toEqual([]);
  });

  it('summarizes the Core with its HP, Deflect charges, and a plea to protect it', () => {
    const tip = buildCoreTooltip({ pos: { c: 1, r: 4 }, hp: 7, maxHp: 10, deflectCharges: 0 });
    expect(tip.title).toBe('Core');
    expect(tip.titleIcon).toBe('core');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['hp7/10']);
    expect(tip.note?.text).toBe('Protect me!');
    expect(tip.chips).toEqual([]);

    const defended = buildCoreTooltip({
      pos: { c: 1, r: 4 },
      hp: 7,
      maxHp: 10,
      deflectCharges: 2,
    });
    expect(defended.chipsTitle).toBe('Defenses');
    expect(defended.chips).toEqual([{ icon: 'deflect', text: 'Deflect ×2' }]);
  });

  it('lists cumulative fixed unlocks in puzzles and the lab', () => {
    const legacyState = { ...createInitialState(1), mode: 'puzzle' as const, puzzleId: 'legacy' };
    const level1 = buildDieTooltip(legacyState, makeDie(1, 1, 1));
    expect(level1.chips).toEqual([{ text: 'None' }]);

    const level4 = buildDieTooltip(legacyState, makeDie(2, 4, 2));
    expect(level4.badge).toBe('Lv 4');
    expect(level4.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['attack4', 'hp2/4']);
    expect(level4.chips).toEqual([
      { icon: 'jump', text: 'Jump' },
      { icon: 'diagonal', text: 'Diag' },
      { icon: 'pierce', text: 'Pierce 3' },
    ]);

    const level8 = buildDieTooltip(legacyState, makeDie(3, 8, 8));
    expect(level8.chips).toEqual([
      { icon: 'jump', text: 'Jump' },
      { icon: 'diagonal', text: 'Diag' },
      { icon: 'pierce', text: 'Pierce 3' },
      { icon: 'resist', text: 'Resist 1' },
      { icon: 'stride', text: 'Stride 2' },
    ]);
  });

  it('lists the Classic unlock ladder with its shifted thresholds', () => {
    const classicState = createClassicState(1);
    expect(buildDieTooltip(classicState, makeDie(1, 1, 1)).chips).toEqual([
      { icon: 'jump', text: 'Leapfrog' },
    ]);
    expect(buildDieTooltip(classicState, makeDie(2, 3, 3)).chips).toEqual([
      { icon: 'jump', text: 'Leapfrog' },
      { icon: 'diagonal', text: 'Diag' },
    ]);
    expect(buildDieTooltip(classicState, makeDie(3, 4, 4)).chips).toEqual([
      { icon: 'jump', text: 'Leapfrog' },
      { icon: 'diagonal', text: 'Diag' },
      { icon: 'stride', text: 'Stride 2' },
    ]);
    const max = buildDieTooltip(classicState, makeDie(4, 6, 6));
    expect(max.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual([
      'attack6',
      'hp6/6',
      'resist1',
    ]);
    expect(max.chips).toEqual([
      { icon: 'jump', text: 'Leapfrog' },
      { icon: 'diagonal', text: 'Diag' },
      { icon: 'stride', text: 'Stride 2' },
      { icon: 'resist', text: 'Resist 1' },
      { icon: 'pierce', text: 'Pierce 3' },
    ]);
  });

  it('shows persistent catalyst power as a die tooltip chip', () => {
    const state = createInitialState(1);
    state.catalysts = ['heavyPips', 'reinforcedPips'];
    const tip = buildDieTooltip(state, makeDie(2, 4, 4));
    expect(tip.chipsTitle).toBe('✦ Power & buffs');
    expect(tip.chips).toEqual([{ icon: 'powerPersistent', text: 'Base power +2' }]);
    expect(tip.stats[0]?.text).toBe('3');
  });

  it('shows active temporary catalyst effects in die tooltips', () => {
    const state = createInitialState(1);
    state.tempCatalysts = ['warpath', 'ironhide', 'sanguineRite'];
    const tip = buildDieTooltip(state, makeDie(2, 2, 2));
    expect(tip.chipsTitle).toBe('✦ Power & buffs');
    expect(tip.chips).toEqual([
      { icon: 'powerPersistent', text: 'Base power +2' },
      { icon: 'resist', text: 'Resist 1 (wave)' },
      { icon: 'leech', text: 'Wave leech 2' },
    ]);
    expect(tip.stats[0]?.text).toBe('3');
  });

  it('lists temporary buffs and ability charges in endless instead of automatic level unlocks', () => {
    const bare = createInitialState(1);
    const unbuffed = buildDieTooltip(bare, makeDie(1, 8, 8));
    expect(unbuffed.chipsTitle).toBe('✦ Temporary buffs');
    expect(unbuffed.chips).toEqual([{ text: '— None' }]);

    const buffed = makeDie(2, 4, 2, {
      powerNext: 3,
      powerNextTurn: [{ amount: 2, expiresOnTurn: 3 }],
      rampageStreak: 2,
      backstabNext: 3,
      armor: 3,
      deflectCharges: 1,
      parryCharges: 2,
      timedResist: [{ amount: 1, expiresOnTurn: 2 }],
      stunNext: 1,
      leechNext: 2,
      strideCharges: 1,
      diagonalCharges: 1,
      pierceCharges: 1,
    });
    const tip = buildDieTooltip(bare, buffed);
    expect(tip.chips).toEqual([
      { icon: 'resist', text: 'Resist 1 (2 turns)' },
      { icon: 'powerNext', text: 'Next attack +3' },
      { icon: 'rampage', text: 'Rampage +2' },
      { icon: 'powerNextTurn', text: 'Next-turn attack +2' },
      { icon: 'backstab', text: 'Backstab +3' },
      { icon: 'armor', text: 'Armor 3' },
      { icon: 'deflect', text: 'Deflect ×1' },
      { icon: 'parry', text: 'Parry ×2' },
      { icon: 'stun', text: 'Stun 1 (next attack)' },
      { icon: 'leech', text: 'Leech 2' },
      { icon: 'stride', text: `Stride ${TACTIC_TUNING.tempStrideDistance} ×1` },
      { icon: 'diagonal', text: 'Diagonal ×1' },
      { icon: 'pierce', text: 'Pierce ×1' },
    ]);

    const low = makeDie(3, 2, 2, { diagonalCharges: 1, pierceCharges: 1 });
    expect(buildDieTooltip(bare, low).chips).toEqual([
      { icon: 'diagonal', text: 'Diagonal ×1' },
      { icon: 'pierce', text: `Pierce ×1 (needs Lv${TACTIC_TUNING.pierceMinLevel})` },
    ]);
  });

  it('lists conditional formation power and Armor charges in die tooltips', () => {
    const bare = createInitialState(1);
    const tip = buildDieTooltip(
      bare,
      makeDie(1, 4, 4, {
        battleSquarePower: 2,
        shoulderGuardArmor: 2,
      }),
    );
    expect(tip.chips).toContainEqual({ icon: 'powerNext', text: 'Formation power +2' });
    expect(tip.chips).toContainEqual({ icon: 'armor', text: 'Formation Armor 2' });
  });

  it('shows effective attack with a bonus breakdown and temporary power chips', () => {
    const state = createInitialState(1);
    const die = makeDie(2, 4, 2, {
      powerNext: 3,
      battleSquarePower: 2,
      backstabNext: 1,
    });
    const tip = buildDieTooltip(state, die);
    expect(tip.stats[0]).toMatchObject({ icon: 'attack', text: '7' });
    expect(tip.stats[0]?.label).toBe('Attack 7 (base 1 + 6 bonus)');
    expect(tip.chips).toContainEqual({ icon: 'powerNext', text: 'Next attack +3' });
    expect(tip.chips).toContainEqual({ icon: 'powerNext', text: 'Formation power +2' });
    expect(tip.chips).toContainEqual({ icon: 'backstab', text: 'Backstab +1' });
  });

  it('summarizes Armor, Deflect, and every Resist source in die stats and chips', () => {
    const state = createInitialState(1);
    state.catalysts = ['battleFocus'];
    state.tempCatalysts = ['ironhide'];
    const die = makeDie(1, 4, 4, {
      armor: 3,
      deflectCharges: 2,
      timedResist: [{ amount: 1, expiresOnTurn: 5 }],
      powerNext: 2,
    });
    const tip = buildDieTooltip(state, die);
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual([
      'attack3',
      'hp4/4',
      'armor3',
      'deflect×2',
      'resist3',
    ]);
    expect(tip.chips).toContainEqual({ icon: 'resist', text: 'Resist 1 (wave)' });
    expect(tip.chips).toContainEqual({ icon: 'resist', text: 'Resist 1 (5 turns)' });
    expect(tip.chips).toContainEqual({ icon: 'resist', text: 'Battle Focus Resist 1' });
    expect(tip.chips).toContainEqual({ icon: 'armor', text: 'Armor 3' });
    expect(tip.chips).toContainEqual({ icon: 'deflect', text: 'Deflect ×2' });
  });

  it('includes nearby Warden aura Resist in the defense summary', () => {
    const state = createInitialState(1);
    const target = makeDie(1, 4, 4);
    const warden = { ...makeDie(2, 1, 1), pos: { c: 1, r: 1 }, special: 'warden' as const };
    state.dice = [target, warden];
    const tip = buildDieTooltip(state, target);
    expect(tip.stats).toContainEqual({ icon: 'resist', text: '1', label: 'Resist 1' });
    expect(tip.chips).toContainEqual({ icon: 'resist', text: 'Warden aura Resist 1' });
  });

  it('describes a specialist die by its role and aura', () => {
    const state = createInitialState(1);
    const die = { ...makeDie(1, 1, 1), special: 'martyr' as const };
    const tip = buildDieTooltip(state, die);
    expect(tip.title).toBe('Martyr');
    expect(tip.badge).toBe('Specialist');
    expect(tip.stats.map((stat) => `${stat.icon}${stat.text}`)).toEqual(['attack0', 'hp1/1']);
    expect(tip.note?.text).toContain('When it dies');
  });
});

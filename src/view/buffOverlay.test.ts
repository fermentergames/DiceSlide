import { describe, expect, it } from 'vitest';
import { emptyDieBuffs } from '../game/tactics';
import type { PlayerDie } from '../game/types';
import { BUFF_ICON_PATHS, type BuffIconKey } from './buffIcons';
import { getDieBuffBadges } from './buffOverlay';

function makeDie(buffs: Partial<PlayerDie['buffs']> = {}): PlayerDie {
  return {
    id: 1,
    pos: { c: 0, r: 0 },
    level: 4,
    hp: 4,
    buffs: { ...emptyDieBuffs(), ...buffs },
  };
}

describe('die buff overlay badges', () => {
  it('has inline SVG path data for every badge type', () => {
    const keys: BuffIconKey[] = [
      'powerPersistent',
      'powerNext',
      'powerNextTurn',
      'rampage',
      'backstab',
      'block',
      'armor',
      'deflect',
      'resist',
      'stagger',
      'leech',
      'stride',
      'diagonal',
      'pierce',
    ];
    for (const key of keys) {
      expect(BUFF_ICON_PATHS[key].length).toBeGreaterThan(0);
    }
  });

  it('shows nothing for an unbuffed die', () => {
    expect(getDieBuffBadges(makeDie())).toEqual([]);
  });

  it('shows persistent base-power bonuses ahead of temporary buffs', () => {
    expect(getDieBuffBadges(makeDie(), 3)).toEqual([
      { key: 'powerPersistent', label: '+3' },
    ]);
    expect(getDieBuffBadges(makeDie({ powerNext: 2 }), 2)).toEqual([
      { key: 'powerPersistent', label: '+2' },
      { key: 'powerNext', label: '+2' },
    ]);
  });

  it('aggregates every temporary buff and charge into one numeric badge', () => {
    const badges = getDieBuffBadges(
      makeDie({
        powerNext: 5,
        powerNextTurn: [
          { amount: 4, expiresOnTurn: 2 },
          { amount: 3, expiresOnTurn: 3 },
        ],
        rampageStreak: 2,
        backstabNext: 5,
        blockNext: 4,
        armor: 3,
        deflectCharges: 1,
        timedResist: [{ amount: 1, expiresOnTurn: 3 }],
        staggerNext: 2,
        leechNext: 4,
        strideCharges: 2,
        diagonalCharges: 1,
        pierceCharges: 1,
      }),
    );
    expect(badges).toEqual([
      { key: 'powerNext', label: '+5' },
      { key: 'powerNextTurn', label: '+7' },
      { key: 'rampage', label: '+2' },
      { key: 'backstab', label: '+5' },
      { key: 'block', label: '4' },
      { key: 'armor', label: '3' },
      { key: 'deflect', label: '×1' },
      { key: 'resist', label: '1' },
      { key: 'stagger', label: '+2' },
      { key: 'leech', label: '+4' },
      { key: 'stride', label: '×2' },
      { key: 'diagonal', label: '×1' },
      { key: 'pierce', label: '×1' },
    ]);
  });

  it('includes formation power, stateful Block, and Armor in die badges', () => {
    expect(
      getDieBuffBadges(
        makeDie({
          powerNext: 1,
          battleSquarePower: 2,
          cornerBastionArmor: 2,
          blockNext: 1,
        }),
      ),
    ).toEqual([
      { key: 'powerNext', label: '+3' },
      { key: 'block', label: '1' },
      { key: 'armor', label: '2' },
    ]);
  });
});

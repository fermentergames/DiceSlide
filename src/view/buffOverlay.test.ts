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
      'armor',
      'deflect',
      'resist',
      'stun',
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

  it('keeps non-stat buffs and drops power and defense badges', () => {
    const badges = getDieBuffBadges(
      makeDie({
        powerNext: 5,
        powerNextTurn: [
          { amount: 4, expiresOnTurn: 2 },
          { amount: 3, expiresOnTurn: 3 },
        ],
        rampageStreak: 2,
        backstabNext: 5,
        armor: 3,
        deflectCharges: 1,
        parryCharges: 2,
        timedResist: [{ amount: 1, expiresOnTurn: 3 }],
        stunNext: 2,
        leechNext: 4,
        strideCharges: 2,
        diagonalCharges: 1,
        pierceCharges: 1,
        tridentCharges: 2,
        spinSlashCharges: 1,
        wildMergeCharges: 2,
      }),
    );
    expect(badges).toEqual([
      { key: 'parry', label: '×2' },
      { key: 'stun', label: '2' },
      { key: 'leech', label: '+4' },
      { key: 'stride', label: '×2' },
      { key: 'diagonal', label: '×1' },
      { key: 'pierce', label: '×1' },
      { key: 'pierce', label: 'T×2' },
      { key: 'rampage', label: 'S×1' },
      { key: 'wildMerge', label: '×2' },
    ]);
  });

  it('excludes formation power and Armor from overlay badges', () => {
    expect(
      getDieBuffBadges(
        makeDie({
          powerNext: 1,
          battleSquarePower: 2,
          shoulderGuardArmor: 2,
        }),
      ),
    ).toEqual([]);
  });
});

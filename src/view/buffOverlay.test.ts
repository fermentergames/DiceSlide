import { describe, expect, it } from 'vitest';
import { emptyDieBuffs } from '../game/tactics';
import type { PlayerDie } from '../game/types';
import { BUFF_ICON_PATHS, getDieBuffBadges, type BuffIconKey } from './buffOverlay';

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
      'powerNext',
      'powerNextTurn',
      'backstab',
      'block',
      'ward',
      'stagger',
      'leech',
      'jump',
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

  it('aggregates every temporary buff and charge into one numeric badge', () => {
    const badges = getDieBuffBadges(
      makeDie({
        powerNext: 5,
        powerNextTurn: [
          { amount: 4, expiresOnTurn: 2 },
          { amount: 3, expiresOnTurn: 3 },
        ],
        backstabNext: 5,
        blockNext: 4,
        wardNext: 1,
        staggerNext: 2,
        leechNext: 4,
        jumpCharges: 1,
        strideCharges: 2,
        diagonalCharges: 1,
        pierceCharges: 1,
      }),
    );
    expect(badges).toEqual([
      { key: 'powerNext', label: '+5' },
      { key: 'powerNextTurn', label: '+7' },
      { key: 'backstab', label: '+5' },
      { key: 'block', label: '4' },
      { key: 'ward', label: '×1' },
      { key: 'stagger', label: '+2' },
      { key: 'leech', label: '+4' },
      { key: 'jump', label: '×1' },
      { key: 'stride', label: '×2' },
      { key: 'diagonal', label: '×1' },
      { key: 'pierce', label: '×1' },
    ]);
  });
});

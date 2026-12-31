import { describe, expect, it } from 'vitest';
import { TACTIC_DEFS, type TacticId } from '../game/tactics';
import {
  BUFF_ICON_PATHS,
  TACTIC_BUFF_ICON,
  tokenizeTacticDescription,
  type BuffIconKey,
} from './buffIcons';

describe('tactic buff icon metadata', () => {
  it('maps only known tactic ids to defined icon paths', () => {
    const tacticIds = new Set<TacticId>(TACTIC_DEFS.map((def) => def.id));
    for (const [tacticId, icon] of Object.entries(TACTIC_BUFF_ICON)) {
      expect(tacticIds.has(tacticId as TacticId)).toBe(true);
      expect(BUFF_ICON_PATHS[icon as BuffIconKey].length).toBeGreaterThan(0);
    }
  });

  it('tokenizes recognized keyword phrases inline without changing the text', () => {
    const text =
      'All live dice gain Armor 4 and 1 Stride charge; gain +6 power, 1 diagonal-attack charge, and Pierce.';
    const segments = tokenizeTacticDescription(text);

    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([
      { word: 'armor 4', icon: 'armor' },
      { word: '1 stride charge', icon: 'stride' },
      { word: '+6 power', icon: 'powerNext' },
      { word: '1 diagonal-attack charge', icon: 'diagonal' },
      { word: 'pierce', icon: 'pierce' },
    ]);
  });

  it('does not match buff terms inside larger words', () => {
    expect(tokenizeTacticDescription('powerful Strides wardens')).toEqual([
      { text: 'powerful Strides wardens' },
    ]);
  });

  it('tokenizes Armor, Deflect, and Resist game terms', () => {
    const text = 'All live dice gain Armor 4, Deflect 1, and Resist 1.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([
      { word: 'armor 4', icon: 'armor' },
      { word: 'deflect 1', icon: 'deflect' },
      { word: 'resist 1', icon: 'resist' },
    ]);
  });

  it('tokenizes Thorns and Parry game terms', () => {
    const text = 'Gain 2 Parry charges; Thorns damage hits the attacker.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text, icon: segment.icon })),
    ).toEqual([
      { word: '2 Parry charges', icon: 'parry' },
      { word: 'Thorns', icon: 'thorns' },
    ]);
  });

  it('tokenizes Stun game terms', () => {
    const text = "Each live die's next attack applies Stun 2 to enemies hit.";
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([{ word: 'stun 2', icon: 'stun' }]);
  });

  it('tokenizes healing terms and heal amounts with the heal icon', () => {
    const text = 'On healing a die, the healed die heals 3 HP; every 3rd heal repeats.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([
      { word: 'healing', icon: 'heal' },
      { word: 'healed', icon: 'heal' },
      { word: 'heals 3 hp', icon: 'heal' },
      { word: 'heal', icon: 'heal' },
    ]);
  });

  it('does not icon the verb block', () => {
    const text =
      'All dice gain 1 Stride charge: move up to 3 cells in a line; only walls block.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([{ word: '1 stride charge', icon: 'stride' }]);
  });

  it('tokenizes lowercase and capitalized Leapfrog terms with the jump icon', () => {
    const text = 'Dice can leapfrog over enemies; Leapfrog effects trigger; Leapfrogs count.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text, icon: segment.icon })),
    ).toEqual([
      { word: 'leapfrog', icon: 'jump' },
      { word: 'Leapfrog', icon: 'jump' },
      { word: 'Leapfrogs', icon: 'jump' },
    ]);
  });

  it('tokenizes 4-adjacent and 8-adjacent spatial keywords', () => {
    const text = 'Hits 4-adjacent enemies, then splashes to 8-adjacent enemies.';
    const segments = tokenizeTacticDescription(text);

    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([
      { word: '4-adjacent', icon: 'adjacent4' },
      { word: '8-adjacent', icon: 'adjacent8' },
    ]);
  });

  it('tokenizes the Leapfrog catalyst trigger phrasing', () => {
    const text = 'On Leapfrog: jumper gains 1 Stride charge.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text, icon: segment.icon })),
    ).toEqual([
      { word: 'Leapfrog', icon: 'jump' },
      { word: '1 Stride charge', icon: 'stride' },
    ]);
  });
});

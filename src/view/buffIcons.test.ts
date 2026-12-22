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

  it('tokenizes recognized terms inline without changing the text', () => {
    const text =
      'All live dice gain Block 4 and 1 Stride charge; gain +6 power, diagonal-attack charge, and Pierce.';
    const segments = tokenizeTacticDescription(text);

    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([
      { word: 'block', icon: 'block' },
      { word: 'stride', icon: 'stride' },
      { word: 'power', icon: 'powerNext' },
      { word: 'diagonal', icon: 'diagonal' },
      { word: 'pierce', icon: 'pierce' },
    ]);
  });

  it('does not match buff terms inside larger words', () => {
    expect(tokenizeTacticDescription('powerful Strides wardens')).toEqual([
      { text: 'powerful Strides wardens' },
    ]);
  });

  it('only icons the capitalized Block game term, not the verb', () => {
    const text =
      'All dice gain 1 Stride charge: move up to 3 cells in a line; only walls block.';
    const segments = tokenizeTacticDescription(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments
        .filter((segment) => segment.icon !== undefined)
        .map((segment) => ({ word: segment.text.toLowerCase(), icon: segment.icon })),
    ).toEqual([{ word: 'stride', icon: 'stride' }]);
    expect(
      tokenizeTacticDescription('Block 4').some((segment) => segment.icon === 'block'),
    ).toBe(true);
  });
});

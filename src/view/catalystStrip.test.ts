import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../game/types';
import {
  getCatalystPulsePlan,
  getCatalystStripItems,
  getPickHistoryStripItems,
} from './catalystStrip';

describe('catalyst strip model', () => {
  it('maps owned catalysts in order with icon and display metadata', () => {
    const items = getCatalystStripItems(['placementGuard', 'rampage']);
    expect(items.map((item) => item.id)).toEqual(['placementGuard', 'rampage']);
    expect(items[0]).toMatchObject({
      name: 'Placement Guard',
      iconKey: 'armor',
      categoryLabel: 'Catalyst',
    });
    expect(items[1]).toMatchObject({
      name: 'Rampage',
      iconKey: 'rampage',
      categoryLabel: 'Catalyst',
      temporary: false,
    });
    const withTemp = getCatalystStripItems(['placementGuard', 'warpath']);
    expect(withTemp[1]).toMatchObject({
      name: 'Warpath',
      iconKey: 'powerPersistent',
      categoryLabel: 'Temporary Catalyst',
      temporary: true,
    });
    expect(withTemp[0]?.temporary).toBe(false);
    for (const item of items) {
      expect(item.description.length).toBeGreaterThan(0);
      expect(item.rarityLabel.length).toBeGreaterThan(0);
    }
    expect(getCatalystStripItems([])).toEqual([]);
  });

  it('maps one-time pick history in order, preserving duplicates and category metadata', () => {
    const items = getPickHistoryStripItems(['battleCry', 'fieldExpansion', 'battleCry']);
    expect(items.map(({ key, id, category }) => ({ key, id, category }))).toEqual([
      { key: 'pick:0:battleCry', id: 'battleCry', category: 'command' },
      { key: 'pick:1:fieldExpansion', id: 'fieldExpansion', category: 'field' },
      { key: 'pick:2:battleCry', id: 'battleCry', category: 'command' },
    ]);
    expect(items[0]).toMatchObject({
      name: 'Battle Cry',
      iconKey: 'powerNext',
      categoryLabel: 'Command',
    });
    expect(items[1]).toMatchObject({
      name: 'Field Expansion',
      iconKey: 'fieldLimit',
      categoryLabel: 'Field',
    });
    expect(getPickHistoryStripItems([])).toEqual([]);
  });

  it('plans pulses only for catalyst triggers and honors timing and immediate mode', () => {
    const events: GameEvent[] = [
      {
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'rampage' },
        effects: [
          {
            kind: 'damage',
            targets: [{ kind: 'enemy', id: 1, pos: { c: 2, r: 3 }, amount: 1 }],
          },
        ],
      },
      {
        type: 'tacticTriggered',
        source: { kind: 'ability', id: 'jump' },
        effects: [{ kind: 'jump', targets: [{ kind: 'tile', pos: { c: 2, r: 3 } }] }],
      },
    ];
    const timings = [
      { eventIndex: 0, startMs: 160 },
      { eventIndex: 1, startMs: 540 },
    ];
    expect(getCatalystPulsePlan(events, timings)).toEqual([
      { catalystId: 'rampage', delayMs: 160, summary: 'Rampage: +1 dmg' },
    ]);
    expect(getCatalystPulsePlan(events, timings, true)[0]?.delayMs).toBe(0);
  });

  it('pulses quiet passive triggers immediately without requiring a beat', () => {
    const events: GameEvent[] = [
      {
        type: 'tacticTriggered',
        quiet: true,
        source: { kind: 'catalyst', id: 'heavyPips' },
        effects: [
          {
            kind: 'damage',
            targets: [{ kind: 'enemy', id: 1, pos: { c: 2, r: 3 }, amount: 1 }],
          },
        ],
      },
    ];
    expect(getCatalystPulsePlan(events, [])).toEqual([
      { catalystId: 'heavyPips', delayMs: 0, summary: 'Heavy Pips: +1 dmg' },
    ]);
  });

  it('pulses temporary catalyst triggers immediately when quiet', () => {
    const events: GameEvent[] = [
      {
        type: 'tacticTriggered',
        quiet: true,
        source: { kind: 'tempCatalyst', id: 'warpath' },
        effects: [
          {
            kind: 'damage',
            targets: [{ kind: 'enemy', id: 1, pos: { c: 2, r: 3 }, amount: 2 }],
          },
        ],
      },
    ];
    expect(getCatalystPulsePlan(events, [])).toEqual([
      { catalystId: 'warpath', delayMs: 0, summary: 'Warpath: +2 dmg' },
    ]);
  });
});

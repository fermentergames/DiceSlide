import { describe, expect, it } from 'vitest';
import type { GameEvent } from './types';
import { pushTacticTrigger } from './triggers';

describe('pushTacticTrigger', () => {
  it('preserves area shape metadata on trigger effects', () => {
    const events: GameEvent[] = [];
    pushTacticTrigger(events, { kind: 'catalyst', id: 'soulHarvest' }, [
      {
        kind: 'power',
        targets: [{ kind: 'die', id: 1, pos: { c: 1, r: 2 }, amount: 2 }],
        cells: [
          { c: 1, r: 2 },
          { c: 2, r: 2 },
          { c: 3, r: 2 },
        ],
        cellsShape: 'area',
      },
    ]);
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event?.type).toBe('tacticTriggered');
    if (event?.type === 'tacticTriggered') {
      expect(event.effects[0]).toMatchObject({
        kind: 'power',
        cellsShape: 'area',
        cells: [
          { c: 1, r: 2 },
          { c: 2, r: 2 },
          { c: 3, r: 2 },
        ],
      });
    }
  });
});

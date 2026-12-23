import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../game/types';
import {
  buildTriggerTimeline,
  getTacticTriggerEntries,
  triggerPresentationDurationMs,
  TRIGGER_BEAT_MS,
  TRIGGER_FIRST_DELAY_MS,
} from './triggerPresentation';

function makeTrigger(id: 'jump' | 'stride'): GameEvent {
  return {
    type: 'tacticTriggered',
    source: { kind: 'ability', id },
    effects: [{ kind: id, targets: [{ kind: 'tile', pos: { c: 0, r: 0 } }] }],
  };
}

describe('trigger presentation timeline', () => {
  it('queues consecutive trigger beats and ignores unrelated events', () => {
    const events: GameEvent[] = [
      makeTrigger('jump'),
      { type: 'dieMoved', dieId: 1, from: { c: 0, r: 0 }, to: { c: 0, r: 1 }, level: 1, hp: 1 },
      makeTrigger('stride'),
    ];
    expect(getTacticTriggerEntries(events).map((entry) => entry.eventIndex)).toEqual([0, 2]);
    const beats = buildTriggerTimeline(events, 100);
    expect(beats).toEqual([
      { eventIndex: 0, startMs: 100, endMs: 100 + TRIGGER_BEAT_MS },
      {
        eventIndex: 2,
        startMs: 100 + TRIGGER_BEAT_MS,
        endMs: 100 + TRIGGER_BEAT_MS * 2,
      },
    ]);
    expect(triggerPresentationDurationMs(events, 100)).toBe(100 + TRIGGER_BEAT_MS * 2);
  });

  it('uses the standard lead-in and returns zero without triggers', () => {
    expect(triggerPresentationDurationMs([makeTrigger('jump')])).toBe(
      TRIGGER_FIRST_DELAY_MS + TRIGGER_BEAT_MS,
    );
    const noTrigger: GameEvent[] = [
      { type: 'dieMoved', dieId: 1, from: { c: 0, r: 0 }, to: { c: 1, r: 0 }, level: 1, hp: 1 },
    ];
    expect(triggerPresentationDurationMs(noTrigger)).toBe(0);
  });

  it('ignores quiet passive triggers in beat timing', () => {
    const quiet: GameEvent = {
      type: 'tacticTriggered',
      quiet: true,
      source: { kind: 'catalyst', id: 'heavyPips' },
      effects: [
        {
          kind: 'damage',
          targets: [{ kind: 'enemy', id: 1, pos: { c: 0, r: 0 }, amount: 1 }],
        },
      ],
    };
    expect(getTacticTriggerEntries([quiet])).toEqual([]);
    expect(buildTriggerTimeline([quiet])).toEqual([]);
    expect(triggerPresentationDurationMs([quiet])).toBe(0);
  });

  it('ignores direct-action feedback triggers in beat timing', () => {
    const action = { ...makeTrigger('stride'), presentation: 'action' as const };
    expect(getTacticTriggerEntries([action])).toEqual([]);
    expect(buildTriggerTimeline([action])).toEqual([]);
    expect(triggerPresentationDurationMs([action])).toBe(0);
  });
});

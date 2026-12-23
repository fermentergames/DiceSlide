import { describe, expect, it } from 'vitest';
import type { GameEvent, TacticTriggeredEvent } from '../game/types';
import { getTriggerEffectColor } from './triggerMeta';
import {
  buildTriggerTimeline,
  CORE_LINK_BEAT_MS,
  getCoreBuffTriggerTargets,
  getTacticTriggerEntries,
  getTriggerBeatMs,
  isCoreBuffTrigger,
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

function makeBattleCry(): TacticTriggeredEvent {
  return {
    type: 'tacticTriggered',
    source: { kind: 'tactic', id: 'battleCry' },
    effects: [
      {
        kind: 'power',
        targets: [
          { kind: 'die', id: 1, pos: { c: 1, r: 2 }, amount: 2 },
          { kind: 'die', id: 2, pos: { c: 2, r: 2 }, amount: 2 },
        ],
      },
    ],
  };
}

describe('core buff trigger presentation', () => {
  it('detects command die buffs and extracts unique targets with colors', () => {
    const event = makeBattleCry();
    expect(isCoreBuffTrigger(event)).toBe(true);
    expect(getTriggerBeatMs(event)).toBe(TRIGGER_BEAT_MS + CORE_LINK_BEAT_MS);
    expect(getCoreBuffTriggerTargets(event)).toEqual([
      { pos: { c: 1, r: 2 }, color: getTriggerEffectColor('power'), dieId: 1 },
      { pos: { c: 2, r: 2 }, color: getTriggerEffectColor('power'), dieId: 2 },
    ]);

    const holdTheLine: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'tactic', id: 'holdTheLine' },
      effects: [
        {
          kind: 'armor',
          targets: [{ kind: 'die', id: 5, pos: { c: 2, r: 3 }, amount: 1 }],
        },
        {
          kind: 'deflect',
          targets: [{ kind: 'die', id: 5, pos: { c: 2, r: 3 }, amount: 1 }],
        },
      ],
    };
    expect(getCoreBuffTriggerTargets(holdTheLine)).toEqual([
      { pos: { c: 2, r: 3 }, color: getTriggerEffectColor('armor'), dieId: 5 },
    ]);
  });

  it('detects wave-start core catalysts that buff dice', () => {
    const waveRunner: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'waveRunner' },
      actor: { kind: 'core', pos: { c: 2, r: 4 } },
      effects: [
        {
          kind: 'stride',
          targets: [{ kind: 'die', id: 3, pos: { c: 1, r: 1 }, amount: 1 }],
        },
      ],
    };
    expect(isCoreBuffTrigger(waveRunner)).toBe(true);
    expect(getCoreBuffTriggerTargets(waveRunner)).toEqual([
      { pos: { c: 1, r: 1 }, color: getTriggerEffectColor('stride'), dieId: 3 },
    ]);
    expect(getTriggerBeatMs(waveRunner)).toBe(TRIGGER_BEAT_MS + CORE_LINK_BEAT_MS);
  });

  it('excludes non-core, non-buff, quiet, and action triggers', () => {
    const dieCatalyst: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'leapfrogMomentum' },
      actor: { kind: 'die', id: 1, pos: { c: 1, r: 1 } },
      effects: [
        { kind: 'power', targets: [{ kind: 'die', id: 1, pos: { c: 1, r: 1 }, amount: 1 }] },
      ],
    };
    const waveHeal: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'waveMending' },
      actor: { kind: 'core', pos: { c: 2, r: 4 } },
      effects: [
        { kind: 'heal', targets: [{ kind: 'die', id: 1, pos: { c: 1, r: 1 }, amount: 1 }] },
      ],
    };
    const commandHeal: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'tactic', id: 'fieldMending' },
      effects: [
        { kind: 'heal', targets: [{ kind: 'die', id: 1, pos: { c: 1, r: 1 }, amount: 1 }] },
      ],
    };
    const fieldCard: TacticTriggeredEvent = {
      type: 'tacticTriggered',
      source: { kind: 'tactic', id: 'rackSurge' },
      effects: [
        { kind: 'rackFill', targets: [{ kind: 'rack', slot: 0, amount: 2 }] },
      ],
    };
    const quiet = { ...makeBattleCry(), quiet: true };
    const action = { ...makeBattleCry(), presentation: 'action' as const };

    for (const event of [dieCatalyst, waveHeal, commandHeal, fieldCard, quiet, action]) {
      expect(isCoreBuffTrigger(event)).toBe(false);
      expect(getCoreBuffTriggerTargets(event)).toEqual([]);
      expect(getTriggerBeatMs(event)).toBe(TRIGGER_BEAT_MS);
    }
  });

  it('extends the trigger beat and following beat cursor for core buff triggers', () => {
    const events: GameEvent[] = [makeBattleCry(), makeTrigger('stride')];
    const beats = buildTriggerTimeline(events, 100);
    expect(beats).toEqual([
      {
        eventIndex: 0,
        startMs: 100,
        endMs: 100 + TRIGGER_BEAT_MS + CORE_LINK_BEAT_MS,
      },
      {
        eventIndex: 1,
        startMs: 100 + TRIGGER_BEAT_MS + CORE_LINK_BEAT_MS,
        endMs: 100 + CORE_LINK_BEAT_MS + TRIGGER_BEAT_MS * 2,
      },
    ]);
  });
});

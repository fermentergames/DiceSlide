import type { GameEvent, TacticTriggeredEvent } from '../game/types';

/** Deliberate pause allocated to each catalyst/ability trigger beat. */
export const TRIGGER_BEAT_MS = 380;
/** Short lead-in so the causing action starts before its trigger callout. */
export const TRIGGER_FIRST_DELAY_MS = 160;
/** How long particles/highlights/icon bubbles linger after they appear. */
export const TRIGGER_FX_MS = 1200;
/** How long the trigger status caption remains readable in the HUD. */
export const TRIGGER_STATUS_MS = 1700;

export interface TriggerBeat {
  eventIndex: number;
  startMs: number;
  endMs: number;
}

export function isTacticTriggerEvent(event: GameEvent): event is TacticTriggeredEvent {
  return event.type === 'tacticTriggered';
}

export function getTacticTriggerEntries(
  events: readonly GameEvent[],
): Array<{ eventIndex: number; event: TacticTriggeredEvent }> {
  const entries: Array<{ eventIndex: number; event: TacticTriggeredEvent }> = [];
  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (event && isTacticTriggerEvent(event) && !event.quiet && event.presentation !== 'action') {
      entries.push({ eventIndex, event });
    }
  }
  return entries;
}

/** Sequential trigger beats with no enemy-battle offset; useful for isolated timelines. */
export function buildTriggerTimeline(
  events: readonly GameEvent[],
  firstDelayMs = TRIGGER_FIRST_DELAY_MS,
): TriggerBeat[] {
  const beats: TriggerBeat[] = [];
  let cursor = firstDelayMs;
  for (const { eventIndex } of getTacticTriggerEntries(events)) {
    const startMs = Math.max(cursor, firstDelayMs);
    const endMs = startMs + TRIGGER_BEAT_MS;
    beats.push({ eventIndex, startMs, endMs });
    cursor = endMs;
  }
  return beats;
}

export function triggerPresentationDurationMs(
  events: readonly GameEvent[],
  firstDelayMs = TRIGGER_FIRST_DELAY_MS,
): number {
  const beats = buildTriggerTimeline(events, firstDelayMs);
  return beats[beats.length - 1]?.endMs ?? 0;
}

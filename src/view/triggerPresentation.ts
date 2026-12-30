import { getTacticDef } from '../game/tactics';
import type {
  GameEvent,
  Pos,
  TacticTriggerEffectKind,
  TacticTriggeredEvent,
} from '../game/types';
import { getTriggerEffectColor } from './triggerMeta';

/** Deliberate pause allocated to each catalyst/ability trigger beat. */
export const TRIGGER_BEAT_MS = 520;
/** Short lead-in so the causing action starts before its trigger callout. */
export const TRIGGER_FIRST_DELAY_MS = 220;
/** How long particles/highlights/icon bubbles linger after they appear. */
export const TRIGGER_FX_MS = 1700;
/** Shorter-but-readable lifetime used when reduced motion is enabled. */
export const TRIGGER_REDUCED_FX_MS = 720;
/** How long the trigger status caption remains readable in the HUD. */
export const TRIGGER_STATUS_MS = 2350;
/** Hold on the core-to-die connection before the buff VFX land. */
export const CORE_LINK_BEAT_MS = 300;
/** How quickly the glowing trail head travels from the Core to a die. */
export const CORE_LINK_TRAVEL_MS = 190;
/** Total lifetime of a core link trail, including its fade-out. */
export const CORE_LINK_TRAIL_MS = 840;

const CORE_BUFF_EFFECT_KINDS: ReadonlySet<TacticTriggerEffectKind> = new Set([
  'power',
  'nextTurnPower',
  'backstab',
  'leech',
  'armor',
  'deflect',
  'parry',
  'stride',
  'stun',
  'promote',
  'wildMerge',
  'diagonal',
  'pierce',
  'resist',
  'specialize',
]);

export interface CoreBuffTarget {
  pos: Pos;
  color: string;
  dieId?: number;
}

export function isCoreBuffTrigger(event: TacticTriggeredEvent): boolean {
  if (event.quiet || event.presentation === 'action') {
    return false;
  }
  const fromCore =
    (event.source.kind === 'tactic' &&
      getTacticDef(event.source.id).category === 'command') ||
    (event.source.kind === 'catalyst' && event.actor?.kind === 'core');
  if (!fromCore) {
    return false;
  }
  return event.effects.some(
    (effect) =>
      CORE_BUFF_EFFECT_KINDS.has(effect.kind) &&
      effect.targets.some((target) => target.kind === 'die' && target.pos !== undefined),
  );
}

export function getCoreBuffTriggerTargets(event: TacticTriggeredEvent): CoreBuffTarget[] {
  if (!isCoreBuffTrigger(event)) {
    return [];
  }
  const targets: CoreBuffTarget[] = [];
  const seen = new Set<string>();
  for (const effect of event.effects) {
    if (!CORE_BUFF_EFFECT_KINDS.has(effect.kind)) {
      continue;
    }
    const color = getTriggerEffectColor(effect.kind);
    for (const target of effect.targets) {
      if (target.kind !== 'die' || !target.pos) {
        continue;
      }
      const key =
        target.id !== undefined
          ? `id:${target.id}`
          : `pos:${target.pos.c},${target.pos.r}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      targets.push({
        pos: { ...target.pos },
        color,
        ...(target.id !== undefined ? { dieId: target.id } : {}),
      });
    }
  }
  return targets;
}

/** Extra lead-in before buff VFX land so the core connection trail can reach the dice. */
export function getCoreLinkLeadMs(event: TacticTriggeredEvent): number {
  return isCoreBuffTrigger(event) ? CORE_LINK_BEAT_MS : 0;
}

export function getTriggerBeatMs(event: TacticTriggeredEvent): number {
  return TRIGGER_BEAT_MS + getCoreLinkLeadMs(event);
}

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
  for (const { eventIndex, event } of getTacticTriggerEntries(events)) {
    const startMs = Math.max(cursor, firstDelayMs);
    const endMs = startMs + getTriggerBeatMs(event);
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

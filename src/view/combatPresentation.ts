import type { Enemy, EnemyKind, EnemyStrikeKind, GameEvent, PlayerDie, Pos } from '../game/types';
import { TRIGGER_BEAT_MS, TRIGGER_FIRST_DELAY_MS } from './triggerPresentation';

export const COMBAT_LUNGE_MS = 150;
export const COMBAT_IMPACT_HOLD_MS = 130;
export const COMBAT_RETURN_MS = 160;
export const COMBAT_ENEMY_DEATH_MS = 190;
export const COMBAT_BEAT_GAP_MS = 60;
export const COMBAT_STRIKE_MS = COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS + COMBAT_RETURN_MS;
/** Let the strike slash lead the enemy's slide by a small beat. */
export const ENEMY_STRIKE_LEAD_MS = 80;

export interface EnemyBattleEnemy {
  id: number;
  kind: EnemyKind;
  attack: number;
  hpBefore: number;
  hpAfter: number;
  maxHp: number;
  elite: boolean;
  pos: Pos;
  endPos: Pos;
  killed: boolean;
}

export interface EnemyBattleDie {
  id: number;
  level: number;
  hpBefore: number;
  hpAfter: number;
  pos: Pos;
  endPos: Pos;
  killed: boolean;
}

export interface EnemyBattleBeat {
  eventIndex: number;
  startMs: number;
  lungeEndMs: number;
  holdEndMs: number;
  returnEndMs: number;
  endMs: number;
  enemy: EnemyBattleEnemy;
  die: EnemyBattleDie;
}

export interface EnemyBattleEventTiming {
  eventIndex: number;
  startMs: number;
  impactMs: number;
  returnStartMs: number;
  enemyDeathMs: number | null;
  endMs: number;
}

export interface TacticTriggerTiming {
  eventIndex: number;
  startMs: number;
  endMs: number;
}

export interface CombatPresentationTimeline {
  battleTimings: EnemyBattleEventTiming[];
  triggerTimings: TacticTriggerTiming[];
  durationMs: number;
}

export interface EnemyStrikeBeat {
  eventIndex: number;
  startMs: number;
  lungeEndMs: number;
  holdEndMs: number;
  endMs: number;
  attackKind: EnemyStrikeKind;
  enemyId: number;
  enemyKind: EnemyKind;
  origin: Pos;
  cells: Pos[];
}

export interface CombatSnapshot {
  dice: readonly PlayerDie[];
  enemies: readonly Enemy[];
}

function isStagedBattle(
  event: GameEvent,
): event is Extract<GameEvent, { type: 'battle' }> {
  return event.type === 'battle' && event.attacker === 'enemy';
}

function hasEnemyStrikeEvent(events: readonly GameEvent[]): boolean {
  return events.some(
    (event) =>
      event.type === 'enemyMultiAttack' ||
      (event.type === 'enemyStrike' && event.cells.length > 0),
  );
}

/**
 * Unified action timeline: enemy battle beats and tactic trigger beats both
 * advance the same cursor, so a trigger pause never overlaps the next beat.
 */
export function buildCombatPresentationTimeline(
  events: readonly GameEvent[],
): CombatPresentationTimeline {
  const battleTimings: EnemyBattleEventTiming[] = [];
  const triggerTimings: TacticTriggerTiming[] = [];
  let cursor = 0;
  let lastTriggerEnd = 0;

  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event) {
      continue;
    }
    if (event.type === 'tacticTriggered') {
      if (event.quiet) {
        continue;
      }
      const startMs = Math.max(cursor, TRIGGER_FIRST_DELAY_MS);
      const endMs = startMs + TRIGGER_BEAT_MS;
      triggerTimings.push({ eventIndex, startMs, endMs });
      cursor = endMs;
      lastTriggerEnd = endMs;
      continue;
    }
    if (!isStagedBattle(event)) {
      continue;
    }
    const startMs = cursor;
    const impactMs = startMs + COMBAT_LUNGE_MS;
    const returnStartMs = impactMs + COMBAT_IMPACT_HOLD_MS;
    const returnEndMs = returnStartMs + COMBAT_RETURN_MS;
    const enemyKilled = event.enemyHpAfter <= 0;
    const endMs = returnEndMs + (enemyKilled ? COMBAT_ENEMY_DEATH_MS : 0);
    battleTimings.push({
      eventIndex,
      startMs,
      impactMs,
      returnStartMs,
      enemyDeathMs: enemyKilled ? returnEndMs : null,
      endMs,
    });
    cursor = endMs + COMBAT_BEAT_GAP_MS;
  }

  const battleEndMs = battleTimings[battleTimings.length - 1]?.endMs ?? 0;
  const durationMs = Math.max(
    battleEndMs,
    hasEnemyStrikeEvent(events) ? COMBAT_STRIKE_MS : 0,
    lastTriggerEnd,
  );
  return { battleTimings, triggerTimings, durationMs };
}

export function getEnemyBattleEventTimings(
  events: readonly GameEvent[],
): EnemyBattleEventTiming[] {
  return buildCombatPresentationTimeline(events).battleTimings;
}

export function getTacticTriggerTimings(events: readonly GameEvent[]): TacticTriggerTiming[] {
  return buildCombatPresentationTimeline(events).triggerTimings;
}

export function combatPresentationDurationMs(events: readonly GameEvent[]): number {
  return buildCombatPresentationTimeline(events).durationMs;
}

export function buildEnemyStrikeBeats(events: readonly GameEvent[]): EnemyStrikeBeat[] {
  const battleTimings = new Map(
    getEnemyBattleEventTimings(events).map((timing) => [timing.eventIndex, timing]),
  );
  const beats: EnemyStrikeBeat[] = [];

  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event) {
      continue;
    }
    if (event.type === 'battle') {
      if (event.attacker !== 'enemy') {
        continue;
      }
      const timing = battleTimings.get(eventIndex);
      if (!timing) {
        continue;
      }
      beats.push({
        eventIndex,
        startMs: timing.startMs,
        lungeEndMs: timing.impactMs,
        holdEndMs: timing.returnStartMs,
        endMs: timing.returnStartMs + COMBAT_RETURN_MS,
        attackKind: event.attackKind === 'diagonal' ? 'diagonal' : 'melee',
        enemyId: event.enemyId,
        enemyKind: event.enemyKind,
        origin: { ...event.enemyPos },
        cells: [{ ...event.diePos }],
      });
      continue;
    }
    if (event.type !== 'enemyMultiAttack' && event.type !== 'enemyStrike') {
      continue;
    }
    beats.push({
      eventIndex,
      startMs: 0,
      lungeEndMs: COMBAT_LUNGE_MS,
      holdEndMs: COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS,
      endMs: COMBAT_STRIKE_MS,
      attackKind: event.attackKind,
      enemyId: event.enemyId,
      enemyKind: event.enemyKind,
      origin: { ...event.enemyPos },
      cells: event.cells.map((cell) => ({ ...cell })),
    });
  }
  return beats;
}

export function buildEnemyBattleBeats(
  snapshot: CombatSnapshot,
  events: readonly GameEvent[],
): EnemyBattleBeat[] {
  const timings = getEnemyBattleEventTimings(events);
  if (timings.length === 0) {
    return [];
  }
  const enemiesById = new Map(snapshot.enemies.map((enemy) => [enemy.id, enemy]));
  const diceById = new Map(snapshot.dice.map((die) => [die.id, die]));
  const beats: EnemyBattleBeat[] = [];

  for (const timing of timings) {
    const event = events[timing.eventIndex];
    if (!event || !isStagedBattle(event)) {
      continue;
    }
    const enemy = enemiesById.get(event.enemyId);
    const die = diceById.get(event.dieId);
    if (!enemy || !die) {
      continue;
    }
    const enemyKilled = event.enemyHpAfter <= 0;
    const dieKilled = event.dieHpAfter <= 0;
    beats.push({
      eventIndex: timing.eventIndex,
      startMs: timing.startMs,
      lungeEndMs: timing.impactMs,
      holdEndMs: timing.returnStartMs,
      returnEndMs: timing.enemyDeathMs ?? timing.endMs,
      endMs: timing.endMs,
      enemy: {
        id: enemy.id,
        kind: enemy.kind,
        attack: enemy.attack,
        hpBefore: event.enemyHpBefore,
        hpAfter: event.enemyHpAfter,
        maxHp: enemy.maxHp,
        elite: enemy.elite === true,
        pos: { ...event.enemyPos },
        endPos: event.enemyTo ? { ...event.enemyTo } : { ...event.enemyPos },
        killed: enemyKilled,
      },
      die: {
        id: die.id,
        level: event.dieLevel,
        hpBefore: event.dieHpBefore,
        hpAfter: event.dieHpAfter,
        pos: { ...event.diePos },
        endPos: { ...event.diePos },
        killed: dieKilled,
      },
    });
  }
  return beats;
}

import type { Enemy, EnemyKind, GameEvent, PlayerDie, Pos } from '../game/types';

export const COMBAT_LUNGE_MS = 150;
export const COMBAT_IMPACT_HOLD_MS = 130;
export const COMBAT_RETURN_MS = 160;
export const COMBAT_ENEMY_DEATH_MS = 190;
export const COMBAT_BEAT_GAP_MS = 60;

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

export interface CombatSnapshot {
  dice: readonly PlayerDie[];
  enemies: readonly Enemy[];
}

function isStagedBattle(
  event: GameEvent,
): event is Extract<GameEvent, { type: 'battle' }> {
  return event.type === 'battle' && event.attacker === 'enemy';
}

export function getEnemyBattleEventTimings(
  events: readonly GameEvent[],
): EnemyBattleEventTiming[] {
  const timings: EnemyBattleEventTiming[] = [];
  let cursor = 0;
  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event || !isStagedBattle(event)) {
      continue;
    }
    const startMs = cursor;
    const impactMs = startMs + COMBAT_LUNGE_MS;
    const returnStartMs = impactMs + COMBAT_IMPACT_HOLD_MS;
    const returnEndMs = returnStartMs + COMBAT_RETURN_MS;
    const enemyKilled = event.enemyHpAfter <= 0;
    const endMs = returnEndMs + (enemyKilled ? COMBAT_ENEMY_DEATH_MS : 0);
    timings.push({
      eventIndex,
      startMs,
      impactMs,
      returnStartMs,
      enemyDeathMs: enemyKilled ? returnEndMs : null,
      endMs,
    });
    cursor = endMs + COMBAT_BEAT_GAP_MS;
  }
  return timings;
}

export function combatPresentationDurationMs(events: readonly GameEvent[]): number {
  const timings = getEnemyBattleEventTimings(events);
  return timings[timings.length - 1]?.endMs ?? 0;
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

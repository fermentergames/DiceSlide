import type { DieCombatSummary } from '../game/combat';
import type { AttackKind, Enemy, EnemyDamageCause, EnemyKind, EnemyStrikeKind, GameEvent, PlayerDie, Pos, SpecialDieKind } from '../game/types';
import { getTriggerBeatMs, TRIGGER_FIRST_DELAY_MS } from './triggerPresentation';

export const COMBAT_LUNGE_MS = 150;
export const COMBAT_IMPACT_HOLD_MS = 130;
export const COMBAT_RETURN_MS = 160;
export const COMBAT_ENEMY_DEATH_MS = 400;
export const COMBAT_BEAT_GAP_MS = 70;
export const COMBAT_STRIKE_MS = COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS + COMBAT_RETURN_MS;
/** Let the strike slash lead the enemy's slide by a small beat. */
export const ENEMY_STRIKE_LEAD_MS = 80;
export const PLAYER_MOVE_ANIM_MS = 200;
export const AREA_DAMAGE_LEAD_MS = 100;
export const AREA_DAMAGE_STEP_MS = 70;
export const DEATH_BLAST_DELAY_MS = 80;
export const CHAIN_DAMAGE_GAP_MS = 80;
export const ENEMY_HIT_FEEDBACK_MS = 470;

const DAMAGE_TRIGGER_SOURCE_BY_CAUSE: Record<EnemyDamageCause, string> = {
  leapfrogQuake: 'leapfrogLine',
  strideBy: 'strideBy',
  deathBlast: 'deathBlast',
  coreRetribution: 'coreRetribution',
  mergeLine: 'mergeLine',
  siegeTower: 'siegeTower',
  encircle: 'encircle',
  sixShooter: 'sixShooter',
  emberTrail: 'emberTrail',
  linkedPips: 'linkedPips',
  toppling: 'toppling',
  coreCannon: 'coreCannon',
  concussiveShock: 'concussiveShock',
  cauterizingPulse: 'cauterizingPulse',
  thornplate: 'thornplate',
  razorPlate: 'razorPlate',
  martyrBlast: 'martyr',
  barbedShell: 'barbedShell',
  spikedPlating: 'spikedPlating',
  brambleBurst: 'brambleBurst',
  barbedParry: 'barbedParry',
};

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
  special?: SpecialDieKind;
  /** Snapshot of the die's power/defense at the moment the exchange began. */
  combat?: DieCombatSummary;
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

export interface EnemyDamageHitTiming {
  enemyId: number;
  impactMs: number;
}

export interface EnemyDamageTiming {
  eventIndex: number;
  startMs: number;
  hits: EnemyDamageHitTiming[];
  endMs: number;
}

export interface CombatPresentationTimeline {
  battleTimings: EnemyBattleEventTiming[];
  triggerTimings: TacticTriggerTiming[];
  enemyDamageTimings: EnemyDamageTiming[];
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
 * Unified action timeline: enemy battle beats, tactic trigger beats, and
 * enemy-damage impact timing all advance the same cursor.
 */
export function buildCombatPresentationTimeline(
  events: readonly GameEvent[],
): CombatPresentationTimeline {
  const battleTimings: EnemyBattleEventTiming[] = [];
  const triggerTimings: TacticTriggerTiming[] = [];
  const enemyDamageTimings: EnemyDamageTiming[] = [];
  const triggerStartBySource = new Map<string, number>();
  let cursor = 0;
  let lastTriggerEnd = 0;
  let damageEndMs = 0;
  let lastAreaImpactMs = 0;

  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event) {
      continue;
    }
    if (event.type === 'tacticTriggered') {
      if (event.quiet || event.presentation === 'action') {
        continue;
      }
      const startMs = Math.max(cursor, TRIGGER_FIRST_DELAY_MS);
      const endMs = startMs + getTriggerBeatMs(event);
      triggerTimings.push({ eventIndex, startMs, endMs });
      triggerStartBySource.set(event.source.id, startMs);
      cursor = endMs;
      lastTriggerEnd = endMs;
      continue;
    }
    if (event.type === 'enemyDamaged') {
      const sourceId = DAMAGE_TRIGGER_SOURCE_BY_CAUSE[event.cause];
      const triggerStart = triggerStartBySource.get(sourceId);
      const base =
        event.cause === 'strideBy' ? 0 : triggerStart ?? cursor;
      const hitTimings: EnemyDamageHitTiming[] = [];
      let latestImpact = 0;
      for (const hit of event.hits) {
        let impactMs: number;
        if (event.cause === 'leapfrogQuake' || event.cause === 'mergeLine') {
          const distance = event.origin
            ? Math.abs(hit.enemyPos.c - event.origin.c) +
              Math.abs(hit.enemyPos.r - event.origin.r)
            : 0;
          impactMs =
            base + AREA_DAMAGE_LEAD_MS + distance * AREA_DAMAGE_STEP_MS;
        } else if (event.cause === 'strideBy') {
          const distance = event.origin
            ? Math.abs(hit.enemyPos.c - event.origin.c) +
              Math.abs(hit.enemyPos.r - event.origin.r)
            : 1;
          const travel = Math.max(1, event.travelDistance ?? distance);
          impactMs = Math.round(
            (PLAYER_MOVE_ANIM_MS * Math.min(distance, travel)) / travel,
          );
        } else if (event.cause === 'sixShooter') {
          const distance = event.origin
            ? Math.max(
                1,
                Math.abs(hit.enemyPos.c - event.origin.c) +
                  Math.abs(hit.enemyPos.r - event.origin.r),
              )
            : 1;
          impactMs =
            base + AREA_DAMAGE_LEAD_MS + distance * AREA_DAMAGE_STEP_MS;
        } else {
          const delay = event.cause === 'deathBlast' ? DEATH_BLAST_DELAY_MS : 60;
          const serialized =
            event.cause === 'deathBlast'
              ? lastAreaImpactMs + CHAIN_DAMAGE_GAP_MS
              : 0;
          impactMs = Math.max(base + delay, serialized);
        }
        hitTimings.push({ enemyId: hit.enemyId, impactMs });
        latestImpact = Math.max(latestImpact, impactMs);
      }
      if (hitTimings.length === 0) {
        continue;
      }
      const endMs = latestImpact + ENEMY_HIT_FEEDBACK_MS;
      enemyDamageTimings.push({ eventIndex, startMs: base, hits: hitTimings, endMs });
      lastAreaImpactMs = Math.max(lastAreaImpactMs, latestImpact);
      damageEndMs = Math.max(damageEndMs, endMs);
      cursor = Math.max(cursor, latestImpact + CHAIN_DAMAGE_GAP_MS);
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
    damageEndMs,
  );
  return { battleTimings, triggerTimings, enemyDamageTimings, durationMs };
}

export function getEnemyDamageTimings(events: readonly GameEvent[]): EnemyDamageTiming[] {
  return buildCombatPresentationTimeline(events).enemyDamageTimings;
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

export interface PlayerStrikeBeat {
  eventIndex: number;
  startMs: number;
  lungeEndMs: number;
  holdEndMs: number;
  endMs: number;
  origin: Pos;
  cells: Pos[];
  attackKind: AttackKind;
}

/** Slash beats for player-initiated attacks (melee, diagonal, pierce, trident, spin). */
export function buildPlayerStrikeBeats(events: readonly GameEvent[]): PlayerStrikeBeat[] {
  const beats: PlayerStrikeBeat[] = [];
  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event) {
      continue;
    }
    let origin: Pos;
    let cells: Pos[];
    let attackKind: AttackKind;
    if (event.type === 'battle') {
      if (event.attacker !== 'die') {
        continue;
      }
      origin = { ...event.diePos };
      cells = [{ ...event.enemyPos }];
      attackKind = event.attackKind;
    } else if (event.type === 'pierce') {
      origin = { ...event.diePos };
      cells = event.targets.map((target) => ({ ...target.enemyPos }));
      attackKind = 'pierce';
    } else if (event.type === 'areaAttack') {
      origin = { ...event.diePos };
      cells = event.cells.map((cell) => ({ ...cell }));
      attackKind = event.attackKind;
    } else {
      continue;
    }
    if (cells.length === 0) {
      continue;
    }
    beats.push({
      eventIndex,
      startMs: 0,
      lungeEndMs: COMBAT_LUNGE_MS,
      holdEndMs: COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS,
      endMs: COMBAT_STRIKE_MS,
      origin,
      cells,
      attackKind,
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
        ...(die.special !== undefined ? { special: die.special } : {}),
      },
    });
  }
  return beats;
}

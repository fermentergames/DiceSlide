import { describe, expect, it } from 'vitest';
import type { Enemy, GameEvent, PlayerDie } from '../game/types';
import { emptyDieBuffs } from '../game/tactics';
import {
  AREA_DAMAGE_LEAD_MS,
  AREA_DAMAGE_STEP_MS,
  buildCombatPresentationTimeline,
  buildEnemyBattleBeats,
  buildEnemyStrikeBeats,
  combatPresentationDurationMs,
  COMBAT_BEAT_GAP_MS,
  COMBAT_ENEMY_DEATH_MS,
  COMBAT_IMPACT_HOLD_MS,
  COMBAT_LUNGE_MS,
  COMBAT_RETURN_MS,
  COMBAT_STRIKE_MS,
  getEnemyDamageTimings,
  PLAYER_MOVE_ANIM_MS,
} from './combatPresentation';
import { CORE_LINK_BEAT_MS, TRIGGER_BEAT_MS, TRIGGER_FIRST_DELAY_MS } from './triggerPresentation';

type BattleEvent = Extract<GameEvent, { type: 'battle' }>;

function makeEnemy(overrides: Partial<Enemy> = {}): Enemy {
  return {
    id: 1,
    kind: 'grunt',
    pos: { c: 2, r: 2 },
    hp: 3,
    maxHp: 3,
    attack: 2,
    speed: 1,
    countdown: 1,
    intent: null,
    ...overrides,
  };
}

function makeDie(overrides: Partial<PlayerDie> = {}): PlayerDie {
  return {
    id: 10,
    pos: { c: 2, r: 3 },
    level: 3,
    hp: 3,
    buffs: emptyDieBuffs(),
    ...overrides,
  };
}

function makeEnemyBattle(overrides: Partial<BattleEvent> = {}): GameEvent {
  return {
    type: 'battle',
    attacker: 'enemy',
    attackKind: 'melee',
    enemyId: 1,
    enemyKind: 'grunt',
    enemyPos: { c: 2, r: 2 },
    enemyHpBefore: 3,
    enemyHpAfter: 0,
    enemyTo: null,
    dieId: 10,
    diePos: { c: 2, r: 3 },
    dieLevel: 3,
    dieHpBefore: 3,
    dieHpAfter: 1,
    dieTo: null,
    dieAttack: 3,
    enemyAttack: 2,
    safeWindow: false,
    outcome: 'dieWins',
    ...overrides,
  };
}

describe('enemy battle presentation timeline', () => {
  it('stages lunge, impact hold, return, then enemy death when the counterattack kills', () => {
    const beats = buildEnemyBattleBeats(
      { dice: [makeDie()], enemies: [makeEnemy()] },
      [makeEnemyBattle()],
    );
    expect(beats).toHaveLength(1);
    const beat = beats[0]!;
    expect(beat.startMs).toBe(0);
    expect(beat.lungeEndMs).toBe(COMBAT_LUNGE_MS);
    expect(beat.holdEndMs).toBe(COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS);
    expect(beat.returnEndMs).toBe(
      COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS + COMBAT_RETURN_MS,
    );
    expect(beat.endMs).toBe(beat.returnEndMs + COMBAT_ENEMY_DEATH_MS);
    expect(beat.enemy).toMatchObject({
      hpBefore: 3,
      hpAfter: 0,
      killed: true,
      endPos: { c: 2, r: 2 },
    });
    expect(beat.die).toMatchObject({
      hpBefore: 3,
      hpAfter: 1,
      killed: false,
      endPos: { c: 2, r: 3 },
    });
    expect(beat.enemy.endPos).toEqual(beat.enemy.pos);
  });

  it('advances a surviving enemy onto the defeated die cell and omits the death beat', () => {
    const diePos = { c: 2, r: 3 };
    const beats = buildEnemyBattleBeats(
      { dice: [makeDie()], enemies: [makeEnemy()] },
      [
        makeEnemyBattle({
          enemyHpAfter: 1,
          dieHpAfter: 0,
          enemyTo: diePos,
          outcome: 'enemyWins',
        }),
      ],
    );
    const beat = beats[0]!;
    expect(beat.enemy.endPos).toEqual(diePos);
    expect(beat.enemy.killed).toBe(false);
    expect(beat.die.killed).toBe(true);
    expect(beat.endMs).toBe(beat.returnEndMs);
    expect(combatPresentationDurationMs([makeEnemyBattle({ enemyHpAfter: 1, dieHpAfter: 0, enemyTo: diePos })])).toBe(beat.endMs);
  });

  it('returns both survivors to their starting cells without a death beat', () => {
    const beats = buildEnemyBattleBeats(
      { dice: [makeDie()], enemies: [makeEnemy()] },
      [makeEnemyBattle({ enemyHpAfter: 1, dieHpAfter: 1, outcome: 'bothSurvive' })],
    );
    const beat = beats[0]!;
    expect(beat.enemy.killed).toBe(false);
    expect(beat.die.killed).toBe(false);
    expect(beat.endMs).toBe(beat.returnEndMs);
  });

  it('queues multiple enemy attacks in event order with a beat gap', () => {
    const events: GameEvent[] = [
      makeEnemyBattle({ enemyId: 1, dieId: 10, enemyHpAfter: 1, dieHpAfter: 2, outcome: 'bothSurvive' }),
      makeEnemyBattle({
        enemyId: 2,
        enemyKind: 'runner',
        enemyPos: { c: 3, r: 2 },
        dieId: 11,
        diePos: { c: 3, r: 3 },
        enemyHpAfter: 0,
        dieHpAfter: 0,
        outcome: 'tie',
      }),
    ];
    const beats = buildEnemyBattleBeats(
      {
        dice: [makeDie({ id: 10 }), makeDie({ id: 11, pos: { c: 3, r: 3 } })],
        enemies: [makeEnemy({ id: 1 }), makeEnemy({ id: 2, kind: 'runner', pos: { c: 3, r: 2 } })],
      },
      events,
    );
    expect(beats).toHaveLength(2);
    expect(beats[1]!.startMs).toBe(beats[0]!.endMs + COMBAT_BEAT_GAP_MS);
    expect(combatPresentationDurationMs(events)).toBe(beats[1]!.endMs);
  });

  it('ignores player-initiated battles', () => {
    const playerBattle = makeEnemyBattle({
      attacker: 'die',
      enemyHpBefore: 3,
      enemyHpAfter: 1,
      dieHpBefore: 3,
      dieHpAfter: 2,
      outcome: 'bothSurvive',
    });
    expect(
      buildEnemyBattleBeats(
        { dice: [makeDie()], enemies: [makeEnemy()] },
        [playerBattle],
      ),
    ).toEqual([]);
    expect(combatPresentationDurationMs([playerBattle])).toBe(0);
    expect(combatPresentationDurationMs([])).toBe(0);
  });

  it('builds strike beats for battle attacks aligned to the lunge and for emitted strikes', () => {
    const strikes = buildEnemyStrikeBeats([
      makeEnemyBattle(),
      {
        type: 'enemyStrike',
        enemyId: 2,
        enemyKind: 'trident',
        enemyPos: { c: 2, r: 2 },
        attackKind: 'trident',
        cells: [
          { c: 2, r: 3 },
          { c: 1, r: 3 },
          { c: 3, r: 3 },
        ],
      },
    ]);
    expect(strikes).toHaveLength(2);
    expect(strikes[0]).toMatchObject({
      eventIndex: 0,
      startMs: 0,
      lungeEndMs: COMBAT_LUNGE_MS,
      holdEndMs: COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS,
      endMs: COMBAT_STRIKE_MS,
      attackKind: 'melee',
      enemyId: 1,
      enemyKind: 'grunt',
      origin: { c: 2, r: 2 },
      cells: [{ c: 2, r: 3 }],
    });
    expect(strikes[1]).toMatchObject({
      eventIndex: 1,
      startMs: 0,
      lungeEndMs: COMBAT_LUNGE_MS,
      holdEndMs: COMBAT_LUNGE_MS + COMBAT_IMPACT_HOLD_MS,
      endMs: COMBAT_STRIKE_MS,
      attackKind: 'trident',
      enemyId: 2,
      enemyKind: 'trident',
      origin: { c: 2, r: 2 },
      cells: [
        { c: 2, r: 3 },
        { c: 1, r: 3 },
        { c: 3, r: 3 },
      ],
    });
  });

  it('builds all-cell strike beats for enemy multi attacks without hits and extends duration', () => {
    const events: GameEvent[] = [
      {
        type: 'enemyMultiAttack',
        attackKind: 'trident',
        enemyId: 2,
        enemyKind: 'trident',
        enemyPos: { c: 2, r: 2 },
        enemyHpBefore: 3,
        enemyHpAfter: 3,
        enemyRemoved: false,
        dir: { c: 0, r: 1 },
        cells: [
          { c: 2, r: 3 },
          { c: 1, r: 3 },
          { c: 3, r: 3 },
        ],
        hits: [],
      },
      {
        type: 'enemyStrike',
        enemyId: 3,
        enemyKind: 'cross',
        enemyPos: { c: 2, r: 3 },
        attackKind: 'cross',
        cells: [
          { c: 2, r: 4 },
          { c: 1, r: 3 },
        ],
      },
    ];
    const strikes = buildEnemyStrikeBeats(events);
    expect(strikes).toHaveLength(2);
    expect(strikes[0]).toMatchObject({
      attackKind: 'trident',
      enemyId: 2,
      enemyKind: 'trident',
      origin: { c: 2, r: 2 },
      cells: [
        { c: 2, r: 3 },
        { c: 1, r: 3 },
        { c: 3, r: 3 },
      ],
    });
    expect(strikes[1]).toMatchObject({
      attackKind: 'cross',
      enemyId: 3,
      enemyKind: 'cross',
      cells: [{ c: 2, r: 4 }, { c: 1, r: 3 }],
    });
    expect(combatPresentationDurationMs(events)).toBe(COMBAT_STRIKE_MS);
    expect(
      combatPresentationDurationMs([
        {
          type: 'enemyStrike',
          enemyId: 1,
          enemyKind: 'grunt',
          enemyPos: { c: 2, r: 2 },
          attackKind: 'melee',
          cells: [{ c: 2, r: 3 }],
        },
      ]),
    ).toBe(COMBAT_STRIKE_MS);
  });

  it('inserts sequential trigger beats after enemy beats and shifts later battles', () => {
    const triggerEvent: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'bloodiedFury' },
      effects: [
        {
          kind: 'power',
          targets: [{ kind: 'die', id: 10, pos: { c: 2, r: 3 }, amount: 2 }],
        },
      ],
    };
    const secondBattle = makeEnemyBattle({
      enemyId: 2,
      enemyKind: 'runner',
      enemyPos: { c: 3, r: 2 },
      enemyHpAfter: 1,
      dieHpAfter: 2,
      outcome: 'bothSurvive',
    });
    const events: GameEvent[] = [makeEnemyBattle(), triggerEvent, secondBattle];
    const timeline = buildCombatPresentationTimeline(events);
    expect(timeline.battleTimings).toHaveLength(2);
    expect(timeline.triggerTimings).toHaveLength(1);
    const firstBattle = timeline.battleTimings[0]!;
    const trigger = timeline.triggerTimings[0]!;
    expect(trigger).toEqual({
      eventIndex: 1,
      startMs: firstBattle.endMs + COMBAT_BEAT_GAP_MS,
      endMs: firstBattle.endMs + COMBAT_BEAT_GAP_MS + TRIGGER_BEAT_MS,
    });
    expect(timeline.battleTimings[1]!.startMs).toBe(trigger.endMs);
    expect(timeline.durationMs).toBe(timeline.battleTimings[1]!.endMs);
  });

  it('starts player-phase trigger beats after the initial lead-in and extends duration', () => {
    const events: GameEvent[] = [
      {
        type: 'tacticTriggered',
        source: { kind: 'ability', id: 'jump' },
        effects: [{ kind: 'jump', targets: [{ kind: 'tile', pos: { c: 2, r: 3 } }] }],
      },
    ];
    const timeline = buildCombatPresentationTimeline(events);
    expect(timeline.triggerTimings).toEqual([
      {
        eventIndex: 0,
        startMs: TRIGGER_FIRST_DELAY_MS,
        endMs: TRIGGER_FIRST_DELAY_MS + TRIGGER_BEAT_MS,
      },
    ]);
    expect(timeline.durationMs).toBe(TRIGGER_FIRST_DELAY_MS + TRIGGER_BEAT_MS);
    expect(combatPresentationDurationMs(events)).toBe(TRIGGER_FIRST_DELAY_MS + TRIGGER_BEAT_MS);
  });

  it('adds the core link beat for command die buffs and advances the shared cursor', () => {
    const battleCry: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'tactic', id: 'battleCry' },
      effects: [
        {
          kind: 'power',
          targets: [{ kind: 'die', id: 10, pos: { c: 2, r: 3 }, amount: 2 }],
        },
      ],
    };
    const timeline = buildCombatPresentationTimeline([battleCry, makeEnemyBattle()]);
    const trigger = timeline.triggerTimings[0]!;
    expect(trigger).toEqual({
      eventIndex: 0,
      startMs: TRIGGER_FIRST_DELAY_MS,
      endMs: TRIGGER_FIRST_DELAY_MS + TRIGGER_BEAT_MS + CORE_LINK_BEAT_MS,
    });
    expect(timeline.battleTimings[0]?.startMs).toBe(trigger.endMs);
    expect(timeline.durationMs).toBe(timeline.battleTimings[0]!.endMs);
  });

  it('does not allocate a beat for quiet passive triggers', () => {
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
    const timeline = buildCombatPresentationTimeline(events);
    expect(timeline.triggerTimings).toEqual([]);
    expect(timeline.durationMs).toBe(0);
    expect(combatPresentationDurationMs(events)).toBe(0);
  });

  it('staggers area damage impacts from catalyst beat timing along the leapfrog wavefront', () => {
    const trigger: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'leapfrogLine' },
      effects: [
        {
          kind: 'damage',
          targets: [{ kind: 'enemy', id: 1, pos: { c: 4, r: 2 }, amount: 1 }],
        },
      ],
    };
    const damage: GameEvent = {
      type: 'enemyDamaged',
      cause: 'leapfrogQuake',
      origin: { c: 2, r: 2 },
      axis: 'row',
      hits: [
        {
          enemyId: 1,
          enemyPos: { c: 4, r: 2 },
          enemyHpBefore: 3,
          enemyHpAfter: 2,
          enemyRemoved: false,
        },
        {
          enemyId: 2,
          enemyPos: { c: 1, r: 2 },
          enemyHpBefore: 3,
          enemyHpAfter: 2,
          enemyRemoved: false,
        },
      ],
    };
    const timings = getEnemyDamageTimings([trigger, damage]);
    expect(timings).toHaveLength(1);
    expect(timings[0]?.hits).toEqual([
      {
        enemyId: 1,
        impactMs:
          TRIGGER_FIRST_DELAY_MS + AREA_DAMAGE_LEAD_MS + AREA_DAMAGE_STEP_MS * 2,
      },
      {
        enemyId: 2,
        impactMs:
          TRIGGER_FIRST_DELAY_MS + AREA_DAMAGE_LEAD_MS + AREA_DAMAGE_STEP_MS * 1,
      },
    ]);
    const timeline = buildCombatPresentationTimeline([trigger, damage]);
    expect(timeline.triggerTimings[0]?.startMs).toBe(TRIGGER_FIRST_DELAY_MS);
    expect(timeline.durationMs).toBeGreaterThanOrEqual(timeline.enemyDamageTimings[0]!.endMs);
  });

  it('skips direct-action trigger beats and lands Stride-By damage on the crossing step', () => {
    const strideAction: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'ability', id: 'stride' },
      presentation: 'action',
      effects: [{ kind: 'stride', targets: [{ kind: 'tile', pos: { c: 3, r: 2 } }] }],
    };
    const strideByTrigger: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'strideBy' },
      effects: [
        {
          kind: 'damage',
          targets: [{ kind: 'enemy', id: 1, pos: { c: 2, r: 2 }, amount: 2 }],
        },
      ],
    };
    const damage: GameEvent = {
      type: 'enemyDamaged',
      cause: 'strideBy',
      origin: { c: 0, r: 2 },
      dir: { c: 1, r: 0 },
      travelDistance: 3,
      hits: [
        {
          enemyId: 1,
          enemyPos: { c: 2, r: 2 },
          enemyHpBefore: 3,
          enemyHpAfter: 1,
          enemyRemoved: false,
        },
      ],
    };
    const timeline = buildCombatPresentationTimeline([strideAction, strideByTrigger, damage]);
    expect(timeline.triggerTimings.map((timing) => timing.eventIndex)).toEqual([1]);
    expect(timeline.triggerTimings[0]?.startMs).toBe(TRIGGER_FIRST_DELAY_MS);
    expect(timeline.enemyDamageTimings[0]?.hits[0]?.impactMs).toBe(
      Math.round((PLAYER_MOVE_ANIM_MS * 2) / 3),
    );
  });

  it('times Six-Shooter damage along the projectile path from the catalyst beat', () => {
    const trigger: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'sixShooter' },
      effects: [
        {
          kind: 'damage',
          targets: [{ kind: 'enemy', id: 1, pos: { c: 4, r: 2 }, amount: 2 }],
        },
      ],
    };
    const shot: GameEvent = {
      type: 'dieShot',
      dieId: 10,
      from: { c: 2, r: 2 },
      dir: { c: 1, r: 0 },
      cells: [
        { c: 3, r: 2 },
        { c: 4, r: 2 },
      ],
      targetEnemyId: 1,
      targetPos: { c: 4, r: 2 },
      damage: 2,
    };
    const damage: GameEvent = {
      type: 'enemyDamaged',
      cause: 'sixShooter',
      origin: { c: 2, r: 2 },
      dir: { c: 1, r: 0 },
      hits: [
        {
          enemyId: 1,
          enemyPos: { c: 4, r: 2 },
          enemyHpBefore: 5,
          enemyHpAfter: 3,
          enemyRemoved: false,
        },
      ],
    };
    const timeline = buildCombatPresentationTimeline([trigger, shot, damage]);
    expect(timeline.triggerTimings[0]?.startMs).toBe(TRIGGER_FIRST_DELAY_MS);
    expect(timeline.enemyDamageTimings[0]?.hits[0]?.impactMs).toBe(
      TRIGGER_FIRST_DELAY_MS + AREA_DAMAGE_LEAD_MS + AREA_DAMAGE_STEP_MS * 2,
    );
  });
});

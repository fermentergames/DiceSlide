import { describe, expect, it } from 'vitest';
import type { Enemy, GameEvent, PlayerDie } from '../game/types';
import { emptyDieBuffs } from '../game/tactics';
import {
  buildEnemyBattleBeats,
  buildEnemyStrikeBeats,
  combatPresentationDurationMs,
  COMBAT_BEAT_GAP_MS,
  COMBAT_ENEMY_DEATH_MS,
  COMBAT_IMPACT_HOLD_MS,
  COMBAT_LUNGE_MS,
  COMBAT_RETURN_MS,
  COMBAT_STRIKE_MS,
} from './combatPresentation';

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
});

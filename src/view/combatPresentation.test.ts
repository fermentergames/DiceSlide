import { describe, expect, it } from 'vitest';
import type { Enemy, GameEvent, PlayerDie } from '../game/types';
import {
  buildEnemyBattleBeats,
  combatPresentationDurationMs,
  COMBAT_BEAT_GAP_MS,
  COMBAT_ENEMY_DEATH_MS,
  COMBAT_IMPACT_HOLD_MS,
  COMBAT_LUNGE_MS,
  COMBAT_RETURN_MS,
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
});

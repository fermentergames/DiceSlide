import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE, COMBAT_TUNING, ENEMY_STATS, GRID_PRESETS } from './balance';
import { absorbIncomingDamage, findAttackTargetInDirection, getDieAttackDamage, getIncomingDamage, getValidAttackTargets, isMultiAttackPreview, previewPlayerAttack } from './combat';
import { getCorePos, isDeployCell } from './grid';
import {
  createInitialState,
  dispatch,
  dispatchPlayerAction,
  resolveEnemyPhase,
  runEnemyPhase,
} from './rules';
import { getEmptyDeployCells } from './supply';
import { isSamePos } from './grid';
import {
  applyTactic,
  CATALYST_FAMILY_BY_ID,
  emptyDieBuffs,
  getTacticDef,
  TACTIC_DEFS,
  TACTIC_TUNING,
} from './tactics';
import type { Enemy, EnemyKind, GameEvent, GameState, PlayerDie, Pos } from './types';

beforeEach(() => {
  COMBAT_TUNING.safeWindow = true;
  COMBAT_TUNING.counterattack = true;
});

function makeDie(
  id: number,
  pos: Pos,
  level = 1,
  hp = level,
  buffs: Partial<ReturnType<typeof emptyDieBuffs>> = {},
): PlayerDie {
  return { id, pos, level, hp, buffs: { ...emptyDieBuffs(), ...buffs } };
}

function makeEnemy(
  kind: EnemyKind,
  id: number,
  pos: Pos,
  overrides: Partial<Enemy> = {},
): Enemy {
  const stats = ENEMY_STATS[kind];
  return {
    id,
    kind,
    pos,
    hp: stats.hp,
    maxHp: stats.hp,
    attack: stats.attack,
    speed: stats.speed,
    countdown: 5,
    intent: null,
    ...overrides,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base = createInitialState(4242);
  const grid = { ...GRID_PRESETS.small };
  const corePos = getCorePos(grid);
  return {
    ...base,
    grid,
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    carePackages: [],
    pendingCarePackage: null,
    terrain: [],
    rack: [
      { die: 3, fillTurns: 0 },
      { die: 3, fillTurns: 0 },
      { die: 3, fillTurns: 0 },
    ],
    catalysts: [],
    pendingTacticOffers: null,
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    ...overrides,
  };
}

const NEW_CATALYSTS = [
  'emberTrail',
  'giantLeap',
  'airMail',
  'leapfrogRhythm',
  'coreBoost',
  'concussiveMerge',
  'tempering',
  'linkedPips',
  'toppling',
  'shoulderGuard',
  'centerpiece',
  'concussiveShock',
  'rollCall',
  'coreCannon',
  'freshRoll',
  'drillSergeant',
  'leapfrogGambit',
  'leapfrogAttack',
  'mendingEdge',
  'cauterizingPulse',
  'renewal',
  'slipstream',
  'brutality',
  'battleFocus',
  'shatterplate',
  'thornplate',
  'doubleTrouble',
  'warDrums',
  'razorPlate',
] as const;

describe('catalyst expansion catalog', () => {
  it('registers every new catalyst with its mastery family', () => {
    for (const id of NEW_CATALYSTS) {
      expect(TACTIC_DEFS.some((def) => def.id === id)).toBe(true);
    }
    expect(CATALYST_FAMILY_BY_ID.leapfrogRhythm).toBe('leapfrog');
    expect(CATALYST_FAMILY_BY_ID.tempering).toBe('merge');
    expect(CATALYST_FAMILY_BY_ID.concussiveMerge).toBe('merge');
    expect(CATALYST_FAMILY_BY_ID.linkedPips).toBe('formation');
    expect(CATALYST_FAMILY_BY_ID.shoulderGuard).toBe('formation');
  });
});

describe('Ember Trail', () => {
  it('leaves player-owned fire on the origin and crossed cells, but not the landing cell', () => {
    const state = makeState({
      catalysts: ['emberTrail'],
      dice: [
        makeDie(1, { c: 2, r: 4 }, 2, 2),
        makeDie(2, { c: 2, r: 3 }, 1, 1),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const fires = result.state.hazards.filter((hazard) => hazard.kind === 'fire');
    expect(fires).toHaveLength(2);
    expect(fires.every((hazard) => hazard.owner === 'player')).toBe(true);
    expect(fires.map((hazard) => hazard.pos)).toEqual([
      { c: 2, r: 4 },
      { c: 2, r: 3 },
    ]);
  });

  it('does not leave fire for level 1 dice', () => {
    const state = makeState({
      catalysts: ['emberTrail'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.hazards).toHaveLength(0);
  });

  it('burns enemies standing in player fire at enemy-phase start and never burns dice', () => {
    const state = makeState({
      catalysts: ['emberTrail'],
      dice: [makeDie(1, { c: 1, r: 2 }, 2, 2)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0 })],
      hazards: [
        {
          id: 99,
          kind: 'fire',
          pos: { c: 2, r: 2 },
          turnsLeft: BALANCE.fireDuration,
          damage: BALANCE.fireDamage,
          createdAtAction: 0,
          owner: 'player',
        },
      ],
    });
    const result = resolveEnemyPhase(state);
    const enemy = result.state.enemies.find((candidate) => candidate.id === 1);
    expect(enemy?.hp).toBe(10 - BALANCE.fireDamage);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'enemyDamaged',
        cause: 'emberTrail',
      }),
    );
  });

  it('does not damage dice that move onto friendly fire', () => {
    const state = makeState({
      catalysts: ['emberTrail'],
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2)],
      hazards: [
        {
          id: 99,
          kind: 'fire',
          pos: { c: 2, r: 3 },
          turnsLeft: BALANCE.fireDuration,
          damage: BALANCE.fireDamage,
          createdAtAction: 0,
          owner: 'player',
        },
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 3 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.hp).toBe(2);
  });

  it('damages an enemy that enters a player fire tile during its move', () => {
    const state = makeState({
      catalysts: ['emberTrail'],
      hazards: [
        {
          id: 99,
          kind: 'fire',
          pos: { c: 2, r: 3 },
          turnsLeft: BALANCE.fireDuration,
          damage: BALANCE.fireDamage,
          createdAtAction: 0,
          owner: 'player',
        },
      ],
      enemies: [
        makeEnemy(
          'grunt',
          1,
          { c: 2, r: 2 },
          {
            hp: 10,
            maxHp: 10,
            attack: 0,
            countdown: 0,
            intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
          },
        ),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(10 - BALANCE.fireDamage);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'emberTrail' }),
    );
  });
});

describe('Giant Leap', () => {
  it('allows a 2-cell leap over an enemy, counts as leapfrog, and deals no damage', () => {
    const state = makeState({
      catalysts: ['giantLeap', 'leapfrogMomentum'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 5, maxHp: 5, attack: 0 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.pos).toEqual({ c: 2, r: 2 });
    expect(result.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
    expect(result.state.enemies[0]?.hp).toBe(5);
  });

  it('does not allow leaping over an enemy without the catalyst', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 5, maxHp: 5, attack: 0 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(false);
  });
});

describe('Air Mail and Leapfrog Rhythm', () => {
  it('drops one care package on the first leapfrog origin each wave', () => {
    const state = makeState({
      catalysts: ['airMail'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.carePackages).toEqual([
      expect.objectContaining({ pos: { c: 2, r: 4 } }),
    ]);
    expect(result.state.catalystWaveFlags.airMailUsed).toBe(true);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'carePackageDropped', pos: { c: 2, r: 4 } }),
    );
  });

  it('does not drop a second care package in the same wave', () => {
    const state = makeState({
      catalysts: ['airMail'],
      catalystWaveFlags: {
        airMailUsed: true,
        coreBoostUsed: false,
        cornerBastionUsed: false,
        intoTheBreachUsed: false,
      },
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.carePackages).toHaveLength(0);
  });

  it('grants a random live die a Stride charge every third leapfrog', () => {
    const state = makeState({
      catalysts: ['leapfrogRhythm'],
      catalystCounters: { leapfrogs: 2, merges: 0, heals: 0 },
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.catalystCounters.leapfrogs).toBe(3);
    const totalStride = result.state.dice.reduce(
      (total, die) => total + die.buffs.strideCharges,
      0,
    );
    expect(totalStride).toBe(TACTIC_TUNING.leapfrogRhythmStrideCharges);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'leapfrogRhythm' },
      }),
    );
  });
});

describe('Core Boost', () => {
  it('promotes the jumper level and sets HP on the first leapfrog over the Core each wave', () => {
    const state = makeState({
      catalysts: ['coreBoost'],
      dice: [makeDie(1, { c: 1, r: 5 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 5 },
      to: { c: 3, r: 5 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]).toMatchObject({ level: 2, hp: 2 });
    expect(result.state.catalystWaveFlags.coreBoostUsed).toBe(true);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'coreBoost' },
      }),
    );
  });

  it('does not promote again once the wave flag is spent', () => {
    const state = makeState({
      catalysts: ['coreBoost'],
      catalystWaveFlags: {
        airMailUsed: false,
        coreBoostUsed: true,
        cornerBastionUsed: false,
        intoTheBreachUsed: false,
      },
      dice: [makeDie(1, { c: 1, r: 5 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 5 },
      to: { c: 3, r: 5 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]).toMatchObject({ level: 1, hp: 1 });
  });
});

describe('merge catalysts', () => {
  it('stuns 4-adjacent enemies with Concussive Merge and ignores diagonals', () => {
    const state = makeState({
      catalysts: ['concussiveMerge'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 3 }, { hp: 5, maxHp: 5, attack: 0 }),
        makeEnemy('grunt', 2, { c: 1, r: 2 }, { hp: 5, maxHp: 5, attack: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const stunned = result.state.enemies.find((enemy) => enemy.id === 1);
    const diagonal = result.state.enemies.find((enemy) => enemy.id === 2);
    expect(stunned?.stunTurns).toBe(TACTIC_TUNING.concussiveMergeStunTurns);
    expect(diagonal?.stunTurns ?? 0).toBe(0);
    expect(result.state.catalystCounters.merges).toBe(1);
  });

  it('doubles Concussive Merge stun turns with Merge Mastery', () => {
    const state = makeState({
      catalysts: ['concussiveMerge', 'mergeMastery'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 3 }, { hp: 5, maxHp: 5, attack: 0 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.stunTurns).toBe(
      TACTIC_TUNING.concussiveMergeStunTurns * TACTIC_TUNING.familyMasteryMultiplier,
    );
  });

  it('keeps Concussive Merge stun active after the immediate enemy phase', () => {
    const state = makeState({
      catalysts: ['concussiveMerge'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 3 }, { hp: 5, maxHp: 5, attack: 1, countdown: 1 }),
      ],
    });
    const result = dispatch(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)).toMatchObject({
      stunTurns: TACTIC_TUNING.concussiveMergeStunTurns,
      stunFresh: false,
      countdown: 0,
    });
  });

  it('grants the merged die Armor 3 every third merge with Tempering', () => {
    const state = makeState({
      catalysts: ['tempering'],
      catalystCounters: { leapfrogs: 0, merges: 2, heals: 0 },
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.catalystCounters.merges).toBe(3);
    expect(result.state.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.temperingArmor);
  });
});

describe('Linked Pips', () => {
  it('damages enemies in the beam between consecutive level 3+ dice at enemy-phase start', () => {
    const state = makeState({
      catalysts: ['linkedPips'],
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3), makeDie(2, { c: 4, r: 2 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0 }),
        makeEnemy('grunt', 2, { c: 2, r: 1 }, { hp: 10, maxHp: 10, attack: 0 }),
      ],
    });
    const result = resolveEnemyPhase(state);
    const hit = result.state.enemies.find((enemy) => enemy.id === 1);
    const offBeam = result.state.enemies.find((enemy) => enemy.id === 2);
    expect(hit?.hp).toBe(10 - TACTIC_TUNING.linkedPipsDamage);
    expect(offBeam?.hp).toBe(10);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'linkedPips' }),
    );
  });

  it('is blocked by walls between the dice', () => {
    const state = makeState({
      catalysts: ['linkedPips'],
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3), makeDie(2, { c: 4, r: 2 }, 3, 3)],
      terrain: [{ kind: 'wall', pos: { c: 2, r: 2 } }],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(10);
  });

  it('damages an enemy that enters the beam during its move', () => {
    const state = makeState({
      catalysts: ['linkedPips'],
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3), makeDie(2, { c: 4, r: 2 }, 3, 3)],
      enemies: [
        makeEnemy(
          'grunt',
          1,
          { c: 2, r: 0 },
          {
            hp: 10,
            maxHp: 10,
            attack: 0,
            countdown: 0,
            intent: { kind: 'move', path: [{ c: 2, r: 1 }, { c: 2, r: 2 }] },
          },
        ),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(
      10 - TACTIC_TUNING.linkedPipsDamage,
    );
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'linkedPips' }),
    );
  });

  it('doubles Linked Pips damage with Formation Doctrine', () => {
    const state = makeState({
      catalysts: ['linkedPips', 'formationDoctrine'],
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3), makeDie(2, { c: 4, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(
      10 - TACTIC_TUNING.linkedPipsDamage * TACTIC_TUNING.familyMasteryMultiplier,
    );
  });
});

describe('Toppling', () => {
  it('splashes half of direct damage to 8-adjacent enemies without chaining', () => {
    const state = makeState({
      catalysts: ['toppling'],
      dice: [makeDie(1, { c: 1, r: 2 }, 1, 1, { powerNext: 4 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 20, maxHp: 20, attack: 0 }),
        makeEnemy('grunt', 2, { c: 2, r: 3 }, { hp: 20, maxHp: 20, attack: 0 }),
        makeEnemy('grunt', 3, { c: 3, r: 4 }, { hp: 20, maxHp: 20, attack: 0 }),
      ],
    });
    const dieAttack = getDieAttackDamage(
      state,
      state.dice[0]!,
      state.enemies[0]!,
      state.dice[0]!.pos,
    );
    const expectedSplash = Math.max(1, Math.floor(dieAttack / 2));
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 1, r: 2 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(20 - dieAttack);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(20 - expectedSplash);
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(20);
    const trigger = result.events.find(
      (event) =>
        event.type === 'tacticTriggered' &&
        event.source.kind === 'catalyst' &&
        event.source.id === 'toppling',
    );
    expect(trigger?.type).toBe('tacticTriggered');
    if (trigger?.type === 'tacticTriggered') {
      expect(trigger.effects[0]?.cellsShape).toBe('area');
      expect(trigger.effects[0]?.cells?.length).toBeGreaterThan(0);
    }
  });
});

describe('Shoulder to Shoulder', () => {
  it('refreshes Armor 1 each enemy phase for 4-adjacent dice and depletes it on hits', () => {
    const state = makeState({
      catalysts: ['shoulderGuard'],
      dice: [
        makeDie(1, { c: 1, r: 1 }, 3, 3),
        makeDie(2, { c: 2, r: 1 }, 3, 3),
        makeDie(3, { c: 4, r: 0 }, 3, 3),
        makeDie(4, { c: 0, r: 2 }, 3, 3),
      ],
      enemies: [makeEnemy('grunt', 1, { c: 4, r: 4 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    const result = resolveEnemyPhase(state);
    const adjacent = result.state.dice.find((die) => die.id === 1)!;
    const isolated = result.state.dice.find((die) => die.id === 3)!;
    const diagonal = result.state.dice.find((die) => die.id === 4)!;
    expect(adjacent.buffs.shoulderGuardArmor).toBe(TACTIC_TUNING.shoulderGuardArmor);
    expect(isolated.buffs.shoulderGuardArmor).toBe(0);
    expect(diagonal.buffs.shoulderGuardArmor).toBe(0);
    expect(getIncomingDamage(result.state, adjacent, 2)).toBe(1);
    const absorbed = absorbIncomingDamage(result.state, adjacent, 2);
    expect(absorbed.damage).toBe(1);
    expect(adjacent.buffs.armor).toBe(0);
  });
});

describe('Centerpiece', () => {
  it('adds stacking next-attack power and Armor each player turn while on the middle tile', () => {
    const state = makeState({
      catalysts: ['centerpiece'],
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 0, r: 0 }, { hp: 10, maxHp: 10, attack: 0, countdown: 99 })],
    });
    const first = dispatch(state, { type: 'wait' });
    expect(first.changed).toBe(true);
    expect(first.state.dice[0]?.buffs).toMatchObject({
      powerNext: TACTIC_TUNING.centerpiecePower,
      armor: TACTIC_TUNING.centerpieceArmor,
      centerPowerStacks: TACTIC_TUNING.centerpiecePower,
      centerArmorStacks: TACTIC_TUNING.centerpieceArmor,
    });
    const second = dispatch(first.state, { type: 'wait' });
    expect(second.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.centerpiecePower * 2);
    expect(second.state.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.centerpieceArmor * 2);

    const away = dispatch(second.state, {
      type: 'moveDie',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 2 },
    });
    expect(away.changed).toBe(true);
    expect(away.state.dice[0]?.buffs).toMatchObject({
      powerNext: 0,
      armor: 0,
      centerPowerStacks: 0,
      centerArmorStacks: 0,
    });
  });
});

describe('Concussive Shock', () => {
  it('deals 1 damage when a player-caused stun is applied', () => {
    const state = makeState({
      catalysts: ['concussiveShock'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'staggeringBlow', events);
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const enemy = result.state.enemies.find((candidate) => candidate.id === 1)!;
    const dieAttack = getDieAttackDamage(state, state.dice[0]!, state.enemies[0]!, state.dice[0]!.pos);
    expect(enemy.hp).toBe(10 - dieAttack - TACTIC_TUNING.concussiveShockDamage);
    expect(enemy.stunTurns).toBe(BALANCE.enemyStunTurns);
  });

  it('counts the teleporter reaction stun as player-caused shock damage', () => {
    const state = makeState({
      catalysts: ['concussiveShock'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy('teleporter', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, attack: 0 }),
      ],
    });
    const dieAttack = getDieAttackDamage(state, state.dice[0]!, state.enemies[0]!, state.dice[0]!.pos);
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const enemy = result.state.enemies.find((candidate) => candidate.id === 1)!;
    expect(enemy.hp).toBe(10 - dieAttack - TACTIC_TUNING.concussiveShockDamage);
    expect(enemy.stunTurns).toBe(BALANCE.enemyStunTurns);
  });

  it('does not damage a Rhino from its own self-stun', () => {
    const state = makeState({
      catalysts: ['concussiveShock'],
      enemies: [
        makeEnemy(
          'rhino',
          1,
          { c: 0, r: 1 },
          { hp: 10, maxHp: 10, attack: 0, countdown: 0, heading: { c: -1, r: 0 } },
        ),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    const rhino = state.enemies.find((enemy) => enemy.id === 1)!;
    expect(rhino.hp).toBe(10);
    expect(rhino.stunTurns).toBe(BALANCE.enemyStunTurns);
  });

  it('allows recursive Kill Chain and Concussive Shock chains to resolve and terminate', () => {
    const state = makeState({
      catalysts: ['killChain', 'concussiveShock'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy('runner', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, attack: 0, countdown: 3 }),
        makeEnemy('runner', 2, { c: 1, r: 3 }, { hp: 1, maxHp: 1, attack: 0, countdown: 3 }),
        makeEnemy('runner', 3, { c: 0, r: 3 }, { hp: 1, maxHp: 1, attack: 0, countdown: 3 }),
        makeEnemy('runner', 4, { c: 0, r: 2 }, { hp: 1, maxHp: 1, attack: 0, countdown: 3 }),
        makeEnemy('runner', 5, { c: 4, r: 5 }, { hp: 1, maxHp: 1, attack: 0, countdown: 3 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.map((enemy) => enemy.id)).toEqual([5]);
    expect(result.state.enemies[0]?.stunTurns).toBeUndefined();
    expect(
      result.events.filter(
        (event) => event.type === 'enemyDamaged' && event.cause === 'concussiveShock',
      ).length,
    ).toBeGreaterThan(0);
  });
});

describe('Roll Call', () => {
  it('spawns a level 1 die on a free deploy tile when the board is empty', () => {
    const state = makeState({ catalysts: ['rollCall'], dice: [] });
    const result = dispatchPlayerAction(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    const spawned = result.state.dice[0];
    expect(spawned).toMatchObject({ level: TACTIC_TUNING.rollCallLevel, hp: TACTIC_TUNING.rollCallLevel });
    expect(isDeployCell(result.state.grid, result.state.core.pos, spawned!.pos)).toBe(true);
    expect(
      getEmptyDeployCells(state).some((pos) => isSamePos(pos, spawned!.pos)),
    ).toBe(true);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'rollCall' },
      }),
    );
  });
});

describe('Core Cannon', () => {
  it('fires up the column on Wait and hits the first enemy, stopping at walls', () => {
    const state = makeState({
      catalysts: ['coreCannon'],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0 }),
        makeEnemy('grunt', 2, { c: 2, r: 1 }, { hp: 10, maxHp: 10, attack: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(
      10 - TACTIC_TUNING.coreCannonDamage,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(10);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'coreShot', targetEnemyId: 1 }),
    );

    const walled = makeState({
      catalysts: ['coreCannon'],
      terrain: [{ kind: 'wall', pos: { c: 2, r: 3 } }],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    const walledResult = dispatchPlayerAction(walled, { type: 'wait' });
    expect(walledResult.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(10);
    expect(walledResult.events).toContainEqual(
      expect.objectContaining({ type: 'coreShot', targetEnemyId: null }),
    );
  });
});

describe('Fresh Roll', () => {
  it('gives a random live die +1 next-attack power when a field card fills a rack slot', () => {
    const state = makeState({
      catalysts: ['freshRoll'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      rack: [
        { die: 3, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'loadedDice', events);
    expect(state.rack[1]?.die).toBe(TACTIC_TUNING.loadedDiceValue);
    expect(state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.freshRollPower);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'freshRoll' },
      }),
    );
  });

  it('triggers when a rack slot fills naturally after an action', () => {
    const state = makeState({
      catalysts: ['freshRoll'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      rack: [
        { die: null, fillTurns: BALANCE.rackFillTurns - 1 },
        { die: 3, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.rack[0]?.die).not.toBeNull();
    expect(result.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.freshRollPower);
  });
});

describe('Drill Sergeant', () => {
  it('adds ceil(level / 2) to power, Armor, and Stride-charge command grants', () => {
    const state = makeState({
      catalysts: ['drillSergeant'],
      dice: [makeDie(1, { c: 1, r: 1 }, 3, 3), makeDie(2, { c: 3, r: 1 }, 6, 6)],
    });
    applyTactic(state, 'battleCry', []);
    expect(state.dice[0]?.buffs.powerNext).toBe(
      TACTIC_TUNING.battleCryPower + Math.ceil(3 / 2),
    );
    expect(state.dice[1]?.buffs.powerNext).toBe(
      TACTIC_TUNING.battleCryPower + Math.ceil(6 / 2),
    );

    applyTactic(state, 'windStep', []);
    expect(state.dice[0]?.buffs.strideCharges).toBe(1 + Math.ceil(3 / 2));
    expect(state.dice[1]?.buffs.strideCharges).toBe(1 + Math.ceil(6 / 2));

    applyTactic(state, 'aegis', []);
    expect(state.dice[0]?.buffs.deflectCharges).toBe(TACTIC_TUNING.aegisDeflect);
    expect(state.dice[1]?.buffs.deflectCharges).toBe(TACTIC_TUNING.aegisDeflect);
  });
});

describe('Leapfrog Gambit', () => {
  it('rerolls the jumper level 1-6 and sets HP to the new level', () => {
    const state = makeState({
      catalysts: ['leapfrogGambit'],
      dice: [makeDie(1, { c: 2, r: 4 }, 2, 1), makeDie(2, { c: 2, r: 3 }, 2, 2)],
    });
    const action = {
      type: 'moveDie' as const,
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    };
    const result = dispatchPlayerAction(state, action);
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const hopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(jumper.level).toBeGreaterThanOrEqual(TACTIC_TUNING.leapfrogGambitMinLevel);
    expect(jumper.level).toBeLessThanOrEqual(TACTIC_TUNING.leapfrogGambitMaxLevel);
    expect(jumper.hp).toBe(jumper.level);
    expect(hopped).toMatchObject({ level: 2, hp: 2 });
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'leapfrogGambit' },
      }),
    );
    const repeat = dispatchPlayerAction(state, action);
    expect(repeat.state.dice.find((die) => die.id === 1)?.level).toBe(jumper.level);
  });
});

describe('merge and leapfrog cross-triggers', () => {
  it('triggers merge catalysts on a leapfrog with Double Trouble and advances both counters', () => {
    const state = makeState({
      catalysts: ['mergeDeflect', 'doubleTrouble'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    expect(jumper.buffs.deflectCharges).toBe(TACTIC_TUNING.mergeDeflectCharges);
    expect(result.state.catalystCounters.leapfrogs).toBe(1);
    expect(result.state.catalystCounters.merges).toBe(1);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'mergeDeflect' },
      }),
    );
  });

  it('triggers Leapfrog Gambit and Leapfrog Momentum on a merge with Double Trouble', () => {
    const state = makeState({
      catalysts: ['leapfrogGambit', 'leapfrogMomentum', 'doubleTrouble'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2), makeDie(2, { c: 2, r: 3 }, 2, 2)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const survivor = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(survivor.level).toBeGreaterThanOrEqual(TACTIC_TUNING.leapfrogGambitMinLevel);
    expect(survivor.level).toBeLessThanOrEqual(TACTIC_TUNING.leapfrogGambitMaxLevel);
    expect(survivor.hp).toBe(survivor.level);
    expect(survivor.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
    expect(result.state.catalystCounters.merges).toBe(1);
    expect(result.state.catalystCounters.leapfrogs).toBe(1);
  });

  it('does not cross-trigger leapfrog catalysts on a merge without Double Trouble', () => {
    const state = makeState({
      catalysts: ['leapfrogGambit', 'airMail', 'leapfrogMomentum'],
      dice: [
        makeDie(1, { c: 2, r: 2 }, 2, 2),
        makeDie(3, { c: 2, r: 3 }, 1, 1),
        makeDie(2, { c: 2, r: 4 }, 2, 2),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    const survivor = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(survivor.level).toBe(3);
    expect(survivor.buffs.powerNext).toBe(0);
    expect(result.state.carePackages).toHaveLength(0);
    expect(result.state.catalystCounters.merges).toBe(1);
    expect(result.state.catalystCounters.leapfrogs).toBe(0);
  });

  it('does not cross-trigger merge catalysts on a leapfrog without Double Trouble', () => {
    const state = makeState({
      catalysts: ['mergeDeflect'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    expect(jumper.buffs.deflectCharges).toBe(0);
    expect(result.state.catalystCounters.leapfrogs).toBe(1);
    expect(result.state.catalystCounters.merges).toBe(0);
  });
});

describe('Mending Edge', () => {
  it('buffs every die healed by one source and triggers once', () => {
    const state = makeState({
      catalysts: ['leapfrogVitality', 'mendingEdge'],
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 1), makeDie(2, { c: 2, r: 3 }, 3, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const hopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(jumper.hp).toBe(3);
    expect(hopped.hp).toBe(3);
    expect(jumper.buffs.powerNext).toBe(TACTIC_TUNING.mendingEdgePower);
    expect(hopped.buffs.powerNext).toBe(TACTIC_TUNING.mendingEdgePower);
    expect(result.state.catalystCounters.heals).toBe(1);
    expect(
      result.events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'mendingEdge',
      ),
    ).toHaveLength(1);
  });
});

describe('Cauterizing Pulse', () => {
  it('damages each enemy 8-adjacent to healed dice once per heal source', () => {
    const state = makeState({
      catalysts: ['leapfrogVitality', 'cauterizingPulse'],
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 1), makeDie(2, { c: 2, r: 3 }, 3, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 10, maxHp: 10, attack: 0 }),
        makeEnemy('grunt', 2, { c: 3, r: 3 }, { hp: 10, maxHp: 10, attack: 0 }),
        makeEnemy('grunt', 3, { c: 4, r: 5 }, { hp: 10, maxHp: 10, attack: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(
      10 - TACTIC_TUNING.cauterizingPulseDamage,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(
      10 - TACTIC_TUNING.cauterizingPulseDamage,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(10);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'cauterizingPulse' }),
    );
  });
});

describe('Renewal', () => {
  it('counts a multi-die command heal once and stuns all enemies every third heal', () => {
    const state = makeState({
      catalysts: ['renewal'],
      catalystCounters: { leapfrogs: 0, merges: 0, heals: 2 },
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 1), makeDie(2, { c: 3, r: 2 }, 3, 1)],
      enemies: [
        makeEnemy('grunt', 99, { c: 0, r: 0 }, { hp: 5, maxHp: 5, attack: 0, countdown: 2 }),
      ],
      pendingCarePackage: {
        packageId: 1,
        pos: { c: 2, r: 2 },
        dieId: 1,
        offers: ['fieldMending'],
      },
    });
    const result = dispatchPlayerAction(state, {
      type: 'chooseCarePackageCommand',
      commandId: 'fieldMending',
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice.every((die) => die.hp === die.level)).toBe(true);
    expect(result.state.catalystCounters.heals).toBe(3);
    expect(result.state.enemies[0]).toMatchObject({
      stunTurns: TACTIC_TUNING.renewalStunTurns,
      stunFresh: true,
    });
  });

  it('counts Core healing once', () => {
    const state = makeState({
      catalysts: ['corePlating', 'renewal'],
      catalystCounters: { leapfrogs: 0, merges: 0, heals: 2 },
      core: {
        pos: getCorePos({ ...GRID_PRESETS.small }),
        hp: 5,
        maxHp: BALANCE.coreHp,
        deflectCharges: 0,
      },
      enemies: [],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.phase).toBe('reward');
    expect(result.state.core.hp).toBe(5 + TACTIC_TUNING.corePlatingHeal);
    expect(result.state.core.maxHp).toBe(BALANCE.coreHp + TACTIC_TUNING.corePlatingMaxHp);
    expect(result.state.catalystCounters.heals).toBe(3);
  });

  it('counts Combat Experience promotion heals', () => {
    const state = makeState({
      catalysts: ['combatExperience', 'renewal'],
      catalystCounters: { leapfrogs: 0, merges: 0, heals: 2 },
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy('runner', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, attack: 0 }),
        makeEnemy('grunt', 2, { c: 0, r: 0 }, { hp: 5, maxHp: 5, attack: 0, countdown: 3 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice.find((die) => die.id === 1)).toMatchObject({ level: 2, hp: 2 });
    expect(result.state.catalystCounters.heals).toBe(3);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns: TACTIC_TUNING.renewalStunTurns,
      stunFresh: true,
    });
  });
});

describe('Overflow', () => {
  it('grants armor on at-full heals and respects the armor cap', () => {
    const state = makeState({
      catalysts: ['overflow'],
      dice: [
        makeDie(1, { c: 2, r: 2 }, 2, 2, { armor: 4 }),
        makeDie(2, { c: 3, r: 2 }, 2, 2),
        makeDie(3, { c: 4, r: 2 }, 3, 1),
      ],
      pendingCarePackage: {
        packageId: 1,
        pos: { c: 2, r: 2 },
        dieId: 1,
        offers: ['fieldMending'],
      },
    });
    const result = dispatchPlayerAction(state, {
      type: 'chooseCarePackageCommand',
      commandId: 'fieldMending',
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.armor).toBe(4);
    expect(result.state.dice.find((die) => die.id === 2)?.buffs.armor).toBe(1);
    expect(result.state.dice.find((die) => die.id === 3)?.buffs.armor).toBe(0);
    const trigger = result.events.find(
      (event) =>
        event.type === 'tacticTriggered' &&
        event.source.kind === 'catalyst' &&
        event.source.id === 'overflow',
    );
    expect(
      trigger?.type === 'tacticTriggered'
        ? trigger.effects[0]?.targets.map((target) => target.id)
        : [],
    ).toEqual([2]);
  });
});

describe('Second Wind', () => {
  it('grants next-attack power when a heal reaches full HP', () => {
    const state = makeState({
      catalysts: ['secondWind'],
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 1)],
      pendingCarePackage: {
        packageId: 1,
        pos: { c: 2, r: 2 },
        dieId: 1,
        offers: ['fieldMending'],
      },
    });
    const result = dispatchPlayerAction(state, {
      type: 'chooseCarePackageCommand',
      commandId: 'fieldMending',
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice.find((candidate) => candidate.id === 1) as PlayerDie;
    expect(die.hp).toBe(3);
    expect(die.buffs.powerNext).toBe(TACTIC_TUNING.secondWindPower);
  });

  it('does not trigger when the heal leaves the die wounded', () => {
    const state = makeState({
      catalysts: ['leapfrogVitality', 'secondWind'],
      dice: [makeDie(1, { c: 2, r: 4 }, 6, 1), makeDie(2, { c: 2, r: 3 }, 6, 1)],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    expect(jumper.hp).toBe(4);
    expect(jumper.buffs.powerNext).toBe(0);
  });
});

describe('Sanguine Pact', () => {
  it('converts would-be healing into capped power without healing or double-triggering', () => {
    const state = makeState({
      catalysts: ['sanguinePact', 'mendingEdge'],
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 1)],
      pendingCarePackage: {
        packageId: 1,
        pos: { c: 2, r: 2 },
        dieId: 1,
        offers: ['fieldMending'],
      },
    });
    const result = dispatchPlayerAction(state, {
      type: 'chooseCarePackageCommand',
      commandId: 'fieldMending',
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice.find((candidate) => candidate.id === 1) as PlayerDie;
    expect(die.hp).toBe(1);
    expect(die.buffs.powerNext).toBe(TACTIC_TUNING.sanguinePactPowerCap);
    expect(result.state.catalystCounters.heals).toBe(1);
    expect(result.events.some((event) => event.type === 'dieHealed')).toBe(false);
    expect(
      result.events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'sanguinePact',
      ),
    ).toBe(true);
    expect(
      result.events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'mendingEdge',
      ),
    ).toBe(false);
  });
});

describe('Plated Edge', () => {
  it('is a one-time Command granting next-attack power from current total Armor', () => {
    expect(getTacticDef('platedEdge').category).toBe('command');
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 4 }, 1, 1, { armor: 4 }),
        makeDie(2, { c: 0, r: 4 }, 1, 1, { armor: 1 }),
      ],
    });
    applyTactic(state, 'platedEdge', []);
    expect(state.dice[0]?.buffs.powerNext).toBe(2);
    expect(state.dice[1]?.buffs.powerNext).toBe(0);
    expect(state.catalysts).toEqual([]);
  });

  it('does not keep scaling later attacks', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1, { armor: 4 })],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, attack: 0 })],
    });
    applyTactic(state, 'platedEdge', []);
    expect(
      getDieAttackDamage(state, state.dice[0] as PlayerDie, state.enemies[0] as Enemy, {
        c: 2,
        r: 4,
      }),
    ).toBe(BALANCE.endlessDieBaseDamage + 2);
    state.dice[0]!.buffs.powerNext = 0;
    expect(
      getDieAttackDamage(state, state.dice[0] as PlayerDie, state.enemies[0] as Enemy, {
        c: 2,
        r: 4,
      }),
    ).toBe(BALANCE.endlessDieBaseDamage);
  });
});

describe('Slipstream', () => {
  it('grants +2 next-attack power when a Stride charge is spent', () => {
    const state = makeState({
      catalysts: ['slipstream'],
      dice: [makeDie(1, { c: 2, r: 4 }, 2, 2, { strideCharges: 1 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice[0] as PlayerDie;
    expect(die.pos).toEqual({ c: 2, r: 2 });
    expect(die.buffs.strideCharges).toBe(0);
    expect(die.buffs.powerNext).toBe(TACTIC_TUNING.slipstreamPower);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'slipstream' },
      }),
    );
  });

  it('does not trigger for a short move, a leapfrog, or positional Stride without a charge', () => {
    const shortMove = dispatchPlayerAction(
      makeState({
        catalysts: ['slipstream'],
        dice: [makeDie(1, { c: 2, r: 4 }, 2, 2, { strideCharges: 1 })],
      }),
      { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 2, r: 3 } },
    );
    expect(shortMove.state.dice[0]?.buffs.strideCharges).toBe(1);
    expect(shortMove.state.dice[0]?.buffs.powerNext).toBe(0);

    const leapfrog = dispatchPlayerAction(
      makeState({
        catalysts: ['slipstream'],
        dice: [
          makeDie(1, { c: 2, r: 4 }, 2, 2, { strideCharges: 1 }),
          makeDie(2, { c: 2, r: 3 }, 1, 1),
        ],
      }),
      { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 2, r: 2 } },
    );
    expect(leapfrog.changed).toBe(true);
    expect(leapfrog.state.dice.find((die) => die.id === 1)?.buffs.strideCharges).toBe(1);
    expect(leapfrog.state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(0);

    const positional = dispatchPlayerAction(
      makeState({
        catalysts: ['slipstream', 'coreStride'],
        dice: [makeDie(1, { c: 2, r: 4 }, 2, 2)],
      }),
      { type: 'moveDie', from: { c: 2, r: 4 }, to: { c: 2, r: 2 } },
    );
    expect(positional.changed).toBe(true);
    expect(positional.state.dice[0]?.buffs.powerNext).toBe(0);
  });
});

describe('Brutality', () => {
  const makeBrutalityState = (
    enemyOverrides: Partial<Enemy> = {},
    buffs: Partial<ReturnType<typeof emptyDieBuffs>> = {},
  ) =>
    makeState({
      catalysts: ['brutality'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1, buffs)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 0,
          ...enemyOverrides,
        }),
      ],
    });

  it('adds +2 power only against stunned enemies', () => {
    const base = BALANCE.endlessDieBaseDamage;
    const stunned = makeBrutalityState({ stunTurns: 1 });
    expect(
      getDieAttackDamage(
        stunned,
        stunned.dice[0] as PlayerDie,
        stunned.enemies[0] as Enemy,
        { c: 2, r: 4 },
      ),
    ).toBe(base + TACTIC_TUNING.brutalityPower);
    expect(previewPlayerAttack(stunned, { c: 2, r: 4 }, { c: 2, r: 3 })?.dieAttack).toBe(
      base + TACTIC_TUNING.brutalityPower,
    );

    const awake = makeBrutalityState();
    expect(
      getDieAttackDamage(
        awake,
        awake.dice[0] as PlayerDie,
        awake.enemies[0] as Enemy,
        { c: 2, r: 4 },
      ),
    ).toBe(base);

    const attackState = makeBrutalityState({ stunTurns: 1 });
    const result = dispatchPlayerAction(attackState, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.hp).toBe(
      10 - (BALANCE.endlessDieBaseDamage + TACTIC_TUNING.brutalityPower),
    );
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'brutality' },
      }),
    );
  });

  it('does not boost the hit that applies a fresh stun', () => {
    const state = makeBrutalityState({}, { stunNext: 1 });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.hp).toBe(10 - BALANCE.endlessDieBaseDamage);
    expect(result.state.enemies[0]?.stunTurns).toBeGreaterThan(0);
  });
});

describe('Battle Focus', () => {
  it('grants Resist 1 while any next-attack power buff is present', () => {
    const activeBuffs: Array<Partial<ReturnType<typeof emptyDieBuffs>>> = [
      { powerNext: 1 },
      { powerNextTurn: [{ amount: 1, expiresOnTurn: 99 }] },
      { backstabNext: 1 },
      { battleSquarePower: 1 },
      { cornerMightPower: 1 },
    ];
    for (const buffs of activeBuffs) {
      const state = makeState({ catalysts: ['battleFocus'] });
      expect(getIncomingDamage(state, makeDie(1, { c: 2, r: 3 }, 5, 5, buffs), 3)).toBe(2);
    }

    const idle = makeState({ catalysts: ['battleFocus'] });
    expect(getIncomingDamage(idle, makeDie(1, { c: 2, r: 3 }, 5, 5), 3)).toBe(3);

    const noCatalyst = makeState({});
    expect(
      getIncomingDamage(
        noCatalyst,
        makeDie(1, { c: 2, r: 3 }, 5, 5, { powerNext: 1 }),
        3,
      ),
    ).toBe(3);

    const absorbState = makeState({ catalysts: ['battleFocus'] });
    const result = absorbIncomingDamage(
      absorbState,
      makeDie(1, { c: 2, r: 3 }, 5, 5, { powerNext: 1 }),
      3,
    );
    expect(result).toMatchObject({
      damage: 2,
      resistReduced: 1,
      catalystResistReduced: 1,
    });
  });

  it('applies on enemy-phase attacks while the power buff is held', () => {
    const state = makeState({
      catalysts: ['battleFocus'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { powerNext: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 3,
          countdown: 0,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.hp).toBe(3);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'battleFocus' },
      }),
    );
  });

  it('does not apply to the counterattack after the attack spends the power buff', () => {
    const state = makeState({
      catalysts: ['battleFocus'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { powerNext: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 3,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 3 });
    if (!preview || isMultiAttackPreview(preview)) {
      throw new Error('expected melee preview');
    }
    expect(preview.returnDamage).toBe(3);

    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice[0] as PlayerDie;
    expect(die.buffs.powerNext).toBe(0);
    expect(die.hp).toBe(5 - preview.returnDamage);
  });
});

describe('Shatterplate', () => {
  const makeShatterState = (
    buffs: Partial<ReturnType<typeof emptyDieBuffs>>,
    attack = 3,
    options: { level?: number; hp?: number } = {},
  ) => {
    const level = options.level ?? 5;
    return makeState({
      catalysts: ['shatterplate'],
      dice: [makeDie(1, { c: 2, r: 4 }, level, options.hp ?? level, buffs)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack,
          countdown: 0,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
  };

  it('grants +3 next-attack power when Armor drops to 0, including formation Armor', () => {
    const state = makeShatterState({ armor: 3 });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    const die = state.dice[0] as PlayerDie;
    expect(die.buffs.armor).toBe(0);
    expect(die.hp).toBe(5);
    expect(die.buffs.powerNext).toBe(TACTIC_TUNING.shatterplatePower);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'shatterplate' },
      }),
    );

    const formation = makeShatterState({ shieldWallArmor: 3 });
    runEnemyPhase(formation, []);
    expect(formation.dice[0]?.buffs.shieldWallArmor).toBe(0);
    expect(formation.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.shatterplatePower);
  });

  it('does not trigger on partial armor loss, deflection, empty armor, or a lethal hit', () => {
    const partial = makeShatterState({ armor: 5 });
    runEnemyPhase(partial, []);
    expect(partial.dice[0]?.buffs.armor).toBe(2);
    expect(partial.dice[0]?.buffs.powerNext).toBe(0);

    const deflected = makeShatterState({ armor: 4, deflectCharges: 1 });
    runEnemyPhase(deflected, []);
    expect(deflected.dice[0]?.buffs.armor).toBe(4);
    expect(deflected.dice[0]?.buffs.powerNext).toBe(0);

    const unarmored = makeShatterState({});
    runEnemyPhase(unarmored, []);
    expect(unarmored.dice[0]?.hp).toBe(5 - 3);
    expect(unarmored.dice[0]?.buffs.powerNext).toBe(0);

    const lethal = makeShatterState({ armor: 1 }, 3, { level: 1, hp: 1 });
    const events: GameEvent[] = [];
    runEnemyPhase(lethal, events);
    expect(lethal.dice).toHaveLength(0);
    expect(events).not.toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'shatterplate' },
      }),
    );
  });
});

describe('Thornplate', () => {
  it('deals 1 damage to every enemy 8-adjacent when Armor absorbs a hit', () => {
    const state = makeState({
      catalysts: ['thornplate'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 2 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 0,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
        makeEnemy('grunt', 2, { c: 1, r: 4 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 3, { c: 4, r: 1 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.hp).toBe(5);
    expect(state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(
      5 - BALANCE.endlessDieBaseDamage - TACTIC_TUNING.thornplateDamage,
    );
    expect(state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(
      5 - TACTIC_TUNING.thornplateDamage,
    );
    expect(state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(5);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'thornplate' }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'thornplate' },
      }),
    );
  });

  it('requires Armor to absorb damage', () => {
    const state = makeState({
      catalysts: ['thornplate'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 2, deflectCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 5,
          maxHp: 5,
          attack: 2,
          countdown: 0,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
        makeEnemy('grunt', 2, { c: 1, r: 4 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
      ],
    });
    runEnemyPhase(state, []);
    expect(state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(5);
  });

  it('handles a hit that kills a nearby enemy mid-resolution', () => {
    const state = makeState({
      catalysts: ['thornplate'],
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 2,
          maxHp: 2,
          attack: 1,
          countdown: 0,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.hp).toBe(5);
    expect(state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'thornplate' }),
    );
  });
});

describe('War Drums', () => {
  it('gives nearby dice +2 next-turn power after a kill within Manhattan 2', () => {
    const state = makeState({
      catalysts: ['warDrums'],
      dice: [
        makeDie(1, { c: 2, r: 4 }, 2, 2),
        makeDie(2, { c: 0, r: 3 }, 1, 1),
        makeDie(3, { c: 0, r: 0 }, 1, 1),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 2, attack: 1, countdown: 2 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const killer = result.state.dice.find((die) => die.id === 1)!;
    const within2 = result.state.dice.find((die) => die.id === 2)!;
    const far = result.state.dice.find((die) => die.id === 3)!;
    expect(killer.buffs.powerNextTurn).toEqual([
      { amount: TACTIC_TUNING.warDrumsPower, expiresOnTurn: 2 },
    ]);
    expect(within2.buffs.powerNextTurn).toEqual([
      { amount: TACTIC_TUNING.warDrumsPower, expiresOnTurn: 2 },
    ]);
    expect(far.buffs.powerNextTurn).toEqual([]);
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'warDrums' },
      }),
    );
  });
});

describe('Razor Plate', () => {
  it('deals 1 damage to 8-adjacent enemies when Armor is gained', () => {
    const state = makeState({
      catalysts: ['razorPlate', 'centerpiece'],
      dice: [makeDie(1, { c: 2, r: 3 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(9);
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'enemyDamaged', cause: 'razorPlate' }),
    );
  });

  it('fires on formation Armor refresh increases but not when re-applying the same value', () => {
    const state = makeState({
      catalysts: ['razorPlate', 'shieldWall'],
      dice: [
        makeDie(1, { c: 0, r: 2 }, 5, 5),
        makeDie(2, { c: 1, r: 2 }, 5, 5),
        makeDie(3, { c: 2, r: 2 }, 5, 5),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 0, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 99 }),
      ],
    });
    const first = resolveEnemyPhase(state);
    expect(first.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(8);
    const second = resolveEnemyPhase(first.state);
    expect(second.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(8);
  });
});

describe('Hazard damage vs armor', () => {
  it('bypasses Armor and Resist but Deflect still negates the hit', () => {
    const hazard = {
      id: 1,
      kind: 'poison' as const,
      pos: { c: 1, r: 3 },
      turnsLeft: 4,
      damage: 1,
      createdAtAction: 0,
    };
    const armored = makeState({
      tempCatalysts: ['ironhide'],
      dice: [makeDie(1, { c: 1, r: 3 }, 3, 3, { armor: 4 })],
      hazards: [hazard],
      enemies: [makeEnemy('grunt', 1, { c: 4, r: 0 }, { countdown: 99 })],
    });
    runEnemyPhase(armored, []);
    expect(armored.dice[0]?.hp).toBe(2);
    expect(armored.dice[0]?.buffs.armor).toBe(4);

    const deflected = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 3, 3, { deflectCharges: 1, armor: 4 })],
      hazards: [hazard],
      enemies: [makeEnemy('grunt', 1, { c: 4, r: 0 }, { countdown: 99 })],
    });
    runEnemyPhase(deflected, []);
    expect(deflected.dice[0]?.hp).toBe(3);
    expect(deflected.dice[0]?.buffs.deflectCharges).toBe(0);
  });
});

describe('Leapfrog Attack', () => {
  const baseState = (overrides: Partial<GameState> = {}) =>
    makeState({
      catalysts: ['leapfrogAttack'],
      dice: [makeDie(1, { c: 2, r: 4 }, 1, 1), makeDie(2, { c: 2, r: 3 }, 1, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 5, maxHp: 5, attack: 0 })],
      ...overrides,
    });

  it('lets a die attack an enemy 2 cells away by leaping over a friendly die', () => {
    const state = baseState();
    const preview = previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 2 });
    expect(preview?.kind).toBe('leapfrog');
    expect(preview?.dieAttack).toBe(1 + TACTIC_TUNING.leapfrogAttackPower);
  });

  it('requires the catalyst', () => {
    const state = baseState({ catalysts: [] });
    expect(previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 2 })).toBeNull();
  });

  it('requires an adjacent friendly die or Core to leap over', () => {
    const state = baseState({ dice: [makeDie(1, { c: 2, r: 4 }, 1, 1)] });
    expect(previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 2 })).toBeNull();
  });

  it('doubles the bonus with Leapfrog Mastery', () => {
    const state = baseState({ catalysts: ['leapfrogAttack', 'leapfrogMastery'] });
    const preview = previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 2 });
    expect(preview?.dieAttack).toBe(1 + TACTIC_TUNING.leapfrogAttackPower * 2);
  });

  it('advances into the enemy cell on a kill', () => {
    const state = baseState({
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 2, maxHp: 2, attack: 0 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies).toHaveLength(0);
    expect(result.state.dice.find((die) => die.id === 1)?.pos).toEqual({ c: 2, r: 2 });
    const battle = result.events.find((event) => event.type === 'battle');
    expect(battle).toMatchObject({ attackKind: 'leapfrog', dieTo: { c: 2, r: 2 } });
  });

  it('returns to its original space when the enemy survives', () => {
    const state = baseState();
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(3);
    expect(result.state.dice.find((die) => die.id === 1)?.pos).toEqual({ c: 2, r: 4 });
    const battle = result.events.find((event) => event.type === 'battle');
    expect(battle).toMatchObject({ attackKind: 'leapfrog', dieTo: null });
    expect(result.events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'catalyst', id: 'leapfrogAttack' },
      }),
    );
  });

  it('counts as a leapfrog for leapfrog catalysts and the leapfrog counter', () => {
    const state = baseState({ catalysts: ['leapfrogAttack', 'leapfrogMomentum'] });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 2 },
    });
    expect(result.state.catalystCounters.leapfrogs).toBe(1);
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(
      TACTIC_TUNING.leapfrogMomentumPower,
    );
  });

  it('is a valid attack target and can be triggered by a swipe toward the hopped die', () => {
    const state = baseState();
    expect(getValidAttackTargets(state, { c: 2, r: 4 })).toContainEqual({ c: 2, r: 2 });
    expect(findAttackTargetInDirection(state, { c: 2, r: 4 }, { c: 0, r: -1 })).toEqual({
      c: 2,
      r: 2,
    });
  });
});

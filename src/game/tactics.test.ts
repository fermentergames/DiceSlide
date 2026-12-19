import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE, COMBAT_TUNING, ENEMY_STATS, GRID_PRESETS } from './balance';
import { getDieAttackDamage, getIncomingDamage, previewPlayerAttack } from './combat';
import { getCorePos } from './grid';
import { canMoveDie } from './movement';
import { createInitialState, dispatch, dispatchPlayerAction, resolveEnemyPhase, runEnemyPhase } from './rules';
import {
  addNextTurnPower,
  applyTactic,
  emptyDieBuffs,
  getDieAbilities,
  getNextTurnPower,
  getTacticOffers,
  hasCatalyst,
  TACTIC_DEFS,
  TACTIC_TUNING,
  type CatalystId,
  type DieBuffs,
} from './tactics';
import type { Enemy, EnemyKind, GameEvent, GameState, PlayerDie, Pos } from './types';

function makeDie(
  id: number,
  pos: Pos,
  level = 1,
  hp = level,
  buffs: Partial<DieBuffs> = {},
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
    countdown: stats.speed,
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
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, wardNext: 0 },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    terrain: [],
    rack: base.rack,
    catalysts: [],
    pendingTacticOffers: null,
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    ...overrides,
  };
}

function dummyEnemy(pos: Pos = { c: 4, r: 0 }): Enemy {
  return makeEnemy('grunt', 999, pos, { hp: 99, maxHp: 99, attack: 0, countdown: 5 });
}

const allCatalystIds = TACTIC_DEFS.filter((def) => def.category === 'catalyst').map(
  (def) => def.id as CatalystId,
);

beforeEach(() => {
  COMBAT_TUNING.safeWindow = true;
});

describe('tactic offers', () => {
  it('rolls three deterministic offers from the mixed pool', () => {
    const state = makeState({ seed: 77 });
    const first = getTacticOffers(state);
    expect(first).toHaveLength(TACTIC_TUNING.offerCount);
    expect(getTacticOffers(state)).toEqual(first);
    for (const id of first) {
      expect(TACTIC_DEFS.some((def) => def.id === id)).toBe(true);
    }
  });

  it('excludes owned catalysts while repeatable tactics keep the pool alive', () => {
    const state = makeState({ catalysts: allCatalystIds });
    const offers = getTacticOffers(state);
    expect(offers).toHaveLength(3);
    expect(offers.every((id) => !allCatalystIds.includes(id as CatalystId))).toBe(true);
  });

  it('filters unusable field cards from offers', () => {
    const fullRack = Array.from({ length: BALANCE.rackSlots }, () => ({ die: 3, fillTurns: 0 }));
    for (let seed = 1; seed <= 25; seed += 1) {
      const state = makeState({
        seed,
        catalysts: allCatalystIds,
        core: { pos: { c: 2, r: 5 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, wardNext: 0 },
        dice: [makeDie(1, { c: 1, r: 3 }, 3, 3)],
        hazards: [],
        rack: fullRack,
      });
      const offers = getTacticOffers(state);
      expect(offers).not.toContain('fieldRepair');
      expect(offers).not.toContain('fieldMending');
      expect(offers).not.toContain('hazardPurge');
      expect(offers).not.toContain('rackSurge');
      expect(offers).not.toContain('loadedDice');
    }
  });
});

describe('commands, abilities, and field cards', () => {
  it('applies commands to current live dice only', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 3, 3), makeDie(2, { c: 2, r: 3 }, 2, 1)],
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    applyTactic(state, 'battleCry', []);
    expect(state.dice.every((die) => die.buffs.powerNext === TACTIC_TUNING.battleCryPower)).toBe(true);

    const placed = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 1, r: 4 },
    });
    expect(placed.changed).toBe(true);
    const newDie = placed.state.dice.find((die) => die.pos.c === 1 && die.pos.r === 4);
    expect(newDie?.buffs.powerNext).toBe(0);
  });

  it('applies unconditional and conditional command buffs', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 3 }, 3, 3),
        makeDie(2, { c: 1, r: 3 }, 2, 1),
        makeDie(3, { c: 2, r: 3 }, 1, 1),
      ],
    });
    applyTactic(state, 'bulwark', []);
    expect(state.dice.every((die) => die.buffs.blockNext === TACTIC_TUNING.bulwarkBlock)).toBe(true);
    applyTactic(state, 'aegis', []);
    expect(state.dice.every((die) => die.buffs.wardNext === TACTIC_TUNING.aegisWard)).toBe(true);
    applyTactic(state, 'staggeringBlow', []);
    expect(state.dice.every((die) => die.buffs.staggerNext === TACTIC_TUNING.staggeringDelay)).toBe(true);
    applyTactic(state, 'leechingStrike', []);
    expect(state.dice.every((die) => die.buffs.leechNext === TACTIC_TUNING.leechingStrikeHeal)).toBe(true);
    applyTactic(state, 'backstab', []);
    expect(state.dice.every((die) => die.buffs.backstabNext === TACTIC_TUNING.backstabPower)).toBe(true);

    applyTactic(state, 'freshEdge', []);
    expect(state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(TACTIC_TUNING.freshEdgePower);
    expect(state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(0);
    expect(state.dice.find((die) => die.id === 3)?.buffs.powerNext).toBe(TACTIC_TUNING.freshEdgePower);

    applyTactic(state, 'sharpenedPips', []);
    expect(state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(
      TACTIC_TUNING.freshEdgePower + TACTIC_TUNING.sharpenedPipsPower,
    );
    expect(state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(0);

    applyTactic(state, 'rally', []);
    expect(state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(TACTIC_TUNING.rallyPower);
    expect(state.dice.find((die) => die.id === 3)?.buffs.powerNext).toBe(
      TACTIC_TUNING.freshEdgePower + TACTIC_TUNING.rallyPower,
    );
    expect(state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(
      TACTIC_TUNING.freshEdgePower + TACTIC_TUNING.sharpenedPipsPower,
    );
  });

  it('heals all live dice with Field Mending', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 3 }, 4, 1), makeDie(2, { c: 1, r: 3 }, 2, 2)],
    });
    applyTactic(state, 'fieldMending', []);
    expect(state.dice[0]?.hp).toBe(4);
    expect(state.dice[1]?.hp).toBe(2);
  });

  it('grants level-gated movement and attack charges', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 3 }, 1, 1),
        makeDie(2, { c: 1, r: 3 }, 2, 2),
        makeDie(3, { c: 2, r: 3 }, 3, 3),
      ],
    });
    applyTactic(state, 'windStep', []);
    applyTactic(state, 'longReach', []);
    applyTactic(state, 'piercingTips', []);
    for (const die of state.dice) {
      expect(die.buffs.strideCharges).toBe(1);
      expect(die.buffs.diagonalCharges).toBe(1);
      expect(die.buffs.pierceCharges).toBe(1);
    }
    expect(getDieAbilities(state, state.dice[0] as PlayerDie)).toMatchObject({
      jump: true,
      diagonal: false,
      pierce: false,
      strideDistance: TACTIC_TUNING.tempStrideDistance,
    });
    expect(getDieAbilities(state, state.dice[1] as PlayerDie)).toMatchObject({
      diagonal: true,
      pierce: false,
    });
    expect(getDieAbilities(state, state.dice[2] as PlayerDie)).toMatchObject({
      diagonal: true,
      pierce: true,
    });
  });

  it('spends stride charges only on special moves', () => {
    const normal = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3, { strideCharges: 1 })],
      core: { pos: { c: 2, r: 5 }, hp: 10, maxHp: 10, wardNext: 0 },
    });
    const moved = dispatchPlayerAction(normal, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(moved.changed).toBe(true);
    expect(moved.state.dice[0]?.buffs.strideCharges).toBe(1);

    const stride = makeState({
      dice: [makeDie(1, { c: 2, r: 1 }, 3, 3, { strideCharges: 1 })],
    });
    expect(canMoveDie(stride, { c: 2, r: 1 }, { c: 2, r: 4 })).toBe(true);
    const strided = dispatchPlayerAction(stride, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 4 },
    });
    expect(strided.state.dice[0]?.pos).toEqual({ c: 2, r: 4 });
    expect(strided.state.dice[0]?.buffs.strideCharges).toBe(0);
  });

  it('gives every endless die default Leapfrog without a charge', () => {
    const overDie = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1), makeDie(2, { c: 2, r: 3 }, 1)],
    });
    expect(canMoveDie(overDie, { c: 2, r: 2 }, { c: 2, r: 4 })).toBe(true);

    const overCore = makeState({
      core: { pos: { c: 2, r: 2 }, hp: 10, maxHp: 10, wardNext: 0 },
      dice: [makeDie(1, { c: 2, r: 1 }, 1)],
    });
    expect(canMoveDie(overCore, { c: 2, r: 1 }, { c: 2, r: 3 })).toBe(true);
  });

  it('implements rack, Core, and hazard field cards', () => {
    const state = makeState({
      rack: [
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 2 },
        { die: null, fillTurns: 2 },
      ],
      core: { pos: { c: 2, r: 5 }, hp: 4, maxHp: 10, wardNext: 0 },
      hazards: [
        { id: 40, kind: 'fire', pos: { c: 0, r: 3 }, turnsLeft: 2, damage: 1, createdAtAction: 0 },
        { id: 41, kind: 'poison', pos: { c: 2, r: 3 }, turnsLeft: 3, damage: 2, createdAtAction: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'rackSurge', events);
    expect(state.rack[0]?.fillTurns).toBe(1);
    expect(state.rack[1]?.die).not.toBeNull();
    expect(state.rack[2]?.die).not.toBeNull();
    expect(events.filter((event) => event.type === 'rackSlotFilled')).toHaveLength(2);

    const loaded = makeState({ rack: [{ die: null, fillTurns: 0 }, { die: 1, fillTurns: 0 }, { die: 2, fillTurns: 0 }] });
    const loadedEvents: GameEvent[] = [];
    applyTactic(loaded, 'loadedDice', loadedEvents);
    expect(loaded.rack[0]).toEqual({ die: 3, fillTurns: 0 });
    expect(loadedEvents).toContainEqual({ type: 'rackSlotFilled', slot: 0, value: 3 });

    applyTactic(state, 'coreWard', []);
    expect(state.core.wardNext).toBe(1);
    applyTactic(state, 'fieldRepair', []);
    expect(state.core.hp).toBe(8);
    const purgeEvents: GameEvent[] = [];
    applyTactic(state, 'hazardPurge', purgeEvents);
    expect(state.hazards).toEqual([]);
    expect(purgeEvents.filter((event) => event.type === 'hazardExpired')).toHaveLength(2);
  });
});

describe('temporary buff lifecycle', () => {
  it('consumes next-attack buffs once after a Pierce attack applies to every target', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3, { powerNext: TACTIC_TUNING.battleCryPower, pierceCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 2, { c: 1, r: 2 }, { hp: 20, maxHp: 20, countdown: 2 }),
        makeEnemy('grunt', 3, { c: 3, r: 2 }, { hp: 20, maxHp: 20, countdown: 2 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    const event = result.events.find((candidate) => candidate.type === 'pierce');
    expect(event?.type).toBe('pierce');
    if (event?.type === 'pierce') {
      expect(event.targets.map((target) => target.attackDamage)).toEqual([5, 5]);
    }
    expect(result.state.dice[0]?.buffs.powerNext).toBe(0);
    expect(result.state.dice[0]?.buffs.pierceCharges).toBe(0);
  });

  it('keeps next-attack power through ordinary moves', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2, { powerNext: 4 })],
    });
    const moved = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 3 },
      to: { c: 2, r: 3 },
    });
    expect(moved.state.dice[0]?.buffs.powerNext).toBe(4);
  });

  it('applies and consumes a next-turn attack buff on the immediately following turn', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 4 }, { hp: 20, maxHp: 20, countdown: 3 })],
      actionsTaken: 0,
    });
    addNextTurnPower(state.dice[0] as PlayerDie, 4, 1);
    const preview = previewPlayerAttack(state, { c: 2, r: 3 }, { c: 2, r: 4 });
    expect(preview).toMatchObject({ dieAttack: 5 });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.hp).toBe(15);
    expect(result.state.dice[0]?.buffs.powerNextTurn).toEqual([]);
  });

  it('expires an unused next-turn attack buff after that turn ends', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [dummyEnemy()],
      actionsTaken: 0,
    });
    addNextTurnPower(state.dice[0] as PlayerDie, 4, 1);
    const result = dispatch(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.buffs.powerNextTurn).toEqual([]);
  });

  it('reduces the next hit with Block and triggers Counterweight', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { blockNext: 4 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
      catalysts: ['counterweight', 'bloodiedFury'],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice[0]).toMatchObject({ hp: 5, buffs: { blockNext: 0, wardNext: 0 } });
    expect(result.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.counterweightPower);
  });

  it('uses Ward before Block and triggers Bloodied Fury when damage gets through', () => {
    const warded = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { wardNext: 1, blockNext: 4 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
    });
    expect(getIncomingDamage(warded, warded.dice[0] as PlayerDie, 3)).toBe(0);
    expect(warded.dice[0]?.buffs.wardNext).toBe(1);
    const wardResult = dispatch(warded, { type: 'wait' });
    expect(wardResult.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { wardNext: 0, blockNext: 4 },
    });

    const wounded = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
      catalysts: ['bloodiedFury'],
    });
    const woundResult = dispatch(wounded, { type: 'wait' });
    expect(woundResult.state.dice[0]?.hp).toBe(3);
    expect(woundResult.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.bloodiedFuryPower);
  });

  it('consumes Ward on a hazard tick before Block', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5, 5, { wardNext: 1, blockNext: 4 })],
      enemies: [dummyEnemy()],
      hazards: [
        { id: 50, kind: 'poison', pos: { c: 2, r: 3 }, turnsLeft: 3, damage: 2, createdAtAction: 0 },
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { wardNext: 0, blockNext: 4 },
    });
  });

  it('combines buffs uncapped when dice merge', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 3 }, 2, 2, {
          powerNext: 4,
          powerNextTurn: [{ amount: 2, expiresOnTurn: 2 }],
        }),
        makeDie(2, { c: 3, r: 3 }, 2, 2, {
          powerNext: 4,
          powerNextTurn: [{ amount: 3, expiresOnTurn: 2 }],
        }),
      ],
      catalysts: ['mergePulse'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 3 },
      to: { c: 3, r: 3 },
    });
    expect(result.changed).toBe(true);
    const merged = result.state.dice[0] as PlayerDie;
    expect(merged).toMatchObject({ level: 3, hp: 3 });
    expect(merged.buffs.powerNext).toBe(8);
    expect(getNextTurnPower(merged)).toBe(
      2 + 3 + TACTIC_TUNING.mergePulsePower,
    );
  });
});

describe('catalysts', () => {
  it('triggers Leapfrog Momentum, Shockwave, and Vitality on default jumps', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 1 }, 3, 1),
        makeDie(2, { c: 2, r: 2 }, 3, 1),
      ],
      catalysts: ['leapfrogMomentum', 'leapfrogShockwave', 'leapfrogVitality'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const hopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(jumper.pos).toEqual({ c: 2, r: 3 });
    expect(jumper.hp).toBe(3);
    expect(hopped.hp).toBe(3);
    expect(jumper.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
    expect(hopped.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogShockwavePower);
  });

  it('jumping over the Core triggers jumper-only effects', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 2 }, hp: 10, maxHp: 10, wardNext: 0 },
      dice: [makeDie(1, { c: 2, r: 1 }, 3, 1)],
      catalysts: ['leapfrogMomentum', 'leapfrogVitality'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice[0] as PlayerDie;
    expect(jumper.hp).toBe(3);
    expect(jumper.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
  });

  it('triggers High Ground on attacks from a smaller row and Plunge heals after surviving', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 2)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, countdown: 2 }),
      ],
      catalysts: ['highGround', 'plunge'],
    });
    const above = state.enemies[0] as Enemy;
    expect(getDieAttackDamage(state, state.dice[0] as PlayerDie, above, { c: 2, r: 2 })).toBe(
      1 + TACTIC_TUNING.highGroundBonus,
    );
    const belowPreview = previewPlayerAttack(state, { c: 2, r: 2 }, { c: 2, r: 3 });
    expect(belowPreview).toMatchObject({ dieAttack: 3 });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.hp).toBe(20 - 1 - TACTIC_TUNING.highGroundBonus);
    expect(result.state.dice[0]?.hp).toBe(4);
  });

  it('does not apply High Ground when attacking upward', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 4, 4)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 20, maxHp: 20, countdown: 2 }),
      ],
      catalysts: ['highGround'],
    });
    expect(
      getDieAttackDamage(state, state.dice[0] as PlayerDie, state.enemies[0] as Enemy, {
        c: 2,
        r: 3,
      }),

    ).toBe(1);
  });

  it('triggers Executioner’s Chain, Rampage, Opportunist, and Keen Edge after a kill', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 })],
      catalysts: ['executionersChain', 'rampage', 'opportunist', 'keenEdge'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice[0] as PlayerDie;
    expect(die.pos).toEqual({ c: 2, r: 3 });
    expect(die.buffs.powerNext).toBe(
      TACTIC_TUNING.executionersChainPower +
        TACTIC_TUNING.rampagePower +
        TACTIC_TUNING.opportunistPower +
        TACTIC_TUNING.keenEdgePower,
    );
  });

  it('triggers Soul Harvest for dice adjacent to a dying enemy', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 3, 3),
        makeDie(2, { c: 1, r: 3 }, 2, 2),
      ],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 })],
      catalysts: ['soulHarvest'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const ally = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(ally.buffs.powerNext).toBe(TACTIC_TUNING.soulHarvestPower);
  });

  it('triggers Death Throes and Vengeance when a friendly die dies', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 3 }, 1, 1),
        makeDie(2, { c: 2, r: 4 }, 2, 2),
        makeDie(3, { c: 0, r: 1 }, 2, 2),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, {
          hp: 10,
          maxHp: 10,
          attack: 3,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
      catalysts: ['deathThroes', 'vengeance'],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice.some((die) => die.id === 1)).toBe(false);
    const adjacent = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    const far = result.state.dice.find((die) => die.id === 3) as PlayerDie;
    expect(adjacent.buffs.powerNext).toBe(
      TACTIC_TUNING.deathThroesPower + TACTIC_TUNING.vengeancePower,
    );
    expect(far.buffs.powerNext).toBe(TACTIC_TUNING.vengeancePower);
  });

  it('triggers Placement Guard on rack placement', () => {
    const state = makeState({
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
      catalysts: ['placementGuard'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 1, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]?.buffs.blockNext).toBe(TACTIC_TUNING.placementGuardBlock);
  });

  it('triggers Core Plating on wave clear', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 5, maxHp: 10, wardNext: 0 },
      enemies: [],
      catalysts: ['corePlating'],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.phase).toBe('reward');
    expect(result.state.core).toMatchObject({ hp: 8, maxHp: 11 });
    expect(hasCatalyst(result.state, 'corePlating')).toBe(true);
  });

  it('lets Core Ward negate the next Core damaging hit', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 10, maxHp: 10, wardNext: 1 },
      enemies: [
        makeEnemy('cross', 1, { c: 2, r: 4 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 1,
          intent: { kind: 'cross' },
        }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.core.hp).toBe(10);
    expect(state.core.wardNext).toBe(0);
  });
});

describe('new endless power, stride, and extra-action catalysts', () => {
  it('uses 1 base power in endless and scales with Heavy Pips and Last Stand', () => {
    const matchup = (level: number, hp: number, catalysts: CatalystId[], extra: Partial<GameState> = {}) => {
      const state = makeState({
        dice: [makeDie(1, { c: 2, r: 2 }, level, hp)],
        enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, countdown: 2 })],
        catalysts,
        ...extra,
      });
      return getDieAttackDamage(
        state,
        state.dice[0] as PlayerDie,
        state.enemies[0] as Enemy,
        { c: 2, r: 2 },
      );
    };

    expect(matchup(3, 3, [])).toBe(1);
    expect(matchup(3, 3, ['heavyPips'])).toBe(2);
    expect(matchup(2, 2, ['heavyPips'])).toBe(1);
    expect(matchup(3, 1, ['lastStand'])).toBe(3);
    expect(matchup(3, 1, ['heavyPips', 'lastStand'])).toBe(4);
    expect(matchup(3, 3, [], { puzzleId: 'legacy', labMode: false })).toBe(3);
    expect(matchup(3, 3, [], { puzzleId: null, labMode: true })).toBe(3);
  });

  it('grants stride to the jumper and hopped-over die from Leapfrog Step and Relay', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 1 }, 3, 1),
        makeDie(2, { c: 2, r: 2 }, 3, 1),
      ],
      catalysts: ['leapfrogStep', 'leapfrogRelay'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const hopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(jumper.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges);
    expect(hopped.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges);
  });

  it('grants Recovery Stride after a die takes damage and survives', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
      catalysts: ['recoveryStride'],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice[0]?.hp).toBe(3);
    expect(result.state.dice[0]?.buffs.strideCharges).toBe(TACTIC_TUNING.recoveryStrideCharges);
  });

  it('grants distance-5 stride near the Core or in corners and allows corner diagonal moves', () => {
    const coreState = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 3)],
      catalysts: ['coreStride'],
    });
    expect(getDieAbilities(coreState, coreState.dice[0] as PlayerDie)).toMatchObject({
      stride: true,
      strideDistance: TACTIC_TUNING.positionalStrideDistance,
    });

    const cornerState = makeState({
      dice: [makeDie(1, { c: 0, r: 0 }, 3, 3)],
      catalysts: ['cornerStride', 'cornerCut'],
    });
    expect(getDieAbilities(cornerState, cornerState.dice[0] as PlayerDie)).toMatchObject({
      stride: true,
      strideDistance: TACTIC_TUNING.positionalStrideDistance,
    });
    expect(canMoveDie(cornerState, { c: 0, r: 0 }, { c: 1, r: 1 })).toBe(true);

    const nonCorner = makeState({
      dice: [makeDie(1, { c: 1, r: 1 }, 3, 3)],
      catalysts: ['cornerCut'],
    });
    expect(canMoveDie(nonCorner, { c: 1, r: 1 }, { c: 2, r: 2 })).toBe(false);
  });

  it('skips the enemy phase while extra actions remain', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 3,
          maxHp: 3,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
        }),
      ],
      extraActions: 1,
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.extraActions).toBe(0);
    expect(result.state.dice[0]?.hp).toBe(3);
    expect(result.state.enemies[0]).toMatchObject({ pos: { c: 2, r: 3 }, countdown: 1 });
    expect(result.events.some((event) => event.type === 'extraActionSpent')).toBe(true);
    expect(result.events.some((event) => event.type === 'battle')).toBe(false);
  });

  it('applies Head Start and Wave Runner when the next wave spawns', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['battleCry'],
      catalysts: ['headStart', 'waveRunner'],
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 3)],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'battleCry' });
    expect(result.changed).toBe(true);
    expect(result.state.extraActions).toBe(TACTIC_TUNING.headStartExtraActions);
    expect(result.state.dice[0]?.buffs.strideCharges).toBe(
      TACTIC_TUNING.waveRunnerStrideCharges,
    );
  });

  it('grants Kill Chain extra actions on player-initiated kills', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 })],
      catalysts: ['killChain'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.extraActions).toBe(TACTIC_TUNING.killChainExtraActions);
  });

  it('grants Core Surge an extra action on a damaging Core hit', () => {
    const state = makeState({
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 3,
          maxHp: 3,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 5 }] },
        }),
      ],
      catalysts: ['coreSurge'],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.core.hp).toBe(8);
    expect(result.state.extraActions).toBe(TACTIC_TUNING.coreSurgeExtraActions);
  });
});

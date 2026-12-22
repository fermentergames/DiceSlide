import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE, COMBAT_TUNING, ENEMY_STATS, GRID_PRESETS } from './balance';
import { absorbIncomingDamage, getDieAttackDamage, getIncomingDamage, previewPlayerAttack } from './combat';
import { getCorePos } from './grid';
import { canMoveDie } from './movement';
import { createInitialState, dispatch, dispatchPlayerAction, resolveEnemyPhase, runEnemyPhase } from './rules';
import {
  addNextTurnPower,
  applyTactic,
  COMMAND_POWER_BY_RARITY,
  emptyDieBuffs,
  getDieAbilities,
  getDieBasePower,
  getDiePersistentPowerBonus,
  getNextTurnPower,
  getTacticDef,
  getTacticOffers,
  getTempCatalystDamageReduction,
  getTempCatalystLeechHeal,
  hasCatalyst,
  hasTempCatalyst,
  isTacticAvailable,
  TACTIC_DEFS,
  TACTIC_RARITY_LABELS,
  TACTIC_RARITY_WEIGHTS,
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
  it('rolls three deterministic, unique offers from the mixed pool', () => {
    const state = makeState({ seed: 77 });
    const first = getTacticOffers(state);
    expect(first).toHaveLength(TACTIC_TUNING.offerCount);
    expect(new Set(first).size).toBe(first.length);
    expect(getTacticOffers(state)).toEqual(first);
    for (const id of first) {
      expect(TACTIC_DEFS.some((def) => def.id === id)).toBe(true);
    }
  });

  it('guarantees catalyst and non-catalyst offers while both pools remain', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      for (let waveIndex = 0; waveIndex < 8; waveIndex += 1) {
        const offers = getTacticOffers(makeState({ seed, waveIndex }));
        expect(offers).toHaveLength(3);
        expect(new Set(offers).size).toBe(3);
        expect(offers.some((id) => getTacticDef(id).category === 'catalyst')).toBe(true);
        expect(offers.some((id) => getTacticDef(id).category !== 'catalyst')).toBe(true);
      }
    }
  });

  it('excludes owned catalysts and fills all offers from repeatable tactics', () => {
    const state = makeState({ catalysts: allCatalystIds });
    const offers = getTacticOffers(state);
    expect(offers).toHaveLength(3);
    expect(new Set(offers).size).toBe(3);
    expect(offers.every((id) => !allCatalystIds.includes(id as CatalystId))).toBe(true);
  });

  it('assigns complete, valid rarity metadata', () => {
    expect(new Set(TACTIC_DEFS.map((def) => def.id)).size).toBe(TACTIC_DEFS.length);
    for (const def of TACTIC_DEFS) {
      expect(TACTIC_RARITY_LABELS[def.rarity]).toBeTruthy();
      expect(TACTIC_RARITY_WEIGHTS[def.rarity]).toBeGreaterThan(0);
    }
  });

  it('offers Rack Tune only while a ready rack die below 3 exists', () => {
    const rackTune = TACTIC_DEFS.find((def) => def.id === 'rackTune');
    if (!rackTune) {
      throw new Error('Expected Rack Tune definition');
    }
    const upgradeable = makeState({
      rack: [
        { die: 2, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    expect(isTacticAvailable(upgradeable, rackTune)).toBe(true);

    const maxed = makeState({
      rack: [
        { die: 3, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    expect(isTacticAvailable(maxed, rackTune)).toBe(false);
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
      expect(offers).not.toContain('rackSurge');
      expect(offers).not.toContain('loadedDice');
      expect(offers).not.toContain('rackTune');
    }
  });
});

describe('commands and field cards', () => {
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

  it('promotes all live dice below level 3 with Field Promotion', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 3 }, 1, 1),
        makeDie(2, { c: 1, r: 3 }, 2, 1, { powerNext: 3 }),
        makeDie(3, { c: 2, r: 3 }, 3, 3),
        makeDie(4, { c: 3, r: 3 }, 4, 2),
      ],
      rack: [
        { die: 1, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    applyTactic(state, 'fieldPromotion', []);
    expect(state.dice.map((die) => ({ level: die.level, hp: die.hp }))).toEqual([
      { level: 2, hp: 2 },
      { level: 3, hp: 3 },
      { level: 3, hp: 3 },
      { level: 4, hp: 2 },
    ]);
    expect(state.dice[1]?.buffs.powerNext).toBe(3);
    expect(state.rack[0]?.die).toBe(1);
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

  it('implements rack, Core, and Field Repair cards', () => {
    const state = makeState({
      rack: [
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 2 },
        { die: null, fillTurns: 2 },
      ],
      core: { pos: { c: 2, r: 5 }, hp: 4, maxHp: 10, wardNext: 0 },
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
      expect(event.targets.map((target) => target.attackDamage)).toEqual([
        BALANCE.endlessDieBaseDamage + TACTIC_TUNING.battleCryPower,
        BALANCE.endlessDieBaseDamage + TACTIC_TUNING.battleCryPower,
      ]);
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

  it('treats every friendly die crossed by Stride as hopped while jumper rewards trigger once', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 2 }, 5, 1, { strideCharges: 1 }),
        makeDie(2, { c: 1, r: 2 }, 3, 1),
        makeDie(3, { c: 2, r: 2 }, 3, 1),
      ],
      catalysts: [
        'leapfrogMomentum',
        'leapfrogShockwave',
        'leapfrogVitality',
        'leapfrogStep',
        'leapfrogRelay',
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    const mover = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const firstHopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    const secondHopped = result.state.dice.find((die) => die.id === 3) as PlayerDie;
    expect(mover.pos).toEqual({ c: 3, r: 2 });
    expect(mover.hp).toBe(4);
    expect(mover.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
    expect(mover.buffs.strideCharges).toBe(1);
    for (const hopped of [firstHopped, secondHopped]) {
      expect(hopped.hp).toBe(3);
      expect(hopped.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogShockwavePower);
      expect(hopped.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges);
    }
  });

  it('treats Stride across the Core as Leapfrog and spends a pre-existing charge before Step', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 5 }, 5, 1, { strideCharges: 1 })],
      catalysts: ['leapfrogMomentum', 'leapfrogVitality', 'leapfrogStep'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 5 },
      to: { c: 3, r: 5 },
    });
    expect(result.changed).toBe(true);
    const mover = result.state.dice[0] as PlayerDie;
    expect(mover.pos).toEqual({ c: 3, r: 5 });
    expect(mover.hp).toBe(4);
    expect(mover.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower);
    expect(mover.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges);
  });

  it('does not trigger Leapfrog on a Stride that crosses only enemies and spends its charge', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3, { strideCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 20, maxHp: 20, countdown: 5 }),
        makeEnemy('grunt', 2, { c: 2, r: 2 }, { hp: 20, maxHp: 20, countdown: 5 }),
      ],
      catalysts: [
        'leapfrogMomentum',
        'leapfrogShockwave',
        'leapfrogVitality',
        'leapfrogStep',
        'leapfrogRelay',
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    const mover = result.state.dice[0] as PlayerDie;
    expect(mover.pos).toEqual({ c: 3, r: 2 });
    expect(mover.hp).toBe(3);
    expect(mover.buffs.powerNext).toBe(0);
    expect(mover.buffs.strideCharges).toBe(0);
    expect(result.state.enemies).toHaveLength(2);
  });

  it('lets positional Stride trigger Leapfrog Step without the reward paying for the same move', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 0 }, 3, 3),
        makeDie(2, { c: 1, r: 0 }, 3, 3),
      ],
      catalysts: ['cornerStride', 'leapfrogStep'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 0 },
      to: { c: 3, r: 0 },
    });
    expect(result.changed).toBe(true);
    const mover = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    expect(mover.pos).toEqual({ c: 3, r: 0 });
    expect(mover.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges);
  });

  it('keeps the default 2-cell Leapfrog free when a Stride charge is held', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 3, 3, { strideCharges: 1 }),
        makeDie(2, { c: 2, r: 3 }, 3, 3),
      ],
      catalysts: ['leapfrogStep'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    const mover = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    expect(mover.buffs.strideCharges).toBe(1 + TACTIC_TUNING.leapfrogStrideCharges);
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

  it('triggers Executioner’s Chain, Opportunist, and Keen Edge after a kill', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 })],
      catalysts: ['executionersChain', 'opportunist', 'keenEdge'],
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
  it('uses 1 base power in endless and scales with level-threshold pips and Last Stand', () => {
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

    expect(getTacticDef('reinforcedPips')).toMatchObject({
      category: 'catalyst',
      rarity: 'common',
    });
    expect(getTacticDef('titanPips')).toMatchObject({
      category: 'catalyst',
      rarity: 'common',
    });
    expect(matchup(3, 3, [])).toBe(1);
    expect(matchup(3, 3, ['heavyPips'])).toBe(2);
    expect(matchup(2, 2, ['heavyPips'])).toBe(1);
    expect(matchup(3, 3, ['reinforcedPips'])).toBe(1);
    expect(matchup(4, 4, ['reinforcedPips'])).toBe(2);
    expect(matchup(4, 4, ['titanPips'])).toBe(1);
    expect(matchup(5, 5, ['titanPips'])).toBe(2);
    expect(matchup(4, 4, ['heavyPips', 'reinforcedPips'])).toBe(3);
    expect(matchup(5, 5, ['heavyPips', 'reinforcedPips', 'titanPips'])).toBe(4);
    expect(matchup(3, 1, ['lastStand'])).toBe(3);
    expect(matchup(3, 1, ['heavyPips', 'lastStand'])).toBe(4);
    expect(matchup(3, 3, [], { mode: 'puzzle', puzzleId: 'legacy' })).toBe(3);
    expect(matchup(3, 3, [], { mode: 'lab', labMode: true })).toBe(3);
  });

  it('keeps level-threshold pips active across repeated attacks', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, attack: 0, countdown: 99 }),
      ],
      catalysts: ['heavyPips', 'reinforcedPips', 'titanPips'],
    });
    const first = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(first.changed).toBe(true);
    expect(first.state.enemies[0]?.hp).toBe(16);
    const second = dispatchPlayerAction(first.state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(second.changed).toBe(true);
    expect(second.state.enemies[0]?.hp).toBe(12);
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

describe('rarity pool expansion', () => {
  it('grants Merge Ward to the merged die', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 2, 2), makeDie(2, { c: 2, r: 4 }, 2, 2)],
      catalysts: ['mergeWard'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const merged = result.state.dice[0] as PlayerDie;
    expect(merged).toMatchObject({ pos: { c: 2, r: 3 }, level: 3, hp: 3 });
    expect(merged.buffs.wardNext).toBe(TACTIC_TUNING.mergeWardCharges);
  });

  it('grants Corner Pocket base power only to dice in grid corners', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 0 }, 3, 3), makeDie(2, { c: 2, r: 2 }, 3, 3)],
      catalysts: ['cornerPocket'],
    });
    expect(getDieBasePower(state, state.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.cornerPocketPower,
    );
    expect(getDieBasePower(state, state.dice[1] as PlayerDie)).toBe(BALANCE.endlessDieBaseDamage);
  });

  it("grants Killer's Stride once per surviving attack that kills", () => {
    const kill = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 })],
      catalysts: ['killersStride'],
    });
    const killed = dispatchPlayerAction(kill, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(killed.state.dice[0]?.buffs.strideCharges).toBe(TACTIC_TUNING.killersStrideCharges);

    const noKill = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, countdown: 2 })],
      catalysts: ['killersStride'],
    });
    const survived = dispatchPlayerAction(noKill, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(survived.state.dice[0]?.buffs.strideCharges).toBe(0);
  });

  it('staggers enemies adjacent to a killed enemy with Intimidating Kill', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 }),
        makeEnemy('grunt', 2, { c: 3, r: 3 }, { hp: 10, maxHp: 10, countdown: 3 }),
        makeEnemy('grunt', 3, { c: 0, r: 0 }, { hp: 10, maxHp: 10, countdown: 3 }),
      ],
      catalysts: ['intimidatingKill'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.countdown).toBe(
      3 + TACTIC_TUNING.intimidatingKillStagger,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.countdown).toBe(3);
  });

  it('grants Core Sentinel Block at wave start only to dice adjacent to the Core', () => {
    const base = makeState();
    const corePos = base.core.pos;
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['coreWard'],
      catalysts: ['coreSentinel'],
      dice: [
        makeDie(1, { c: corePos.c, r: corePos.r - 1 }, 3, 3),
        makeDie(2, { c: 0, r: 0 }, 3, 3),
      ],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'coreWard' });
    expect(result.changed).toBe(true);
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.blockNext).toBe(
      TACTIC_TUNING.coreSentinelBlock,
    );
    expect(result.state.dice.find((die) => die.id === 2)?.buffs.blockNext).toBe(0);
  });

  it('rewards in-path aggression only for surviving attacks inside the enemy path', () => {
    const catalysts: CatalystId[] = [
      'sidestepGuard',
      'brawler',
      'toeToToe',
      'pressForward',
      'intoTheBreach',
    ];
    const inside = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 20,
          maxHp: 20,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
      catalysts,
    });
    const insideResult = dispatchPlayerAction(inside, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    const insideDie = insideResult.state.dice[0] as PlayerDie;
    expect(insideResult.changed).toBe(true);
    expect(insideDie).toMatchObject({
      hp: 4,
      buffs: {
        powerNext: TACTIC_TUNING.brawlerPower,
        blockNext: TACTIC_TUNING.toeToToeBlock,
        strideCharges: TACTIC_TUNING.pressForwardStrideCharges,
      },
    });
    expect(insideResult.state.extraActions).toBe(TACTIC_TUNING.intoTheBreachExtraActions);

    const outside = makeState({
      dice: [makeDie(1, { c: 1, r: 4 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 20,
          maxHp: 20,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
      catalysts,
    });
    const outsideResult = dispatchPlayerAction(outside, {
      type: 'attackEnemy',
      from: { c: 1, r: 4 },
      to: { c: 2, r: 4 },
    });
    const outsideDie = outsideResult.state.dice[0] as PlayerDie;
    expect(outsideResult.changed).toBe(true);
    expect(outsideDie.buffs).toMatchObject({
      powerNext: 0,
      blockNext: TACTIC_TUNING.sidestepGuardBlock,
      strideCharges: 0,
    });
    expect(outsideResult.state.extraActions).toBe(0);
  });

  it('does not grant in-path or kill-triggered rewards when the attacker dies', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 1,
          maxHp: 1,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
      catalysts: ['brawler', 'toeToToe', 'pressForward', 'intoTheBreach', 'killersStride'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(0);
    expect(result.state.extraActions).toBe(0);
  });

  it('triggers in-path and Killer\'s Stride rewards once on a multi-kill Pierce attack', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 3, 3, { pierceCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, {
          hp: 1,
          maxHp: 1,
          attack: 0,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
        makeEnemy('grunt', 2, { c: 3, r: 2 }, {
          hp: 1,
          maxHp: 1,
          attack: 0,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
      ],
      catalysts: ['brawler', 'toeToToe', 'pressForward', 'intoTheBreach', 'killersStride'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies).toHaveLength(0);
    const die = result.state.dice[0] as PlayerDie;
    expect(die.buffs.powerNext).toBe(TACTIC_TUNING.brawlerPower);
    expect(die.buffs.blockNext).toBe(TACTIC_TUNING.toeToToeBlock);
    expect(die.buffs.strideCharges).toBe(
      TACTIC_TUNING.pressForwardStrideCharges + TACTIC_TUNING.killersStrideCharges,
    );
    expect(result.state.extraActions).toBe(TACTIC_TUNING.intoTheBreachExtraActions);
  });

  it('applies Hold the Line and Last Push only to qualifying live dice', () => {
    const base = makeState();
    const corePos = base.core.pos;
    const state = makeState({
      dice: [
        makeDie(1, { c: corePos.c, r: corePos.r - 1 }, 4, 4),
        makeDie(2, { c: 2, r: 1 }, 4, 1),
        makeDie(3, { c: 3, r: 1 }, 4, 3),
      ],
    });
    applyTactic(state, 'holdTheLine', []);
    expect(state.dice.find((die) => die.id === 1)?.buffs).toMatchObject({
      blockNext: TACTIC_TUNING.holdTheLineBlock,
      wardNext: TACTIC_TUNING.holdTheLineWard,
    });
    expect(state.dice.find((die) => die.id === 2)?.buffs.blockNext).toBe(0);
    expect(state.dice.find((die) => die.id === 3)?.buffs.wardNext).toBe(0);

    applyTactic(state, 'lastPush', []);
    expect(state.dice.find((die) => die.id === 2)?.buffs).toMatchObject({
      powerNext: TACTIC_TUNING.lastPushPower,
      blockNext: TACTIC_TUNING.lastPushBlock,
    });
    expect(state.dice.find((die) => die.id === 3)?.buffs.powerNext).toBe(0);
    expect(state.dice.find((die) => die.id === 3)?.buffs.blockNext).toBe(0);
  });

  it('carries Tactical Reserve extra action into the next wave', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['tacticalReserve'],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'tacticalReserve' });
    expect(result.changed).toBe(true);
    expect(result.state.extraActions).toBe(TACTIC_TUNING.tacticalReserveExtraActions);
  });

  it('upgrades the leftmost ready rack die below 3 with Rack Tune', () => {
    const state = makeState({
      rack: [
        { die: 3, fillTurns: 0 },
        { die: 2, fillTurns: 0 },
        { die: 1, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'rackTune', events);
    expect(state.rack).toEqual([
      { die: 3, fillTurns: 0 },
      { die: 3, fillTurns: 0 },
      { die: 1, fillTurns: 0 },
    ]);
    expect(events).toContainEqual({ type: 'rackSlotFilled', slot: 1, value: 3 });
  });
});

describe('rampage, merge blast, clean slate, and power tuning', () => {
  it('stacks uncapped +1 power on consecutive level 1 attacks and resets on a non-attack turn', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 99,
          maxHp: 99,
          attack: 0,
          countdown: 99,
        }),
      ],
      catalysts: ['rampage'],
    });
    const first = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(first.changed).toBe(true);
    expect(first.state.dice[0]?.buffs.rampageStreak).toBe(1);
    expect(first.state.enemies[0]?.hp).toBe(98);

    const second = dispatchPlayerAction(first.state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(second.state.dice[0]?.buffs.rampageStreak).toBe(2);
    expect(second.state.enemies[0]?.hp).toBe(96);

    const third = dispatchPlayerAction(second.state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(third.state.dice[0]?.buffs.rampageStreak).toBe(3);
    expect(third.state.enemies[0]?.hp).toBe(93);

    const waited = dispatchPlayerAction(third.state, { type: 'wait' });
    expect(waited.state.dice[0]?.buffs.rampageStreak).toBe(0);
    const afterReset = dispatchPlayerAction(waited.state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(afterReset.state.enemies[0]?.hp).toBe(92);
  });

  it('does not grant rampage to level 2+ dice and clears the streak when a die levels up', () => {
    const leveled = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 99,
          maxHp: 99,
          attack: 0,
          countdown: 99,
        }),
      ],
      catalysts: ['rampage'],
    });
    const result = dispatchPlayerAction(leveled, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.state.dice[0]?.buffs.rampageStreak).toBe(0);
    expect(result.state.enemies[0]?.hp).toBe(98);

    const merge = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 1, 1, { rampageStreak: 3 }),
        makeDie(2, { c: 3, r: 2 }, 1, 1),
      ],
      catalysts: ['rampage'],
    });
    const merged = dispatchPlayerAction(merge, {
      type: 'swipeMerge',
      from: { c: 3, r: 2 },
      to: { c: 2, r: 2 },
    });
    expect(merged.state.dice[0]?.level).toBe(2);
    expect(merged.state.dice[0]?.buffs.rampageStreak).toBe(0);
  });

  it('resets other dice streaks when a different die attacks', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 1, 1, { rampageStreak: 2 }),
        makeDie(2, { c: 3, r: 2 }, 1, 1, { rampageStreak: 2 }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, {
          hp: 99,
          maxHp: 99,
          attack: 0,
          countdown: 99,
        }),
      ],
      catalysts: ['rampage'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.rampageStreak).toBe(3);
    expect(result.state.dice.find((die) => die.id === 2)?.buffs.rampageStreak).toBe(0);
  });

  it('deals fixed 2 splash damage to enemies adjacent to the merged die', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 2, 2), makeDie(2, { c: 2, r: 2 }, 2, 2)],
      enemies: [
        makeEnemy('grunt', 10, { c: 1, r: 3 }, { hp: 5, maxHp: 5, attack: 0, countdown: 99 }),
        makeEnemy('grunt', 11, { c: 3, r: 3 }, { hp: 5, maxHp: 5, attack: 0, countdown: 99 }),
        makeEnemy('grunt', 12, { c: 1, r: 2 }, { hp: 2, maxHp: 2, attack: 0, countdown: 99 }),
        makeEnemy('grunt', 13, { c: 0, r: 5 }, { hp: 5, maxHp: 5, attack: 0, countdown: 99 }),
      ],
      catalysts: ['mergeBlast', 'killChain'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const merged = result.state.dice[0] as PlayerDie;
    expect(merged).toMatchObject({ pos: { c: 2, r: 3 }, level: 3, hp: 3 });
    expect(result.state.enemies.find((enemy) => enemy.id === 10)?.hp).toBe(3);
    expect(result.state.enemies.find((enemy) => enemy.id === 11)?.hp).toBe(3);
    expect(result.state.enemies.some((enemy) => enemy.id === 12)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 13)?.hp).toBe(5);
    expect(result.state.extraActions).toBe(TACTIC_TUNING.killChainExtraActions);
    const blast = result.events.find((event) => event.type === 'mergeBlast');
    expect(blast).toMatchObject({ damage: TACTIC_TUNING.mergeBlastDamage });
    if (blast?.type === 'mergeBlast') {
      expect(blast.hits).toHaveLength(3);
      expect(blast.hits.find((hit) => hit.enemyId === 12)?.enemyRemoved).toBe(true);
    }
  });

  it('destroys all live dice and fills every rack slot with a level 3 die with Clean Slate', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 4, 1), makeDie(2, { c: 3, r: 3 }, 2, 2)],
      rack: [
        { die: null, fillTurns: 2 },
        { die: 1, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'cleanSlate', events);
    expect(state.dice).toEqual([]);
    expect(state.rack).toEqual([
      { die: 3, fillTurns: 0 },
      { die: 3, fillTurns: 0 },
      { die: 3, fillTurns: 0 },
    ]);
    expect(events).toEqual([
      { type: 'diceDestroyed', dieIds: [1, 2] },
      { type: 'rackSlotFilled', slot: 0, value: 3 },
      { type: 'rackSlotFilled', slot: 1, value: 3 },
      {
        type: 'tacticTriggered',
        source: { kind: 'tactic', id: 'cleanSlate' },
        effects: [
          {
            kind: 'rackFill',
            targets: [
              { kind: 'rack', slot: 0, amount: 3 },
              { kind: 'rack', slot: 1, amount: 3 },
            ],
          },
        ],
      },
    ]);
  });

  it('caps catalyst power bonuses at +2 except Merge Pulse next-turn power', () => {
    const capped = [
      TACTIC_TUNING.leapfrogMomentumPower,
      TACTIC_TUNING.leapfrogShockwavePower,
      TACTIC_TUNING.executionersChainPower,
      TACTIC_TUNING.bloodiedFuryPower,
      TACTIC_TUNING.counterweightPower,
      TACTIC_TUNING.soulHarvestPower,
      TACTIC_TUNING.deathThroesPower,
      TACTIC_TUNING.vengeancePower,
      TACTIC_TUNING.opportunistPower,
      TACTIC_TUNING.keenEdgePower,
      TACTIC_TUNING.highGroundBonus,
      TACTIC_TUNING.lastStandPower,
      TACTIC_TUNING.brawlerPower,
      TACTIC_TUNING.mergeBlastDamage,
      TACTIC_TUNING.rampagePower,
    ];
    for (const value of capped) {
      expect(value).toBeLessThanOrEqual(2);
    }
    expect(TACTIC_TUNING.mergePulsePower).toBe(3);
  });

  it('scales command power by rarity and keeps non-power command tuning unchanged', () => {
    expect(COMMAND_POWER_BY_RARITY).toEqual({ common: 2, rare: 5, epic: 5 });
    expect(getTacticDef('battleCry').rarity).toBe('common');
    expect(getTacticDef('backstab').rarity).toBe('common');
    expect(getTacticDef('freshEdge').rarity).toBe('common');
    expect(getTacticDef('sharpenedPips').rarity).toBe('common');
    expect(getTacticDef('rally').rarity).toBe('common');
    expect(getTacticDef('lastPush').rarity).toBe('rare');
    expect(TACTIC_TUNING.battleCryPower).toBe(COMMAND_POWER_BY_RARITY.common);
    expect(TACTIC_TUNING.backstabPower).toBe(COMMAND_POWER_BY_RARITY.common);
    expect(TACTIC_TUNING.freshEdgePower).toBe(COMMAND_POWER_BY_RARITY.common);
    expect(TACTIC_TUNING.sharpenedPipsPower).toBe(COMMAND_POWER_BY_RARITY.common);
    expect(TACTIC_TUNING.rallyPower).toBe(COMMAND_POWER_BY_RARITY.common);
    expect(TACTIC_TUNING.lastPushPower).toBe(COMMAND_POWER_BY_RARITY.rare);
    expect(TACTIC_TUNING.bulwarkBlock).toBe(4);
    expect(TACTIC_TUNING.leechingStrikeHeal).toBe(4);
  });
});

describe('structured trigger events', () => {
  it('emits catalyst, command, ability, and passive attack triggers after the primary event', () => {
    const placedState = makeState({
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
      catalysts: ['placementGuard'],
    });
    const placed = dispatchPlayerAction(placedState, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 1, r: 4 },
    });
    const placedDie = placed.state.dice[0] as PlayerDie;
    expect(placed.events).toContainEqual({
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'placementGuard' },
      actor: { kind: 'die', id: placedDie.id, pos: { c: 1, r: 4 } },
      effects: [
        {
          kind: 'block',
          targets: [
            {
              kind: 'die',
              id: placedDie.id,
              pos: { c: 1, r: 4 },
              amount: TACTIC_TUNING.placementGuardBlock,
            },
          ],
        },
      ],
    });

    const battleCryState = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2), makeDie(2, { c: 2, r: 3 }, 2, 2)],
    });
    const commandEvents: GameEvent[] = [];
    applyTactic(battleCryState, 'battleCry', commandEvents);
    expect(commandEvents).toContainEqual({
      type: 'tacticTriggered',
      source: { kind: 'tactic', id: 'battleCry' },
      effects: [
        {
          kind: 'power',
          targets: [
            {
              kind: 'die',
              id: 1,
              pos: { c: 1, r: 3 },
              amount: TACTIC_TUNING.battleCryPower,
            },
            {
              kind: 'die',
              id: 2,
              pos: { c: 2, r: 3 },
              amount: TACTIC_TUNING.battleCryPower,
            },
          ],
        },
      ],
    });

    const attackState = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3, { diagonalCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 3 }, { hp: 20, maxHp: 20, attack: 0, countdown: 99 }),
      ],
      catalysts: ['highGround', 'heavyPips'],
    });
    const attacked = dispatchPlayerAction(attackState, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 3, r: 3 },
    });
    const triggers = attacked.events.filter(
      (event): event is Extract<GameEvent, { type: 'tacticTriggered' }> =>
        event.type === 'tacticTriggered',
    );
    expect(triggers.map((trigger) => `${trigger.source.kind}:${trigger.source.id}`)).toEqual(
      expect.arrayContaining(['ability:diagonal', 'catalyst:highGround', 'catalyst:heavyPips']),
    );
    for (const catalystId of ['highGround', 'heavyPips']) {
      const passiveTrigger = triggers.find(
        (trigger) => trigger.source.kind === 'catalyst' && trigger.source.id === catalystId,
      );
      expect(passiveTrigger?.quiet).toBe(true);
    }
    expect(
      triggers.find((trigger) => trigger.source.kind === 'ability')?.quiet,
    ).toBeUndefined();
    const battleIndex = attacked.events.findIndex((event) => event.type === 'battle');
    const firstTriggerIndex = attacked.events.findIndex((event) => event.type === 'tacticTriggered');
    expect(battleIndex).toBeGreaterThanOrEqual(0);
    expect(firstTriggerIndex).toBeGreaterThan(battleIndex);

    const defendState = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { blockNext: 1 })],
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
    const defended = dispatch(defendState, { type: 'wait' });
    const defendTriggers = defended.events.filter(
      (event): event is Extract<GameEvent, { type: 'tacticTriggered' }> =>
        event.type === 'tacticTriggered',
    );
    expect(defendTriggers.map((trigger) => trigger.source.id)).toEqual(
      expect.arrayContaining(['counterweight', 'bloodiedFury']),
    );
  });

  it('reports persistent base-power bonuses from always-on catalysts', () => {
    const pips = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 5, 5)],
      catalysts: ['heavyPips', 'reinforcedPips', 'titanPips'],
    });
    expect(getDiePersistentPowerBonus(pips, pips.dice[0] as PlayerDie)).toBe(3);

    const lastStand = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 1)],
      catalysts: ['lastStand'],
    });
    expect(getDiePersistentPowerBonus(lastStand, lastStand.dice[0] as PlayerDie)).toBe(
      TACTIC_TUNING.lastStandPower,
    );

    const corner = makeState({
      dice: [makeDie(1, { c: 0, r: 0 }, 2, 2)],
      catalysts: ['cornerPocket'],
    });
    expect(getDiePersistentPowerBonus(corner, corner.dice[0] as PlayerDie)).toBe(
      TACTIC_TUNING.cornerPocketPower,
    );

    const classic = makeState({
      mode: 'classic',
      dice: [makeDie(1, { c: 2, r: 2 }, 5, 5)],
      catalysts: ['heavyPips'],
    });
    expect(getDiePersistentPowerBonus(classic, classic.dice[0] as PlayerDie)).toBe(0);
  });
});

describe('temporary catalysts', () => {
  it('activates a temporary catalyst and clears it when the wave ends, then allows renewal on the next draft', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2)],
    });
    applyTactic(state, 'warpath', []);
    expect(state.catalysts).toEqual([]);
    expect(state.tempCatalysts).toEqual(['warpath']);
    expect(hasTempCatalyst(state, 'warpath')).toBe(true);
    const die = state.dice[0] as PlayerDie;
    expect(getDieBasePower(state, die)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.warpathPower,
    );

    const reward = resolveEnemyPhase(state);
    expect(reward.state.phase).toBe('reward');
    expect(reward.state.tempCatalysts).toEqual([]);
    expect(hasTempCatalyst(reward.state, 'warpath')).toBe(false);
    expect(getDieBasePower(reward.state, reward.state.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage,
    );

    const ready = structuredClone(reward.state);
    ready.pendingTacticOffers = ['warpath'];
    const renewed = dispatchPlayerAction(ready, { type: 'chooseTactic', tacticId: 'warpath' });
    expect(renewed.changed).toBe(true);
    expect(renewed.state.tempCatalysts).toEqual(['warpath']);
    expect(renewed.state.waveIndex).toBe(state.waveIndex + 1);
  });

  it('expires every temporary catalyst effect on wave clear', () => {
    const state = makeState({
      tempCatalysts: ['warpath', 'ironhide', 'sanguineRite'],
      dice: [makeDie(1, { c: 1, r: 3 }, 2, 2)],
    });
    expect(getTempCatalystDamageReduction(state)).toBe(TACTIC_TUNING.ironhideDamageReduction);
    expect(getTempCatalystLeechHeal(state)).toBe(TACTIC_TUNING.sanguineRiteHeal);

    const reward = resolveEnemyPhase(state);
    expect(reward.state.tempCatalysts).toEqual([]);
    expect(getTempCatalystDamageReduction(reward.state)).toBe(0);
    expect(getTempCatalystLeechHeal(reward.state)).toBe(0);
    expect(getDieBasePower(reward.state, reward.state.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage,
    );
  });

  it('applies Warpath to current and later-placed dice, attacks, and previews', () => {
    const state = makeState({
      tempCatalysts: ['warpath'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, attack: 0, countdown: 5 }),
      ],
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    const die = state.dice[0] as PlayerDie;
    const enemy = state.enemies[0] as Enemy;
    const expectedPower = BALANCE.endlessDieBaseDamage + TACTIC_TUNING.warpathPower;
    expect(getDieAttackDamage(state, die, enemy, die.pos)).toBe(expectedPower);
    expect(getDiePersistentPowerBonus(state, die)).toBe(TACTIC_TUNING.warpathPower);
    expect(previewPlayerAttack(state, die.pos, enemy.pos)?.dieAttack).toBe(expectedPower);

    const placed = dispatchPlayerAction(state, {
      type: 'placeRackDie',
      slot: 0,
      pos: { c: 1, r: 4 },
    });
    expect(placed.changed).toBe(true);
    const placedDie = placed.state.dice.find(
      (candidate) => candidate.pos.c === 1 && candidate.pos.r === 4,
    );
    expect(placedDie).toBeDefined();
    expect(getDieBasePower(placed.state, placedDie as PlayerDie)).toBe(expectedPower);
  });

  it('adds Warpath power to enemy-phase counterattacks', () => {
    const state = makeState({
      tempCatalysts: ['warpath'],
      dice: [makeDie(1, { c: 2, r: 4 }, 4, 4)],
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
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    const battle = events.find(
      (event): event is Extract<GameEvent, { type: 'battle' }> =>
        event.type === 'battle' && event.attacker === 'enemy',
    );
    expect(battle).toBeDefined();
    expect((battle?.enemyHpBefore ?? 0) - (battle?.enemyHpAfter ?? 0)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.warpathPower,
    );
  });

  it('reduces every incoming hit with Ironhide and combines with Block and Ward', () => {
    const state = makeState({ tempCatalysts: ['ironhide'] });
    const die = makeDie(1, { c: 1, r: 3 }, 5, 5, { blockNext: 2 });
    expect(getIncomingDamage(state, die, 5)).toBe(2);
    expect(getIncomingDamage(state, die, 1)).toBe(0);

    const first = absorbIncomingDamage(state, die, 5);
    expect(first).toEqual({ damage: 2, absorbedBy: 'block', tempCatalystReduced: 1 });
    expect(die.buffs.blockNext).toBe(0);
    expect(absorbIncomingDamage(state, die, 5)).toEqual({
      damage: 4,
      absorbedBy: null,
      tempCatalystReduced: 1,
    });

    const warded = makeDie(2, { c: 2, r: 3 }, 5, 5, { wardNext: 1 });
    expect(absorbIncomingDamage(state, warded, 5)).toEqual({
      damage: 0,
      absorbedBy: 'ward',
      tempCatalystReduced: 0,
    });
  });

  it('reduces hazard damage with Ironhide and emits a quiet trigger', () => {
    const state = makeState({
      tempCatalysts: ['ironhide'],
      dice: [makeDie(1, { c: 1, r: 3 }, 3, 3)],
      hazards: [
        {
          id: 1,
          kind: 'poison',
          pos: { c: 1, r: 3 },
          turnsLeft: 4,
          damage: 1,
          createdAtAction: 0,
        },
      ],
      enemies: [makeEnemy('grunt', 1, { c: 4, r: 0 }, { countdown: 99 })],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice[0]?.hp).toBe(3);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'tempCatalyst', id: 'ironhide' },
        quiet: true,
      }),
    );
  });

  it('heals once per damaging attack with Sanguine Rite, including Pierce', () => {
    const state = makeState({
      tempCatalysts: ['sanguineRite'],
      dice: [makeDie(1, { c: 2, r: 4 }, 4, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
      ],
    });
    const attacked = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(attacked.changed).toBe(true);
    expect(attacked.state.dice.find((candidate) => candidate.id === 1)?.hp).toBe(3);
    expect(
      attacked.events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'tempCatalyst' &&
          event.source.id === 'sanguineRite',
      ),
    ).toHaveLength(1);

    const pierceState = makeState({
      tempCatalysts: ['sanguineRite'],
      dice: [makeDie(1, { c: 0, r: 2 }, 4, 1, { pierceCharges: 1 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 2, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
      ],
    });
    const pierced = dispatchPlayerAction(pierceState, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(pierced.changed).toBe(true);
    expect(pierced.state.dice.find((candidate) => candidate.id === 1)?.hp).toBe(3);
    expect(
      pierced.events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'tempCatalyst' &&
          event.source.id === 'sanguineRite',
      ),
    ).toHaveLength(1);
  });

  it('defines temporary catalysts with their expected category and rarity metadata', () => {
    expect(getTacticDef('warpath')).toMatchObject({ category: 'tempCatalyst', rarity: 'epic' });
    expect(getTacticDef('ironhide')).toMatchObject({ category: 'tempCatalyst', rarity: 'rare' });
    expect(getTacticDef('sanguineRite')).toMatchObject({
      category: 'tempCatalyst',
      rarity: 'rare',
    });
  });

  it('makes live-dice command targeting explicit in command card copy', () => {
    const liveDiceCommands = [
      'battleCry',
      'bulwark',
      'aegis',
      'fieldMending',
      'staggeringBlow',
      'leechingStrike',
      'backstab',
      'freshEdge',
      'sharpenedPips',
      'rally',
      'fieldPromotion',
      'windStep',
      'longReach',
      'piercingTips',
      'holdTheLine',
      'lastPush',
      'cleanSlate',
      'wildMerge',
    ] as const;
    for (const id of liveDiceCommands) {
      expect(getTacticDef(id).description).toMatch(/live die|live dice/i);
    }
  });
});

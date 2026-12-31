import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE, COMBAT_TUNING, ENEMY_STATS, GRID_PRESETS } from './balance';
import { absorbIncomingDamage, getDieAttackDamage, getDieCombatSummary, getDieDefenseSummary, getDiePowerSummary, getIncomingDamage, getValidAttackTargets, previewPlayerAttack } from './combat';
import { getCorePos, getDeployCells } from './grid';
import { canMoveDie, getValidMoveTargets } from './movement';
import { chooseTacticStages, createInitialState, dispatch, dispatchPlayerAction, resolveEnemyPhase, runEnemyPhase } from './rules';
import { isValidPlacementCell } from './supply';
import {
  addNextTurnPower,
  addTimedResist,
  applyTactic,
  COMMAND_POWER_BY_RARITY,
  emptyDieBuffs,
  getDieAbilities,
  getDieBasePower,
  getDiePersistentPowerBonus,
  getNextTurnPower,
  getTacticDef,
  getTacticOfferWeight,
  getTacticOffers,
  getTempCatalystResist,
  getTempCatalystLeechHeal,
  getTimedResist,
  hasCatalyst,
  hasTempCatalyst,
  isTacticAvailable,
  TACTIC_DEFS,
  TACTIC_RARITY_LABELS,
  TACTIC_RARITY_WEIGHTS,
  TACTIC_TUNING,
  THORNS_UPGRADE_IDS,
  type CatalystId,
  type CommandId,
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
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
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
  COMBAT_TUNING.counterattack = true;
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

  it('weights the repeatable Field Expansion at triple the Common rate', () => {
    const def = getTacticDef('fieldExpansion');
    expect(def).toMatchObject({ category: 'field', rarity: 'common' });
    expect(def.description).toMatch(/repeatable/i);
    expect(getTacticOfferWeight(def)).toBe(TACTIC_RARITY_WEIGHTS.common * 3);
  });

  it('offers Field Expansion only in Endless below the deploy-zone capacity', () => {
    const def = getTacticDef('fieldExpansion');
    const endless = makeState();
    expect(isTacticAvailable(endless, def)).toBe(true);
    const capacity = getDeployCells(endless.grid, endless.core.pos).length;
    expect(isTacticAvailable(makeState({ maxFieldDice: capacity }), def)).toBe(false);
    expect(isTacticAvailable(makeState({ mode: 'classic' }), def)).toBe(false);
  });

  it('raises max field dice by 1 per Field Expansion pick without ownership', () => {
    const state = makeState();
    const events: GameEvent[] = [];
    applyTactic(state, 'fieldExpansion', events);
    applyTactic(state, 'fieldExpansion', events);
    expect(state.maxFieldDice).toBe(BALANCE.startingFieldDiceLimit + 2);
    expect(state.catalysts).toEqual([]);
    expect(state.tempCatalysts).toEqual([]);
    expect(state.pickHistory).toEqual(['fieldExpansion', 'fieldExpansion']);
  });

  it('records one-time picks chronologically without adding catalysts to history', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      rack: [
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    applyTactic(state, 'battleCry', []);
    applyTactic(state, 'placementGuard', []);
    applyTactic(state, 'warpath', []);
    applyTactic(state, 'rackSurge', []);
    expect(state.pickHistory).toEqual(['battleCry', 'rackSurge']);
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
        core: { pos: { c: 2, r: 5 }, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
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
    expect(state.dice.map((die) => die.buffs.armor)).toEqual([3, 3, 2]);
    applyTactic(state, 'aegis', []);
    expect(state.dice.every((die) => die.buffs.deflectCharges === TACTIC_TUNING.aegisDeflect)).toBe(true);
    applyTactic(state, 'staggeringBlow', []);
    expect(state.dice.every((die) => die.buffs.stunNext === TACTIC_TUNING.staggeringBlowStunTurns)).toBe(true);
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
      core: { pos: { c: 2, r: 5 }, hp: 10, maxHp: 10, deflectCharges: 0 },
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
      core: { pos: { c: 2, r: 2 }, hp: 10, maxHp: 10, deflectCharges: 0 },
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
      core: { pos: { c: 2, r: 5 }, hp: 4, maxHp: 10, deflectCharges: 0 },
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'rackSurge', events);
    expect(state.rack[0]?.die).not.toBeNull();
    expect(state.rack[1]?.die).not.toBeNull();
    expect(state.rack[2]?.die).not.toBeNull();
    expect(state.rack.every((slot) => slot.fillTurns === 0)).toBe(true);
    expect(events.filter((event) => event.type === 'rackSlotFilled')).toHaveLength(3);

    const loaded = makeState({ rack: [{ die: null, fillTurns: 0 }, { die: 1, fillTurns: 0 }, { die: 2, fillTurns: 0 }] });
    const loadedEvents: GameEvent[] = [];
    applyTactic(loaded, 'loadedDice', loadedEvents);
    expect(loaded.rack[0]).toEqual({ die: TACTIC_TUNING.loadedDiceValue, fillTurns: 0 });
    expect(loadedEvents).toContainEqual({
      type: 'rackSlotFilled',
      slot: 0,
      value: TACTIC_TUNING.loadedDiceValue,
    });

    applyTactic(state, 'coreDeflect', []);
    expect(state.core.deflectCharges).toBe(1);
    applyTactic(state, 'fieldRepair', []);
    expect(state.core.hp).toBe(8);
  });

  it('fills every empty rack slot and leaves ready slots untouched', () => {
    const state = makeState({
      rack: [
        { die: null, fillTurns: 0 },
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 2 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'rackSurge', events);
    expect(state.rack[0]?.die).not.toBeNull();
    expect(state.rack[1]).toEqual({ die: 2, fillTurns: 0 });
    expect(state.rack[2]?.die).not.toBeNull();
    expect(state.rack[2]?.fillTurns).toBe(0);
    expect(events.filter((event) => event.type === 'rackSlotFilled')).toHaveLength(2);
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

  it('reduces the next hit with Armor and triggers Counterweight', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 4 })],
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
    expect(result.state.dice[0]).toMatchObject({ hp: 5, buffs: { armor: 2, deflectCharges: 0 } });
    expect(result.state.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.counterweightPower);
  });

  it('triggers Counterweight for Armor and Deflect but not Resist-only reduction', () => {
    const makeHit = (options: {
      buffs: Partial<DieBuffs>;
      tempCatalysts?: GameState['tempCatalysts'];
    }) =>
      dispatch(
        makeState({
          dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, options.buffs)],
          enemies: [
            makeEnemy('grunt', 1, { c: 2, r: 3 }, {
              hp: 10,
              maxHp: 10,
              attack: 2,
              countdown: 1,
              intent: { kind: 'move', path: [{ c: 2, r: 4 }] },
            }),
          ],
          catalysts: ['counterweight'],
          tempCatalysts: options.tempCatalysts ?? [],
        }),
        { type: 'wait' },
      );

    const armored = makeHit({ buffs: { armor: 2 } });
    expect(armored.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { armor: 0, powerNext: TACTIC_TUNING.counterweightPower },
    });

    const deflected = makeHit({ buffs: { deflectCharges: 1 } });
    expect(deflected.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { deflectCharges: 0, powerNext: TACTIC_TUNING.counterweightPower },
    });

    const resisted = makeHit({ buffs: {}, tempCatalysts: ['ironhide'] });
    expect(resisted.state.dice[0]).toMatchObject({ hp: 4, buffs: { powerNext: 0 } });
  });

  it('depletes Armor across hits and applies Deflect, Armor, then Resist in order', () => {
    const state = makeState({ tempCatalysts: ['ironhide'] });

    const armoredState = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 4 })],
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
    const armoredResult = dispatch(armoredState, { type: 'wait' });
    expect(armoredResult.state.dice[0]).toMatchObject({ hp: 5, buffs: { armor: 1 } });

    const armorDie = makeDie(1, { c: 1, r: 3 }, 5, 5, { armor: 1 });
    expect(absorbIncomingDamage(state, armorDie, 3)).toMatchObject({
      damage: 1,
      absorbedBy: 'armor',
      armorAbsorbed: 1,
      resistReduced: 1,
      tempCatalystReduced: 1,
    });
    expect(armorDie.buffs.armor).toBe(0);

    const stacked = makeDie(2, { c: 2, r: 3 }, 5, 5, {
      deflectCharges: 1,
      armor: 4,
      timedResist: [{ amount: 1, expiresOnTurn: 3 }],
    });
    expect(absorbIncomingDamage(state, stacked, 10)).toMatchObject({
      damage: 0,
      absorbedBy: 'deflect',
      deflectConsumed: true,
      armorAbsorbed: 0,
      resistReduced: 0,
    });
    expect(stacked.buffs).toMatchObject({
      deflectCharges: 0,
      armor: 4,
    });
    expect(absorbIncomingDamage(state, stacked, 10)).toEqual({
      damage: 4,
      absorbedBy: 'armor',
      deflectConsumed: false,
      armorAbsorbed: 4,
      resistReduced: 2,
      abilityResistReduced: 0,
      timedResistReduced: 1,
      tempCatalystReduced: 1,
      catalystResistReduced: 0,
    });
    expect(stacked.buffs).toMatchObject({
      deflectCharges: 0,
      armor: 0,
    });
  });

  it('stacks and expires timed Resist on the player-action clock', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5, 5)],
      enemies: [dummyEnemy()],
      actionsTaken: 0,
    });
    const die = state.dice[0] as PlayerDie;
    addTimedResist(die, 1, 2);
    addTimedResist(die, 1, 2);
    addTimedResist(die, 1, 3);
    expect(getTimedResist(die)).toBe(3);
    expect(getIncomingDamage(state, die, 5)).toBe(2);

    const afterOne = dispatch(state, { type: 'wait' }).state;
    expect(getTimedResist(afterOne.dice[0] as PlayerDie)).toBe(3);
    const afterTwo = dispatch(afterOne, { type: 'wait' }).state;
    expect(getTimedResist(afterTwo.dice[0] as PlayerDie)).toBe(1);
    const afterThree = dispatch(afterTwo, { type: 'wait' }).state;
    expect(getTimedResist(afterThree.dice[0] as PlayerDie)).toBe(0);
  });

  it('uses Deflect before Armor and triggers Bloodied Fury when damage gets through', () => {
    const deflected = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { deflectCharges: 1, armor: 3 })],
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
    expect(getIncomingDamage(deflected, deflected.dice[0] as PlayerDie, 3)).toBe(0);
    expect(deflected.dice[0]?.buffs.deflectCharges).toBe(1);
    const deflectResult = dispatch(deflected, { type: 'wait' });
    expect(deflectResult.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { deflectCharges: 0, armor: 3 },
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

  it('consumes Deflect on a hazard tick before Armor', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 5, 5, { deflectCharges: 1, armor: 4 })],
      enemies: [dummyEnemy()],
      hazards: [
        { id: 50, kind: 'poison', pos: { c: 2, r: 3 }, turnsLeft: 3, damage: 2, createdAtAction: 0 },
      ],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.dice[0]).toMatchObject({
      hp: 5,
      buffs: { deflectCharges: 0, armor: 4 },
    });
  });

  it('combines buffs uncapped when dice merge', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 3 }, 2, 2, {
          powerNext: 4,
          powerNextTurn: [{ amount: 2, expiresOnTurn: 2 }],
          armor: 2,
          timedResist: [{ amount: 1, expiresOnTurn: 4 }],
        }),
        makeDie(2, { c: 3, r: 3 }, 2, 2, {
          powerNext: 4,
          powerNextTurn: [{ amount: 3, expiresOnTurn: 2 }],
          armor: 1,
          timedResist: [
            { amount: 2, expiresOnTurn: 4 },
            { amount: 1, expiresOnTurn: 6 },
          ],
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
    expect(merged.buffs.armor).toBe(2);
    expect(getTimedResist(merged)).toBe(4);
    expect(merged.buffs.timedResist).toContainEqual({ amount: 3, expiresOnTurn: 4 });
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
      core: { pos: { c: 2, r: 2 }, hp: 10, maxHp: 10, deflectCharges: 0 },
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

  it('keeps Corner Stride chip-only while direct Stride feedback renders immediately', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 0 }, 3, 3)],
      catalysts: ['cornerStride'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 0 },
      to: { c: 2, r: 0 },
    });
    expect(result.changed).toBe(true);
    const triggers = result.events.filter(
      (event): event is Extract<GameEvent, { type: 'tacticTriggered' }> =>
        event.type === 'tacticTriggered',
    );
    const strideTrigger = triggers.find(
      (event) => event.source.kind === 'ability' && event.source.id === 'stride',
    );
    const cornerTrigger = triggers.find(
      (event) => event.source.kind === 'catalyst' && event.source.id === 'cornerStride',
    );
    expect(strideTrigger).toMatchObject({ presentation: 'action' });
    expect(cornerTrigger).toMatchObject({ quiet: true });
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

  it('triggers High Ground damage and High Guard Armor on attacks from above', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 6, 1)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, countdown: 2 }),
      ],
      catalysts: ['highGround', 'highGuard'],
    });
    const above = state.enemies[0] as Enemy;
    expect(getDieAttackDamage(state, state.dice[0] as PlayerDie, above, { c: 2, r: 2 })).toBe(
      1 + TACTIC_TUNING.highGroundBonus,
    );
    const belowPreview = previewPlayerAttack(state, { c: 2, r: 2 }, { c: 2, r: 3 });
    expect(belowPreview).toMatchObject({ dieAttack: 4 });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.hp).toBe(20 - 1 - TACTIC_TUNING.highGroundBonus);
    expect(result.state.dice[0]?.hp).toBe(1);
    expect(result.state.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.highGuardArmor);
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
    expect(result.state.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.placementGuardArmor);
  });

  it('triggers Core Plating on wave clear', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 5, maxHp: 10, deflectCharges: 0 },
      enemies: [],
      catalysts: ['corePlating'],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.phase).toBe('reward');
    expect(result.state.core).toMatchObject({ hp: 8, maxHp: 11 });
    expect(hasCatalyst(result.state, 'corePlating')).toBe(true);
  });

  it('lets Core Deflect negate the next Core damaging hit', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 10, maxHp: 10, deflectCharges: 1 },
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
    expect(state.core.deflectCharges).toBe(0);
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
    expect(getTacticDef('woundedPips')).toMatchObject({
      category: 'catalyst',
      rarity: 'rare',
    });
    expect(matchup(5, 5, ['woundedPips'])).toBe(1);
    expect(matchup(3, 2, ['woundedPips'])).toBe(2);
    expect(matchup(4, 2, ['woundedPips'])).toBe(2);
    expect(matchup(5, 2, ['woundedPips'])).toBe(3);
    expect(matchup(6, 1, ['woundedPips'])).toBe(4);
    expect(matchup(3, 1, ['lastStand', 'woundedPips'])).toBe(4);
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

  it('describes Corner Stride as a bonus while on a corner', () => {
    const description = getTacticDef('cornerStride').description;
    expect(description).toBe(
      `While on a corner: the die has Stride ${TACTIC_TUNING.positionalStrideDistance}.`,
    );
  });

  it('applies Head Start mass stun and Wave Runner when the next wave spawns', () => {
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
    expect(result.state.enemies.length).toBeGreaterThan(0);
    expect(
      result.state.enemies.every(
        (enemy) =>
          enemy.stunTurns === TACTIC_TUNING.headStartStunTurns && enemy.stunFresh === true,
      ),
    ).toBe(true);
    expect(result.state.dice[0]?.buffs.strideCharges).toBe(
      TACTIC_TUNING.waveRunnerStrideCharges,
    );
  });

  it('stuns only 8-adjacent survivors with Kill Chain on player-initiated kills', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, countdown: 2 }),
        makeEnemy('grunt', 2, { c: 3, r: 4 }, { hp: 5, maxHp: 5, attack: 0, countdown: 3 }),
        makeEnemy('grunt', 3, { c: 0, r: 0 }, { hp: 5, maxHp: 5, attack: 0, countdown: 3 }),
      ],
      catalysts: ['killChain'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns: TACTIC_TUNING.killChainStunTurns,
      stunFresh: true,
    });
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.stunTurns).toBeUndefined();
  });

  it('stuns all other enemies for two turns with Core Surge on a damaging Core hit', () => {
    const state = makeState({
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 3,
          maxHp: 3,
          attack: 2,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 5 }] },
        }),
        makeEnemy('grunt', 2, { c: 0, r: 0 }, { hp: 5, maxHp: 5, attack: 0, countdown: 4 }),
      ],
      catalysts: ['coreSurge'],
    });
    const result = dispatch(state, { type: 'wait' });
    expect(result.state.core.hp).toBe(8);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns: TACTIC_TUNING.coreSurgeStunTurns,
      stunFresh: true,
    });
  });
});

describe('rarity pool expansion', () => {
  it('grants Merge Deflect to the merged die', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 2, 2), makeDie(2, { c: 2, r: 4 }, 2, 2)],
      catalysts: ['mergeDeflect'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const merged = result.state.dice[0] as PlayerDie;
    expect(merged).toMatchObject({ pos: { c: 2, r: 3 }, level: 3, hp: 3 });
    expect(merged.buffs.deflectCharges).toBe(TACTIC_TUNING.mergeDeflectCharges);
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

  it('stuns enemies adjacent to a killed enemy with Intimidating Kill', () => {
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
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns: TACTIC_TUNING.intimidatingKillStunTurns,
      countdown: 0,
      intent: null,
    });
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.countdown).toBe(3);
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.stunTurns ?? 0).toBe(0);
  });

  it('keeps the longer stun when Intimidating Kill hits an already-stunned enemy', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1 }),
        makeEnemy('grunt', 2, { c: 3, r: 3 }, {
          hp: 10,
          maxHp: 10,
          stunTurns: 5,
          countdown: 0,
          intent: null,
        }),
        makeEnemy('grunt', 3, { c: 1, r: 3 }, {
          hp: 10,
          maxHp: 10,
          stunTurns: 1,
          countdown: 0,
          intent: null,
        }),
      ],
      catalysts: ['intimidatingKill'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.stunTurns).toBe(5);
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.stunTurns).toBe(
      TACTIC_TUNING.intimidatingKillStunTurns,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.countdown).toBe(0);
  });

  it('stuns surviving enemies hit by a Staggering Blow attack and respects Inspiring Orders', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4)],
      enemies: [
        makeEnemy('grunt', 2, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 0,
          countdown: 3,
        }),
      ],
      catalysts: ['inspiringOrders'],
    });
    applyTactic(state, 'staggeringBlow', []);
    const stunTurns = TACTIC_TUNING.staggeringBlowStunTurns + TACTIC_TUNING.inspiringOrdersBonus;
    expect(state.dice[0]?.buffs.stunNext).toBe(stunTurns);
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns,
      countdown: 0,
      intent: null,
    });
    expect(result.state.dice[0]?.buffs.stunNext).toBe(0);
  });

  it('keeps the longer stun when a Staggering Blow hits an already-stunned enemy', () => {
    const longStun = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4, { stunNext: TACTIC_TUNING.staggeringBlowStunTurns })],
      enemies: [
        makeEnemy('grunt', 2, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 0,
          countdown: 0,
          intent: null,
          stunTurns: 5,
        }),
      ],
    });
    const longResult = dispatchPlayerAction(longStun, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(longResult.state.enemies.find((enemy) => enemy.id === 2)?.stunTurns).toBe(5);

    const shortStun = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 4, 4, { stunNext: TACTIC_TUNING.staggeringBlowStunTurns })],
      enemies: [
        makeEnemy('grunt', 2, { c: 2, r: 3 }, {
          hp: 10,
          maxHp: 10,
          attack: 0,
          countdown: 0,
          intent: null,
          stunTurns: 1,
        }),
      ],
    });
    const shortResult = dispatchPlayerAction(shortStun, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(shortResult.state.enemies.find((enemy) => enemy.id === 2)?.stunTurns).toBe(
      TACTIC_TUNING.staggeringBlowStunTurns,
    );
  });

  it('grants Core Sentinel Armor at wave start only to dice adjacent to the Core', () => {
    const base = makeState();
    const corePos = base.core.pos;
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['coreDeflect'],
      catalysts: ['coreSentinel'],
      dice: [
        makeDie(1, { c: corePos.c, r: corePos.r - 1 }, 3, 3),
        makeDie(2, { c: 0, r: 0 }, 3, 3),
      ],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'coreDeflect' });
    expect(result.changed).toBe(true);
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.armor).toBe(
      TACTIC_TUNING.coreSentinelArmor,
    );
    expect(result.state.dice.find((die) => die.id === 2)?.buffs.armor).toBe(0);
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
        armor: TACTIC_TUNING.toeToToeArmor,
        strideCharges: TACTIC_TUNING.pressForwardStrideCharges,
      },
    });
    expect(insideResult.state.enemies[0]).toMatchObject({
      stunTurns: TACTIC_TUNING.intoTheBreachStunTurns,
      stunFresh: true,
    });
    expect(insideResult.state.catalystWaveFlags.intoTheBreachUsed).toBe(true);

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
      armor: TACTIC_TUNING.sidestepGuardArmor,
      strideCharges: 0,
    });
    expect(outsideResult.state.enemies[0]?.stunTurns ?? 0).toBe(0);
    expect(outsideResult.state.catalystWaveFlags.intoTheBreachUsed).toBe(false);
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
    expect(result.state.enemies).toHaveLength(0);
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
    expect(die.buffs.armor).toBe(TACTIC_TUNING.toeToToeArmor);
    expect(die.buffs.strideCharges).toBe(
      TACTIC_TUNING.pressForwardStrideCharges + TACTIC_TUNING.killersStrideCharges,
    );
    expect(result.state.catalystWaveFlags.intoTheBreachUsed).toBe(true);
  });

  it('does not retrigger Into the Breach after its wave flag is spent', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 4 }, {
          hp: 20,
          maxHp: 20,
          attack: 0,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 3 }] },
        }),
      ],
      catalysts: ['intoTheBreach'],
      catalystWaveFlags: {
        airMailUsed: false,
        coreBoostUsed: false,
        cornerBastionUsed: false,
        intoTheBreachUsed: true,
      },
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 4 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies[0]?.stunTurns ?? 0).toBe(0);
    expect(result.state.catalystWaveFlags.intoTheBreachUsed).toBe(true);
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
      armor: TACTIC_TUNING.holdTheLineArmor,
      deflectCharges: TACTIC_TUNING.holdTheLineDeflect,
    });
    expect(state.dice.find((die) => die.id === 2)?.buffs.armor).toBe(0);
    expect(state.dice.find((die) => die.id === 3)?.buffs.deflectCharges).toBe(0);

    applyTactic(state, 'lastPush', []);
    expect(state.dice.find((die) => die.id === 2)?.buffs).toMatchObject({
      powerNext: TACTIC_TUNING.lastPushPower,
      armor: TACTIC_TUNING.lastPushArmor,
    });
    expect(state.dice.find((die) => die.id === 3)?.buffs.powerNext).toBe(0);
    expect(state.dice.find((die) => die.id === 3)?.buffs.armor).toBe(0);
  });

  it('carries Tactical Reserve mass stun into the next wave', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['tacticalReserve'],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'tacticalReserve' });
    expect(result.changed).toBe(true);
    expect(result.state.pendingWaveStunTurns).toBe(0);
    expect(result.state.enemies.length).toBeGreaterThan(0);
    expect(
      result.state.enemies.every(
        (enemy) =>
          enemy.stunTurns === TACTIC_TUNING.tacticalReserveStunTurns && enemy.stunFresh === true,
      ),
    ).toBe(true);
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

  it('advances the reward to the next wave when Rack Tune is chosen', () => {
    const state = makeState({
      phase: 'reward',
      enemies: [],
      pendingTacticOffers: ['rackTune'],
      rack: [
        { die: 3, fillTurns: 0 },
        { die: 1, fillTurns: 0 },
        { die: 2, fillTurns: 0 },
      ],
    });
    const stages = chooseTacticStages(state, 'rackTune');
    expect(stages).toHaveLength(2);
    expect(stages[0]?.state.phase).toBe('transition');
    expect(stages[0]?.state.rack.map((slot) => slot.die)).toEqual([3, 3, 2]);
    const spawned = stages[1]?.state;
    expect(spawned?.phase).toBe('playing');
    expect(spawned?.enemies.length).toBeGreaterThan(0);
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
    expect(result.state.enemies.find((enemy) => enemy.id === 10)).toMatchObject({
      hp: 2,
      stunTurns: TACTIC_TUNING.killChainStunTurns,
      stunFresh: true,
    });
    expect(result.state.enemies.find((enemy) => enemy.id === 11)?.hp).toBe(2);
    expect(result.state.enemies.some((enemy) => enemy.id === 12)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 13)?.stunTurns).toBeUndefined();
    const blast = result.events.find((event) => event.type === 'mergeBlast');
    expect(blast).toMatchObject({ damage: TACTIC_TUNING.mergeBlastDamage });
    if (blast?.type === 'mergeBlast') {
      expect(blast.hits).toHaveLength(3);
      expect(blast.hits.find((hit) => hit.enemyId === 12)?.enemyRemoved).toBe(true);
    }
  });

  it('destroys all live dice and fills every rack slot with a level 4 die with Clean Slate', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 4, 1), makeDie(2, { c: 3, r: 3 }, 2, 2)],
      rack: [
        { die: null, fillTurns: 2 },
        { die: 1, fillTurns: 0 },
        { die: TACTIC_TUNING.cleanSlateRackValue, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'cleanSlate', events);
    expect(state.dice).toEqual([]);
    expect(state.rack).toEqual([
      { die: TACTIC_TUNING.cleanSlateRackValue, fillTurns: 0 },
      { die: TACTIC_TUNING.cleanSlateRackValue, fillTurns: 0 },
      { die: TACTIC_TUNING.cleanSlateRackValue, fillTurns: 0 },
    ]);
    expect(events).toEqual([
      { type: 'diceDestroyed', dieIds: [1, 2] },
      { type: 'rackSlotFilled', slot: 0, value: TACTIC_TUNING.cleanSlateRackValue },
      { type: 'rackSlotFilled', slot: 1, value: TACTIC_TUNING.cleanSlateRackValue },
      {
        type: 'tacticTriggered',
        source: { kind: 'tactic', id: 'cleanSlate' },
        effects: [
          {
            kind: 'rackFill',
            targets: [
              { kind: 'rack', slot: 0, amount: TACTIC_TUNING.cleanSlateRackValue },
              { kind: 'rack', slot: 1, amount: TACTIC_TUNING.cleanSlateRackValue },
            ],
          },
        ],
      },
    ]);
  });

  it('clears ready rack dice and buffs lowest-level dice with Dirty Slate', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 2, 2),
        makeDie(2, { c: 3, r: 2 }, 1, 1),
        makeDie(3, { c: 4, r: 2 }, 1, 1),
        makeDie(4, { c: 5, r: 2 }, 3, 3),
      ],
      rack: [
        { die: 2, fillTurns: 0 },
        { die: null, fillTurns: 2 },
        { die: 3, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'dirtySlate', events);
    expect(state.rack).toEqual([
      { die: null, fillTurns: 0 },
      { die: null, fillTurns: 2 },
      { die: null, fillTurns: 0 },
    ]);
    const cleared = 2;
    expect(state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(0);
    expect(state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(
      cleared * TACTIC_TUNING.dirtySlatePowerPerCleared,
    );
    expect(state.dice.find((die) => die.id === 3)?.buffs.powerNext).toBe(
      cleared * TACTIC_TUNING.dirtySlatePowerPerCleared,
    );
    expect(state.dice.find((die) => die.id === 4)?.buffs.powerNext).toBe(0);
    expect(events).toContainEqual({ type: 'rackSlotCleared', slot: 0, value: 2 });
    expect(events).toContainEqual({ type: 'rackSlotCleared', slot: 2, value: 3 });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'tactic', id: 'dirtySlate' },
      }),
    );
  });

  it('offers Dirty Slate only with ready rack dice and a non-special live die', () => {
    const def = getTacticDef('dirtySlate');
    expect(
      isTacticAvailable(
        makeState({
          dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
          rack: [
            { die: null, fillTurns: 0 },
            { die: null, fillTurns: 0 },
            { die: null, fillTurns: 0 },
          ],
        }),
        def,
      ),
    ).toBe(false);
    expect(
      isTacticAvailable(
        makeState({
          dice: [],
          rack: [
            { die: 2, fillTurns: 0 },
            { die: null, fillTurns: 0 },
            { die: null, fillTurns: 0 },
          ],
        }),
        def,
      ),
    ).toBe(false);
    expect(
      isTacticAvailable(
        makeState({
          dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
          rack: [
            { die: 2, fillTurns: 0 },
            { die: null, fillTurns: 0 },
            { die: null, fillTurns: 0 },
          ],
        }),
        def,
      ),
    ).toBe(true);
  });

  it('applies Inspiring Orders and Drill Sergeant to Dirty Slate buffs', () => {
    const state = makeState({
      catalysts: ['inspiringOrders', 'drillSergeant'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1), makeDie(2, { c: 3, r: 2 }, 4, 4)],
      rack: [
        { die: 2, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
        { die: null, fillTurns: 0 },
      ],
    });
    applyTactic(state, 'dirtySlate', []);
    expect(state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(
      2 * TACTIC_TUNING.dirtySlatePowerPerCleared +
        TACTIC_TUNING.inspiringOrdersBonus +
        Math.ceil(1 / 2),
    );
    expect(state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(0);
  });

  it('keeps routine catalyst power bonuses at +2 while hard setup payoffs can exceed +2', () => {
    const routine = [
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
      TACTIC_TUNING.lastStandPower,
      TACTIC_TUNING.brawlerPower,
      TACTIC_TUNING.rampagePower,
    ];
    for (const value of routine) {
      expect(value).toBeLessThanOrEqual(2);
    }
    expect(TACTIC_TUNING.highGroundBonus).toBe(3);
    expect(TACTIC_TUNING.mergeBlastDamage).toBe(3);
    expect(TACTIC_TUNING.cornerMightPower).toBe(4);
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
    expect(TACTIC_TUNING.bulwarkArmor).toBe(3);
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
          kind: 'armor',
          targets: [
            {
              kind: 'die',
              id: placedDie.id,
              pos: { c: 1, r: 4 },
              amount: TACTIC_TUNING.placementGuardArmor,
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
      dice: [makeDie(1, { c: 2, r: 4 }, 5, 5, { armor: 1 })],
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

    const wounded = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 5, 2)],
      catalysts: ['woundedPips'],
    });
    expect(getDiePersistentPowerBonus(wounded, wounded.dice[0] as PlayerDie)).toBe(2);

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
    expect(getTempCatalystResist(state)).toBe(TACTIC_TUNING.ironhideResist);
    expect(getTempCatalystLeechHeal(state)).toBe(TACTIC_TUNING.sanguineRiteHeal);

    const reward = resolveEnemyPhase(state);
    expect(reward.state.tempCatalysts).toEqual([]);
    expect(getTempCatalystResist(reward.state)).toBe(0);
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

  it('reduces every incoming hit with Ironhide and combines with Armor and Deflect', () => {
    const state = makeState({ tempCatalysts: ['ironhide'] });
    const die = makeDie(1, { c: 1, r: 3 }, 5, 5, { armor: 2 });
    expect(getIncomingDamage(state, die, 5)).toBe(2);
    expect(getIncomingDamage(state, die, 1)).toBe(0);

    const first = absorbIncomingDamage(state, die, 5);
    expect(first).toEqual({
      damage: 2,
      absorbedBy: 'armor',
      deflectConsumed: false,
      armorAbsorbed: 2,
      resistReduced: 1,
      abilityResistReduced: 0,
      timedResistReduced: 0,
      tempCatalystReduced: 1,
      catalystResistReduced: 0,
    });
    expect(die.buffs.armor).toBe(0);
    expect(absorbIncomingDamage(state, die, 5)).toEqual({
      damage: 4,
      absorbedBy: null,
      deflectConsumed: false,
      armorAbsorbed: 0,
      resistReduced: 1,
      abilityResistReduced: 0,
      timedResistReduced: 0,
      tempCatalystReduced: 1,
      catalystResistReduced: 0,
    });

    const deflected = makeDie(2, { c: 2, r: 3 }, 5, 5, { deflectCharges: 1 });
    expect(absorbIncomingDamage(state, deflected, 5)).toEqual({
      damage: 0,
      absorbedBy: 'deflect',
      deflectConsumed: true,
      armorAbsorbed: 0,
      resistReduced: 0,
      abilityResistReduced: 0,
      timedResistReduced: 0,
      tempCatalystReduced: 0,
      catalystResistReduced: 0,
    });
    expect(deflected.buffs.deflectCharges).toBe(0);
  });

  it('matches Pierce preview to resolved damage while depleting Deflect, Armor, and Resist', () => {
    COMBAT_TUNING.safeWindow = false;
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 2 }, 5, 5, {
          pierceCharges: 1,
          deflectCharges: 1,
          armor: 4,
          timedResist: [{ amount: 1, expiresOnTurn: 3 }],
        }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, {
          hp: 20,
          maxHp: 20,
          attack: 5,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
        makeEnemy('grunt', 2, { c: 2, r: 2 }, {
          hp: 20,
          maxHp: 20,
          attack: 5,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
        makeEnemy('grunt', 3, { c: 3, r: 2 }, {
          hp: 20,
          maxHp: 20,
          attack: 5,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 0, r: 2 }, { c: 3, r: 2 });
    expect(preview).toMatchObject({
      kind: 'pierce',
      totalReturnDamage: 4,
      dieHpAfter: 1,
    });
    if (preview?.kind === 'pierce') {
      expect(preview.targets.map((target) => target.returnDamage)).toEqual([0, 0, 4]);
    }

    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 0, r: 2 },
      to: { c: 3, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.dice[0]).toMatchObject({
      hp: 1,
      buffs: { deflectCharges: 0, armor: 0 },
    });
    expect(getTimedResist(result.state.dice[0] as PlayerDie)).toBe(1);
  });

  it('does not reduce hazard damage with Ironhide because hazards bypass Resist', () => {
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
    expect(state.dice[0]?.hp).toBe(2);
    expect(events).not.toContainEqual(
      expect.objectContaining({
        type: 'tacticTriggered',
        source: { kind: 'tempCatalyst', id: 'ironhide' },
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

describe('formation catalysts', () => {
  it('grants Shield Wall Armor to a completed row and strips it when broken', () => {
    const state = makeState({
      catalysts: ['shieldWall'],
      dice: [
        makeDie(1, { c: 0, r: 2 }, 1, 1, { armor: 1 }),
        makeDie(2, { c: 1, r: 2 }),
        makeDie(3, { c: 2, r: 1 }),
      ],
    });
    const formed = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 2 },
    });
    expect(formed.changed).toBe(true);
    expect(formed.state.dice.map((die) => die.buffs.shieldWallArmor)).toEqual([2, 2, 2]);
    const trigger = formed.events.find(
      (event) =>
        event.type === 'tacticTriggered' &&
        event.source.kind === 'catalyst' &&
        event.source.id === 'shieldWall',
    );
    expect(trigger?.type === 'tacticTriggered' ? trigger.effects[0]?.targets : []).toHaveLength(3);

    const broken = dispatchPlayerAction(formed.state, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 0, r: 3 },
    });
    expect(broken.state.dice.every((die) => die.buffs.shieldWallArmor === 0)).toBe(true);
    expect(broken.state.dice.find((die) => die.id === 1)?.buffs.armor).toBe(1);
  });

  it('absorbs with refreshed formation Armor before stored Armor and keeps base Armor across refresh', () => {
    const state = makeState({
      catalysts: ['shieldWall'],
      dice: [
        makeDie(1, { c: 0, r: 2 }, 5, 5, { shieldWallArmor: 2, armor: 3 }),
        makeDie(2, { c: 1, r: 2 }, 5, 5, { shieldWallArmor: 2 }),
        makeDie(3, { c: 2, r: 2 }, 5, 5, { shieldWallArmor: 2 }),
      ],
      enemies: [makeEnemy('grunt', 99, { c: 4, r: 5 }, { countdown: 5 })],
    });
    const defender = state.dice[0]!;
    expect(absorbIncomingDamage(state, defender, 1)).toMatchObject({
      damage: 0,
      absorbedBy: 'armor',
      armorAbsorbed: 1,
    });
    expect(defender.buffs.shieldWallArmor).toBe(1);
    expect(defender.buffs.armor).toBe(3);

    const refreshed = resolveEnemyPhase(state);
    const refreshedDefender = refreshed.state.dice.find((die) => die.id === 1)!;
    expect(refreshedDefender.buffs.shieldWallArmor).toBe(2);
    expect(refreshedDefender.buffs.armor).toBe(3);
  });

  it('consumes formation Armor and refreshes it at turn end', () => {
    const state = makeState({
      catalysts: ['shieldWall'],
      dice: [
        makeDie(1, { c: 0, r: 2 }, 5, 5, { shieldWallArmor: 2 }),
        makeDie(2, { c: 1, r: 2 }, 5, 5, { shieldWallArmor: 2 }),
        makeDie(3, { c: 2, r: 2 }, 5, 5, { shieldWallArmor: 2 }),
      ],
      enemies: [makeEnemy('grunt', 99, { c: 4, r: 5 }, { countdown: 5 })],
    });
    const defender = state.dice[0]!;
    expect(getIncomingDamage(state, defender, 4)).toBe(2);
    expect(absorbIncomingDamage(state, defender, 4)).toMatchObject({
      damage: 2,
      absorbedBy: 'armor',
      armorAbsorbed: 2,
    });
    expect(defender.buffs.shieldWallArmor).toBe(0);

    const refreshed = resolveEnemyPhase(state);
    expect(refreshed.state.dice.every((die) => die.buffs.shieldWallArmor === 2)).toBe(true);
  });

  it('grants Battle Square power to four dice, uses it in previews and attacks, and refreshes it', () => {
    const state = makeState({
      catalysts: ['battleSquare'],
      dice: [
        makeDie(1, { c: 0, r: 0 }),
        makeDie(2, { c: 1, r: 0 }),
        makeDie(3, { c: 0, r: 1 }),
        makeDie(4, { c: 1, r: 2 }),
      ],
      enemies: [
        makeEnemy('grunt', 9, { c: 2, r: 1 }, { hp: 99, maxHp: 99, attack: 0, countdown: 5 }),
      ],
    });
    const formed = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 1, r: 2 },
      to: { c: 1, r: 1 },
    });
    expect(formed.state.dice.every((die) => die.buffs.battleSquarePower === 3)).toBe(true);

    const attacker = formed.state.dice.find((die) => die.id === 4)!;
    const enemy = formed.state.enemies[0]!;
    expect(getDieAttackDamage(formed.state, attacker, enemy, attacker.pos)).toBe(4);
    const preview = previewPlayerAttack(formed.state, attacker.pos, enemy.pos);
    expect(preview?.dieAttack).toBe(4);

    const attacked = dispatchPlayerAction(formed.state, {
      type: 'attackEnemy',
      from: { c: 1, r: 1 },
      to: { c: 2, r: 1 },
    });
    expect(attacked.state.dice.find((die) => die.id === 4)?.buffs.battleSquarePower).toBe(0);
    expect(attacked.state.dice.find((die) => die.id === 1)?.buffs.battleSquarePower).toBe(3);
    const refreshed = resolveEnemyPhase(attacked.state);
    expect(refreshed.state.dice.every((die) => die.buffs.battleSquarePower === 3)).toBe(true);
  });

  it('pulses Siege Tower damage into orthogonally adjacent tiles once per enemy phase', () => {
    const state = makeState({
      catalysts: ['siegeTower'],
      dice: [
        makeDie(1, { c: 1, r: 1 }),
        makeDie(2, { c: 1, r: 2 }),
        makeDie(3, { c: 1, r: 3 }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 0, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 2, { c: 2, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 3, { c: 2, r: 4 }, { hp: 5, maxHp: 5, attack: 0, countdown: 5 }),
      ],
    });
    const pulsed = resolveEnemyPhase(state);
    expect(pulsed.state.enemies.map((enemy) => enemy.hp)).toEqual([3, 3, 5]);
    expect(
      pulsed.events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'siegeTower',
      ),
    ).toHaveLength(1);
    expect(
      pulsed.events.some(
        (event) => event.type === 'enemyDamaged' && event.cause === 'siegeTower',
      ),
    ).toBe(true);
  });

  it('crushes a surrounded enemy at turn end and immediately when a diagonal enemy enters a surround', () => {
    const playerState = makeState({
      catalysts: ['encircle'],
      dice: [
        makeDie(1, { c: 2, r: 1 }),
        makeDie(2, { c: 1, r: 2 }),
        makeDie(3, { c: 3, r: 2 }),
        makeDie(4, { c: 2, r: 4 }),
      ],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 })],
    });
    const closedAroundEnemy = dispatchPlayerAction(playerState, {
      type: 'moveDie',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(closedAroundEnemy.changed).toBe(true);
    expect(closedAroundEnemy.state.enemies[0]?.hp).toBe(10);
    expect(
      closedAroundEnemy.events.some(
        (event) => event.type === 'enemyDamaged' && event.cause === 'encircle',
      ),
    ).toBe(false);

    const crushed = resolveEnemyPhase(closedAroundEnemy.state);
    expect(crushed.state.enemies[0]?.hp).toBe(6);
    expect(
      crushed.events.some((event) => event.type === 'enemyDamaged' && event.cause === 'encircle'),
    ).toBe(true);

    const movingIn = makeState({
      catalysts: ['encircle'],
      dice: [
        makeDie(1, { c: 2, r: 1 }),
        makeDie(2, { c: 1, r: 2 }),
        makeDie(3, { c: 3, r: 2 }),
        makeDie(4, { c: 2, r: 3 }),
      ],
      enemies: [
        makeEnemy('striker', 2, { c: 1, r: 1 }, {
          hp: 5,
          maxHp: 5,
          attack: 0,
          countdown: 1,
          intent: { kind: 'move', path: [{ c: 2, r: 2 }] },
        }),
      ],
    });
    const entered = resolveEnemyPhase(movingIn);
    expect(entered.state.enemies[0]?.pos).toEqual({ c: 2, r: 2 });
    expect(entered.state.enemies[0]?.hp).toBe(1);
    expect(
      entered.events.filter(
        (event) => event.type === 'enemyDamaged' && event.cause === 'encircle',
      ),
    ).toHaveLength(1);
  });

  it('applies Corner Bastion once per wave as persistent Armor while Corner Might stays a refreshed charge', () => {
    const cornerBastionEvents = (events: GameEvent[]) =>
      events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'cornerBastion',
      );
    const state = makeState({
      catalysts: ['cornerBastion', 'cornerMight'],
      dice: [
        makeDie(1, { c: 0, r: 0 }, 5, 5),
        makeDie(2, { c: 4, r: 0 }, 5, 5),
        makeDie(3, { c: 0, r: 5 }, 5, 5),
        makeDie(4, { c: 3, r: 5 }, 5, 5),
        makeDie(5, { c: 2, r: 2 }, 5, 5),
      ],
    });
    const formed = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 3, r: 5 },
      to: { c: 4, r: 5 },
    });
    expect(formed.state.dice.every((die) => die.buffs.armor === 3)).toBe(true);
    expect(formed.state.dice.every((die) => die.buffs.cornerBastionGranted === 3)).toBe(true);
    expect(formed.state.catalystWaveFlags.cornerBastionUsed).toBe(true);
    expect(formed.state.dice.every((die) => die.buffs.cornerMightPower === 4)).toBe(true);
    expect(cornerBastionEvents(formed.events)).toHaveLength(1);
    expect(
      formed.events.filter(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'cornerMight',
      ),
    ).toHaveLength(1);

    const broken = dispatchPlayerAction(formed.state, {
      type: 'moveDie',
      from: { c: 0, r: 0 },
      to: { c: 1, r: 0 },
    });
    expect(broken.state.dice.every((die) => die.buffs.armor === 3)).toBe(true);
    expect(broken.state.dice.every((die) => die.buffs.cornerBastionGranted === 3)).toBe(true);
    expect(broken.state.dice.every((die) => die.buffs.cornerMightPower === 0)).toBe(true);

    const reformed = dispatchPlayerAction(broken.state, {
      type: 'moveDie',
      from: { c: 1, r: 0 },
      to: { c: 0, r: 0 },
    });
    expect(reformed.state.dice.every((die) => die.buffs.armor === 3)).toBe(true);
    expect(cornerBastionEvents(reformed.events)).toHaveLength(0);
  });

  it('caps Corner Bastion Armor at 10 total per die and lets Formation Doctrine push toward the cap', () => {
    const makeCorners = (
      catalysts: GameState['catalysts'],
      armor: number,
      granted: number,
    ) =>
      makeState({
        catalysts,
        dice: [
          makeDie(1, { c: 0, r: 0 }, 5, 5, { armor, cornerBastionGranted: granted }),
          makeDie(2, { c: 4, r: 0 }, 5, 5, { armor, cornerBastionGranted: granted }),
          makeDie(3, { c: 0, r: 5 }, 5, 5, { armor, cornerBastionGranted: granted }),
          makeDie(4, { c: 3, r: 5 }, 5, 5, { armor, cornerBastionGranted: granted }),
        ],
      });
    const capped = dispatchPlayerAction(makeCorners(['cornerBastion'], 8, 8), {
      type: 'moveDie',
      from: { c: 3, r: 5 },
      to: { c: 4, r: 5 },
    });
    expect(capped.state.dice.every((die) => die.buffs.armor === 10)).toBe(true);
    expect(capped.state.dice.every((die) => die.buffs.cornerBastionGranted === 10)).toBe(true);

    const boosted = dispatchPlayerAction(
      makeCorners(['cornerBastion', 'formationDoctrine'], 6, 6),
      {
        type: 'moveDie',
        from: { c: 3, r: 5 },
        to: { c: 4, r: 5 },
      },
    );
    expect(boosted.state.dice.every((die) => die.buffs.armor === 10)).toBe(true);
    expect(boosted.state.dice.every((die) => die.buffs.cornerBastionGranted === 10)).toBe(true);
  });

  it('re-arms Corner Bastion on the next wave', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['battleCry'],
      catalysts: ['cornerBastion'],
      catalystWaveFlags: {
        airMailUsed: false,
        coreBoostUsed: false,
        cornerBastionUsed: true,
        intoTheBreachUsed: false,
      },
      dice: [
        makeDie(1, { c: 0, r: 0 }, 5, 5, { armor: 3, cornerBastionGranted: 3 }),
        makeDie(2, { c: 4, r: 0 }, 5, 5, { armor: 3, cornerBastionGranted: 3 }),
        makeDie(3, { c: 0, r: 5 }, 5, 5, { armor: 3, cornerBastionGranted: 3 }),
        makeDie(4, { c: 4, r: 5 }, 5, 5, { armor: 3, cornerBastionGranted: 3 }),
      ],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'battleCry' });
    expect(result.changed).toBe(true);
    expect(result.state.waveIndex).toBe(1);
    expect(result.state.catalystWaveFlags.cornerBastionUsed).toBe(true);
    expect(result.state.dice.every((die) => die.buffs.armor === 6)).toBe(true);
    expect(result.state.dice.every((die) => die.buffs.cornerBastionGranted === 6)).toBe(true);
  });

  it('defines the six formation catalysts with their rarity metadata', () => {
    expect(getTacticDef('siegeTower')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('shieldWall')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('battleSquare')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('encircle')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('cornerBastion')).toMatchObject({ category: 'catalyst', rarity: 'epic' });
    expect(getTacticDef('cornerMight')).toMatchObject({ category: 'catalyst', rarity: 'epic' });
  });
});

describe('new catalyst batch', () => {
  it('defines the new catalyst and command metadata', () => {
    expect(getTacticDef('highGuard')).toMatchObject({ category: 'catalyst', rarity: 'common' });
    expect(getTacticDef('formationDoctrine')).toMatchObject({
      category: 'catalyst',
      rarity: 'rare',
    });
    expect(getTacticDef('leapfrogMastery')).toMatchObject({
      category: 'catalyst',
      rarity: 'rare',
    });
    expect(getTacticDef('mergeMastery')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('reaperDoctrine')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('inspiringOrders')).toMatchObject({
      category: 'catalyst',
      rarity: 'rare',
    });
    expect(getTacticDef('reinforcements')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('sixShooter')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('loneWolves')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('packTactics')).toMatchObject({ category: 'catalyst', rarity: 'rare' });
    expect(getTacticDef('scatteredSteps')).toMatchObject({
      category: 'catalyst',
      rarity: 'rare',
    });
    expect(getTacticDef('corneredFury')).toMatchObject({ category: 'command', rarity: 'rare' });
    expect(getTacticDef('phalanx')).toMatchObject({ category: 'command', rarity: 'common' });
  });

  it('grants High Guard Armor only after an attack from above', () => {
    const above = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 1)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 20, maxHp: 20, attack: 0, countdown: 9 })],
      catalysts: ['highGuard'],
    });
    const hitAbove = dispatchPlayerAction(above, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(hitAbove.state.dice[0]?.hp).toBe(1);
    expect(hitAbove.state.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.highGuardArmor);

    const below = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 20, maxHp: 20, attack: 0, countdown: 9 })],
      catalysts: ['highGuard'],
    });
    const hitBelow = dispatchPlayerAction(below, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 2, r: 2 },
    });
    expect(hitBelow.state.dice[0]?.buffs.armor).toBe(0);
  });

  it('doubles Formation effects with Formation Doctrine', () => {
    const aligned = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }), makeDie(2, { c: 2, r: 3 })],
      catalysts: ['formation', 'formationDoctrine'],
    });
    expect(getDieBasePower(aligned, aligned.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.formationPower * 2,
    );

    const wall = makeState({
      dice: [
        makeDie(1, { c: 0, r: 2 }),
        makeDie(2, { c: 1, r: 2 }),
        makeDie(3, { c: 2, r: 1 }),
      ],
      catalysts: ['shieldWall', 'formationDoctrine'],
    });
    const formed = dispatchPlayerAction(wall, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 2 },
    });
    expect(formed.changed).toBe(true);
    expect(
      formed.state.dice.every(
        (die) => die.buffs.shieldWallArmor === TACTIC_TUNING.shieldWallArmor * 2,
      ),
    ).toBe(true);
  });

  it('doubles Leapfrog effects with Leapfrog Mastery', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 1 }, 3, 1),
        makeDie(2, { c: 2, r: 2 }, 3, 1),
      ],
      enemies: [makeEnemy('grunt', 99, { c: 2, r: 4 }, { hp: 10, maxHp: 10, attack: 0, countdown: 9 })],
      catalysts: [
        'leapfrogMomentum',
        'leapfrogShockwave',
        'leapfrogVitality',
        'leapfrogStep',
        'leapfrogRelay',
        'leapfrogLine',
        'leapfrogMastery',
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 2, r: 1 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const jumper = result.state.dice.find((die) => die.id === 1) as PlayerDie;
    const hopped = result.state.dice.find((die) => die.id === 2) as PlayerDie;
    expect(jumper.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogMomentumPower * 2);
    expect(jumper.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges * 2);
    expect(jumper.hp).toBe(3);
    expect(hopped.buffs.powerNext).toBe(TACTIC_TUNING.leapfrogShockwavePower * 2);
    expect(hopped.buffs.strideCharges).toBe(TACTIC_TUNING.leapfrogStrideCharges * 2);
    expect(hopped.hp).toBe(3);
    expect(result.state.enemies.find((enemy) => enemy.id === 99)?.hp).toBe(
      10 - TACTIC_TUNING.leapfrogLineDamage * 2,
    );
  });

  it('doubles Merge effects with Merge Mastery', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 3 }, 2, 2),
        makeDie(2, { c: 2, r: 2 }, 2, 2),
      ],
      enemies: [makeEnemy('grunt', 99, { c: 1, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 9 })],
      catalysts: ['mergeBlast', 'mergeDeflect', 'mergePulse', 'mergeMastery'],
    });
    const result = dispatchPlayerAction(state, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const merged = result.state.dice[0] as PlayerDie;
    expect(merged.buffs.deflectCharges).toBe(TACTIC_TUNING.mergeDeflectCharges * 2);
    expect(getNextTurnPower(merged)).toBe(TACTIC_TUNING.mergePulsePower * 2);
    expect(result.state.enemies.find((enemy) => enemy.id === 99)?.hp).toBe(
      10 - TACTIC_TUNING.mergeBlastDamage * 2,
    );
  });

  it("doubles Kill/death effects with Reaper's Doctrine", () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 4, 4),
        makeDie(2, { c: 1, r: 2 }, 1, 1),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 3, attack: 0, countdown: 9 }),
        makeEnemy('grunt', 2, { c: 3, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 3 }),
      ],
      catalysts: [
        'executionersChain',
        'killChain',
        'intimidatingKill',
        'deathBlast',
        'soulHarvest',
        'reaperDoctrine',
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(
      10 - TACTIC_TUNING.deathBlastDamage * 2,
    );
    expect(result.state.enemies.find((enemy) => enemy.id === 2)).toMatchObject({
      stunTurns:
        TACTIC_TUNING.intimidatingKillStunTurns * 2 +
        TACTIC_TUNING.killChainStunTurns * 2,
      stunFresh: true,
      countdown: 0,
    });
    expect(result.state.dice.find((die) => die.id === 1)?.buffs.powerNext).toBe(
      TACTIC_TUNING.executionersChainPower * 2,
    );
    expect(result.state.dice.find((die) => die.id === 2)?.buffs.powerNext).toBe(
      TACTIC_TUNING.soulHarvestPower * 2,
    );
  });

  it('adds Inspiring Orders to command buffs and charges but not excluded commands', () => {
    const applyCommand = (id: CommandId, catalysts: CatalystId[] = ['inspiringOrders']) => {
      const state = makeState({
        dice: [
          makeDie(1, { c: 2, r: 2 }, 3, 3),
          makeDie(2, { c: 2, r: 3 }, 2, 2),
        ],
        catalysts,
      });
      const events: GameEvent[] = [];
      applyTactic(state, id, events);
      return { state, events };
    };

    const battle = applyCommand('battleCry');
    expect(battle.state.dice.map((die) => die.buffs.powerNext)).toEqual([3, 3]);
    const battleTrigger = battle.events.find((event) => event.type === 'tacticTriggered');
    expect(
      battleTrigger?.type === 'tacticTriggered'
        ? battleTrigger.effects.find((effect) => effect.kind === 'power')?.targets[0]?.amount
        : null,
    ).toBe(3);

    const cases: Array<[CommandId, (die: PlayerDie) => number, number]> = [
      ['bulwark', (die) => die.buffs.armor, 4],
      ['aegis', (die) => die.buffs.deflectCharges, 2],
      ['staggeringBlow', (die) => die.buffs.stunNext, 3],
      ['leechingStrike', (die) => die.buffs.leechNext, 5],
      ['backstab', (die) => die.buffs.backstabNext, 3],
      ['freshEdge', (die) => die.buffs.powerNext, 3],
      ['windStep', (die) => die.buffs.strideCharges, 2],
      ['longReach', (die) => die.buffs.diagonalCharges, 2],
      ['piercingTips', (die) => die.buffs.pierceCharges, 2],
    ];
    for (const [id, read, expected] of cases) {
      const { state } = applyCommand(id);
      expect(state.dice.every((die) => read(die) === expected)).toBe(true);
    }

    const sharpened = applyCommand('sharpenedPips');
    expect(sharpened.state.dice.map((die) => die.buffs.powerNext)).toEqual([3, 0]);
    const rally = applyCommand('rally');
    expect(rally.state.dice.map((die) => die.buffs.powerNext)).toEqual([0, 3]);

    const healState = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 1)],
      catalysts: ['inspiringOrders'],
    });
    applyTactic(healState, 'fieldMending', []);
    expect(healState.dice[0]?.hp).toBe(3);
    const promoteState = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      catalysts: ['inspiringOrders'],
    });
    applyTactic(promoteState, 'fieldPromotion', []);
    expect(promoteState.dice[0]?.level).toBe(2);
    const wildState = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      catalysts: ['inspiringOrders'],
    });
    applyTactic(wildState, 'wildMerge', []);
    expect(wildState.dice[0]?.buffs.wildMergeCharges).toBe(1);
  });

  it('gates Cornered Fury and Phalanx by live dice count and applies their commands', () => {
    const makeDice = (count: number): PlayerDie[] =>
      Array.from({ length: count }, (_, index) =>
        makeDie(index + 1, { c: index % 5, r: 2 + Math.floor(index / 5) }),
      );
    expect(isTacticAvailable(makeState({ dice: makeDice(3) }), getTacticDef('corneredFury'))).toBe(
      true,
    );
    expect(isTacticAvailable(makeState({ dice: makeDice(4) }), getTacticDef('corneredFury'))).toBe(
      false,
    );
    expect(isTacticAvailable(makeState({ dice: makeDice(5) }), getTacticDef('phalanx'))).toBe(false);
    expect(isTacticAvailable(makeState({ dice: makeDice(6) }), getTacticDef('phalanx'))).toBe(true);

    const fury = makeState({ dice: makeDice(3), catalysts: ['inspiringOrders'] });
    applyTactic(fury, 'corneredFury', []);
    for (const die of fury.dice) {
      expect(die.buffs.powerNext).toBe(TACTIC_TUNING.corneredFuryPower + 1);
      expect(die.buffs.deflectCharges).toBe(TACTIC_TUNING.corneredFuryDeflect + 1);
    }

    const phalanx = makeState({ dice: makeDice(6), catalysts: ['inspiringOrders'] });
    applyTactic(phalanx, 'phalanx', []);
    for (const die of phalanx.dice) {
      expect(die.buffs.armor).toBe(TACTIC_TUNING.phalanxArmor + 1);
    }

    const plainFury = makeState({ dice: makeDice(3) });
    applyTactic(plainFury, 'corneredFury', []);
    expect(plainFury.dice[0]?.buffs.powerNext).toBe(TACTIC_TUNING.corneredFuryPower);
    expect(plainFury.dice[0]?.buffs.deflectCharges).toBe(TACTIC_TUNING.corneredFuryDeflect);

    const plainPhalanx = makeState({ dice: makeDice(6) });
    applyTactic(plainPhalanx, 'phalanx', []);
    expect(plainPhalanx.dice[0]?.buffs.armor).toBe(TACTIC_TUNING.phalanxArmor);
  });

  it('gates thorns upgrades behind counterattack being off', () => {
    const state = makeState();
    COMBAT_TUNING.counterattack = true;
    for (const id of THORNS_UPGRADE_IDS) {
      expect(isTacticAvailable(state, getTacticDef(id))).toBe(false);
    }
    COMBAT_TUNING.counterattack = false;
    for (const id of THORNS_UPGRADE_IDS) {
      expect(isTacticAvailable(state, getTacticDef(id))).toBe(true);
    }
  });

  it('applies Barbed Parry charges to every live die', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 }), makeDie(2, { c: 3, r: 2 })],
    });
    applyTactic(state, 'barbedParry', []);
    for (const die of state.dice) {
      expect(die.buffs.parryCharges).toBe(TACTIC_TUNING.barbedParryCharges);
    }

    const inspired = makeState({
      dice: [makeDie(1, { c: 2, r: 2 })],
      catalysts: ['inspiringOrders'],
    });
    applyTactic(inspired, 'barbedParry', []);
    expect(inspired.dice[0]?.buffs.parryCharges).toBe(TACTIC_TUNING.barbedParryCharges + 1);
  });

  it('applies Lone Wolves and Pack Tactics only at their dice-count thresholds', () => {
    const loneDice = (count: number): PlayerDie[] =>
      Array.from({ length: count }, (_, index) => makeDie(index + 1, { c: index % 5, r: 2 }));
    const loneAtThree = makeState({ dice: loneDice(3), catalysts: ['loneWolves'] });
    expect(getDieBasePower(loneAtThree, loneAtThree.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.loneWolvesPower,
    );
    expect(getDiePersistentPowerBonus(loneAtThree, loneAtThree.dice[0] as PlayerDie)).toBe(
      TACTIC_TUNING.loneWolvesPower,
    );
    const loneAtFour = makeState({ dice: loneDice(4), catalysts: ['loneWolves'] });
    expect(getDieBasePower(loneAtFour, loneAtFour.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage,
    );

    const packAtFive = makeState({ dice: loneDice(5), catalysts: ['packTactics'] });
    expect(getDieBasePower(packAtFive, packAtFive.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage,
    );
    const packAtSix = makeState({ dice: loneDice(6), catalysts: ['packTactics'] });
    expect(getDieBasePower(packAtSix, packAtSix.dice[0] as PlayerDie)).toBe(
      BALANCE.endlessDieBaseDamage + TACTIC_TUNING.packTacticsPower,
    );
  });

  it('grants diagonal movement and strikes with Scattered Steps while at three dice', () => {
    const baseDice = (extra = false): PlayerDie[] => [
      makeDie(1, { c: 2, r: 2 }, 1, 1),
      makeDie(2, { c: 0, r: 0 }, 1, 1),
      makeDie(3, { c: 4, r: 0 }, 1, 1),
      ...(extra ? [makeDie(4, { c: 4, r: 4 }, 1, 1)] : []),
    ];
    const active = makeState({ dice: baseDice(), catalysts: ['scatteredSteps'] });
    expect(canMoveDie(active, { c: 2, r: 2 }, { c: 3, r: 3 })).toBe(true);
    expect(getValidMoveTargets(active, { c: 2, r: 2 })).toContainEqual({ c: 3, r: 3 });
    expect(getDieAbilities(active, active.dice[0] as PlayerDie).diagonal).toBe(true);

    const inactive = makeState({ dice: baseDice(true), catalysts: ['scatteredSteps'] });
    expect(canMoveDie(inactive, { c: 2, r: 2 }, { c: 3, r: 3 })).toBe(false);
    expect(getDieAbilities(inactive, inactive.dice[0] as PlayerDie).diagonal).toBe(false);

    const attackState = makeState({
      dice: baseDice(),
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 3 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['scatteredSteps'],
    });
    expect(previewPlayerAttack(attackState, { c: 2, r: 2 }, { c: 3, r: 3 })?.kind).toBe(
      'diagonal',
    );
    const tooMany = makeState({
      dice: baseDice(true),
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 3 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['scatteredSteps'],
    });
    expect(previewPlayerAttack(tooMany, { c: 2, r: 2 }, { c: 3, r: 3 })).toBeNull();

    const charged = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 2, 2, { diagonalCharges: 1 }),
        makeDie(2, { c: 0, r: 0 }, 1, 1),
        makeDie(3, { c: 4, r: 0 }, 1, 1),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 3 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['scatteredSteps'],
    });
    const chargedAttack = dispatchPlayerAction(charged, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 3, r: 3 },
    });
    expect(chargedAttack.changed).toBe(true);
    expect(chargedAttack.state.dice.find((die) => die.id === 1)?.buffs.diagonalCharges).toBe(1);
  });

  it('fires a 2-damage, 4-cell Six-Shooter projectile after moving and stops at walls/first enemies', () => {
    const base = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 6, 6, { powerNext: 5 })],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter'],
    });
    const shot = dispatchPlayerAction(base, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(shot.changed).toBe(true);
    expect(shot.state.enemies[0]?.hp).toBe(5 - TACTIC_TUNING.sixShooterDamage);
    expect(shot.state.dice[0]?.buffs.powerNext).toBe(5);
    const shotEvent = shot.events.find((event) => event.type === 'dieShot');
    expect(shotEvent).toMatchObject({
      type: 'dieShot',
      dieId: 1,
      targetEnemyId: 1,
      damage: TACTIC_TUNING.sixShooterDamage,
    });

    const diagonalState = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 6, 6),
        makeDie(2, { c: 0, r: 0 }),
        makeDie(3, { c: 4, r: 0 }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 4, r: 4 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter', 'scatteredSteps'],
    });
    const diagonalShot = dispatchPlayerAction(diagonalState, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 3, r: 3 },
    });
    expect(diagonalShot.changed).toBe(true);
    expect(diagonalShot.state.enemies[0]?.hp).toBe(3);
    expect(diagonalShot.events.find((event) => event.type === 'dieShot')).toMatchObject({
      dir: { c: 1, r: 1 },
      targetEnemyId: 1,
    });

    const lowLevel = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 5, 5)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter'],
    });
    const noShot = dispatchPlayerAction(lowLevel, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(noShot.state.enemies[0]?.hp).toBe(5);
    expect(noShot.events.some((event) => event.type === 'dieShot')).toBe(false);

    const blocked = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      terrain: [{ pos: { c: 2, r: 2 }, kind: 'wall' }],
      catalysts: ['sixShooter'],
    });
    const wallShot = dispatchPlayerAction(blocked, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(wallShot.state.enemies[0]?.hp).toBe(5);
    expect(wallShot.events.find((event) => event.type === 'dieShot')).toMatchObject({
      targetEnemyId: null,
    });

    const firstEnemy = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
        makeEnemy('grunt', 2, { c: 3, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter'],
    });
    const stopped = dispatchPlayerAction(firstEnemy, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(stopped.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(3);
    expect(stopped.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(5);

    const large = GRID_PRESETS.large;
    const largeState = makeState({
      grid: { ...large },
      core: {
        pos: getCorePos(large),
        hp: BALANCE.coreHp,
        maxHp: BALANCE.coreHp,
        deflectCharges: 0,
      },
      dice: [makeDie(1, { c: 0, r: 2 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 5, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter'],
    });
    const atRange = dispatchPlayerAction(largeState, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(atRange.state.enemies[0]?.hp).toBe(3);

    const farState = makeState({
      grid: { ...large },
      core: {
        pos: getCorePos(large),
        hp: BALANCE.coreHp,
        maxHp: BALANCE.coreHp,
        deflectCharges: 0,
      },
      dice: [makeDie(1, { c: 0, r: 2 }, 6, 6)],
      enemies: [
        makeEnemy('grunt', 1, { c: 6, r: 2 }, { hp: 5, maxHp: 5, attack: 0, countdown: 9 }),
      ],
      catalysts: ['sixShooter'],
    });
    const outOfRange = dispatchPlayerAction(farState, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 1, r: 2 },
    });
    expect(outOfRange.state.enemies[0]?.hp).toBe(5);
  });

  it('places a level 1 die on a free deploy tile at wave start while below the field cap', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['battleCry'],
      catalysts: ['reinforcements'],
      maxFieldDice: 3,
      dice: [makeDie(1, { c: 0, r: 4 }, 2, 2), makeDie(2, { c: 1, r: 4 }, 2, 2)],
      waveIndex: 0,
      seed: 1,
    });
    const result = dispatch(state, { type: 'chooseTactic', tacticId: 'battleCry' });
    expect(result.changed).toBe(true);
    expect(result.state.dice).toHaveLength(3);
    const added = result.state.dice.find((die) => die.id > 2) as PlayerDie;
    expect(added).toMatchObject({
      level: TACTIC_TUNING.reinforcementsLevel,
      hp: TACTIC_TUNING.reinforcementsLevel,
    });
    expect(getDeployCells(result.state.grid, result.state.core.pos)).toContainEqual(added.pos);
    expect(result.events.some((event) => event.type === 'diePlaced' && event.dieId === added.id)).toBe(
      true,
    );
    expect(
      result.events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'reinforcements',
      ),
    ).toBe(true);

    const full = makeState({
      phase: 'reward',
      pendingTacticOffers: ['battleCry'],
      catalysts: ['reinforcements'],
      maxFieldDice: 3,
      dice: [
        makeDie(1, { c: 0, r: 4 }, 2, 2),
        makeDie(2, { c: 1, r: 4 }, 2, 2),
        makeDie(3, { c: 2, r: 4 }, 2, 2),
      ],
      waveIndex: 0,
      seed: 1,
    });
    const capped = dispatch(full, { type: 'chooseTactic', tacticId: 'battleCry' });
    expect(capped.state.dice).toHaveLength(3);
    expect(capped.events.some((event) => event.type === 'diePlaced')).toBe(false);
  });
});

describe('specialist commands', () => {
  it('transforms the lowest-level non-special die and locks it to 1/1 with no power buffs', () => {
    const state = makeState({
      dice: [
        makeDie(1, { c: 0, r: 0 }, 3, 3),
        makeDie(2, { c: 1, r: 0 }, 1, 1, {
          powerNext: 4,
          backstabNext: 2,
          rampageStreak: 3,
          armor: 2,
        }),
        makeDie(3, { c: 2, r: 0 }, 2, 2),
      ],
    });
    applyTactic(state, 'cleric', []);
    const target = state.dice.find((die) => die.id === 2)!;
    expect(target.special).toBe('cleric');
    expect(target.level).toBe(1);
    expect(target.hp).toBe(1);
    expect(target.buffs.powerNext).toBe(0);
    expect(target.buffs.backstabNext).toBe(0);
    expect(target.buffs.rampageStreak).toBe(0);
    expect(target.buffs.armor).toBe(2);
    expect(state.dice.find((die) => die.id === 1)!.special).toBeUndefined();
  });

  it('skips dice that are already specialists when choosing a target', () => {
    const state = makeState({
      dice: [
        { ...makeDie(1, { c: 0, r: 0 }, 1, 1), special: 'cleric' },
        makeDie(2, { c: 1, r: 0 }, 2, 2),
      ],
    });
    applyTactic(state, 'warden', []);
    expect(state.dice.find((die) => die.id === 1)!.special).toBe('cleric');
    expect(state.dice.find((die) => die.id === 2)!.special).toBe('warden');
  });

  it('is only offered while a non-special die is on the field', () => {
    expect(isTacticAvailable(makeState({ dice: [] }), getTacticDef('cleric'))).toBe(false);
    expect(
      isTacticAvailable(makeState({ dice: [makeDie(1, { c: 0, r: 0 })] }), getTacticDef('cleric')),
    ).toBe(true);
    const allSpecial = makeState({
      dice: [{ ...makeDie(1, { c: 0, r: 0 }, 1, 1), special: 'cleric' }],
    });
    expect(isTacticAvailable(allSpecial, getTacticDef('warden'))).toBe(false);
  });

  it('Cleric grants +2 power to friendly dice inside its 5x5 only', () => {
    const cleric = { ...makeDie(1, { c: 2, r: 2 }, 1, 1), special: 'cleric' as const };
    const inside = makeDie(2, { c: 4, r: 4 }, 1, 1);
    const outside = makeDie(3, { c: 0, r: 5 }, 1, 1);
    const state = makeState({ dice: [cleric, inside, outside] });
    const enemy = makeEnemy('grunt', 9, { c: 0, r: 0 }, { hp: 99, maxHp: 99, attack: 0 });
    expect(getDieAttackDamage(state, inside, enemy, inside.pos)).toBe(
      BALANCE.endlessDieBaseDamage + 2,
    );
    expect(getDieAttackDamage(state, outside, enemy, outside.pos)).toBe(
      BALANCE.endlessDieBaseDamage,
    );
  });

  it('keeps specialists at 0 power and ignores power/level buff commands', () => {
    const state = makeState({
      dice: [{ ...makeDie(1, { c: 0, r: 0 }, 1, 1), special: 'cleric' }],
    });
    const die = state.dice[0]!;
    expect(getDieBasePower(state, die)).toBe(0);
    applyTactic(state, 'battleCry', []);
    expect(die.buffs.powerNext).toBe(0);
    applyTactic(state, 'fieldPromotion', []);
    expect(die.level).toBe(1);
  });

  it('specialists cannot attack', () => {
    const die = { ...makeDie(1, { c: 1, r: 1 }, 1, 1), special: 'cleric' as const };
    const enemy = makeEnemy('grunt', 50, { c: 2, r: 1 }, { hp: 5 });
    const state = makeState({ dice: [die], enemies: [enemy] });
    expect(getValidAttackTargets(state, die.pos)).toEqual([]);
    expect(previewPlayerAttack(state, die.pos, enemy.pos)).toBeNull();
  });
});

describe('attack-shape commands and outpost', () => {
  it('trident strike hits the three-cell shape and consumes its charge', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 4 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 2, { c: 1, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 3, { c: 3, r: 3 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
      ],
    });
    applyTactic(state, 'tridentStrike', []);
    expect(getValidAttackTargets(state, { c: 2, r: 4 })).toContainEqual({ c: 1, r: 3 });
    const preview = previewPlayerAttack(state, { c: 2, r: 4 }, { c: 2, r: 3 });
    expect(preview?.kind).toBe('trident');
    if (preview?.kind !== 'trident') {
      throw new Error('expected trident preview');
    }
    expect(preview.targets.map((target) => target.enemyId).sort()).toEqual([1, 2, 3]);
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 4 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    for (const id of [1, 2, 3]) {
      expect(result.state.enemies.find((enemy) => enemy.id === id)?.hp).toBe(9);
    }
    expect(result.state.dice[0]?.buffs.tridentCharges).toBe(0);
    expect(
      result.events.some(
        (event) => event.type === 'areaAttack' && event.attackKind === 'trident',
      ),
    ).toBe(true);
  });

  it('spin slash hits every adjacent enemy and consumes its charge', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 3 }, 3, 3)],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 2, { c: 1, r: 2 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
        makeEnemy('grunt', 3, { c: 3, r: 4 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 }),
      ],
    });
    applyTactic(state, 'spinSlash', []);
    const preview = previewPlayerAttack(state, { c: 2, r: 3 }, { c: 1, r: 2 });
    expect(preview?.kind).toBe('spin');
    if (preview?.kind !== 'spin') {
      throw new Error('expected spin preview');
    }
    expect(preview.targets.map((target) => target.enemyId).sort()).toEqual([1, 2, 3]);
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 3 },
      to: { c: 1, r: 2 },
    });
    expect(result.changed).toBe(true);
    for (const id of [1, 2, 3]) {
      expect(result.state.enemies.find((enemy) => enemy.id === id)?.hp).toBe(9);
    }
    expect(result.state.dice[0]?.buffs.spinSlashCharges).toBe(0);
  });

  it('extended pierce reaches a fourth cell', () => {
    const die = makeDie(1, { c: 0, r: 4 }, 3, 3, { pierceCharges: 1 });
    const enemy = makeEnemy('grunt', 1, { c: 4, r: 4 }, { hp: 10, maxHp: 10, attack: 0, countdown: 5 });
    const baseState = makeState({ dice: [die], enemies: [enemy] });
    expect(previewPlayerAttack(baseState, { c: 0, r: 4 }, { c: 4, r: 4 })).toBeNull();
    const extended = makeState({
      catalysts: ['extendedPierce'],
      dice: [die],
      enemies: [enemy],
    });
    expect(previewPlayerAttack(extended, { c: 0, r: 4 }, { c: 4, r: 4 })?.kind).toBe('pierce');
  });

  it('outpost adds permanent deploy spots above the bottom deploy zone', () => {
    const state = makeState({});
    applyTactic(state, 'outpost', []);
    expect(state.deploySpots).toHaveLength(1);
    const first = state.deploySpots[0]!;
    expect(first.r).toBeLessThan(state.grid.rows - BALANCE.deployRows);
    expect(isValidPlacementCell(state, first)).toBe(true);
    applyTactic(state, 'outpost', []);
    expect(state.deploySpots).toHaveLength(2);
    expect(state.deploySpots[0]).not.toEqual(state.deploySpots[1]);
  });
});

describe('die combat summary helpers', () => {
  it('summarizes every defense layer, including formation, aura, wave, timed, and Battle Focus resist', () => {
    const warden = { ...makeDie(2, { c: 2, r: 3 }, 1, 1), special: 'warden' as const };
    const die = makeDie(1, { c: 2, r: 4 }, 4, 4, {
      armor: 2,
      shieldWallArmor: 1,
      deflectCharges: 2,
      timedResist: [{ amount: 1, expiresOnTurn: 4 }],
      powerNext: 1,
    });
    const state = makeState({
      dice: [die, warden],
      catalysts: ['battleFocus'],
      tempCatalysts: ['ironhide'],
    });
    const summary = getDieDefenseSummary(state, die);
    expect(summary.armor).toBe(3);
    expect(summary.armorFromBuffs).toBe(2);
    expect(summary.armorFromFormation).toBe(1);
    expect(summary.deflect).toBe(2);
    expect(summary.wardenResist).toBe(1);
    expect(summary.timedResist).toBe(1);
    expect(summary.tempCatalystResist).toBe(1);
    expect(summary.catalystResist).toBe(1);
    expect(summary.resist).toBe(4);
    expect(getDieCombatSummary(state, die).defense).toEqual(summary);
  });

  it('computes effective power from base plus temporary, formation, rampage, and Backstab bonuses', () => {
    const die = makeDie(1, { c: 2, r: 4 }, 1, 1, {
      powerNext: 2,
      battleSquarePower: 1,
      backstabNext: 3,
      rampageStreak: 2,
      powerNextTurn: [{ amount: 1, expiresOnTurn: 2 }],
    });
    const enemy = makeEnemy('grunt', 1, { c: 2, r: 1 }, { hp: 20, maxHp: 20, attack: 0, countdown: 9 });
    const state = makeState({ dice: [die], enemies: [enemy], catalysts: ['rampage'] });
    const power = getDiePowerSummary(state, die);
    expect(power.base).toBe(1);
    expect(power.powerNext).toBe(2);
    expect(power.formationPower).toBe(1);
    expect(power.nextTurn).toBe(1);
    expect(power.rampage).toBe(2);
    expect(power.backstab).toBe(3);
    expect(power.bonus).toBe(9);
    expect(power.effective).toBe(10);
    expect(getDieAttackDamage(state, die, enemy, die.pos)).toBe(10);
  });

  it('keeps target-only modifiers such as High Ground out of the die power summary', () => {
    const die = makeDie(1, { c: 2, r: 1 }, 4, 4);
    const enemy = makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 20, maxHp: 20, attack: 0, countdown: 9 });
    const state = makeState({ dice: [die], enemies: [enemy], catalysts: ['highGround'] });
    expect(getDiePowerSummary(state, die).effective).toBe(1);
    expect(getDieAttackDamage(state, die, enemy, die.pos)).toBe(1 + TACTIC_TUNING.highGroundBonus);
  });
});

import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS } from './balance';
import { getDieAttackDamage } from './combat';
import { getCorePos } from './grid';
import { createInitialState, dispatchPlayerAction, resolveEnemyPhase, runEnemyPhase } from './rules';
import {
  applyTactic,
  emptyDieBuffs,
  getDieBasePower,
  getTacticDef,
  getTacticOffers,
  TACTIC_TUNING,
  type CommandId,
  type TacticId,
} from './tactics';
import type { Enemy, EnemyKind, GameEvent, GameState, PlayerDie, Pos } from './types';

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

describe('new catalyst batch', () => {
  it('promotes a level 1 die to level 2 and heals it on its first direct kill', () => {
    const state = makeState({
      catalysts: ['combatExperience'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [makeEnemy('runner', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, attack: 0 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    const die = result.state.dice.find((candidate) => candidate.id === 1) as PlayerDie;
    expect(die.level).toBe(2);
    expect(die.hp).toBe(2);
    expect(
      result.events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'combatExperience',
      ),
    ).toBe(true);

    const veteran = makeState({
      catalysts: ['combatExperience'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      enemies: [makeEnemy('runner', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, attack: 0 })],
    });
    const second = dispatchPlayerAction(veteran, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(second.state.dice.find((die) => die.id === 1)?.level).toBe(2);
  });

  it('heals every live die 1 HP on wave clear with Wave Mending', () => {
    const state = makeState({
      catalysts: ['waveMending'],
      enemies: [],
      dice: [
        makeDie(1, { c: 1, r: 2 }, 3, 1),
        makeDie(2, { c: 3, r: 2 }, 1, 1),
      ],
    });
    const result = resolveEnemyPhase(state);
    expect(result.state.phase).toBe('reward');
    expect(result.state.dice.find((die) => die.id === 1)?.hp).toBe(2);
    expect(result.state.dice.find((die) => die.id === 2)?.hp).toBe(1);
  });

  it('drops and opens a care package with three unique command offers excluding Air Drop', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 2, r: 2 })],
    });
    const events: GameEvent[] = [];
    applyTactic(state, 'airDrop', events);
    expect(state.carePackages).toHaveLength(1);
    const pkg = state.carePackages[0]!;
    expect(events.some((event) => event.type === 'carePackageDropped')).toBe(true);

    const moved = makeState({
      dice: [makeDie(1, { c: 2, r: 2 })],
      carePackages: [{ id: pkg.id, pos: { c: 2, r: 3 } }],
    });
    const result = dispatchPlayerAction(moved, {
      type: 'moveDie',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.carePackages).toHaveLength(0);
    const pending = result.state.pendingCarePackage;
    expect(pending).not.toBeNull();
    expect(pending?.offers).toHaveLength(TACTIC_TUNING.carePackageOfferCount);
    expect(new Set(pending?.offers).size).toBe(pending?.offers.length);
    for (const offer of pending?.offers ?? []) {
      const def = getTacticDef(offer);
      expect(def.category).toBe('command');
      expect(offer).not.toBe('airDrop');
    }

    const choices = pending?.offers ?? [];
    const chosen = choices[0] as CommandId;
    const afterChoice = dispatchPlayerAction(result.state, {
      type: 'chooseCarePackageCommand',
      commandId: chosen,
    });
    expect(afterChoice.changed).toBe(true);
    expect(afterChoice.state.pendingCarePackage).toBeNull();
    expect(afterChoice.state.pickHistory).toEqual([chosen]);
    expect(
      afterChoice.events.some(
        (event) => event.type === 'carePackageOpened' && event.commandId === chosen,
      ),
    ).toBe(true);
    expect(
      afterChoice.events.some(
        (event) => event.type === 'tacticTriggered' && event.source.kind === 'tactic',
      ),
    ).toBe(true);
  });

  it('drops a package on the next wave with Supply Drop', () => {
    const state = makeState({
      phase: 'reward',
      pendingTacticOffers: ['supplyDrop'],
    });
    const result = dispatchPlayerAction(state, { type: 'chooseTactic', tacticId: 'supplyDrop' });
    expect(result.changed).toBe(true);
    expect(result.state.catalysts).toContain('supplyDrop');
    expect(result.state.carePackages).toHaveLength(1);
    expect(
      result.events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'supplyDrop',
      ),
    ).toBe(true);
  });

  it('gives the lowest-level live die a one-use Wild Merge that upgrades the higher level', () => {
    const targetState = makeState({
      dice: [
        makeDie(1, { c: 0, r: 1 }, 3, 3),
        makeDie(2, { c: 2, r: 2 }, 1, 1),
        makeDie(3, { c: 4, r: 4 }, 1, 1),
      ],
    });
    const events: GameEvent[] = [];
    applyTactic(targetState, 'wildMerge', events);
    expect(targetState.dice.find((die) => die.id === 2)?.buffs.wildMergeCharges).toBe(1);
    expect(targetState.dice.find((die) => die.id === 3)?.buffs.wildMergeCharges).toBe(0);

    const mergeState = makeState({
      dice: [
        makeDie(1, { c: 2, r: 2 }, 3, 3),
        makeDie(2, { c: 2, r: 4 }, 1, 1, { wildMergeCharges: 1 }),
      ],
    });
    const merged = dispatchPlayerAction(mergeState, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 4 },
    });
    expect(merged.changed).toBe(true);
    const survivor = merged.state.dice[0] as PlayerDie;
    expect(survivor.level).toBe(4);
    expect(survivor.hp).toBe(4);
    expect(survivor.buffs.wildMergeCharges).toBe(0);

    const equalMerge = makeState({
      dice: [
        makeDie(2, { c: 2, r: 2 }, 2, 1, { wildMergeCharges: 1 }),
        makeDie(1, { c: 2, r: 4 }, 2, 2),
      ],
    });
    const equalResult = dispatchPlayerAction(equalMerge, {
      type: 'swipeMerge',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 4 },
    });
    expect(equalResult.state.dice[0]?.buffs.wildMergeCharges).toBe(1);
  });

  it('hits enemies along a leapfrog row or column and is blocked by walls', () => {
    const grid = GRID_PRESETS.large;
    const corePos = getCorePos(grid);
    const horizontal = makeState({
      grid: { ...grid },
      core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      catalysts: ['leapfrogLine'],
      dice: [
        makeDie(1, { c: 1, r: 3 }),
        makeDie(2, { c: 2, r: 3 }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 0, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 2, { c: 4, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 3, { c: 6, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 4, { c: 3, r: 2 }, { hp: 3, maxHp: 3 }),
      ],
      terrain: [{ kind: 'wall', pos: { c: 5, r: 3 } }],
    });
    const rowResult = dispatchPlayerAction(horizontal, {
      type: 'moveDie',
      from: { c: 1, r: 3 },
      to: { c: 3, r: 3 },
    });
    expect(rowResult.changed).toBe(true);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(1);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(1);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(3);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 4)?.hp).toBe(3);
    const rowDamage = rowResult.events.find(
      (event): event is Extract<GameEvent, { type: 'enemyDamaged' }> =>
        event.type === 'enemyDamaged' && event.cause === 'leapfrogQuake',
    );
    expect(rowDamage).toMatchObject({
      origin: { c: 3, r: 3 },
      axis: 'row',
    });
    expect(rowDamage?.hits.map((hit) => hit.enemyId)).toEqual([1, 2]);
    expect(rowDamage?.hits.every((hit) => hit.enemyHpAfter === 1)).toBe(true);

    const vertical = makeState({
      grid: { ...grid },
      core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      catalysts: ['leapfrogLine'],
      dice: [
        makeDie(1, { c: 3, r: 1 }),
        makeDie(2, { c: 3, r: 2 }),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 0 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 2, { c: 3, r: 4 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 3, { c: 3, r: 6 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 4, { c: 4, r: 3 }, { hp: 3, maxHp: 3 }),
      ],
      terrain: [{ kind: 'wall', pos: { c: 3, r: 5 } }],
    });
    const colResult = dispatchPlayerAction(vertical, {
      type: 'moveDie',
      from: { c: 3, r: 1 },
      to: { c: 3, r: 3 },
    });
    expect(colResult.changed).toBe(true);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(1);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(1);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(3);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 4)?.hp).toBe(3);
    const colDamage = colResult.events.find(
      (event): event is Extract<GameEvent, { type: 'enemyDamaged' }> =>
        event.type === 'enemyDamaged' && event.cause === 'leapfrogQuake',
    );
    expect(colDamage).toMatchObject({
      origin: { c: 3, r: 3 },
      axis: 'column',
    });
    expect(colDamage?.hits.map((hit) => hit.enemyId)).toEqual([1, 2]);
  });

  it('hits enemies along the merge axis and stops at walls', () => {
    const grid = GRID_PRESETS.large;
    const corePos = getCorePos(grid);
    const horizontal = makeState({
      grid: { ...grid },
      core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      catalysts: ['mergeLine'],
      dice: [
        makeDie(1, { c: 2, r: 3 }, 2, 2),
        makeDie(2, { c: 3, r: 3 }, 2, 2),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 0, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 2, { c: 4, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 3, { c: 6, r: 3 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 4, { c: 3, r: 2 }, { hp: 3, maxHp: 3 }),
      ],
      terrain: [{ kind: 'wall', pos: { c: 5, r: 3 } }],
    });
    const rowResult = dispatchPlayerAction(horizontal, {
      type: 'swipeMerge',
      from: { c: 2, r: 3 },
      to: { c: 3, r: 3 },
    });
    expect(rowResult.changed).toBe(true);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(1);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(1);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(3);
    expect(rowResult.state.enemies.find((enemy) => enemy.id === 4)?.hp).toBe(3);

    const vertical = makeState({
      grid: { ...grid },
      core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp, deflectCharges: 0 },
      catalysts: ['mergeLine'],
      dice: [
        makeDie(1, { c: 3, r: 2 }, 2, 2),
        makeDie(2, { c: 3, r: 3 }, 2, 2),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 3, r: 0 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 2, { c: 3, r: 4 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 3, { c: 3, r: 6 }, { hp: 3, maxHp: 3 }),
        makeEnemy('grunt', 4, { c: 4, r: 3 }, { hp: 3, maxHp: 3 }),
      ],
      terrain: [{ kind: 'wall', pos: { c: 3, r: 5 } }],
    });
    const colResult = dispatchPlayerAction(vertical, {
      type: 'swipeMerge',
      from: { c: 3, r: 2 },
      to: { c: 3, r: 3 },
    });
    expect(colResult.changed).toBe(true);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(1);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(1);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(3);
    expect(colResult.state.enemies.find((enemy) => enemy.id === 4)?.hp).toBe(3);
  });

  it('chain-blasts adjacent enemies only through enemies with max HP 3+', () => {
    const state = makeState({
      catalysts: ['deathBlast'],
      dice: [
        makeDie(1, { c: 2, r: 2 }, 2, 2),
        makeDie(2, { c: 1, r: 2 }, 3, 3),
      ],
      enemies: [
        makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 3, attack: 0 }),
        makeEnemy('grunt', 2, { c: 1, r: 3 }, { hp: 1, maxHp: 3, attack: 0 }),
        makeEnemy('grunt', 3, { c: 0, r: 3 }, { hp: 3, maxHp: 3, attack: 0 }),
        makeEnemy('runner', 4, { c: 3, r: 4 }, { hp: 2, maxHp: 2, attack: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.some((enemy) => enemy.id === 1)).toBe(false);
    expect(result.state.enemies.some((enemy) => enemy.id === 2)).toBe(false);
    expect(result.state.enemies.find((enemy) => enemy.id === 3)?.hp).toBe(1);
    expect(result.state.enemies.some((enemy) => enemy.id === 4)).toBe(false);
    expect(result.state.dice.find((die) => die.id === 2)?.hp).toBe(3);
  });

  it('does not chain from enemies below max HP 3', () => {
    const state = makeState({
      catalysts: ['deathBlast'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      enemies: [
        makeEnemy('runner', 1, { c: 2, r: 3 }, { hp: 1, maxHp: 1, attack: 0 }),
        makeEnemy('grunt', 2, { c: 1, r: 3 }, { hp: 3, maxHp: 3, attack: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, {
      type: 'attackEnemy',
      from: { c: 2, r: 2 },
      to: { c: 2, r: 3 },
    });
    expect(result.state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(3);
  });

  it('grants Formation +1 base power when an ally shares a row, column, or diagonal cell', () => {
    const aligned = makeState({
      catalysts: ['formation'],
      dice: [
        makeDie(1, { c: 2, r: 2 }),
        makeDie(2, { c: 2, r: 4 }),
      ],
    });
    expect(getDieBasePower(aligned, aligned.dice[0] as PlayerDie)).toBe(
      1 + TACTIC_TUNING.formationPower,
    );
    const diagonal = makeState({
      catalysts: ['formation'],
      dice: [
        makeDie(1, { c: 2, r: 2 }),
        makeDie(2, { c: 3, r: 3 }),
      ],
    });
    expect(getDieBasePower(diagonal, diagonal.dice[0] as PlayerDie)).toBe(
      1 + TACTIC_TUNING.formationPower,
    );
    const alone = makeState({
      catalysts: ['formation'],
      dice: [makeDie(1, { c: 2, r: 2 })],
    });
    expect(getDieBasePower(alone, alone.dice[0] as PlayerDie)).toBe(1);
  });

  it('damages enemies crossed during Stride with Stride-By', () => {
    const state = makeState({
      catalysts: ['strideBy'],
      dice: [makeDie(1, { c: 0, r: 2 }, 1, 1, { strideCharges: 1 })],
      enemies: [makeEnemy('grunt', 1, { c: 1, r: 2 }, { hp: 5, maxHp: 5, attack: 2 })],
    });
    const result = dispatchPlayerAction(state, {
      type: 'moveDie',
      from: { c: 0, r: 2 },
      to: { c: 2, r: 2 },
    });
    expect(result.changed).toBe(true);
    expect(result.state.enemies.find((enemy) => enemy.id === 1)?.hp).toBe(2);
    expect(result.state.dice[0]?.hp).toBe(1);
    expect(result.state.dice[0]?.pos).toEqual({ c: 2, r: 2 });
    const strideTrigger = result.events.find(
      (event) =>
        event.type === 'tacticTriggered' &&
        event.source.kind === 'ability' &&
        event.source.id === 'stride',
    );
    expect(strideTrigger).toMatchObject({ presentation: 'action' });
    const strideDamage = result.events.find(
      (event): event is Extract<GameEvent, { type: 'enemyDamaged' }> =>
        event.type === 'enemyDamaged' && event.cause === 'strideBy',
    );
    expect(strideDamage).toMatchObject({
      origin: { c: 0, r: 2 },
      dir: { c: 1, r: 0 },
      travelDistance: 2,
    });
    expect(strideDamage?.hits).toEqual([
      {
        enemyId: 1,
        enemyPos: { c: 1, r: 2 },
        enemyHpBefore: 5,
        enemyHpAfter: 2,
        enemyRemoved: false,
      },
    ]);
  });

  it('fills a rack slot when a friendly die dies with Rack Salvage', () => {
    const state = makeState({
      catalysts: ['salvage'],
      dice: [makeDie(1, { c: 2, r: 2 }, 1, 1)],
      enemies: [
        makeEnemy(
          'grunt',
          1,
          { c: 2, r: 3 },
          {
            hp: 5,
            maxHp: 5,
            attack: 2,
            speed: 1,
            countdown: 1,
            intent: { kind: 'move', path: [{ c: 2, r: 2 }] },
          },
        ),
      ],
      rack: [
        { die: null, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
        { die: 3, fillTurns: 0 },
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.dice).toHaveLength(0);
    expect(state.rack[0]?.die).not.toBeNull();
    expect(state.rack[0]?.fillTurns).toBe(0);
    expect(events.filter((event) => event.type === 'rackSlotFilled')).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.type === 'tacticTriggered' &&
          event.source.kind === 'catalyst' &&
          event.source.id === 'salvage',
      ),
    ).toBe(true);
  });

  it('gives level 1-2 dice +2 power against max HP 3+ enemies with Giant Slayer', () => {
    const state = makeState({
      catalysts: ['giantSlayer'],
      dice: [makeDie(1, { c: 2, r: 2 }, 2, 2)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 3, maxHp: 3, attack: 0 })],
    });
    expect(getDieAttackDamage(state, state.dice[0] as PlayerDie, state.enemies[0] as Enemy, { c: 2, r: 2 })).toBe(3);
    const smallEnemy = makeEnemy('runner', 2, { c: 2, r: 4 }, { hp: 1, maxHp: 1, attack: 0 });
    expect(getDieAttackDamage(state, state.dice[0] as PlayerDie, smallEnemy, { c: 2, r: 2 })).toBe(1);
    const highDieState = makeState({
      catalysts: ['giantSlayer'],
      dice: [makeDie(1, { c: 2, r: 2 }, 3, 3)],
      enemies: [makeEnemy('grunt', 1, { c: 2, r: 3 }, { hp: 3, maxHp: 3, attack: 0 })],
    });
    expect(
      getDieAttackDamage(
        highDieState,
        highDieState.dice[0] as PlayerDie,
        highDieState.enemies[0] as Enemy,
        { c: 2, r: 2 },
      ),
    ).toBe(1);
  });

  it('damages adjacent enemies when the Core takes damage with Core Retribution', () => {
    const state = makeState({
      catalysts: ['coreRetribution'],
      core: { pos: { c: 2, r: 5 }, hp: 10, maxHp: 10, deflectCharges: 0 },
      enemies: [
        makeEnemy(
          'runner',
          1,
          { c: 2, r: 4 },
          { hp: 2, maxHp: 2, attack: 1, speed: 1, countdown: 1, intent: { kind: 'move', path: [{ c: 2, r: 5 }] } },
        ),
        makeEnemy('grunt', 2, { c: 3, r: 4 }, { hp: 3, maxHp: 3, attack: 0 }),
      ],
    });
    const events: GameEvent[] = [];
    runEnemyPhase(state, events);
    expect(state.core.hp).toBe(9);
    expect(state.enemies.find((enemy) => enemy.id === 2)?.hp).toBe(
      3 - TACTIC_TUNING.coreRetributionDamage,
    );
  });

  it('surfaces expansion tactics as occasional third-slot offers without changing draft size', () => {
    const expansionIds = new Set<TacticId>([
      'combatExperience',
      'waveMending',
      'supplyDrop',
      'leapfrogLine',
      'mergeLine',
      'deathBlast',
      'formation',
      'strideBy',
      'salvage',
      'giantSlayer',
      'coreRetribution',
      'patientEdge',
      'skyDive',
      'airDrop',
      'wildMerge',
    ]);
    let sawExpansion = false;
    for (let seed = 1; seed <= 40 && !sawExpansion; seed += 1) {
      for (let waveIndex = 0; waveIndex < 8 && !sawExpansion; waveIndex += 1) {
        const offers = getTacticOffers(makeState({ seed, waveIndex }));
        expect(offers).toHaveLength(TACTIC_TUNING.offerCount);
        expect(new Set(offers).size).toBe(offers.length);
        if (offers.some((id) => expansionIds.has(id))) {
          sawExpansion = true;
        }
      }
    }
    expect(sawExpansion).toBe(true);
  });

  it('fires Patient Edge and Sky Dive on wait for one die on the relevant row', () => {
    const state = makeState({
      catalysts: ['patientEdge', 'skyDive'],
      dice: [
        makeDie(1, { c: 0, r: 5 }),
        makeDie(2, { c: 4, r: 5 }),
        makeDie(3, { c: 0, r: 0 }),
        makeDie(4, { c: 4, r: 0 }),
      ],
    });
    const result = dispatchPlayerAction(state, { type: 'wait' });
    expect(result.changed).toBe(true);
    const bottomBonus = result.state.dice
      .filter((die) => die.pos.r === 5)
      .map((die) => die.buffs.powerNext)
      .sort();
    expect(bottomBonus).toEqual([0, 2]);
    const topStride = result.state.dice
      .filter((die) => die.pos.r === 0)
      .map((die) => die.buffs.strideCharges)
      .sort();
    expect(topStride).toEqual([0, TACTIC_TUNING.skyDiveStrideCharges]);
    const repeat = dispatchPlayerAction(state, { type: 'wait' });
    expect(repeat.state.dice.map((die) => [die.buffs.powerNext, die.buffs.strideCharges])).toEqual(
      result.state.dice.map((die) => [die.buffs.powerNext, die.buffs.strideCharges]),
    );
  });
});

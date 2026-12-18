import { describe, expect, it } from 'vitest';
import { BALANCE, ENEMY_STATS, GRID_PRESETS } from './balance';
import { getIncomingDamage, previewPlayerAttack } from './combat';
import { getCorePos } from './grid';
import { rollDie } from './rng';
import { createInitialState, dispatchPlayerAction, resolveEnemyPhase } from './rules';
import type { Enemy, EnemyKind, GameState, PlayerDie, Pos } from './types';
import {
  applyUpgrade,
  getAvailableUpgrades,
  getDieAbilities,
  getRackFillTurns,
  getUpgradeOffers,
  getUpgradeStacks,
  UPGRADE_DEFS,
  type UpgradeId,
  type UpgradeStacks,
} from './upgrades';

function makeDie(id: number, pos: Pos, level = 1, hp = level): PlayerDie {
  return { id, pos, level, hp };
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
    core: { pos: corePos, hp: BALANCE.coreHp, maxHp: BALANCE.coreHp },
    dice: [],
    enemies: [],
    projectiles: [],
    hazards: [],
    terrain: [],
    rack: [
      { die: 1, fillTurns: 0 },
      { die: 1, fillTurns: 0 },
      { die: 1, fillTurns: 0 },
    ],
    upgradeStacks: {},
    pendingUpgradeOffers: null,
    actionsTaken: 0,
    waveIndex: 0,
    phase: 'playing',
    debugMode: false,
    labMode: false,
    puzzleId: null,
    ...overrides,
  };
}

function allUniqueUpgrades(): UpgradeStacks {
  const stacks: UpgradeStacks = {};
  for (const def of UPGRADE_DEFS) {
    if (!def.repeatable) {
      stacks[def.id] = 1;
    }
  }
  return stacks;
}

describe('endless upgrade offers and pool', () => {
  it('offers three deterministic unique upgrades without consuming rack RNG', () => {
    const state = makeState({ seed: 1234, waveIndex: 2, rngState: 99 });
    const first = getUpgradeOffers(state);
    const second = getUpgradeOffers(state);
    expect(first).toHaveLength(3);
    expect(new Set(first).size).toBe(3);
    expect(second).toEqual(first);
    expect(state.rngState).toBe(99);
  });

  it('excludes owned uniques, hides Field Repair at full HP, and always keeps three offers', () => {
    const unique = allUniqueUpgrades();
    const full = makeState({ upgradeStacks: unique });
    const fullAvailable = getAvailableUpgrades(full).map((def) => def.id).sort();
    expect(fullAvailable).toEqual(['corePlating', 'rally', 'sharpenedPips']);
    expect(getUpgradeOffers(full).sort()).toEqual(fullAvailable);

    const damaged = makeState({
      upgradeStacks: unique,
      core: { pos: full.core.pos, hp: full.core.maxHp - 1, maxHp: full.core.maxHp },
    });
    const damagedAvailable = getAvailableUpgrades(damaged).map((def) => def.id);
    expect(damagedAvailable).toContain('fieldRepair');
    expect(damagedAvailable).not.toContain('leapfrog');
    expect(getUpgradeOffers(damaged)).toHaveLength(3);
  });
});

describe('picking upgrades between waves', () => {
  it('pauses on a cleared wave, applies one pick, and spawns the next wave without spending a turn', () => {
    const state = makeState({ waveIndex: 0, enemies: [], actionsTaken: 4 });
    const reward = resolveEnemyPhase(state);
    expect(reward.state.phase).toBe('upgrade');
    expect(reward.state.enemies).toEqual([]);
    expect(reward.state.waveIndex).toBe(0);
    expect(reward.state.pendingUpgradeOffers).toHaveLength(3);

    const offer = reward.state.pendingUpgradeOffers?.[0] as UpgradeId;
    expect(offer).toBeDefined();
    const notOffered = UPGRADE_DEFS.find(
      (def) => !reward.state.pendingUpgradeOffers?.includes(def.id),
    )?.id as UpgradeId;
    expect(
      dispatchPlayerAction(reward.state, { type: 'chooseUpgrade', upgradeId: notOffered }).changed,
    ).toBe(false);

    const chosen = dispatchPlayerAction(reward.state, { type: 'chooseUpgrade', upgradeId: offer });
    expect(chosen.changed).toBe(true);
    expect(chosen.state.phase).toBe('playing');
    expect(chosen.state.pendingUpgradeOffers).toBeNull();
    expect(chosen.state.waveIndex).toBe(1);
    expect(chosen.state.enemies.length).toBeGreaterThan(0);
    expect(chosen.state.actionsTaken).toBe(4);
    expect(getUpgradeStacks(chosen.state, offer)).toBeGreaterThan(0);
    expect(
      chosen.events.some((event) => event.type === 'upgradeChosen' && event.upgradeId === offer),
    ).toBe(true);
    expect(
      chosen.events.some((event) => event.type === 'waveSpawned' && event.waveIndex === 1),
    ).toBe(true);
  });
});

describe('rack upgrades', () => {
  it('Quick Rack fills an empty slot one turn sooner', () => {
    const emptyRack = [
      { die: null, fillTurns: 1 },
      { die: 1, fillTurns: 0 },
      { die: 1, fillTurns: 0 },
    ];
    const normal = dispatchPlayerAction(makeState({ rack: emptyRack }), { type: 'wait' });
    expect(normal.state.rack[0]).toEqual({ die: null, fillTurns: 2 });

    const quick = makeState({ rack: emptyRack, upgradeStacks: { quickRack: 1 } });
    expect(getRackFillTurns(quick)).toBe(2);
    const filled = dispatchPlayerAction(quick, { type: 'wait' });
    expect(filled.state.rack[0]?.die).toBeGreaterThanOrEqual(1);
    expect(filled.events.some((event) => event.type === 'rackSlotFilled' && event.slot === 0)).toBe(
      true,
    );
  });

  it('Loaded Dice raises new rack rolls to at least 2', () => {
    let rngState = 0;
    while (rollDie(rngState).value !== 1) {
      rngState = (rngState + 1) >>> 0;
    }
    const rack = [
      { die: null, fillTurns: 2 },
      { die: 1, fillTurns: 0 },
      { die: 1, fillTurns: 0 },
    ];
    const normal = dispatchPlayerAction(makeState({ rngState, rack }), { type: 'wait' });
    expect(normal.state.rack[0]?.die).toBe(1);

    const loaded = dispatchPlayerAction(
      makeState({ rngState, rack, upgradeStacks: { loadedDice: 1 } }),
      { type: 'wait' },
    );
    expect(loaded.state.rack[0]?.die).toBe(2);
    expect(loaded.events.find((event) => event.type === 'rackSlotFilled')).toMatchObject({
      type: 'rackSlotFilled',
      value: 2,
    });
  });
});

describe('core upgrades', () => {
  it('Core Plating raises max HP and heals, and Field Repair heals damaged Core HP', () => {
    const state = makeState({
      core: { pos: { c: 2, r: 5 }, hp: 6, maxHp: 10 },
    });
    applyUpgrade(state, 'corePlating');
    expect(state.core).toMatchObject({ hp: 8, maxHp: 12 });
    expect(getUpgradeStacks(state, 'corePlating')).toBe(1);

    applyUpgrade(state, 'corePlating');
    expect(state.core).toMatchObject({ hp: 10, maxHp: 14 });

    applyUpgrade(state, 'fieldRepair');
    expect(state.core).toMatchObject({ hp: 12, maxHp: 14 });
    expect(getUpgradeStacks(state, 'fieldRepair')).toBe(1);
  });
});

describe('global damage and armor upgrades', () => {
  it('applies Backstab outside the locked path, Fresh Edge at full HP, and stacks damage bonuses', () => {
    const outside = { kind: 'move' as const, path: [{ c: 3, r: 2 }] };
    const threatening = { kind: 'move' as const, path: [{ c: 1, r: 2 }] };
    const enemy = (intent: Enemy['intent'] = outside) =>
      makeEnemy('grunt', 1, { c: 2, r: 2 }, { hp: 30, maxHp: 30, attack: 2, countdown: 2, intent });
    const wounded = makeDie(1, { c: 1, r: 2 }, 3, 2);

    expect(
      previewPlayerAttack(makeState({ dice: [wounded], enemies: [enemy()] }), wounded.pos, enemy().pos),
    ).toMatchObject({ dieAttack: 3 });
    expect(
      previewPlayerAttack(
        makeState({ dice: [wounded], enemies: [enemy()], upgradeStacks: { backstab: 1 } }),
        wounded.pos,
        enemy().pos,
      ),
    ).toMatchObject({ dieAttack: 4 });
    expect(
      previewPlayerAttack(
        makeState({
          dice: [wounded],
          enemies: [enemy(threatening)],
          upgradeStacks: { backstab: 1 },
        }),
        wounded.pos,
        enemy().pos,
      ),
    ).toMatchObject({ dieAttack: 3 });

    const fresh = makeState({
      dice: [makeDie(1, { c: 1, r: 2 }, 3, 3)],
      enemies: [enemy()],
      upgradeStacks: { freshEdge: 1 },
    });
    expect(previewPlayerAttack(fresh, { c: 1, r: 2 }, { c: 2, r: 2 })).toMatchObject({
      dieAttack: 4,
    });

    const stacked = makeState({
      dice: [wounded],
      enemies: [enemy()],
      upgradeStacks: { sharpenedPips: 2, rally: 1, freshEdge: 1 },
    });
    // Level 3 misses Rally and is wounded, so only two Sharpened Pips apply.
    expect(previewPlayerAttack(stacked, wounded.pos, enemy().pos)).toMatchObject({ dieAttack: 5 });

    const low = makeState({
      dice: [makeDie(1, { c: 1, r: 2 }, 2, 2)],
      enemies: [enemy()],
      upgradeStacks: { rally: 2 },
    });
    expect(previewPlayerAttack(low, { c: 1, r: 2 }, { c: 2, r: 2 })).toMatchObject({
      dieAttack: 4,
    });
  });

  it('evaluates Backstab per Pierce target from the attacking cell', () => {
    const state = makeState({
      dice: [makeDie(1, { c: 0, r: 2 }, 4, 4)],
      upgradeStacks: { pierce: 1, backstab: 1 },
      enemies: [
        makeEnemy('grunt', 1, { c: 1, r: 2 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 1, r: 3 }] },
        }),
        makeEnemy('grunt', 2, { c: 3, r: 2 }, {
          hp: 10,
          maxHp: 10,
          attack: 2,
          countdown: 2,
          intent: { kind: 'move', path: [{ c: 0, r: 2 }] },
        }),
      ],
    });
    const preview = previewPlayerAttack(state, { c: 0, r: 2 }, { c: 3, r: 2 });
    expect(preview?.kind).toBe('pierce');
    if (preview?.kind === 'pierce') {
      expect(preview.targets.map((target) => target.attackDamage)).toEqual([5, 4]);
      expect(preview.targets.map((target) => target.enemyHpAfter)).toEqual([5, 6]);
    }
  });

  it('applies Armor to incoming damage only after drafting it', () => {
    const die = makeDie(1, { c: 0, r: 0 }, 6, 6);
    expect(getIncomingDamage(makeState(), die, 2)).toBe(2);
    expect(getIncomingDamage(makeState({ upgradeStacks: { armor: 1 } }), die, 2)).toBe(1);
  });
});

describe('mode-aware abilities', () => {
  it('uses drafted upgrades in endless and fixed legacy tiers in puzzles and the lab', () => {
    const endless = makeState({ upgradeStacks: { diagonalStrike: 1, armor: 1 } });
    expect(getDieAbilities(endless, makeDie(1, { c: 0, r: 0 }, 3, 3))).toEqual({
      jump: false,
      diagonal: true,
      pierce: false,
      armor: 1,
      stride: false,
    });

    const puzzle = makeState({ puzzleId: 'test-puzzle', upgradeStacks: {} });
    expect(getDieAbilities(puzzle, makeDie(2, { c: 0, r: 0 }, 4, 4))).toEqual({
      jump: true,
      diagonal: true,
      pierce: true,
      armor: 0,
      stride: false,
    });

    const lab = makeState({ labMode: true, upgradeStacks: {} });
    expect(getDieAbilities(lab, makeDie(1, { c: 0, r: 0 }, 8, 8))).toEqual({
      jump: true,
      diagonal: true,
      pierce: true,
      armor: 1,
      stride: true,
    });
  });
});

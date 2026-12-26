import { describe, expect, it } from 'vitest';
import {
  LATE_BUILD_CATALYSTS,
  LATE_BUILD_NAMES,
  createTrialMetricsCollector,
  runEnemyExperiment,
  runLateBuildExperiment,
  runNaturalRunExperiment,
  runTacticExperiment,
  tacticSourceKey,
} from './playtest';
import {
  formatCatalystUsageTable,
  formatEnemyTable,
  formatLateBuildTable,
  formatNaturalRunTable,
  formatTacticTable,
  sortCatalystUsageRows,
  sortEnemyRows,
  sortLateBuildRows,
  sortNaturalRunRows,
  sortTacticRows,
} from './playtestReport';
import { getTacticDef } from './tactics';
import { createInitialState, createLabState, skipTacticReward } from './rules';
import { runBotTrial } from './simulation';
import { getWaveForRun } from './waveDirector';
import type { GameEvent, GameState } from './types';

function firstRewardState(seed = 2): GameState {
  let reward: GameState | null = null;
  runBotTrial(createInitialState(seed), {
    policy: 'active',
    maxActions: 240,
    resolveReward: skipTacticReward,
    onReward: (state) => {
      if (!reward) {
        reward = structuredClone(state);
      }
    },
  });
  if (!reward) {
    throw new Error('Expected the active bot to clear the first wave');
  }
  return reward;
}

function runLabMetrics(kind: 'grunt' | 'runner', seed = 2, maxActions = 120) {
  const initialState = createLabState(kind, seed);
  const collector = createTrialMetricsCollector(initialState);
  const run = runBotTrial(initialState, {
    policy: 'active',
    maxActions,
    onBeforeAction: collector.onBeforeAction,
    onEvents: collector.onEvents,
    onState: collector.onState,
  });
  return collector.finalize(run.state, run.actions);
}

describe('playtest reward baseline', () => {
  it('advances from a reward without drafting while using the real next-wave transition', () => {
    const reward = firstRewardState(2);
    expect(reward.phase).toBe('reward');
    expect(reward.pendingTacticOffers?.length).toBeGreaterThan(0);

    const result = skipTacticReward(reward);
    expect(result.changed).toBe(true);
    expect(reward.phase).toBe('reward');
    expect(reward.pendingTacticOffers).not.toBeNull();
    expect(result.state.phase).toBe('playing');
    expect(result.state.waveIndex).toBe(reward.waveIndex + 1);
    expect(result.state.pendingTacticOffers).toBeNull();
    expect(result.state.catalysts).toEqual(reward.catalysts);
    expect(result.events.some((event) => event.type === 'tacticChosen')).toBe(false);

    const nextWave = getWaveForRun(2, reward.waveIndex + 1);
    const spawned = result.events.filter((event) => event.type === 'enemySpawned');
    expect(spawned).toHaveLength(nextWave.spawns.length);
  });
});

describe('playtest trial metrics', () => {
  it('collects deterministic action, attack-safety, and combat metrics from the lab', () => {
    const first = runLabMetrics('grunt', 2, 120);
    const second = runLabMetrics('grunt', 2, 120);
    expect(second).toEqual(first);
    expect(first.actions).toBe(
      first.actionCounts.placeRackDie +
        first.actionCounts.swipeMerge +
        first.actionCounts.moveDie +
        first.actionCounts.attackEnemy +
        first.actionCounts.wait,
    );
    expect(first.safeAttacks + first.exposedAttacks).toBe(first.actionCounts.attackEnemy);
    expect(first.enemyLifetimeSamples).toBeGreaterThan(0);
    expect(first.damageDealtToEnemies).toBeGreaterThan(0);
    expect(first.outcome).toBe('victory');
  });

  it('records tactic trigger frequency, timing, and effect totals by source', () => {
    const state = createLabState('grunt', 2);
    const collector = createTrialMetricsCollector(state);
    const event: GameEvent = {
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'corePlating' },
      effects: [
        {
          kind: 'heal',
          targets: [{ kind: 'core', pos: { ...state.core.pos }, amount: 3 }],
        },
      ],
    };
    collector.onEvents([event], state, 7);
    const metrics = collector.finalize(state, 7);
    expect(metrics.tacticTriggers['catalyst:corePlating']).toEqual({
      triggers: 1,
      firstTriggerAction: 7,
      effectAmounts: { heal: 3 },
      effectTargets: { heal: 1 },
    });
    expect(tacticSourceKey('corePlating')).toBe('catalyst:corePlating');
    expect(tacticSourceKey('warpath')).toBe('tempCatalyst:warpath');
    expect(tacticSourceKey('battleCry')).toBe('tactic:battleCry');
  });
});

describe('playtest experiments and reports', () => {
  it('runs deterministic paired tactic branches from the same reward snapshot', () => {
    const options = {
      policy: 'active' as const,
      seeds: [2],
      referenceActions: 180,
      continuationActions: 60,
      maxCheckpoints: 1,
      tacticIds: ['corePlating', 'battleCry'] as const,
    };
    const first = runTacticExperiment(options);
    const second = runTacticExperiment(options);
    expect(second).toEqual(first);
    expect(first).toHaveLength(2);
    for (const row of first) {
      expect(row.samples).toBe(1);
      expect(row.meanWavesGained).toBeCloseTo(
        row.meanTreatmentWavesCleared - row.meanControlWavesCleared,
        10,
      );
      expect(row.meanCoreHpGained).toBeCloseTo(
        row.meanTreatmentCoreHp - row.meanControlCoreHp,
        10,
      );
      expect(row.triggerRate).toBeGreaterThanOrEqual(0);
      expect(row.triggerRate).toBeLessThanOrEqual(1);
    }

    const sorted = sortTacticRows(first, 'waves');
    expect(sorted).toHaveLength(2);
    const table = formatTacticTable(sorted);
    expect(table).toContain('Tactic');
    expect(table).toContain('dWaves');
    expect(table).toContain('Core Plating');
  });

  it('runs deterministic enemy lab comparisons and formats ranked output', () => {
    const options = {
      policy: 'active' as const,
      seeds: [2],
      actions: 120,
      enemyKinds: ['grunt', 'runner'] as const,
    };
    const first = runEnemyExperiment(options);
    const second = runEnemyExperiment(options);
    expect(second).toEqual(first);
    expect(first.map((row) => row.kind)).toEqual(['grunt', 'runner']);
    for (const row of first) {
      expect(row.trials).toBe(1);
      expect(row.victories + row.defeats + row.horizons).toBe(1);
      expect(row.avgActions).toBeGreaterThan(0);
      expect(row.avgEnemyLifetimeActions).toBeGreaterThan(0);
    }

    const sortedByClear = sortEnemyRows(first, 'clearRate');
    expect(sortedByClear[0]!.botClearRate).toBeLessThanOrEqual(
      sortedByClear[1]!.botClearRate,
    );
    const table = formatEnemyTable(sortedByClear);
    expect(table).toContain('Enemy');
    expect(table).toContain('Clear%');
    expect(table).toContain('Grunt');
    expect(table).toContain('Runner');
  });
});

describe('natural runs and late-build fixtures', () => {
  it('defines distinct 10+ catalyst late-build fixtures from catalyst tactics', () => {
    for (const build of LATE_BUILD_NAMES) {
      const ids = LATE_BUILD_CATALYSTS[build];
      expect(ids.length).toBeGreaterThanOrEqual(10);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(getTacticDef(id).category).toBe('catalyst');
      }
    }
  });

  it('runs deterministic natural full-draft runs and reports 10+ catalyst coverage', () => {
    const options = {
      policy: 'tactician' as const,
      seeds: [2],
      actions: 400,
    };
    const first = runNaturalRunExperiment(options);
    const second = runNaturalRunExperiment(options);
    expect(second).toEqual(first);
    expect(first.summary.runs).toBe(1);
    expect(first.summary.maxCatalysts).toBeGreaterThanOrEqual(10);
    expect(first.summary.reached10PlusRuns).toBe(1);
    expect(first.runs[0]?.reached10PlusCatalysts).toBe(true);
    expect(first.runs[0]?.actionsWith10PlusCatalysts).toBeGreaterThan(0);
    expect(first.catalysts.length).toBeGreaterThan(0);
    expect(first.catalysts.reduce((total, row) => total + row.totalTriggers, 0)).toBeGreaterThan(0);

    const sortedRuns = sortNaturalRunRows(first.runs, 'waves');
    expect(sortedRuns).toHaveLength(1);
    const runTable = formatNaturalRunTable(sortedRuns);
    expect(runTable).toContain('MaxCats');
    expect(runTable).toContain('10+');
    expect(runTable).toContain('yes');

    const usageTable = formatCatalystUsageTable(sortCatalystUsageRows(first.catalysts));
    expect(usageTable).toContain('Catalyst');
    expect(usageTable).toContain('Hit%');
  });

  it('runs deterministic late-build fixtures and compares active with tactician', () => {
    const options = {
      seeds: [1],
      actions: 80,
      referenceActions: 120,
      maxCheckpoints: 1,
      builds: ['leapfrog'] as const,
    };
    const first = runLateBuildExperiment(options);
    const second = runLateBuildExperiment(options);
    expect(second).toEqual(first);
    expect(first).toHaveLength(2);
    for (const row of first) {
      expect(row.catalystCount).toBeGreaterThanOrEqual(10);
      expect(row.trials).toBe(1);
      expect(row.catalysts).toHaveLength(row.catalystCount);
      expect(row.catalysts.every((catalyst) => catalyst.ownedTrials === 1)).toBe(true);
    }
    const active = first.find((row) => row.policy === 'active');
    const tactician = first.find((row) => row.policy === 'tactician');
    expect(active).toBeDefined();
    expect(tactician).toBeDefined();
    expect(tactician!.meanTargetTriggers).toBeGreaterThan(active!.meanTargetTriggers);
    expect(tactician!.triggeredCatalystCoverage).toBeGreaterThan(
      active!.triggeredCatalystCoverage,
    );

    const sorted = sortLateBuildRows(first, 'triggers');
    expect(sorted[0]!.meanTargetTriggers).toBeGreaterThanOrEqual(
      sorted[1]!.meanTargetTriggers,
    );
    const table = formatLateBuildTable(sorted);
    expect(table).toContain('Leapfrog / Stride');
    expect(table).toContain('TargetTrig');
    expect(table).toContain('tactician');
  });
});

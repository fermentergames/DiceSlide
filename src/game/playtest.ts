import { ENEMY_STATS } from './balance';
import { previewPlayerAttack } from './combat';
import {
  createInitialState,
  createLabState,
  dispatch,
  skipTacticReward,
} from './rules';
import { countDiceLost, runBotTrial, type BotPolicy } from './simulation';
import {
  applyTactic,
  getTacticDef,
  isTacticAvailable,
  TACTIC_DEFS,
  type CatalystId,
  type TacticCategory,
  type TacticId,
  type TacticRarity,
} from './tactics';
import type {
  EnemyKind,
  GameAction,
  GameEvent,
  GameState,
  ReducerResult,
  TacticTriggerSource,
} from './types';

export interface ActionCounts {
  placeRackDie: number;
  swipeMerge: number;
  moveDie: number;
  attackEnemy: number;
  wait: number;
}

export interface TacticTriggerStats {
  triggers: number;
  firstTriggerAction: number | null;
  effectAmounts: Record<string, number>;
  effectTargets: Record<string, number>;
}

export type TrialOutcome = 'victory' | 'defeat' | 'horizon';

export interface TrialMetrics {
  outcome: TrialOutcome;
  wavesCleared: number;
  actions: number;
  coreHp: number;
  coreMaxHp: number;
  coreDamageTaken: number;
  coreHealed: number;
  diceDamageTaken: number;
  diceLost: number;
  damageDealtToEnemies: number;
  enemyKills: number;
  attackKills: number;
  actionCounts: ActionCounts;
  safeAttacks: number;
  exposedAttacks: number;
  extraActionsSpent: number;
  maxDieLevel: number;
  enemyLifetimeActionsTotal: number;
  enemyLifetimeSamples: number;
  enemyMoveEvents: number;
  enemyAttackEvents: number;
  tacticTriggers: Record<string, TacticTriggerStats>;
}

export interface TrialMetricsCollector {
  onBeforeAction: (state: GameState, action: GameAction) => void;
  onEvents: (events: readonly GameEvent[], state: GameState, actionNumber: number) => void;
  onState: (state: GameState) => void;
  finalize: (state: GameState, actions: number) => TrialMetrics;
}

export function triggerSourceKey(source: TacticTriggerSource): string {
  return `${source.kind}:${source.id}`;
}

export function tacticSourceKey(id: TacticId): string {
  const category = getTacticDef(id).category;
  if (category === 'catalyst') {
    return `catalyst:${id}`;
  }
  if (category === 'tempCatalyst') {
    return `tempCatalyst:${id}`;
  }
  return `tactic:${id}`;
}

function emptyActionCounts(): ActionCounts {
  return {
    placeRackDie: 0,
    swipeMerge: 0,
    moveDie: 0,
    attackEnemy: 0,
    wait: 0,
  };
}

function emptyTriggerStats(): TacticTriggerStats {
  return {
    triggers: 0,
    firstTriggerAction: null,
    effectAmounts: {},
    effectTargets: {},
  };
}

function addRecordValue(record: Record<string, number>, key: string, amount: number): void {
  record[key] = (record[key] ?? 0) + amount;
}

export function createTrialMetricsCollector(initialState: GameState): TrialMetricsCollector {
  const actionCounts = emptyActionCounts();
  const tacticTriggers: Record<string, TacticTriggerStats> = {};
  const activeEnemies = new Map<number, number>();
  const killedEnemies = new Set<number>();
  const attackKilledEnemies = new Set<number>();

  let wavesCleared = 0;
  let coreDamageTaken = 0;
  let coreHealed = 0;
  let diceDamageTaken = 0;
  let diceLost = 0;
  let damageDealtToEnemies = 0;
  let safeAttacks = 0;
  let exposedAttacks = 0;
  let extraActionsSpent = 0;
  let maxDieLevel = 0;
  let enemyLifetimeActionsTotal = 0;
  let enemyLifetimeSamples = 0;
  let enemyMoveEvents = 0;
  let enemyAttackEvents = 0;

  for (const enemy of initialState.enemies) {
    activeEnemies.set(enemy.id, 0);
  }
  for (const die of initialState.dice) {
    maxDieLevel = Math.max(maxDieLevel, die.level);
  }

  const recordEnemyKill = (enemyId: number, actionNumber: number, fromAttack: boolean): void => {
    if (fromAttack) {
      attackKilledEnemies.add(enemyId);
    }
    if (killedEnemies.has(enemyId)) {
      return;
    }
    killedEnemies.add(enemyId);
    const spawnAction = activeEnemies.get(enemyId);
    if (spawnAction !== undefined) {
      activeEnemies.delete(enemyId);
      enemyLifetimeActionsTotal += Math.max(0, actionNumber - spawnAction);
      enemyLifetimeSamples += 1;
    }
  };

  const recordTacticTrigger = (
    event: Extract<GameEvent, { type: 'tacticTriggered' }>,
    actionNumber: number,
  ): void => {
    const key = triggerSourceKey(event.source);
    let stats = tacticTriggers[key];
    if (!stats) {
      stats = emptyTriggerStats();
      tacticTriggers[key] = stats;
    }
    stats.triggers += 1;
    if (stats.firstTriggerAction === null || actionNumber < stats.firstTriggerAction) {
      stats.firstTriggerAction = actionNumber;
    }
    for (const effect of event.effects) {
      addRecordValue(stats.effectTargets, effect.kind, effect.targets.length);
      let amount = 0;
      for (const target of effect.targets) {
        amount += target.amount ?? 0;
      }
      addRecordValue(stats.effectAmounts, effect.kind, amount);
    }
  };

  const onBeforeAction = (state: GameState, action: GameAction): void => {
    switch (action.type) {
      case 'placeRackDie':
        actionCounts.placeRackDie += 1;
        break;
      case 'swipeMerge':
        actionCounts.swipeMerge += 1;
        break;
      case 'moveDie':
        actionCounts.moveDie += 1;
        break;
      case 'attackEnemy': {
        actionCounts.attackEnemy += 1;
        const preview = previewPlayerAttack(state, action.from, action.to);
        if (preview) {
          const exposesDie =
            preview.kind === 'pierce'
              ? preview.totalReturnDamage > 0
              : preview.returnDamage > 0;
          if (exposesDie) {
            exposedAttacks += 1;
          } else {
            safeAttacks += 1;
          }
        }
        break;
      }
      case 'wait':
        actionCounts.wait += 1;
        break;
      default:
        break;
    }
  };

  const onEvents = (
    events: readonly GameEvent[],
    _state: GameState,
    actionNumber: number,
  ): void => {
    for (const event of events) {
      diceLost += countDiceLost(event);
      switch (event.type) {
        case 'waveCleared':
          wavesCleared += 1;
          break;
        case 'tacticTriggered':
          recordTacticTrigger(event, actionNumber);
          break;
        case 'extraActionSpent':
          extraActionsSpent += 1;
          break;
        case 'enemySpawned':
          if (!activeEnemies.has(event.enemyId)) {
            activeEnemies.set(event.enemyId, actionNumber);
          }
          break;
        case 'enemyMoved':
          enemyMoveEvents += 1;
          break;
        case 'battle': {
          const enemyDamage = event.enemyHpBefore - event.enemyHpAfter;
          if (enemyDamage > 0) {
            damageDealtToEnemies += enemyDamage;
          }
          const dieDamage = event.dieHpBefore - event.dieHpAfter;
          if (dieDamage > 0) {
            diceDamageTaken += dieDamage;
          }
          if (event.attacker === 'enemy' && event.enemyAttack > 0) {
            enemyAttackEvents += 1;
          }
          if (event.enemyHpAfter <= 0) {
            recordEnemyKill(event.enemyId, actionNumber, event.attacker === 'die');
          }
          break;
        }
        case 'pierce': {
          const dieDamage = event.dieHpBefore - event.dieHpAfter;
          if (dieDamage > 0) {
            diceDamageTaken += dieDamage;
          }
          for (const target of event.targets) {
            const enemyDamage = target.enemyHpBefore - target.enemyHpAfter;
            if (enemyDamage > 0) {
              damageDealtToEnemies += enemyDamage;
            }
            if (target.enemyRemoved) {
              recordEnemyKill(target.enemyId, actionNumber, true);
            }
          }
          break;
        }
        case 'mergeBlast':
          for (const hit of event.hits) {
            const enemyDamage = hit.enemyHpBefore - hit.enemyHpAfter;
            if (enemyDamage > 0) {
              damageDealtToEnemies += enemyDamage;
            }
            if (hit.enemyRemoved) {
              recordEnemyKill(hit.enemyId, actionNumber, false);
            }
          }
          break;
        case 'enemyDamaged':
          for (const hit of event.hits) {
            const enemyDamage = hit.enemyHpBefore - hit.enemyHpAfter;
            if (enemyDamage > 0) {
              damageDealtToEnemies += enemyDamage;
            }
            if (hit.enemyRemoved) {
              recordEnemyKill(hit.enemyId, actionNumber, false);
            }
          }
          break;
        case 'enemyMultiAttack': {
          enemyAttackEvents += 1;
          const enemyDamage = event.enemyHpBefore - event.enemyHpAfter;
          if (enemyDamage > 0) {
            damageDealtToEnemies += enemyDamage;
          }
          if (event.enemyRemoved) {
            recordEnemyKill(event.enemyId, actionNumber, false);
          }
          for (const hit of event.hits) {
            if (
              hit.target === 'die' &&
              hit.dieHpBefore !== null &&
              hit.dieHpAfter !== null
            ) {
              const dieDamage = hit.dieHpBefore - hit.dieHpAfter;
              if (dieDamage > 0) {
                diceDamageTaken += dieDamage;
              }
            }
          }
          break;
        }
        case 'enemyFlame':
          if (event.target !== 'wall') {
            enemyAttackEvents += 1;
          }
          if (
            event.target === 'die' &&
            event.dieHpBefore !== null &&
            event.dieHpAfter !== null
          ) {
            const dieDamage = event.dieHpBefore - event.dieHpAfter;
            if (dieDamage > 0) {
              diceDamageTaken += dieDamage;
            }
          }
          break;
        case 'enemyShot':
          if (event.target !== 'wall') {
            enemyAttackEvents += 1;
          }
          if (
            event.target === 'die' &&
            event.dieHpBefore !== null &&
            event.dieHpAfter !== null
          ) {
            const dieDamage = event.dieHpBefore - event.dieHpAfter;
            if (dieDamage > 0) {
              diceDamageTaken += dieDamage;
            }
          }
          break;
        case 'projectileHit':
          if (event.target !== 'wall') {
            enemyAttackEvents += 1;
          }
          if (
            event.target === 'die' &&
            event.dieHpBefore !== null &&
            event.dieHpAfter !== null
          ) {
            const dieDamage = event.dieHpBefore - event.dieHpAfter;
            if (dieDamage > 0) {
              diceDamageTaken += dieDamage;
            }
          }
          break;
        case 'bombExploded':
          enemyAttackEvents += 1;
          for (const hit of event.hits) {
            if (
              hit.target === 'die' &&
              hit.dieHpBefore !== null &&
              hit.dieHpAfter !== null
            ) {
              const dieDamage = hit.dieHpBefore - hit.dieHpAfter;
              if (dieDamage > 0) {
                diceDamageTaken += dieDamage;
              }
            }
          }
          break;
        case 'hazardTriggered': {
          enemyAttackEvents += 1;
          const dieDamage = event.dieHpBefore - event.dieHpAfter;
          if (dieDamage > 0) {
            diceDamageTaken += dieDamage;
          }
          break;
        }
        case 'coreDamaged':
          if (event.amount > 0) {
            coreDamageTaken += event.amount;
          }
          break;
        case 'coreHealed':
          if (event.amount > 0) {
            coreHealed += event.amount;
          }
          break;
        default:
          break;
      }
    }
  };

  const onState = (state: GameState): void => {
    for (const die of state.dice) {
      maxDieLevel = Math.max(maxDieLevel, die.level);
    }
  };

  const finalize = (state: GameState, actions: number): TrialMetrics => {
    for (const spawnAction of activeEnemies.values()) {
      enemyLifetimeActionsTotal += Math.max(0, actions - spawnAction);
      enemyLifetimeSamples += 1;
    }
    activeEnemies.clear();
    const outcome: TrialOutcome =
      state.phase === 'victory'
        ? 'victory'
        : state.phase === 'defeat'
          ? 'defeat'
          : 'horizon';
    return {
      outcome,
      wavesCleared,
      actions,
      coreHp: state.core.hp,
      coreMaxHp: state.core.maxHp,
      coreDamageTaken,
      coreHealed,
      diceDamageTaken,
      diceLost,
      damageDealtToEnemies,
      enemyKills: killedEnemies.size,
      attackKills: attackKilledEnemies.size,
      actionCounts: { ...actionCounts },
      safeAttacks,
      exposedAttacks,
      extraActionsSpent,
      maxDieLevel,
      enemyLifetimeActionsTotal,
      enemyLifetimeSamples,
      enemyMoveEvents,
      enemyAttackEvents,
      tacticTriggers,
    };
  };

  return { onBeforeAction, onEvents, onState, finalize };
}

function runBranch(
  snapshot: GameState,
  policy: BotPolicy,
  maxActions: number,
  resolveReward: (state: GameState) => ReducerResult,
): TrialMetrics {
  const collector = createTrialMetricsCollector(snapshot);
  const run = runBotTrial(snapshot, {
    policy,
    maxActions,
    resolveReward,
    onBeforeAction: collector.onBeforeAction,
    onEvents: collector.onEvents,
    onState: collector.onState,
  });
  return collector.finalize(run.state, run.actions);
}

function forceTacticPick(state: GameState, tacticId: TacticId): ReducerResult {
  const forced = structuredClone(state);
  forced.pendingTacticOffers = [tacticId];
  return dispatch(forced, { type: 'chooseTactic', tacticId });
}

export interface TacticExperimentOptions {
  policy: BotPolicy;
  seeds: readonly number[];
  referenceActions?: number;
  continuationActions?: number;
  maxCheckpoints?: number;
  tacticIds?: readonly TacticId[];
}

export interface TacticExperimentRow {
  id: TacticId;
  name: string;
  category: TacticCategory;
  rarity: TacticRarity;
  samples: number;
  triggeredSamples: number;
  triggerRate: number;
  meanTriggers: number;
  meanFirstTriggerAction: number | null;
  effectAmounts: Record<string, number>;
  effectTargets: Record<string, number>;
  meanControlWavesCleared: number;
  meanTreatmentWavesCleared: number;
  meanWavesGained: number;
  meanControlCoreHp: number;
  meanTreatmentCoreHp: number;
  meanCoreHpGained: number;
  meanControlActions: number;
  meanTreatmentActions: number;
  meanActionsGained: number;
  meanControlDiceLost: number;
  meanTreatmentDiceLost: number;
  meanDiceLostSaved: number;
  meanDamageDealtGained: number;
  meanKillsGained: number;
  meanCoreDamagePrevented: number;
}

const DEFAULT_REFERENCE_ACTIONS = 500;
const DEFAULT_CONTINUATION_ACTIONS = 300;
const DEFAULT_MAX_CHECKPOINTS = 5;

function captureReferenceSnapshots(
  seed: number,
  policy: BotPolicy,
  referenceActions: number,
  maxCheckpoints: number,
): GameState[] {
  if (maxCheckpoints <= 0) {
    return [];
  }
  const snapshots: GameState[] = [];
  runBotTrial(createInitialState(seed), {
    policy,
    maxActions: referenceActions,
    resolveReward: skipTacticReward,
    onReward: (state) => {
      if (snapshots.length < maxCheckpoints) {
        snapshots.push(structuredClone(state));
      }
    },
  });
  return snapshots;
}

export function runTacticExperiment(options: TacticExperimentOptions): TacticExperimentRow[] {
  const referenceActions = options.referenceActions ?? DEFAULT_REFERENCE_ACTIONS;
  const continuationActions = options.continuationActions ?? DEFAULT_CONTINUATION_ACTIONS;
  const maxCheckpoints = options.maxCheckpoints ?? DEFAULT_MAX_CHECKPOINTS;
  const tacticIds = options.tacticIds ?? TACTIC_DEFS.map((def) => def.id);

  const seededSnapshots = options.seeds.map((seed) => ({
    snapshots: captureReferenceSnapshots(seed, options.policy, referenceActions, maxCheckpoints),
  }));

  const controlCache = new Map<string, TrialMetrics>();
  for (let seedIndex = 0; seedIndex < seededSnapshots.length; seedIndex += 1) {
    const entry = seededSnapshots[seedIndex];
    if (!entry) {
      continue;
    }
    for (let snapshotIndex = 0; snapshotIndex < entry.snapshots.length; snapshotIndex += 1) {
      const snapshot = entry.snapshots[snapshotIndex];
      if (!snapshot) {
        continue;
      }
      const metrics = runBranch(
        snapshot,
        options.policy,
        continuationActions,
        skipTacticReward,
      );
      controlCache.set(`${seedIndex}:${snapshotIndex}`, metrics);
    }
  }

  return tacticIds.map((id) => {
    const def = getTacticDef(id);
    let samples = 0;
    let triggeredSamples = 0;
    let totalTriggers = 0;
    let firstTriggerActionsTotal = 0;
    let firstTriggerSamples = 0;
    const effectAmounts: Record<string, number> = {};
    const effectTargets: Record<string, number> = {};
    let controlWavesTotal = 0;
    let treatmentWavesTotal = 0;
    let controlCoreHpTotal = 0;
    let treatmentCoreHpTotal = 0;
    let controlActionsTotal = 0;
    let treatmentActionsTotal = 0;
    let controlDiceLostTotal = 0;
    let treatmentDiceLostTotal = 0;
    let damageDealtGainedTotal = 0;
    let killsGainedTotal = 0;
    let coreDamagePreventedTotal = 0;

    const sourceKey = tacticSourceKey(id);
    for (let seedIndex = 0; seedIndex < seededSnapshots.length; seedIndex += 1) {
      const entry = seededSnapshots[seedIndex];
      if (!entry) {
        continue;
      }
      const snapshotIndex = entry.snapshots.findIndex((snapshot) =>
        isTacticAvailable(snapshot, def),
      );
      if (snapshotIndex < 0) {
        continue;
      }
      const snapshot = entry.snapshots[snapshotIndex];
      const control = controlCache.get(`${seedIndex}:${snapshotIndex}`);
      if (!snapshot || !control) {
        continue;
      }
      let picked = false;
      const treatment = runBranch(
        snapshot,
        options.policy,
        continuationActions,
        (state) => {
          if (!picked) {
            picked = true;
            return forceTacticPick(state, id);
          }
          return skipTacticReward(state);
        },
      );

      samples += 1;
      const triggerStats = treatment.tacticTriggers[sourceKey];
      if (triggerStats) {
        if (triggerStats.triggers > 0) {
          triggeredSamples += 1;
        }
        totalTriggers += triggerStats.triggers;
        if (triggerStats.firstTriggerAction !== null) {
          firstTriggerActionsTotal += triggerStats.firstTriggerAction;
          firstTriggerSamples += 1;
        }
        for (const [kind, amount] of Object.entries(triggerStats.effectAmounts)) {
          addRecordValue(effectAmounts, kind, amount);
        }
        for (const [kind, count] of Object.entries(triggerStats.effectTargets)) {
          addRecordValue(effectTargets, kind, count);
        }
      }

      controlWavesTotal += control.wavesCleared;
      treatmentWavesTotal += treatment.wavesCleared;
      controlCoreHpTotal += control.coreHp;
      treatmentCoreHpTotal += treatment.coreHp;
      controlActionsTotal += control.actions;
      treatmentActionsTotal += treatment.actions;
      controlDiceLostTotal += control.diceLost;
      treatmentDiceLostTotal += treatment.diceLost;
      damageDealtGainedTotal += treatment.damageDealtToEnemies - control.damageDealtToEnemies;
      killsGainedTotal += treatment.enemyKills - control.enemyKills;
      coreDamagePreventedTotal += control.coreDamageTaken - treatment.coreDamageTaken;
    }

    const average = (total: number): number => (samples > 0 ? total / samples : 0);
    return {
      id,
      name: def.name,
      category: def.category,
      rarity: def.rarity,
      samples,
      triggeredSamples,
      triggerRate: samples > 0 ? triggeredSamples / samples : 0,
      meanTriggers: average(totalTriggers),
      meanFirstTriggerAction:
        firstTriggerSamples > 0 ? firstTriggerActionsTotal / firstTriggerSamples : null,
      effectAmounts,
      effectTargets,
      meanControlWavesCleared: average(controlWavesTotal),
      meanTreatmentWavesCleared: average(treatmentWavesTotal),
      meanWavesGained: average(treatmentWavesTotal - controlWavesTotal),
      meanControlCoreHp: average(controlCoreHpTotal),
      meanTreatmentCoreHp: average(treatmentCoreHpTotal),
      meanCoreHpGained: average(treatmentCoreHpTotal - controlCoreHpTotal),
      meanControlActions: average(controlActionsTotal),
      meanTreatmentActions: average(treatmentActionsTotal),
      meanActionsGained: average(treatmentActionsTotal - controlActionsTotal),
      meanControlDiceLost: average(controlDiceLostTotal),
      meanTreatmentDiceLost: average(treatmentDiceLostTotal),
      meanDiceLostSaved: average(controlDiceLostTotal - treatmentDiceLostTotal),
      meanDamageDealtGained: average(damageDealtGainedTotal),
      meanKillsGained: average(killsGainedTotal),
      meanCoreDamagePrevented: average(coreDamagePreventedTotal),
    };
  });
}

const ENEMY_KIND_ORDER: readonly EnemyKind[] = [
  'grunt',
  'runner',
  'brute',
  'dasher',
  'striker',
  'gunner',
  'launcher',
  'torch',
  'toxic',
  'bombDropper',
  'flameThrower',
  'trident',
  'cross',
  'mother',
  'teleporter',
  'rhino',
];

export const ALL_ENEMY_KINDS: readonly EnemyKind[] = ENEMY_KIND_ORDER;

export interface EnemyExperimentOptions {
  policy: BotPolicy;
  seeds: readonly number[];
  actions?: number;
  enemyKinds?: readonly EnemyKind[];
}

export interface EnemyActionAverages extends ActionCounts {
  safeAttacks: number;
  exposedAttacks: number;
}

export interface EnemyExperimentRow {
  kind: EnemyKind;
  name: string;
  trials: number;
  victories: number;
  defeats: number;
  horizons: number;
  botClearRate: number;
  defeatRate: number;
  horizonRate: number;
  avgActions: number;
  avgCoreHpRemaining: number;
  avgCoreDamageTaken: number;
  avgDiceDamageTaken: number;
  avgDiceLost: number;
  avgEnemyKills: number;
  avgDamageDealtToEnemies: number;
  avgEnemyLifetimeActions: number;
  avgEnemyMoveEvents: number;
  avgEnemyAttackEvents: number;
  avgMaxDieLevel: number;
  averageActionMix: EnemyActionAverages;
}

const DEFAULT_ENEMY_ACTIONS = 600;

export function runEnemyExperiment(options: EnemyExperimentOptions): EnemyExperimentRow[] {
  const actionBudget = options.actions ?? DEFAULT_ENEMY_ACTIONS;
  const kinds = options.enemyKinds ?? ALL_ENEMY_KINDS;

  return kinds.map((kind) => {
    let victories = 0;
    let defeats = 0;
    let horizons = 0;
    let actionsTotal = 0;
    let coreHpTotal = 0;
    let coreDamageTotal = 0;
    let diceDamageTotal = 0;
    let diceLostTotal = 0;
    let enemyKillsTotal = 0;
    let damageDealtTotal = 0;
    let enemyLifetimeActionsTotal = 0;
    let enemyLifetimeSamples = 0;
    let enemyMoveEventsTotal = 0;
    let enemyAttackEventsTotal = 0;
    let maxDieLevelTotal = 0;
    const actionMix: EnemyActionAverages = {
      ...emptyActionCounts(),
      safeAttacks: 0,
      exposedAttacks: 0,
    };

    for (const seed of options.seeds) {
      const initialState = createLabState(kind, seed);
      const collector = createTrialMetricsCollector(initialState);
      const run = runBotTrial(initialState, {
        policy: options.policy,
        maxActions: actionBudget,
        onBeforeAction: collector.onBeforeAction,
        onEvents: collector.onEvents,
        onState: collector.onState,
      });
      const metrics = collector.finalize(run.state, run.actions);
      if (metrics.outcome === 'victory') {
        victories += 1;
      } else if (metrics.outcome === 'defeat') {
        defeats += 1;
      } else {
        horizons += 1;
      }
      actionsTotal += metrics.actions;
      coreHpTotal += metrics.coreHp;
      coreDamageTotal += metrics.coreDamageTaken;
      diceDamageTotal += metrics.diceDamageTaken;
      diceLostTotal += metrics.diceLost;
      enemyKillsTotal += metrics.enemyKills;
      damageDealtTotal += metrics.damageDealtToEnemies;
      enemyLifetimeActionsTotal += metrics.enemyLifetimeActionsTotal;
      enemyLifetimeSamples += metrics.enemyLifetimeSamples;
      enemyMoveEventsTotal += metrics.enemyMoveEvents;
      enemyAttackEventsTotal += metrics.enemyAttackEvents;
      maxDieLevelTotal += metrics.maxDieLevel;
      actionMix.placeRackDie += metrics.actionCounts.placeRackDie;
      actionMix.swipeMerge += metrics.actionCounts.swipeMerge;
      actionMix.moveDie += metrics.actionCounts.moveDie;
      actionMix.attackEnemy += metrics.actionCounts.attackEnemy;
      actionMix.wait += metrics.actionCounts.wait;
      actionMix.safeAttacks += metrics.safeAttacks;
      actionMix.exposedAttacks += metrics.exposedAttacks;
    }

    const trials = options.seeds.length;
    const average = (total: number): number => (trials > 0 ? total / trials : 0);
    return {
      kind,
      name: ENEMY_STATS[kind].name,
      trials,
      victories,
      defeats,
      horizons,
      botClearRate: trials > 0 ? victories / trials : 0,
      defeatRate: trials > 0 ? defeats / trials : 0,
      horizonRate: trials > 0 ? horizons / trials : 0,
      avgActions: average(actionsTotal),
      avgCoreHpRemaining: average(coreHpTotal),
      avgCoreDamageTaken: average(coreDamageTotal),
      avgDiceDamageTaken: average(diceDamageTotal),
      avgDiceLost: average(diceLostTotal),
      avgEnemyKills: average(enemyKillsTotal),
      avgDamageDealtToEnemies: average(damageDealtTotal),
      avgEnemyLifetimeActions:
        enemyLifetimeSamples > 0 ? enemyLifetimeActionsTotal / enemyLifetimeSamples : 0,
      avgEnemyMoveEvents: average(enemyMoveEventsTotal),
      avgEnemyAttackEvents: average(enemyAttackEventsTotal),
      avgMaxDieLevel: average(maxDieLevelTotal),
      averageActionMix: {
        placeRackDie: average(actionMix.placeRackDie),
        swipeMerge: average(actionMix.swipeMerge),
        moveDie: average(actionMix.moveDie),
        attackEnemy: average(actionMix.attackEnemy),
        wait: average(actionMix.wait),
        safeAttacks: average(actionMix.safeAttacks),
        exposedAttacks: average(actionMix.exposedAttacks),
      },
    };
  });
}

export const DEFAULT_NATURAL_RUN_ACTIONS = 1000;

export interface NaturalRunRow {
  seed: number;
  outcome: TrialOutcome;
  actions: number;
  wavesCleared: number;
  coreHp: number;
  coreMaxHp: number;
  maxDieLevel: number;
  maxCatalysts: number;
  finalCatalysts: CatalystId[];
  reached10PlusCatalysts: boolean;
  first10PlusCatalystAction: number | null;
  first10PlusCatalystWave: number | null;
  actionsWith10PlusCatalysts: number;
  actionCounts: ActionCounts;
  safeAttacks: number;
  exposedAttacks: number;
  diceLost: number;
  damageDealtToEnemies: number;
  enemyKills: number;
  tacticTriggers: Record<string, TacticTriggerStats>;
}

export interface CatalystUsageRow {
  id: CatalystId;
  name: string;
  rarity: TacticRarity;
  ownedRuns: number;
  triggeredRuns: number;
  triggerRate: number;
  totalTriggers: number;
  meanTriggersPerOwnedRun: number;
  effectAmounts: Record<string, number>;
  effectTargets: Record<string, number>;
}

export interface NaturalRunSummary {
  runs: number;
  reached10PlusRuns: number;
  reached10PlusRate: number;
  maxCatalysts: number;
  meanMaxCatalysts: number;
  meanWavesCleared: number;
  meanActions: number;
  totalActionsWith10PlusCatalysts: number;
}

export interface NaturalRunExperiment {
  summary: NaturalRunSummary;
  runs: NaturalRunRow[];
  catalysts: CatalystUsageRow[];
}

export interface NaturalRunExperimentOptions {
  policy: BotPolicy;
  seeds: readonly number[];
  actions?: number;
}

export function runNaturalRunExperiment(options: NaturalRunExperimentOptions): NaturalRunExperiment {
  const actionBudget = options.actions ?? DEFAULT_NATURAL_RUN_ACTIONS;
  const runs = options.seeds.map((seed): NaturalRunRow => {
    const initial = createInitialState(seed);
    const collector = createTrialMetricsCollector(initial);
    let maxCatalysts = 0;
    let first10Action: number | null = null;
    let first10Wave: number | null = null;
    let actionsWith10 = 0;

    const run = runBotTrial(initial, {
      policy: options.policy,
      maxActions: actionBudget,
      onBeforeAction: (state, action) => {
        collector.onBeforeAction(state, action);
        if (state.catalysts.length >= 10) {
          actionsWith10 += 1;
        }
      },
      onEvents: collector.onEvents,
      onState: (state, actions) => {
        collector.onState(state);
        const count = state.catalysts.length;
        if (count > maxCatalysts) {
          maxCatalysts = count;
        }
        if (count >= 10 && first10Action === null) {
          first10Action = actions;
          first10Wave = state.waveIndex;
        }
      },
    });
    const metrics = collector.finalize(run.state, run.actions);
    const finalCatalysts = [...run.state.catalysts];
    maxCatalysts = Math.max(maxCatalysts, finalCatalysts.length);
    if (maxCatalysts >= 10 && first10Action === null) {
      first10Action = run.actions;
      first10Wave = run.state.waveIndex;
    }
    return {
      seed,
      outcome: metrics.outcome,
      actions: metrics.actions,
      wavesCleared: metrics.wavesCleared,
      coreHp: metrics.coreHp,
      coreMaxHp: metrics.coreMaxHp,
      maxDieLevel: metrics.maxDieLevel,
      maxCatalysts,
      finalCatalysts,
      reached10PlusCatalysts: maxCatalysts >= 10,
      first10PlusCatalystAction: first10Action,
      first10PlusCatalystWave: first10Wave,
      actionsWith10PlusCatalysts: actionsWith10,
      actionCounts: { ...metrics.actionCounts },
      safeAttacks: metrics.safeAttacks,
      exposedAttacks: metrics.exposedAttacks,
      diceLost: metrics.diceLost,
      damageDealtToEnemies: metrics.damageDealtToEnemies,
      enemyKills: metrics.enemyKills,
      tacticTriggers: metrics.tacticTriggers,
    };
  });

  const usage = new Map<
    CatalystId,
    Omit<CatalystUsageRow, 'triggerRate' | 'meanTriggersPerOwnedRun'>
  >();
  for (const row of runs) {
    for (const id of row.finalCatalysts) {
      let entry = usage.get(id);
      if (!entry) {
        const def = getTacticDef(id);
        entry = {
          id,
          name: def.name,
          rarity: def.rarity,
          ownedRuns: 0,
          triggeredRuns: 0,
          totalTriggers: 0,
          effectAmounts: {},
          effectTargets: {},
        };
        usage.set(id, entry);
      }
      entry.ownedRuns += 1;
      const stats = row.tacticTriggers[`catalyst:${id}`];
      if (!stats) {
        continue;
      }
      if (stats.triggers > 0) {
        entry.triggeredRuns += 1;
      }
      entry.totalTriggers += stats.triggers;
      for (const [kind, amount] of Object.entries(stats.effectAmounts)) {
        addRecordValue(entry.effectAmounts, kind, amount);
      }
      for (const [kind, count] of Object.entries(stats.effectTargets)) {
        addRecordValue(entry.effectTargets, kind, count);
      }
    }
  }
  const catalysts = [...usage.values()]
    .map(
      (entry): CatalystUsageRow => ({
        ...entry,
        triggerRate: entry.ownedRuns > 0 ? entry.triggeredRuns / entry.ownedRuns : 0,
        meanTriggersPerOwnedRun:
          entry.ownedRuns > 0 ? entry.totalTriggers / entry.ownedRuns : 0,
      }),
    )
    .sort((a, b) => b.totalTriggers - a.totalTriggers || a.id.localeCompare(b.id));

  const runCount = runs.length;
  const reached10PlusRuns = runs.filter((row) => row.reached10PlusCatalysts).length;
  const average = (total: number): number => (runCount > 0 ? total / runCount : 0);
  const summary: NaturalRunSummary = {
    runs: runCount,
    reached10PlusRuns,
    reached10PlusRate: runCount > 0 ? reached10PlusRuns / runCount : 0,
    maxCatalysts: runs.reduce((best, row) => Math.max(best, row.maxCatalysts), 0),
    meanMaxCatalysts: average(runs.reduce((total, row) => total + row.maxCatalysts, 0)),
    meanWavesCleared: average(runs.reduce((total, row) => total + row.wavesCleared, 0)),
    meanActions: average(runs.reduce((total, row) => total + row.actions, 0)),
    totalActionsWith10PlusCatalysts: runs.reduce(
      (total, row) => total + row.actionsWith10PlusCatalysts,
      0,
    ),
  };
  return { summary, runs, catalysts };
}

export const LATE_BUILD_NAMES = ['leapfrog', 'merge', 'formation', 'mixed'] as const;
export type LateBuildName = (typeof LATE_BUILD_NAMES)[number];

export const LATE_BUILD_CATALYSTS: Record<LateBuildName, readonly CatalystId[]> = {
  leapfrog: [
    'leapfrogMomentum',
    'leapfrogShockwave',
    'leapfrogVitality',
    'leapfrogStep',
    'leapfrogRelay',
    'leapfrogLine',
    'strideBy',
    'waveRunner',
    'coreStride',
    'cornerStride',
    'killersStride',
  ],
  merge: [
    'mergePulse',
    'mergeBlast',
    'mergeDeflect',
    'mergeLine',
    'counterweight',
    'toeToToe',
    'sidestepGuard',
    'placementGuard',
    'coreSentinel',
    'recoveryStride',
    'lastStand',
  ],
  formation: [
    'formation',
    'shieldWall',
    'battleSquare',
    'siegeTower',
    'encircle',
    'cornerBastion',
    'cornerMight',
    'cornerPocket',
    'coreStride',
    'cornerStride',
    'sidestepGuard',
  ],
  mixed: [
    'leapfrogMomentum',
    'leapfrogStep',
    'leapfrogLine',
    'mergePulse',
    'mergeBlast',
    'mergeDeflect',
    'formation',
    'shieldWall',
    'battleSquare',
    'cornerPocket',
    'placementGuard',
  ],
};

export const LATE_BUILD_LABELS: Record<LateBuildName, string> = {
  leapfrog: 'Leapfrog / Stride',
  merge: 'Merge / Defensive',
  formation: 'Formation / Positioning',
  mixed: 'Mixed',
};

export const DEFAULT_LATE_BUILD_ACTIONS = 400;

export interface LateBuildCatalystUsage {
  id: CatalystId;
  name: string;
  ownedTrials: number;
  triggeredTrials: number;
  triggerRate: number;
  totalTriggers: number;
  meanTriggersPerOwnedTrial: number;
  effectAmounts: Record<string, number>;
  effectTargets: Record<string, number>;
}

export interface LateBuildPolicyRow {
  build: LateBuildName;
  buildName: string;
  policy: BotPolicy;
  trials: number;
  catalystCount: number;
  meanWavesCleared: number;
  meanActions: number;
  meanCoreHp: number;
  meanCoreDamageTaken: number;
  meanDiceLost: number;
  meanEnemyKills: number;
  meanDamageDealtToEnemies: number;
  meanMaxDieLevel: number;
  meanTargetTriggers: number;
  triggeredCatalystCoverage: number;
  averageActionMix: EnemyActionAverages;
  catalysts: LateBuildCatalystUsage[];
}

export interface LateBuildExperimentOptions {
  seeds: readonly number[];
  actions?: number;
  builds?: readonly LateBuildName[];
  referenceActions?: number;
  maxCheckpoints?: number;
  policies?: readonly BotPolicy[];
}

function buildLateFixtureState(snapshot: GameState, build: LateBuildName): GameState {
  const upgraded = structuredClone(snapshot);
  const setupEvents: GameEvent[] = [];
  for (const id of LATE_BUILD_CATALYSTS[build]) {
    if (!upgraded.catalysts.includes(id)) {
      applyTactic(upgraded, id, setupEvents);
    }
  }
  const advanced = skipTacticReward(upgraded);
  if (!advanced.changed || advanced.state.phase !== 'playing') {
    throw new Error(`Could not build late-game fixture for ${build}`);
  }
  return advanced.state;
}

export function runLateBuildExperiment(
  options: LateBuildExperimentOptions,
): LateBuildPolicyRow[] {
  const actionBudget = options.actions ?? DEFAULT_LATE_BUILD_ACTIONS;
  const builds = options.builds ?? LATE_BUILD_NAMES;
  const policies = options.policies ?? (['active', 'tactician'] as const);
  const referenceActions = options.referenceActions ?? DEFAULT_REFERENCE_ACTIONS;
  const maxCheckpoints = options.maxCheckpoints ?? DEFAULT_MAX_CHECKPOINTS;

  const referenceSnapshots = options.seeds.map((seed) => {
    const snapshots = captureReferenceSnapshots(
      seed,
      'active',
      referenceActions,
      maxCheckpoints,
    );
    const snapshot = snapshots[snapshots.length - 1];
    if (!snapshot) {
      throw new Error(`No reference reward snapshot available for seed ${seed}`);
    }
    return { seed, snapshot };
  });

  return builds.flatMap((build) => {
    const catalystIds = [...LATE_BUILD_CATALYSTS[build]];
    const fixtures = referenceSnapshots.map(({ seed, snapshot }) => ({
      seed,
      state: buildLateFixtureState(snapshot, build),
    }));

    return policies.map((policy): LateBuildPolicyRow => {
      let wavesTotal = 0;
      let actionsTotal = 0;
      let coreHpTotal = 0;
      let coreDamageTotal = 0;
      let diceLostTotal = 0;
      let enemyKillsTotal = 0;
      let damageTotal = 0;
      let maxDieLevelTotal = 0;
      let targetTriggersTotal = 0;
      let triggeredCoverageCount = 0;
      let coverageCount = 0;
      const actionMix: EnemyActionAverages = {
        ...emptyActionCounts(),
        safeAttacks: 0,
        exposedAttacks: 0,
      };
      const usage = new Map<CatalystId, LateBuildCatalystUsage>();
      for (const id of catalystIds) {
        const def = getTacticDef(id);
        usage.set(id, {
          id,
          name: def.name,
          ownedTrials: 0,
          triggeredTrials: 0,
          triggerRate: 0,
          totalTriggers: 0,
          meanTriggersPerOwnedTrial: 0,
          effectAmounts: {},
          effectTargets: {},
        });
      }

      for (const fixture of fixtures) {
        const collector = createTrialMetricsCollector(fixture.state);
        const run = runBotTrial(structuredClone(fixture.state), {
          policy,
          maxActions: actionBudget,
          resolveReward: skipTacticReward,
          onBeforeAction: collector.onBeforeAction,
          onEvents: collector.onEvents,
          onState: collector.onState,
        });
        const metrics = collector.finalize(run.state, run.actions);
        wavesTotal += metrics.wavesCleared;
        actionsTotal += metrics.actions;
        coreHpTotal += metrics.coreHp;
        coreDamageTotal += metrics.coreDamageTaken;
        diceLostTotal += metrics.diceLost;
        enemyKillsTotal += metrics.enemyKills;
        damageTotal += metrics.damageDealtToEnemies;
        maxDieLevelTotal += metrics.maxDieLevel;
        actionMix.placeRackDie += metrics.actionCounts.placeRackDie;
        actionMix.swipeMerge += metrics.actionCounts.swipeMerge;
        actionMix.moveDie += metrics.actionCounts.moveDie;
        actionMix.attackEnemy += metrics.actionCounts.attackEnemy;
        actionMix.wait += metrics.actionCounts.wait;
        actionMix.safeAttacks += metrics.safeAttacks;
        actionMix.exposedAttacks += metrics.exposedAttacks;

        for (const id of catalystIds) {
          const entry = usage.get(id);
          if (!entry) {
            continue;
          }
          entry.ownedTrials += 1;
          coverageCount += 1;
          const stats = metrics.tacticTriggers[`catalyst:${id}`];
          if (!stats) {
            continue;
          }
          targetTriggersTotal += stats.triggers;
          if (stats.triggers > 0) {
            entry.triggeredTrials += 1;
            entry.totalTriggers += stats.triggers;
            triggeredCoverageCount += 1;
          }
          for (const [kind, amount] of Object.entries(stats.effectAmounts)) {
            addRecordValue(entry.effectAmounts, kind, amount);
          }
          for (const [kind, count] of Object.entries(stats.effectTargets)) {
            addRecordValue(entry.effectTargets, kind, count);
          }
        }
      }

      const trials = fixtures.length;
      const average = (total: number): number => (trials > 0 ? total / trials : 0);
      const catalystUsage = [...usage.values()]
        .map((entry) => ({
          ...entry,
          triggerRate: entry.ownedTrials > 0 ? entry.triggeredTrials / entry.ownedTrials : 0,
          meanTriggersPerOwnedTrial:
            entry.ownedTrials > 0 ? entry.totalTriggers / entry.ownedTrials : 0,
        }))
        .sort((a, b) => b.totalTriggers - a.totalTriggers || a.id.localeCompare(b.id));

      return {
        build,
        buildName: LATE_BUILD_LABELS[build],
        policy,
        trials,
        catalystCount: catalystIds.length,
        meanWavesCleared: average(wavesTotal),
        meanActions: average(actionsTotal),
        meanCoreHp: average(coreHpTotal),
        meanCoreDamageTaken: average(coreDamageTotal),
        meanDiceLost: average(diceLostTotal),
        meanEnemyKills: average(enemyKillsTotal),
        meanDamageDealtToEnemies: average(damageTotal),
        meanMaxDieLevel: average(maxDieLevelTotal),
        meanTargetTriggers: average(targetTriggersTotal),
        triggeredCatalystCoverage: coverageCount > 0 ? triggeredCoverageCount / coverageCount : 0,
        averageActionMix: {
          placeRackDie: average(actionMix.placeRackDie),
          swipeMerge: average(actionMix.swipeMerge),
          moveDie: average(actionMix.moveDie),
          attackEnemy: average(actionMix.attackEnemy),
          wait: average(actionMix.wait),
          safeAttacks: average(actionMix.safeAttacks),
          exposedAttacks: average(actionMix.exposedAttacks),
        },
        catalysts: catalystUsage,
      };
    });
  });
}

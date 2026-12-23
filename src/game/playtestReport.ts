import type {
  CatalystUsageRow,
  EnemyExperimentRow,
  LateBuildPolicyRow,
  NaturalRunRow,
  TacticExperimentRow,
} from './playtest';
import type { TacticCategory } from './tactics';

export type TacticSortKey =
  | 'waves'
  | 'core'
  | 'actions'
  | 'dice'
  | 'triggerRate'
  | 'triggers'
  | 'samples'
  | 'name';

export type EnemySortKey =
  | 'coreDamage'
  | 'clearRate'
  | 'defeatRate'
  | 'diceDamage'
  | 'diceLost'
  | 'actions'
  | 'enemyLife'
  | 'name';

export type NaturalRunSortKey = 'catalysts' | 'waves' | 'actions' | 'maxLevel' | 'seed';

export type LateBuildSortKey = 'build' | 'waves' | 'triggers' | 'coverage';

const CATEGORY_LABELS: Record<TacticCategory, string> = {
  catalyst: 'Catalyst',
  tempCatalyst: 'Temp',
  command: 'Command',
  field: 'Field',
};

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function formatNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const rounded = normalizeZero(Number(value.toFixed(digits)));
  return rounded.toString();
}

function formatSigned(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const rounded = normalizeZero(Number(value.toFixed(digits)));
  if (rounded > 0) {
    return `+${rounded.toString()}`;
  }
  return rounded.toString();
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return `${Math.round(value * 100)}%`;
}

function compareTacticRows(a: TacticExperimentRow, b: TacticExperimentRow, sort: TacticSortKey): number {
  if (sort !== 'name' && (a.samples === 0) !== (b.samples === 0)) {
    return a.samples === 0 ? 1 : -1;
  }
  let primary = 0;
  switch (sort) {
    case 'core':
      primary = b.meanCoreHpGained - a.meanCoreHpGained;
      break;
    case 'actions':
      primary = b.meanActionsGained - a.meanActionsGained;
      break;
    case 'dice':
      primary = b.meanDiceLostSaved - a.meanDiceLostSaved;
      break;
    case 'triggerRate':
      primary = b.triggerRate - a.triggerRate;
      break;
    case 'triggers':
      primary = b.meanTriggers - a.meanTriggers;
      break;
    case 'samples':
      primary = b.samples - a.samples;
      break;
    case 'name':
      break;
    case 'waves':
    default:
      primary = b.meanWavesGained - a.meanWavesGained;
      break;
  }
  if (primary !== 0) {
    return primary;
  }
  if (sort !== 'name') {
    const secondary = b.meanCoreHpGained - a.meanCoreHpGained;
    if (secondary !== 0) {
      return secondary;
    }
    const third = b.triggerRate - a.triggerRate;
    if (third !== 0) {
      return third;
    }
  }
  return a.name.localeCompare(b.name);
}

export function sortTacticRows(
  rows: readonly TacticExperimentRow[],
  sort: TacticSortKey = 'waves',
): TacticExperimentRow[] {
  return [...rows].sort((a, b) => compareTacticRows(a, b, sort));
}

function compareEnemyRows(a: EnemyExperimentRow, b: EnemyExperimentRow, sort: EnemySortKey): number {
  let primary = 0;
  switch (sort) {
    case 'clearRate':
      primary = a.botClearRate - b.botClearRate;
      break;
    case 'defeatRate':
      primary = b.defeatRate - a.defeatRate;
      break;
    case 'diceDamage':
      primary = b.avgDiceDamageTaken - a.avgDiceDamageTaken;
      break;
    case 'diceLost':
      primary = b.avgDiceLost - a.avgDiceLost;
      break;
    case 'actions':
      primary = b.avgActions - a.avgActions;
      break;
    case 'enemyLife':
      primary = b.avgEnemyLifetimeActions - a.avgEnemyLifetimeActions;
      break;
    case 'name':
      break;
    case 'coreDamage':
    default:
      primary = b.avgCoreDamageTaken - a.avgCoreDamageTaken;
      break;
  }
  if (primary !== 0) {
    return primary;
  }
  if (sort !== 'name') {
    const secondary = a.botClearRate - b.botClearRate;
    if (secondary !== 0) {
      return secondary;
    }
    const third = b.avgDiceLost - a.avgDiceLost;
    if (third !== 0) {
      return third;
    }
  }
  return a.name.localeCompare(b.name);
}

export function sortEnemyRows(
  rows: readonly EnemyExperimentRow[],
  sort: EnemySortKey = 'coreDamage',
): EnemyExperimentRow[] {
  return [...rows].sort((a, b) => compareEnemyRows(a, b, sort));
}

function formatEffectSummary(
  effectAmounts: Record<string, number>,
  effectTargets: Record<string, number>,
): string {
  const entries = Object.entries(effectAmounts)
    .filter(([, amount]) => Math.abs(amount) > 1e-9)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]));
  if (entries.length === 0) {
    const targetEntries = Object.entries(effectTargets)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (targetEntries.length === 0) {
      return '-';
    }
    return `${targetEntries
      .slice(0, 4)
      .map(([kind, count]) => `${kind}:${formatNumber(count, 0)}`)
      .join(', ')}${targetEntries.length > 4 ? ' …' : ''}`;
  }
  return `${entries
    .slice(0, 4)
    .map(([kind, amount]) => `${kind} ${formatNumber(amount, 1)}`)
    .join(', ')}${entries.length > 4 ? ' …' : ''}`;
}

function formatEffectTotals(row: TacticExperimentRow): string {
  return formatEffectSummary(row.effectAmounts, row.effectTargets);
}

interface TableColumn<T> {
  header: string;
  align?: 'left' | 'right';
  value: (row: T) => string;
}

function renderTable<T>(rows: readonly T[], columns: readonly TableColumn<T>[]): string {
  const cellValues = rows.map((row) => columns.map((column) => column.value(row)));
  const widths = columns.map((column, index) =>
    Math.max(
      column.header.length,
      ...cellValues.map((values) => values[index]?.length ?? 0),
    ),
  );
  const renderRow = (values: readonly string[]): string =>
    values
      .map((value, index) => {
        const width = widths[index] ?? value.length;
        return columns[index]?.align === 'right'
          ? value.padStart(width)
          : value.padEnd(width);
      })
      .join('  ');
  const lines = [renderRow(columns.map((column) => column.header))];
  lines.push(widths.map((width) => '-'.repeat(width)).join('  '));
  for (const values of cellValues) {
    lines.push(renderRow(values));
  }
  return lines.join('\n');
}

export function formatTacticTable(rows: readonly TacticExperimentRow[]): string {
  return renderTable(rows, [
    { header: 'Tactic', value: (row) => row.name },
    { header: 'Type', value: (row) => CATEGORY_LABELS[row.category] },
    { header: 'N', align: 'right', value: (row) => formatNumber(row.samples, 0) },
    { header: 'Hit%', align: 'right', value: (row) => formatPercent(row.triggerRate) },
    { header: 'Trig/s', align: 'right', value: (row) => formatNumber(row.meanTriggers) },
    {
      header: 'FirstAct',
      align: 'right',
      value: (row) =>
        row.meanFirstTriggerAction === null ? '-' : formatNumber(row.meanFirstTriggerAction, 1),
    },
    { header: 'dWaves', align: 'right', value: (row) => formatSigned(row.meanWavesGained) },
    { header: 'dCore', align: 'right', value: (row) => formatSigned(row.meanCoreHpGained) },
    { header: 'dActs', align: 'right', value: (row) => formatSigned(row.meanActionsGained, 1) },
    {
      header: 'DiceSaved',
      align: 'right',
      value: (row) => formatSigned(row.meanDiceLostSaved),
    },
    { header: 'Effects total', value: (row) => formatEffectTotals(row) },
  ]);
}

export function formatEnemyTable(rows: readonly EnemyExperimentRow[]): string {
  return renderTable(rows, [
    { header: 'Enemy', value: (row) => row.name },
    { header: 'N', align: 'right', value: (row) => formatNumber(row.trials, 0) },
    { header: 'Clear%', align: 'right', value: (row) => formatPercent(row.botClearRate) },
    { header: 'Defeat%', align: 'right', value: (row) => formatPercent(row.defeatRate) },
    {
      header: 'CoreDmg',
      align: 'right',
      value: (row) => formatNumber(row.avgCoreDamageTaken),
    },
    {
      header: 'DiceDmg',
      align: 'right',
      value: (row) => formatNumber(row.avgDiceDamageTaken),
    },
    { header: 'DiceLost', align: 'right', value: (row) => formatNumber(row.avgDiceLost) },
    { header: 'Acts', align: 'right', value: (row) => formatNumber(row.avgActions, 1) },
    {
      header: 'LifeActs',
      align: 'right',
      value: (row) => formatNumber(row.avgEnemyLifetimeActions, 1),
    },
    {
      header: 'Moves',
      align: 'right',
      value: (row) => formatNumber(row.avgEnemyMoveEvents, 1),
    },
    {
      header: 'AtkEv',
      align: 'right',
      value: (row) => formatNumber(row.avgEnemyAttackEvents, 1),
    },
    {
      header: 'Mix P/M/Mv/A/W',
      align: 'right',
      value: (row) => {
        const mix = row.averageActionMix;
        return [
          formatNumber(mix.placeRackDie, 1),
          formatNumber(mix.swipeMerge, 1),
          formatNumber(mix.moveDie, 1),
          formatNumber(mix.attackEnemy, 1),
          formatNumber(mix.wait, 1),
        ].join('/');
      },
    },
    {
      header: 'Safe/Exp',
      align: 'right',
      value: (row) => {
        const mix = row.averageActionMix;
        return `${formatNumber(mix.safeAttacks, 1)}/${formatNumber(mix.exposedAttacks, 1)}`;
      },
    },
  ]);
}

export function sortNaturalRunRows(
  rows: readonly NaturalRunRow[],
  sort: NaturalRunSortKey = 'catalysts',
): NaturalRunRow[] {
  const compare = (a: NaturalRunRow, b: NaturalRunRow): number => {
    if (sort === 'seed') {
      return a.seed - b.seed;
    }
    let primary = 0;
    switch (sort) {
      case 'waves':
        primary = b.wavesCleared - a.wavesCleared;
        break;
      case 'actions':
        primary = b.actions - a.actions;
        break;
      case 'maxLevel':
        primary = b.maxDieLevel - a.maxDieLevel;
        break;
      case 'catalysts':
      default:
        primary = b.maxCatalysts - a.maxCatalysts;
        break;
    }
    if (primary !== 0) {
      return primary;
    }
    return (
      b.wavesCleared - a.wavesCleared ||
      b.maxCatalysts - a.maxCatalysts ||
      a.seed - b.seed
    );
  };
  return [...rows].sort(compare);
}

export function sortCatalystUsageRows(
  rows: readonly CatalystUsageRow[],
): CatalystUsageRow[] {
  return [...rows].sort(
    (a, b) =>
      b.totalTriggers - a.totalTriggers ||
      b.triggeredRuns - a.triggeredRuns ||
      a.name.localeCompare(b.name),
  );
}

const LATE_BUILD_ORDER: Record<LateBuildPolicyRow['build'], number> = {
  leapfrog: 0,
  merge: 1,
  formation: 2,
  mixed: 3,
};

const POLICY_ORDER: Record<LateBuildPolicyRow['policy'], number> = {
  active: 0,
  tactician: 1,
  bunker: 2,
};

export function sortLateBuildRows(
  rows: readonly LateBuildPolicyRow[],
  sort: LateBuildSortKey = 'build',
): LateBuildPolicyRow[] {
  const compare = (a: LateBuildPolicyRow, b: LateBuildPolicyRow): number => {
    let primary = 0;
    switch (sort) {
      case 'waves':
        primary = b.meanWavesCleared - a.meanWavesCleared;
        break;
      case 'triggers':
        primary = b.meanTargetTriggers - a.meanTargetTriggers;
        break;
      case 'coverage':
        primary = b.triggeredCatalystCoverage - a.triggeredCatalystCoverage;
        break;
      case 'build':
      default:
        primary =
          LATE_BUILD_ORDER[a.build] - LATE_BUILD_ORDER[b.build] ||
          POLICY_ORDER[a.policy] - POLICY_ORDER[b.policy];
        break;
    }
    if (primary !== 0) {
      return primary;
    }
    return (
      LATE_BUILD_ORDER[a.build] - LATE_BUILD_ORDER[b.build] ||
      POLICY_ORDER[a.policy] - POLICY_ORDER[b.policy] ||
      a.buildName.localeCompare(b.buildName)
    );
  };
  return [...rows].sort(compare);
}

function formatOutcome(outcome: NaturalRunRow['outcome']): string {
  return outcome.charAt(0).toUpperCase() + outcome.slice(1);
}

function formatNullable(value: number | null, digits = 1): string {
  return value === null ? '-' : formatNumber(value, digits);
}

function formatNaturalRunMix(row: NaturalRunRow): string {
  const mix = row.actionCounts;
  return [
    formatNumber(mix.placeRackDie, 1),
    formatNumber(mix.swipeMerge, 1),
    formatNumber(mix.moveDie, 1),
    formatNumber(mix.attackEnemy, 1),
    formatNumber(mix.wait, 1),
  ].join('/');
}

export function formatNaturalRunTable(rows: readonly NaturalRunRow[]): string {
  return renderTable(rows, [
    { header: 'Seed', align: 'right', value: (row) => formatNumber(row.seed, 0) },
    { header: 'Outcome', value: (row) => formatOutcome(row.outcome) },
    { header: 'Waves', align: 'right', value: (row) => formatNumber(row.wavesCleared, 0) },
    { header: 'Acts', align: 'right', value: (row) => formatNumber(row.actions, 0) },
    { header: 'MaxCats', align: 'right', value: (row) => formatNumber(row.maxCatalysts, 0) },
    { header: '10+', value: (row) => (row.reached10PlusCatalysts ? 'yes' : 'no') },
    { header: 'First10W', align: 'right', value: (row) => formatNullable(row.first10PlusCatalystWave, 0) },
    { header: 'First10A', align: 'right', value: (row) => formatNullable(row.first10PlusCatalystAction, 0) },
    { header: 'Act10+', align: 'right', value: (row) => formatNumber(row.actionsWith10PlusCatalysts, 0) },
    { header: 'CoreHP', align: 'right', value: (row) => formatNumber(row.coreHp, 0) },
    { header: 'Mix P/M/Mv/A/W', align: 'right', value: (row) => formatNaturalRunMix(row) },
    {
      header: 'Safe/Exp',
      align: 'right',
      value: (row) =>
        `${formatNumber(row.safeAttacks, 1)}/${formatNumber(row.exposedAttacks, 1)}`,
    },
  ]);
}

export function formatCatalystUsageTable(rows: readonly CatalystUsageRow[]): string {
  return renderTable(rows, [
    { header: 'Catalyst', value: (row) => row.name },
    { header: 'Owned', align: 'right', value: (row) => formatNumber(row.ownedRuns, 0) },
    { header: 'HitRuns', align: 'right', value: (row) => formatNumber(row.triggeredRuns, 0) },
    { header: 'Hit%', align: 'right', value: (row) => formatPercent(row.triggerRate) },
    { header: 'Triggers', align: 'right', value: (row) => formatNumber(row.totalTriggers, 0) },
    {
      header: 'Trig/Run',
      align: 'right',
      value: (row) => formatNumber(row.meanTriggersPerOwnedRun),
    },
    {
      header: 'Effects',
      value: (row) => formatEffectSummary(row.effectAmounts, row.effectTargets),
    },
  ]);
}

function formatLateTopTriggers(row: LateBuildPolicyRow): string {
  const top = row.catalysts
    .filter((catalyst) => catalyst.totalTriggers > 0)
    .slice(0, 4)
    .map((catalyst) => `${catalyst.name}:${formatNumber(catalyst.totalTriggers, 0)}`);
  return top.length > 0 ? top.join(', ') : '-';
}

export function formatLateBuildTable(rows: readonly LateBuildPolicyRow[]): string {
  return renderTable(rows, [
    { header: 'Build', value: (row) => row.buildName },
    { header: 'Policy', value: (row) => row.policy },
    { header: 'N', align: 'right', value: (row) => formatNumber(row.trials, 0) },
    { header: 'Cats', align: 'right', value: (row) => formatNumber(row.catalystCount, 0) },
    { header: 'Waves', align: 'right', value: (row) => formatNumber(row.meanWavesCleared) },
    { header: 'Acts', align: 'right', value: (row) => formatNumber(row.meanActions, 1) },
    { header: 'CoreHP', align: 'right', value: (row) => formatNumber(row.meanCoreHp) },
    { header: 'CoreDmg', align: 'right', value: (row) => formatNumber(row.meanCoreDamageTaken) },
    { header: 'DiceLost', align: 'right', value: (row) => formatNumber(row.meanDiceLost) },
    {
      header: 'TargetTrig',
      align: 'right',
      value: (row) => formatNumber(row.meanTargetTriggers),
    },
    {
      header: 'Cov%',
      align: 'right',
      value: (row) => formatPercent(row.triggeredCatalystCoverage),
    },
    {
      header: 'Mix P/M/Mv/A/W',
      align: 'right',
      value: (row) => {
        const mix = row.averageActionMix;
        return [
          formatNumber(mix.placeRackDie, 1),
          formatNumber(mix.swipeMerge, 1),
          formatNumber(mix.moveDie, 1),
          formatNumber(mix.attackEnemy, 1),
          formatNumber(mix.wait, 1),
        ].join('/');
      },
    },
    {
      header: 'Safe/Exp',
      align: 'right',
      value: (row) => {
        const mix = row.averageActionMix;
        return `${formatNumber(mix.safeAttacks, 1)}/${formatNumber(mix.exposedAttacks, 1)}`;
      },
    },
    { header: 'Top triggers', value: (row) => formatLateTopTriggers(row) },
  ]);
}

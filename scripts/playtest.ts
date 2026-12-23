import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { BotPolicy } from '../src/game/simulation';
import {
  ALL_ENEMY_KINDS,
  DEFAULT_LATE_BUILD_ACTIONS,
  DEFAULT_NATURAL_RUN_ACTIONS,
  LATE_BUILD_NAMES,
  runEnemyExperiment,
  runLateBuildExperiment,
  runNaturalRunExperiment,
  runTacticExperiment,
  type LateBuildName,
} from '../src/game/playtest';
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
  type EnemySortKey,
  type LateBuildSortKey,
  type NaturalRunSortKey,
  type TacticSortKey,
} from '../src/game/playtestReport';
import {
  getTacticDef,
  TACTIC_DEFS,
  type TacticCategory,
  type TacticId,
} from '../src/game/tactics';
import type { EnemyKind } from '../src/game/types';

const TACTIC_CATEGORIES: readonly TacticCategory[] = [
  'catalyst',
  'tempCatalyst',
  'command',
  'field',
];
const TACTIC_SORT_KEYS: readonly TacticSortKey[] = [
  'waves',
  'core',
  'actions',
  'dice',
  'triggerRate',
  'triggers',
  'samples',
  'name',
];
const ENEMY_SORT_KEYS: readonly EnemySortKey[] = [
  'coreDamage',
  'clearRate',
  'defeatRate',
  'diceDamage',
  'diceLost',
  'actions',
  'enemyLife',
  'name',
];
const NATURAL_RUN_SORT_KEYS: readonly NaturalRunSortKey[] = [
  'catalysts',
  'waves',
  'actions',
  'maxLevel',
  'seed',
];
const LATE_BUILD_SORT_KEYS: readonly LateBuildSortKey[] = [
  'build',
  'waves',
  'triggers',
  'coverage',
];

const HELP = `Usage:
  npm run playtest -- tactics [options]
  npm run playtest -- enemies [options]
  npm run playtest -- runs [options]
  npm run playtest -- late [options]

Policy options (tactics, enemies, runs):
  --policy active|bunker|tactician  Scripted bot policy (default: active)

Shared options:
  --seeds <count>            Number of consecutive seeds (defaults: tactics 12, enemies 16, runs 12, late 4)
  --seed-start <number>      First seed (default: 1)
  --json                     Print the JSON report instead of a table
  --out <file>               Write the JSON report to a file
  --help, -h                 Show this help

Tactics options:
  --reference-actions <n>    Actions used to capture no-draft reward snapshots (default: 500)
  --continuation-actions <n> Actions simulated from the paired reward snapshot (default: 300)
  --checkpoints <n>          Maximum reward snapshots captured per seed (default: 5)
  --tactic <id,id>           Only run these tactic ids
  --category <kind,kind>     catalyst, tempCatalyst, command, or field
  --sort <key>               waves|core|actions|dice|triggerRate|triggers|samples|name (default: waves)

Enemies options:
  --actions <n>              Action horizon per lab trial (default: 600)
  --enemy <kind,kind>        Only run these enemy kinds
  --sort <key>               coreDamage|clearRate|defeatRate|diceDamage|diceLost|actions|enemyLife|name (default: coreDamage)

Runs options:
  --actions <n>              Action horizon per natural full-draft run (default: 1000)
  --sort <key>               catalysts|waves|actions|maxLevel|seed (default: catalysts)

Late-build options (always compares active and tactician):
  --actions <n>              Action horizon from each injected late-build fixture (default: 400)
  --reference-actions <n>    Actions used to capture no-draft fixture snapshots (default: 500)
  --checkpoints <n>          Maximum reference snapshots captured per seed (default: 5)
  --build <name,name>        leapfrog, merge, formation, or mixed (default: all)
  --sort <key>               build|waves|triggers|coverage (default: build)`;

type FlagValue = string | true;
type Flags = Record<string, FlagValue>;

interface ParsedCommand {
  suite: 'tactics' | 'enemies' | 'runs' | 'late' | 'help';
  flags: Flags;
}

function parseArgs(argv: readonly string[]): ParsedCommand {
  const first = argv[0];
  if (!first || first === '--help' || first === '-h' || first === 'help') {
    return { suite: 'help', flags: {} };
  }
  if (first !== 'tactics' && first !== 'enemies' && first !== 'runs' && first !== 'late') {
    throw new Error(`Unknown suite "${first}". Expected "tactics", "enemies", "runs", or "late".`);
  }
  const flags: Flags = {};
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg || !arg.startsWith('--')) {
      throw new Error(`Unexpected argument "${arg ?? ''}".`);
    }
    if (arg === '--help') {
      return { suite: 'help', flags: {} };
    }
    const body = arg.slice(2);
    const equalsIndex = body.indexOf('=');
    if (equalsIndex >= 0) {
      flags[body.slice(0, equalsIndex)] = body.slice(equalsIndex + 1);
      continue;
    }
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      flags[body] = next;
      index += 1;
    } else {
      flags[body] = true;
    }
  }
  return { suite: first, flags };
}

function stringFlag(flags: Flags, name: string): string | undefined {
  const value = flags[name];
  if (value === undefined) {
    return undefined;
  }
  if (value === true) {
    throw new Error(`--${name} requires a value.`);
  }
  return value;
}

function booleanFlag(flags: Flags, name: string): boolean {
  const value = flags[name];
  if (value === undefined) {
    return false;
  }
  if (value === true) {
    return true;
  }
  if (value === 'true' || value === '1') {
    return true;
  }
  if (value === 'false' || value === '0') {
    return false;
  }
  throw new Error(`--${name} expects a boolean value.`);
}

function numberFlag(
  flags: Flags,
  name: string,
  fallback: number,
  minimum: number,
): number {
  const raw = stringFlag(flags, name);
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`--${name} must be an integer >= ${minimum}.`);
  }
  return value;
}

function parsePolicy(flags: Flags): BotPolicy {
  const raw = stringFlag(flags, 'policy') ?? 'active';
  if (raw !== 'active' && raw !== 'bunker' && raw !== 'tactician') {
    throw new Error('--policy must be "active", "bunker", or "tactician".');
  }
  return raw;
}

function parseList(flags: Flags, name: string): string[] {
  const raw = stringFlag(flags, name);
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function ensureKnownFlags(flags: Flags, known: readonly string[]): void {
  const allowed = new Set(known);
  for (const key of Object.keys(flags)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown option --${key}.`);
    }
  }
}

function rejectBooleanJsonOut(flags: Flags): void {
  if (flags.out === true) {
    throw new Error('--out requires a file path.');
  }
}

function formatNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const rounded = Number(value.toFixed(digits));
  return (Object.is(rounded, -0) ? 0 : rounded).toString();
}

interface JsonReport {
  suite: 'tactics' | 'enemies' | 'runs' | 'late';
  options: Record<string, unknown>;
  [key: string]: unknown;
}

async function emitReport(
  report: JsonReport,
  table: string,
  flags: Flags,
): Promise<void> {
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const outPath = stringFlag(flags, 'out');
  if (outPath) {
    await writeFile(resolve(process.cwd(), outPath), json, 'utf8');
  }
  if (booleanFlag(flags, 'json')) {
    process.stdout.write(json);
    return;
  }
  process.stdout.write(`${table}\n`);
  if (outPath) {
    process.stdout.write(`Saved JSON report: ${outPath}\n`);
  }
}

async function runTacticsCli(flags: Flags): Promise<void> {
  ensureKnownFlags(flags, [
    'policy',
    'seeds',
    'seed-start',
    'json',
    'out',
    'reference-actions',
    'continuation-actions',
    'checkpoints',
    'tactic',
    'category',
    'sort',
  ]);
  rejectBooleanJsonOut(flags);
  const policy = parsePolicy(flags);
  const seedCount = numberFlag(flags, 'seeds', 12, 1);
  const seedStart = numberFlag(flags, 'seed-start', 1, 0);
  const referenceActions = numberFlag(flags, 'reference-actions', 500, 1);
  const continuationActions = numberFlag(flags, 'continuation-actions', 300, 1);
  const maxCheckpoints = numberFlag(flags, 'checkpoints', 5, 1);
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);

  const requestedIds = parseList(flags, 'tactic');
  for (const id of requestedIds) {
    if (!TACTIC_DEFS.some((def) => def.id === id)) {
      throw new Error(`Unknown tactic id "${id}".`);
    }
  }
  const categories = parseList(flags, 'category');
  for (const category of categories) {
    if (!TACTIC_CATEGORIES.includes(category as TacticCategory)) {
      throw new Error(`Unknown tactic category "${category}".`);
    }
  }
  const requestedSet = new Set<string>(requestedIds);
  const categorySet = new Set<string>(categories);
  const tacticIds = TACTIC_DEFS.filter((def) => {
    if (requestedSet.size > 0 && !requestedSet.has(def.id)) {
      return false;
    }
    if (categorySet.size > 0 && !categorySet.has(def.category)) {
      return false;
    }
    return true;
  }).map((def) => def.id as TacticId);

  const sort = (stringFlag(flags, 'sort') ?? 'waves') as TacticSortKey;
  if (!TACTIC_SORT_KEYS.includes(sort)) {
    throw new Error(`Unknown tactic sort key "${sort}".`);
  }

  const rows = runTacticExperiment({
    policy,
    seeds,
    referenceActions,
    continuationActions,
    maxCheckpoints,
    tacticIds,
  });
  const sorted = sortTacticRows(rows, sort);
  const report: JsonReport = {
    suite: 'tactics',
    options: {
      policy,
      seedStart,
      seedCount,
      referenceActions,
      continuationActions,
      maxCheckpoints,
      tacticIds: tacticIds.map((id) => ({ id, name: getTacticDef(id).name })),
      sort,
    },
    rows: sorted,
  };
  const table = [
    `Tactics (policy=${policy}, seeds=${seedStart}..${seedStart + seedCount - 1}, reference=${referenceActions}, continuation=${continuationActions}, checkpoints=${maxCheckpoints})`,
    'Positive dWaves/dCore/dActs/DiceSaved mean forcing the pick beat skipping that reward.',
    'DiceSaved is control minus treatment losses; it can be negative when treatment reaches harder waves in the same action horizon.',
    'Hit% is sampled branches with >=1 trigger; Effects total sums game effect amounts across samples (units vary by effect kind).',
    '',
    formatTacticTable(sorted),
  ].join('\n');
  await emitReport(report, table, flags);
}

async function runEnemiesCli(flags: Flags): Promise<void> {
  ensureKnownFlags(flags, [
    'policy',
    'seeds',
    'seed-start',
    'json',
    'out',
    'actions',
    'enemy',
    'sort',
  ]);
  rejectBooleanJsonOut(flags);
  const policy = parsePolicy(flags);
  const seedCount = numberFlag(flags, 'seeds', 16, 1);
  const seedStart = numberFlag(flags, 'seed-start', 1, 0);
  const actions = numberFlag(flags, 'actions', 600, 1);
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);

  const requestedKinds = parseList(flags, 'enemy');
  for (const kind of requestedKinds) {
    if (!ALL_ENEMY_KINDS.includes(kind as EnemyKind)) {
      throw new Error(`Unknown enemy kind "${kind}".`);
    }
  }
  const enemyKinds =
    requestedKinds.length > 0
      ? ALL_ENEMY_KINDS.filter((kind) => requestedKinds.includes(kind))
      : ALL_ENEMY_KINDS;

  const sort = (stringFlag(flags, 'sort') ?? 'coreDamage') as EnemySortKey;
  if (!ENEMY_SORT_KEYS.includes(sort)) {
    throw new Error(`Unknown enemy sort key "${sort}".`);
  }

  const rows = runEnemyExperiment({ policy, seeds, actions, enemyKinds });
  const sorted = sortEnemyRows(rows, sort);
  const report: JsonReport = {
    suite: 'enemies',
    options: {
      policy,
      seedStart,
      seedCount,
      actions,
      enemyKinds,
      sort,
    },
    rows: sorted,
  };
  const table = [
    `Enemies (policy=${policy}, seeds=${seedStart}..${seedStart + seedCount - 1}, actions=${actions})`,
    'Standard createLabState wave: three copies of the tested kind on the large board. Lower Clear% and higher damage mean more pressure.',
    'Mix P/M/Mv/A/W = average per-trial place/merge/move/attack/wait actions. Safe/Exp = average safe/exposed player attacks.',
    '',
    formatEnemyTable(sorted),
  ].join('\n');
  await emitReport(report, table, flags);
}

async function runRunsCli(flags: Flags): Promise<void> {
  ensureKnownFlags(flags, [
    'policy',
    'seeds',
    'seed-start',
    'json',
    'out',
    'actions',
    'sort',
  ]);
  rejectBooleanJsonOut(flags);
  const policy = parsePolicy(flags);
  const seedCount = numberFlag(flags, 'seeds', 12, 1);
  const seedStart = numberFlag(flags, 'seed-start', 1, 0);
  const actions = numberFlag(flags, 'actions', DEFAULT_NATURAL_RUN_ACTIONS, 1);
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);
  const sort = (stringFlag(flags, 'sort') ?? 'catalysts') as NaturalRunSortKey;
  if (!NATURAL_RUN_SORT_KEYS.includes(sort)) {
    throw new Error(`Unknown natural-run sort key "${sort}".`);
  }

  const experiment = runNaturalRunExperiment({ policy, seeds, actions });
  const sortedRuns = sortNaturalRunRows(experiment.runs, sort);
  const sortedCatalysts = sortCatalystUsageRows(experiment.catalysts);
  const report: JsonReport = {
    suite: 'runs',
    options: {
      policy,
      seedStart,
      seedCount,
      actions,
      sort,
    },
    summary: experiment.summary,
    runs: sortedRuns,
    catalysts: sortedCatalysts,
  };
  const summary = experiment.summary;
  const table = [
    `Natural drafts (policy=${policy}, seeds=${seedStart}..${seedStart + seedCount - 1}, actions=${actions})`,
    `Reached 10+ catalysts: ${summary.reached10PlusRuns}/${summary.runs} runs (${Math.round(summary.reached10PlusRate * 100)}%), peak owned=${summary.maxCatalysts}, mean peak=${formatNumber(summary.meanMaxCatalysts)}, mean waves=${formatNumber(summary.meanWavesCleared)}, actions at 10+=${summary.totalActionsWith10PlusCatalysts}`,
    'Full natural drafting uses the normal reward picker; tacticTriggers include all catalyst/temp/command triggers from the run.',
    'Mix P/M/Mv/A/W = actions per run; Act10+ = actions spent while owning 10+ catalysts.',
    '',
    formatNaturalRunTable(sortedRuns),
    '',
    `Catalyst usage (${sortedCatalysts.length} catalyst types; Hit% = owned runs with >=1 trigger):`,
    formatCatalystUsageTable(sortedCatalysts),
  ].join('\n');
  await emitReport(report, table, flags);
}

async function runLateCli(flags: Flags): Promise<void> {
  ensureKnownFlags(flags, [
    'seeds',
    'seed-start',
    'json',
    'out',
    'actions',
    'reference-actions',
    'checkpoints',
    'build',
    'sort',
  ]);
  rejectBooleanJsonOut(flags);
  const seedCount = numberFlag(flags, 'seeds', 4, 1);
  const seedStart = numberFlag(flags, 'seed-start', 1, 0);
  const actions = numberFlag(flags, 'actions', DEFAULT_LATE_BUILD_ACTIONS, 1);
  const referenceActions = numberFlag(flags, 'reference-actions', 500, 1);
  const maxCheckpoints = numberFlag(flags, 'checkpoints', 5, 1);
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);
  const requestedBuilds = parseList(flags, 'build');
  for (const build of requestedBuilds) {
    if (!LATE_BUILD_NAMES.includes(build as LateBuildName)) {
      throw new Error(`Unknown late-build fixture "${build}".`);
    }
  }
  const builds =
    requestedBuilds.length > 0
      ? LATE_BUILD_NAMES.filter((build) => requestedBuilds.includes(build))
      : LATE_BUILD_NAMES;
  const sort = (stringFlag(flags, 'sort') ?? 'build') as LateBuildSortKey;
  if (!LATE_BUILD_SORT_KEYS.includes(sort)) {
    throw new Error(`Unknown late-build sort key "${sort}".`);
  }

  const rows = runLateBuildExperiment({
    seeds,
    actions,
    builds,
    referenceActions,
    maxCheckpoints,
  });
  const sorted = sortLateBuildRows(rows, sort);
  const report: JsonReport = {
    suite: 'late',
    options: {
      seedStart,
      seedCount,
      actions,
      referenceActions,
      maxCheckpoints,
      builds,
      sort,
    },
    rows: sorted,
  };
  const table = [
    `Late-build fixtures (seeds=${seedStart}..${seedStart + seedCount - 1}, actions=${actions}, reference=${referenceActions}, checkpoints=${maxCheckpoints})`,
    'Synthetic 10+ catalyst builds are applied to a no-draft reward snapshot; setup trigger events are excluded and later rewards are skipped to keep the build fixed.',
    'Each fixture runs with active and tactician policies. TargetTrig = mean total triggers from build catalysts per trial; Cov% = catalyst-trial pairs triggered >=1.',
    'Mix P/M/Mv/A/W = average actions per trial. Top triggers lists the four highest-trigger build catalysts.',
    '',
    formatLateBuildTable(sorted),
  ].join('\n');
  await emitReport(report, table, flags);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.suite === 'help') {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  if (parsed.suite === 'tactics') {
    await runTacticsCli(parsed.flags);
    return;
  }
  if (parsed.suite === 'enemies') {
    await runEnemiesCli(parsed.flags);
    return;
  }
  if (parsed.suite === 'runs') {
    await runRunsCli(parsed.flags);
    return;
  }
  await runLateCli(parsed.flags);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`playtest: ${message}\n`);
  process.exitCode = 1;
}

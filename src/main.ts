import '@fontsource-variable/fredoka/index.css';
import './styles.css';
import { Sfx, type SfxName } from './audio/sfx';
import { COMBAT_TUNING, ENEMY_STATS } from './game/balance';
import { findAttackTargetInDirection, previewPlayerAttack } from './game/combat';
import { findDieAt, findEnemyAt, isDeployCell, isSamePos } from './game/grid';
import { canMoveDie, findMoveTargetInDirection } from './game/movement';
import { findMergePair, findMergeTargetInDirection } from './game/merging';
import { UndoHistory } from './game/history';
import { createPuzzleState, getPuzzleById, getPuzzleCatalog } from './game/puzzles';
import { clearRun, loadRun, saveRun, type RunStorage } from './game/runStorage';
import {
  actionEndsTurn,
  canDebugPlaceDie,
  chooseTacticStages,
  createClassicState,
  createInitialState,
  createLabState,
  dispatchPlayerAction,
  resolveEnemyPhaseStages,
} from './game/rules';
import { getRackAvailability, hasFieldDiceCapacity, isValidPlacementCell } from './game/supply';
import { getTacticDef, type CommandId, type TacticId } from './game/tactics';
import type { EnemyKind, GameAction, GameEvent, GameState, Pos, ReducerResult } from './game/types';
import { ARENA_EXPAND_ANIM_MS, BoardRenderer, EXPAND_ZOOM_MS } from './view/boardRenderer';
import { getCatalystPreview } from './view/catalystPreview';
import {
  COMBAT_LUNGE_MS,
  combatPresentationDurationMs,
  getEnemyBattleEventTimings,
  getEnemyDamageTimings,
  getTacticTriggerTimings,
} from './view/combatPresentation';
import { DebugPanel } from './view/debugPanel';
import { Hud } from './view/hud';
import { BoardInput } from './view/input';
import { RackUi } from './view/rackUi';
import type { BlockedPlacementReason } from './view/placementFeedback';
import { Tooltip, buildCoreTooltip, buildDieTooltip, buildEnemyTooltip } from './view/tooltip';
import {
  getCoreLinkLeadMs,
  TRIGGER_FX_MS,
  TRIGGER_REDUCED_FX_MS,
} from './view/triggerPresentation';

function getEl<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

function randomSeed(): number {
  return (Math.floor(Math.random() * 0xffffffff) ^ (Date.now() & 0xffffffff)) >>> 0;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function baseAnimationLockMs(events: GameEvent[]): number {
  if (events.length === 0) {
    return 140;
  }
  if (events.some((event) => event.type === 'arenaExpanded')) {
    return ARENA_EXPAND_ANIM_MS;
  }
  if (events.some((event) => event.type === 'victory' || event.type === 'defeat')) {
    return 560;
  }
  if (
    events.some(
      (event) =>
        event.type === 'coreDamaged' ||
        event.type === 'battle' ||
        event.type === 'pierce' ||
        event.type === 'areaAttack' ||
        event.type === 'mergeBlast' ||
        event.type === 'enemyShot' ||
        event.type === 'enemyFlame' ||
        event.type === 'enemyMultiAttack' ||
        event.type === 'bombExploded',
    )
  ) {
    return 480;
  }
  if (
    events.some(
      (event) =>
        event.type === 'projectileHit' ||
        event.type === 'hazardTriggered' ||
        event.type === 'projectileLaunched' ||
        event.type === 'dieShot',
    )
  ) {
    return 380;
  }
  if (events.some((event) => event.type === 'enemySpawned')) {
    return 420;
  }
  if (events.some((event) => event.type === 'enemyMoved' || event.type === 'projectileMoved')) {
    return 300;
  }
  if (
    events.some(
      (event) =>
        event.type === 'diceMerged' ||
        event.type === 'diceDestroyed' ||
        event.type === 'diePlaced' ||
        event.type === 'hazardCreated' ||
        event.type === 'carePackageDropped' ||
        event.type === 'carePackageCollected',
    )
  ) {
    return 240;
  }
  if (events.some((event) => event.type === 'dieMoved')) {
    return 220;
  }
  if (
    events.every(
      (event) => event.type === 'rackSlotFilled' || event.type === 'rackSlotCleared',
    )
  ) {
    return 0;
  }
  return 160;
}

function combatLockMs(events: GameEvent[]): number {
  if (prefersReducedMotion()) {
    return 0;
  }
  const combatMs = combatPresentationDurationMs(events);
  if (combatMs <= 0) {
    return 0;
  }
  const deferred = events.some((event) => event.type === 'arenaExpanded')
    ? ARENA_EXPAND_ANIM_MS
    : events.some((event) => event.type === 'victory' || event.type === 'defeat')
      ? 560
      : events.some((event) => event.type === 'waveSpawned')
        ? 320
        : 0;
  return combatMs + deferred;
}

function animationLockMs(events: GameEvent[]): number {
  return Math.max(baseAnimationLockMs(events), combatLockMs(events));
}

/** Pause after the player action finishes animating so the enemy response reads as a separate beat. */
const PLAYER_SETTLE_MS = 180;
/** Breathing room between staged wave-transition beats. */
const TRANSITION_BEAT_GAP_MS = 180;

function triggerFxDurationMs(events: readonly GameEvent[]): number {
  const reducedMotion = prefersReducedMotion();
  const fxDuration = reducedMotion ? TRIGGER_REDUCED_FX_MS : TRIGGER_FX_MS;
  let end = 0;
  for (const timing of getTacticTriggerTimings(events)) {
    const event = events[timing.eventIndex];
    const leadMs =
      !reducedMotion && event?.type === 'tacticTriggered' ? getCoreLinkLeadMs(event) : 0;
    end = Math.max(end, (reducedMotion ? 0 : timing.startMs) + leadMs + fxDuration);
  }
  return end;
}

function stagedBeatHoldMs(events: readonly GameEvent[]): number {
  return Math.max(animationLockMs([...events]), triggerFxDurationMs(events));
}

function playStagedResults(
  stages: readonly ReducerResult[],
  token: number,
  onComplete: () => void,
): void {
  let index = 0;
  const playStage = (): void => {
    if (token !== busyToken) {
      return;
    }
    const stage = stages[index];
    if (!stage) {
      onComplete();
      return;
    }
    const prev = state;
    state = stage.state;
    const now = performance.now();
    renderer.sync(prev, state, stage.events, now);
    handleEvents(stage.events);
    updateUi(true);
    index += 1;
    const hasNext = index < stages.length;
    const delay = stagedBeatHoldMs(stage.events) + (hasNext ? TRANSITION_BEAT_GAP_MS : 0);
    if (hasNext) {
      if (delay <= 0) {
        playStage();
      } else {
        scheduleAfter(delay, playStage);
      }
      return;
    }
    if (delay <= 0) {
      if (token === busyToken) {
        onComplete();
      }
      return;
    }
    scheduleAfter(delay, () => {
      if (token === busyToken) {
        onComplete();
      }
    });
  };
  playStage();
}

const canvas = getEl<HTMLCanvasElement>('board');
const renderer = new BoardRenderer(canvas);
const sfx = new Sfx();
const tooltip = new Tooltip();
const pendingScheduledActions = new Set<ReturnType<typeof setTimeout>>();

function scheduleAfter(delayMs: number, action: () => void): void {
  if (delayMs <= 0) {
    action();
    return;
  }
  const timer = setTimeout(() => {
    pendingScheduledActions.delete(timer);
    action();
  }, delayMs);
  pendingScheduledActions.add(timer);
}

function scheduleSfx(delayMs: number, name: SfxName): void {
  scheduleAfter(delayMs, () => sfx.play(name));
}

function clearScheduledActions(): void {
  for (const timer of pendingScheduledActions) {
    clearTimeout(timer);
  }
  pendingScheduledActions.clear();
}

function labKindFromQuery(): EnemyKind | null {
  if (!import.meta.env.DEV) {
    return null;
  }
  const raw = new URLSearchParams(window.location.search).get('lab');
  if (!raw || !(raw in ENEMY_STATS)) {
    return null;
  }
  return raw as EnemyKind;
}

const labKind = labKindFromQuery();
type RunMode = 'endless' | 'classic' | 'puzzle';
let activeMode: RunMode = 'endless';
let activePuzzleId: string | null = null;
const CANT_LOSE_STORAGE_KEY = 'diceslide.cantLose';

function getRunStorage(): RunStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const runStorage = getRunStorage();
const loadedRun = loadRun(runStorage);
const restoredFromStorage = loadedRun !== null;

function applyModeFromState(next: GameState): void {
  activeMode =
    next.mode === 'classic' ? 'classic' : next.mode === 'puzzle' ? 'puzzle' : 'endless';
  activePuzzleId = next.puzzleId;
}

function readCantLosePreference(): boolean {
  try {
    const stored = window.localStorage.getItem(CANT_LOSE_STORAGE_KEY);
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
}

function saveCantLosePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(CANT_LOSE_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Storage can be unavailable in private or embedded contexts.
  }
}

function createRunState(seed?: number): GameState {
  if (activeMode === 'puzzle') {
    const puzzle = getPuzzleById(activePuzzleId) ?? getPuzzleCatalog()[0];
    if (puzzle) {
      const next = createPuzzleState(puzzle);
      next.cantLose = readCantLosePreference();
      return next;
    }
  }
  const resolvedSeed = seed ?? randomSeed();
  const next =
    activeMode === 'classic'
      ? createClassicState(resolvedSeed)
      : labKind
        ? createLabState(labKind, resolvedSeed)
        : createInitialState(resolvedSeed);
  next.cantLose = readCantLosePreference();
  return next;
}

function startBannerLabel(): string {
  if (activeMode === 'puzzle') {
    return state.puzzleTitle ?? 'Puzzle';
  }
  if (activeMode === 'classic') {
    return 'Surge 1';
  }
  return labKind ? `Lab: ${ENEMY_STATS[labKind].name}` : 'Wave 1';
}

let state: GameState = loadedRun ?? createRunState();
if (loadedRun) {
  applyModeFromState(loadedRun);
}
function persistRun(): void {
  saveRun(runStorage, state);
}
function replaceSavedRun(): void {
  clearRun(runStorage);
  persistRun();
}
let busy = false;
let busyTimer: ReturnType<typeof setTimeout> | null = null;
let busyToken = 0;
let input: BoardInput | null = null;
let debugPanel: DebugPanel | null = null;
let debugArmed: EnemyKind | null = null;
let debugDieLevel: number | null = null;
let rackUi: RackUi | null = null;
let selectedRackSlot: number | null = null;
const undoHistory = new UndoHistory();

const hud = new Hud({
  onWait: () => handleWait(),
  onUndo: () => handleUndo(),
  onCatalystPreview: (id) => {
    renderer.setCatalystPreview(id ? getCatalystPreview(state, id) : null);
  },
});

function updateUi(uiBusy: boolean): void {
  hud.update(state, uiBusy, undoHistory.canUndo);
  rackUi?.update(state, uiBusy);
}

function clearRackSelection(): void {
  selectedRackSlot = null;
  rackUi?.setSelected(null);
  renderer.setPlacementDrag(null);
  renderer.setDeployPreview(false);
}

function showBlockedPlacement(reason: BlockedPlacementReason): void {
  hud.showBlockedPlacement(state, reason);
}

function showBlockedPlacementFromState(): void {
  const reason = getRackAvailability(state).reason;
  if (reason === 'noDice') {
    showBlockedPlacement('rackFilling');
  } else if (reason === 'fieldFull' || reason === 'zoneFull') {
    showBlockedPlacement(reason);
  }
}

function clearDebugDieSelection(): void {
  debugDieLevel = null;
  debugPanel?.setSelectedDieLevel(null);
  renderer.setDebugPlacementPreview(null);
  renderer.setPlacementDrag(null);
}

function updateRackDragVisual(slot: number, clientX: number, clientY: number): void {
  const value = state.rack[slot]?.die;
  if (value === null || value === undefined) {
    renderer.setPlacementDrag(null);
    return;
  }
  const pos = renderer.posFromClient(clientX, clientY, state);
  const valid = pos !== null && isValidPlacementCell(state, pos);
  renderer.setPlacementDrag({ value, clientX, clientY, hoveredCell: pos, valid });
}

function updateDebugDieDragVisual(level: number, clientX: number, clientY: number): void {
  const pos = renderer.posFromClient(clientX, clientY, state);
  const valid = pos !== null && canDebugPlaceDie(state, pos);
  renderer.setPlacementDrag({ value: level, clientX, clientY, hoveredCell: pos, valid });
}

function syncDebugUi(enabled: boolean): void {
  const button = document.getElementById('debug-btn');
  if (button) {
    button.classList.toggle('is-active', enabled);
    button.setAttribute('aria-pressed', String(enabled));
  }
  debugPanel?.setEnabled(enabled);
  debugPanel?.setCantLose(state.cantLose);
  debugPanel?.setCounterattack(COMBAT_TUNING.counterattack);
  if (!enabled) {
    debugArmed = null;
    debugDieLevel = null;
    debugPanel?.setSelected(null);
    debugPanel?.setSelectedDieLevel(null);
    renderer.setDebugPlacementPreview(null);
    renderer.setPlacementDrag(null);
  }
}

function handleWait(): void {
  if (busy) {
    return;
  }
  sfx.unlock();
  dispatchAction({ type: 'wait' });
}

function cancelPendingTurn(): void {
  busyToken += 1;
  if (busyTimer !== null) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  clearScheduledActions();
  busy = false;
}

function handleUndo(): void {
  const previous = undoHistory.undo();
  if (!previous) {
    return;
  }
  cancelPendingTurn();
  input?.clearSelection();
  clearRackSelection();
  tooltip.hide();
  hud.hideModal();
  state = previous;
  renderer.reset();
  debugArmed = null;
  debugDieLevel = null;
  debugPanel?.setSelected(null);
  debugPanel?.setSelectedDieLevel(null);
  renderer.setDebugPlacementPreview(null);
  renderer.setPlacementDrag(null);
  syncDebugUi(state.debugMode);
  sfx.unlock();
  sfx.play('ui');
  updateUi(false);
  persistRun();
}

function startNewRun(seed?: number): void {
  cancelPendingTurn();
  undoHistory.clear();
  state = createRunState(seed);
  renderer.reset();
  input?.clearSelection();
  clearRackSelection();
  tooltip.hide();
  syncDebugUi(false);
  hud.hideModal();
  updateUi(false);
  replaceSavedRun();
  hud.showBanner(startBannerLabel(), 'wave');
}

function startMode(mode: RunMode, puzzleId?: string): void {
  if (mode === 'puzzle') {
    const puzzles = getPuzzleCatalog();
    const chosen = puzzleId ?? puzzles[0]?.id ?? null;
    if (!chosen) {
      return;
    }
    activeMode = 'puzzle';
    activePuzzleId = chosen;
  } else {
    activeMode = mode;
    activePuzzleId = null;
  }
  startNewRun();
}

function openHelp(): void {
  tooltip.hide();
  sfx.unlock();
  sfx.play('ui');
  hud.showHelp();
}

function toggleSound(): void {
  sfx.unlock();
  const muted = sfx.toggleMuted();
  hud.setSoundMuted(muted);
  if (!muted) {
    sfx.play('ui');
  }
}

function openModeMenu(): void {
  tooltip.hide();
  sfx.unlock();
  sfx.play('ui');
  hud.showModeMenu({
    currentMode: activeMode,
    onEndless: () => startMode('endless'),
    onClassic: () => startMode('classic'),
    onHelp: openHelp,
    onToggleSound: toggleSound,
  });
}

function handleEvents(events: GameEvent[]): void {
  const expanded = events.some((event) => event.type === 'arenaExpanded');
  const waveSpawned = events.find(
    (event): event is Extract<GameEvent, { type: 'waveSpawned' }> => event.type === 'waveSpawned',
  );
  const victory = events.some((event) => event.type === 'victory');
  const defeat = events.some((event) => event.type === 'defeat');

  const reducedMotion = prefersReducedMotion();
  const combatMs = reducedMotion ? 0 : combatPresentationDurationMs(events);
  const battleTimings = reducedMotion ? [] : getEnemyBattleEventTimings(events);
  const battleTimingByIndex = new Map(
    battleTimings.map((timing) => [timing.eventIndex, timing]),
  );
  const damageTimingByIndex = new Map(
    getEnemyDamageTimings(events).map((timing) => [timing.eventIndex, timing]),
  );
  const triggerTimings = getTacticTriggerTimings(events);
  hud.pulseTriggers(events, reducedMotion ? [] : triggerTimings, reducedMotion);
  if (reducedMotion) {
    if (triggerTimings.length > 0) {
      sfx.play('trigger');
    }
  } else {
    for (const timing of triggerTimings) {
      scheduleSfx(timing.startMs, 'trigger');
    }
  }

  let playedHazard = false;
  let playedBlock = false;
  let playedHazardHit = false;
  let spawnCount = 0;
  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event) {
      continue;
    }
    switch (event.type) {
      case 'rackSlotFilled':
      case 'rackSlotCleared':
        sfx.play('ui');
        break;
      case 'diePlaced':
        sfx.play('place');
        hud.hideOnboardingTip();
        break;
      case 'diceMerged':
        sfx.play('merge');
        break;
      case 'mergeBlast': {
        sfx.play('hit');
        const dead = new Set<number>();
        let hurtPlayed = false;
        for (const hit of event.hits) {
          if (hit.enemyHpBefore > hit.enemyHpAfter && !hurtPlayed) {
            sfx.play('enemyHurt');
            hurtPlayed = true;
          }
          if (hit.enemyRemoved && !dead.has(hit.enemyId)) {
            dead.add(hit.enemyId);
            sfx.play('enemyDeath');
          }
        }
        break;
      }
      case 'diceDestroyed':
        sfx.play('explode');
        break;
      case 'dieMoved':
        sfx.play('move');
        break;
      case 'battle': {
        const timing = battleTimingByIndex.get(eventIndex);
        const enemyHurt = event.enemyHpBefore > event.enemyHpAfter;
        const enemyDied = event.enemyHpAfter <= 0;
        if (reducedMotion || !timing) {
          sfx.play('hit');
          if (enemyHurt) {
            sfx.play('enemyHurt');
          }
          if (enemyDied) {
            sfx.play('enemyDeath');
          }
          break;
        }
        scheduleSfx(timing.impactMs, 'hit');
        if (enemyHurt) {
          scheduleSfx(timing.impactMs, 'enemyHurt');
        }
        if (timing.enemyDeathMs !== null) {
          scheduleSfx(timing.enemyDeathMs, 'enemyDeath');
        }
        break;
      }
      case 'pierce':
      case 'areaAttack': {
        sfx.play('hit');
        const dead = new Set<number>();
        let hurtPlayed = false;
        for (const target of event.targets) {
          if (target.enemyHpBefore > target.enemyHpAfter && !hurtPlayed) {
            sfx.play('enemyHurt');
            hurtPlayed = true;
          }
          if (target.enemyRemoved && !dead.has(target.enemyId)) {
            dead.add(target.enemyId);
            sfx.play('enemyDeath');
          }
        }
        break;
      }
      case 'enemyMultiAttack': {
        sfx.play('hit');
        const impactAt = reducedMotion ? 0 : COMBAT_LUNGE_MS;
        if (event.enemyHpBefore > event.enemyHpAfter) {
          scheduleSfx(impactAt, 'enemyHurt');
        }
        if (event.enemyRemoved) {
          scheduleSfx(impactAt, 'enemyDeath');
        }
        break;
      }
      case 'enemyDamaged': {
        const timing = damageTimingByIndex.get(eventIndex);
        const hurtTimes: number[] = [];
        const deathTimes: number[] = [];
        const deathIds = new Set<number>();
        for (const hit of event.hits) {
          if (hit.enemyHpBefore <= hit.enemyHpAfter) {
            continue;
          }
          const hitTiming = timing?.hits.find((candidate) => candidate.enemyId === hit.enemyId);
          const at = reducedMotion ? 0 : (hitTiming?.impactMs ?? 0);
          hurtTimes.push(at);
          if (hit.enemyRemoved && !deathIds.has(hit.enemyId)) {
            deathIds.add(hit.enemyId);
            deathTimes.push(at);
          }
        }
        hurtTimes.sort((a, b) => a - b);
        let lastHurt = Number.NEGATIVE_INFINITY;
        for (const at of hurtTimes) {
          if (at - lastHurt >= 45) {
            scheduleSfx(at, 'enemyHurt');
            lastHurt = at;
          }
        }
        for (const at of deathTimes) {
          scheduleSfx(at, 'enemyDeath');
        }
        break;
      }
      case 'enemySpawned':
        spawnCount += 1;
        break;
      case 'enemyShot':
        sfx.play('shoot');
        break;
      case 'enemyFlame':
        sfx.play('flame');
        break;
      case 'bombExploded':
        sfx.play('explode');
        break;
      case 'projectileLaunched':
        sfx.play('launch');
        break;
      case 'dieShot':
        sfx.play('launch');
        break;
      case 'projectileHit':
        if (!playedBlock) {
          sfx.play('block');
          playedBlock = true;
        }
        break;
      case 'hazardCreated':
        if (!playedHazard) {
          sfx.play('hazard');
          playedHazard = true;
        }
        break;
      case 'hazardTriggered':
        if (!playedHazardHit) {
          sfx.play('hurt');
          playedHazardHit = true;
        }
        break;
      case 'coreDamaged':
        sfx.play('hurt');
        break;
      case 'carePackageDropped':
      case 'carePackageCollected':
        sfx.play('ui');
        break;
      case 'carePackageOpened':
        sfx.play('trigger');
        break;
      default:
        break;
    }
  }

  if (waveSpawned) {
    const label = waveSpawned.label ?? `Wave ${waveSpawned.waveIndex + 1}`;
    const boss = waveSpawned.isBoss === true;
    scheduleAfter(combatMs, () => {
      if (expanded) {
        sfx.play('expand');
        hud.showBanner(`Board grows! ${label}`, 'expand');
      } else {
        sfx.play('wave');
        hud.showBanner(label, boss ? 'danger' : 'wave');
      }
    });
  } else if (expanded) {
    scheduleAfter(combatMs, () => {
      sfx.play('expand');
      hud.showBanner('The board grows!', 'expand');
    });
  }

  if (spawnCount > 0) {
    const spawnDelay = reducedMotion ? 0 : combatMs + (expanded ? EXPAND_ZOOM_MS : 0);
    const pops = Math.min(3, spawnCount);
    for (let index = 0; index < pops; index += 1) {
      scheduleSfx(spawnDelay + index * 45, 'spawn');
    }
  }

  if (victory) {
    scheduleSfx(combatMs, 'win');
  } else if (defeat) {
    scheduleSfx(combatMs, 'lose');
  }
}

function showEndScreen(): void {
  hud.showEnd(
    state,
    () => startNewRun(),
    () => openModeMenu(),
    undoHistory.canUndo ? () => handleUndo() : undefined,
  );
}

function showStableStateUi(): boolean {
  if (state.pendingCarePackage !== null) {
    showCarePackageChoice(busyToken);
    return true;
  }
  if (state.phase === 'reward') {
    showTacticChoice();
    return true;
  }
  if (state.phase !== 'playing') {
    showEndScreen();
    return true;
  }
  return false;
}

function finishBusy(token: number): void {
  if (token !== busyToken) {
    return;
  }
  busy = false;
  busyTimer = null;
  updateUi(false);
  persistRun();
  showStableStateUi();
}

function showTacticChoice(): void {
  if (state.phase !== 'reward' || !state.pendingTacticOffers) {
    return;
  }
  hud.showTacticChoice(
    state.waveIndex + 1,
    state.pendingTacticOffers,
    state,
    (tacticId) => handleChooseTactic(tacticId),
    undoHistory.canUndo ? () => handleUndo() : undefined,
  );
}

function handleChooseTactic(tacticId: TacticId): void {
  if (busy || state.phase !== 'reward') {
    return;
  }
  const stages = chooseTacticStages(state, tacticId);
  if (stages.length === 0) {
    return;
  }
  hud.hideModal();
  sfx.unlock();
  sfx.play('ui');
  busyToken += 1;
  const token = busyToken;
  if (busyTimer !== null) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  busy = true;
  updateUi(true);
  playStagedResults(stages, token, () => finishBusy(token));
}

function applyResult(prev: GameState, result: ReducerResult, skipLock = false): void {
  input?.clearSelection();
  clearRackSelection();
  tooltip.hide();
  state = result.state;
  const now = performance.now();
  renderer.sync(prev, state, result.events, now);
  handleEvents(result.events);
  updateUi(busy);

  const lockMs = skipLock ? 0 : animationLockMs(result.events);
  if (lockMs > 0) {
    busyToken += 1;
    const token = busyToken;
    busy = true;
    updateUi(true);
    if (busyTimer !== null) {
      clearTimeout(busyTimer);
    }
    busyTimer = setTimeout(() => finishBusy(token), lockMs);
  } else {
    persistRun();
  }
}

function runEnemyStage(token: number): void {
  if (token !== busyToken) {
    return;
  }
  const stages = resolveEnemyPhaseStages(state);
  if (stages.length === 0) {
    finishBusy(token);
    return;
  }
  if (stages.length === 1) {
    const enemyResult = stages[0]!;
    const prevStage = state;
    state = enemyResult.state;
    renderer.sync(prevStage, state, enemyResult.events, performance.now());
    handleEvents(enemyResult.events);
    updateUi(true);
    const enemyLockMs = animationLockMs(enemyResult.events);
    if (enemyLockMs <= 0) {
      finishBusy(token);
    } else {
      busyTimer = setTimeout(() => finishBusy(token), enemyLockMs);
    }
    return;
  }
  busyTimer = null;
  playStagedResults(stages, token, () => finishBusy(token));
}

function showCarePackageChoice(token: number): void {
  const pending = state.pendingCarePackage;
  if (!pending) {
    runEnemyStage(token);
    return;
  }
  busy = true;
  updateUi(true);
  persistRun();
  hud.showCarePackageChoice(
    pending.offers,
    state,
    (commandId) => handleCarePackageCommand(commandId, token),
    undoHistory.canUndo ? () => handleUndo() : undefined,
  );
}

function handleCarePackageCommand(commandId: CommandId, token: number): void {
  if (token !== busyToken || state.pendingCarePackage === null) {
    return;
  }
  const prev = state;
  const result = dispatchPlayerAction(state, { type: 'chooseCarePackageCommand', commandId });
  if (!result.changed) {
    return;
  }
  hud.hideModal();
  sfx.unlock();
  sfx.play('ui');
  state = result.state;
  renderer.sync(prev, state, result.events, performance.now());
  handleEvents(result.events);
  updateUi(true);
  const commandLockMs = Math.max(120, animationLockMs(result.events));
  if (busyTimer !== null) {
    clearTimeout(busyTimer);
  }
  busyTimer = setTimeout(() => runEnemyStage(token), commandLockMs);
}

/**
 * Plays a turn in two hard stages: the player's action finishes and settles,
 * then the enemy phase resolves and animates from the post-player state.
 */
function applyTurn(prev: GameState, playerResult: ReducerResult): void {
  input?.clearSelection();
  clearRackSelection();
  tooltip.hide();

  busyToken += 1;
  const token = busyToken;
  busy = true;
  if (busyTimer !== null) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }

  state = playerResult.state;
  renderer.sync(prev, state, playerResult.events, performance.now());
  handleEvents(playerResult.events);
  updateUi(true);

  const settleMs = animationLockMs(playerResult.events) + PLAYER_SETTLE_MS;
  busyTimer = setTimeout(() => {
    if (token !== busyToken) {
      return;
    }
    busyTimer = null;
    if (state.pendingCarePackage !== null) {
      showCarePackageChoice(token);
      return;
    }
    runEnemyStage(token);
  }, settleMs);
}

function isDebugAction(action: GameAction): boolean {
  return (
    action.type === 'debugSetEnabled' ||
    action.type === 'debugSetCantLose' ||
    action.type === 'debugPlaceEnemy' ||
    action.type === 'debugClearEnemies' ||
    action.type === 'debugApplyTactic' ||
    action.type === 'debugPlaceDie'
  );
}

function dispatchAction(action: GameAction): void {
  if (busy || state.phase !== 'playing') {
    return;
  }
  const prev = state;
  const result = dispatchPlayerAction(state, action);
  if (!result.changed) {
    return;
  }
  const endsTurn = actionEndsTurn(action);
  if (endsTurn) {
    undoHistory.push(prev);
  }
  if (!endsTurn) {
    const hasTriggerFx = result.events.some((event) => event.type === 'tacticTriggered');
    applyResult(prev, result, isDebugAction(action) && !hasTriggerFx);
    return;
  }
  applyTurn(prev, result);
}

function handleSwipe(from: Pos, to: Pos): void {
  clearRackSelection();
  if (busy || state.phase !== 'playing') {
    return;
  }
  const direction: Pos = { c: Math.sign(to.c - from.c), r: Math.sign(to.r - from.r) };
  const mergeTarget = findMergeTargetInDirection(state, from, direction);
  if (mergeTarget) {
    dispatchAction({ type: 'swipeMerge', from, to: mergeTarget });
    return;
  }
  const moveTarget = findMoveTargetInDirection(state, from, direction);
  if (moveTarget) {
    dispatchAction({ type: 'moveDie', from, to: moveTarget });
    return;
  }
  const attackTarget = findAttackTargetInDirection(state, from, direction);
  if (attackTarget) {
    dispatchAction({ type: 'attackEnemy', from, to: attackTarget });
  }
}

function handleTarget(from: Pos, to: Pos): void {
  clearRackSelection();
  if (busy || state.phase !== 'playing') {
    return;
  }
  if (findMergePair(state, from, to)) {
    dispatchAction({ type: 'swipeMerge', from, to });
    return;
  }
  if (previewPlayerAttack(state, from, to)) {
    dispatchAction({ type: 'attackEnemy', from, to });
    return;
  }
  if (canMoveDie(state, from, to)) {
    dispatchAction({ type: 'moveDie', from, to });
  }
}

function toggleRackSelection(slot: number): void {
  if (busy || state.phase !== 'playing' || !hasFieldDiceCapacity(state)) {
    return;
  }
  const next = selectedRackSlot === slot ? null : slot;
  selectedRackSlot = next;
  rackUi?.setSelected(next);
  renderer.setDeployPreview(next !== null);
  if (next !== null) {
    sfx.unlock();
    sfx.play('ui');
    input?.clearSelection();
    tooltip.hide();
    if (debugArmed) {
      debugArmed = null;
      debugPanel?.setSelected(null);
    }
    if (debugDieLevel !== null) {
      clearDebugDieSelection();
    }
  }
}

function handleEmptyCellTap(pos: Pos): void {
  if (busy || state.phase !== 'playing') {
    return;
  }
  sfx.unlock();
  if (state.debugMode && debugDieLevel !== null) {
    dispatchAction({ type: 'debugPlaceDie', level: debugDieLevel, pos });
    return;
  }
  if (state.debugMode && debugArmed) {
    dispatchAction({ type: 'debugPlaceEnemy', kind: debugArmed, pos });
    return;
  }
  if (selectedRackSlot !== null) {
    if (!getRackAvailability(state).ok) {
      showBlockedPlacementFromState();
      return;
    }
    dispatchAction({ type: 'placeRackDie', slot: selectedRackSlot, pos });
    return;
  }
  if (
    getRackAvailability(state).reason === 'noDice' &&
    isDeployCell(state.grid, state.core.pos, pos)
  ) {
    showBlockedPlacement('rackFilling');
  }
}

debugPanel = new DebugPanel({
  isBusy: () => busy || state.phase !== 'playing',
  onSelect: (kind) => {
    debugArmed = kind;
    clearDebugDieSelection();
    if (kind) {
      clearRackSelection();
      input?.clearSelection();
      tooltip.hide();
    }
  },
  onClear: () => {
    dispatchAction({ type: 'debugClearEnemies' });
  },
  onToggleCantLose: (enabled) => {
    dispatchAction({ type: 'debugSetCantLose', enabled });
    const actual = state.cantLose;
    debugPanel?.setCantLose(actual);
    if (actual === enabled) {
      saveCantLosePreference(actual);
    }
  },
  onToggleCounterattack: (enabled) => {
    COMBAT_TUNING.counterattack = enabled;
    debugPanel?.setCounterattack(COMBAT_TUNING.counterattack);
    updateUi(false);
    hud.showBanner(enabled ? 'Counterattacks: on' : 'Counterattacks: off', 'expand');
  },
  onChooseUpgrade: () => {
    if (busy || state.phase !== 'playing' || !state.debugMode) {
      return;
    }
    sfx.unlock();
    sfx.play('ui');
    hud.showDebugUpgradeCatalog(state.catalysts, state.tempCatalysts, (tacticId) => {
      if (busy || state.phase !== 'playing' || !state.debugMode) {
        return;
      }
      const def = getTacticDef(tacticId);
      dispatchAction({ type: 'debugApplyTactic', tacticId });
      const action =
        def.category === 'catalyst'
          ? 'granted'
          : def.category === 'tempCatalyst'
            ? 'activated'
            : 'applied';
      hud.showBanner(`Debug: ${action} ${def.name}`, 'expand');
    });
  },
  onSelectDieLevel: (level) => {
    debugDieLevel = level;
    if (level !== null) {
      debugArmed = null;
      debugPanel?.setSelected(null);
      clearRackSelection();
      input?.clearSelection();
      tooltip.hide();
      sfx.unlock();
      sfx.play('ui');
    }
    renderer.setDebugPlacementPreview(level);
  },
  onDieDragStart: (level) => {
    if (busy || state.phase !== 'playing' || !state.debugMode) {
      return;
    }
    debugArmed = null;
    debugPanel?.setSelected(null);
    clearRackSelection();
    input?.clearSelection();
    tooltip.hide();
    sfx.unlock();
    renderer.setDebugPlacementPreview(level);
  },
  onDieDragMove: (level, clientX, clientY) => {
    updateDebugDieDragVisual(level, clientX, clientY);
  },
  onDieDrop: (level, clientX, clientY) => {
    const pos = renderer.posFromClient(clientX, clientY, state);
    renderer.setPlacementDrag(null);
    if (
      !busy &&
      state.phase === 'playing' &&
      state.debugMode &&
      pos &&
      canDebugPlaceDie(state, pos)
    ) {
      dispatchAction({ type: 'debugPlaceDie', level, pos });
    }
    renderer.setDebugPlacementPreview(debugDieLevel);
  },
  onDieDragCancel: () => {
    renderer.setPlacementDrag(null);
    renderer.setDebugPlacementPreview(debugDieLevel);
  },
});

rackUi = new RackUi({
  getState: () => state,
  isBusy: () => busy || state.phase !== 'playing',
  onSelect: (slot) => toggleRackSelection(slot),
  onBlockedPlacement: (reason) => showBlockedPlacement(reason),
  onDragStart: () => {
    clearRackSelection();
    input?.clearSelection();
    tooltip.hide();
    sfx.unlock();
    renderer.setDeployPreview(true);
  },
  onDragMove: (slot, clientX, clientY) => {
    updateRackDragVisual(slot, clientX, clientY);
  },
  onDrop: (slot, clientX, clientY) => {
    const pos = renderer.posFromClient(clientX, clientY, state);
    renderer.setPlacementDrag(null);
    const activePlay = !busy && state.phase === 'playing';
    const readyDie = state.rack[slot]?.die != null;
    const availability = activePlay ? getRackAvailability(state) : null;
    if (
      activePlay &&
      readyDie &&
      availability?.ok &&
      pos &&
      isValidPlacementCell(state, pos)
    ) {
      dispatchAction({ type: 'placeRackDie', slot, pos });
    } else if (activePlay && readyDie && availability && !availability.ok) {
      showBlockedPlacementFromState();
    }
    renderer.setDeployPreview(selectedRackSlot !== null);
  },
  onDragCancel: () => {
    renderer.setPlacementDrag(null);
    renderer.setDeployPreview(selectedRackSlot !== null);
  },
});

input = new BoardInput(canvas, renderer, {
  getState: () => state,
  isBusy: () => busy || state.phase !== 'playing',
  onSwipe: (from, to) => handleSwipe(from, to),
  onCellTap: (pos) => handleEmptyCellTap(pos),
  onTarget: (from, to) => handleTarget(from, to),
  onInspectEnemy: (pos) => {
    clearRackSelection();
    const enemy = findEnemyAt(state.enemies, pos);
    if (!enemy) {
      return;
    }
    tooltip.show(
      buildEnemyTooltip(enemy),
      renderer.clientCenterForCell(pos, state),
      renderer.getSlotSize(state),
    );
  },
  onInspectDie: (pos) => {
    clearRackSelection();
    const die = findDieAt(state.dice, pos);
    if (!die) {
      return;
    }
    tooltip.show(
      buildDieTooltip(state, die),
      renderer.clientCenterForCell(pos, state),
      renderer.getSlotSize(state),
    );
  },
  onInspectCore: (pos) => {
    clearRackSelection();
    if (!isSamePos(pos, state.core.pos)) {
      return;
    }
    tooltip.show(
      buildCoreTooltip(state.core),
      renderer.clientCenterForCell(pos, state),
      renderer.getSlotSize(state),
    );
  },
});

document.addEventListener('pointerdown', () => sfx.unlock(), { passive: true });

window.addEventListener('keydown', (event) => {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.shiftKey ||
    event.altKey ||
    event.repeat ||
    event.key.toLowerCase() !== 'z'
  ) {
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement)
  ) {
    return;
  }
  event.preventDefault();
  handleUndo();
});

getEl<HTMLButtonElement>('debug-btn').addEventListener('click', () => {
  sfx.unlock();
  if (busy || state.phase !== 'playing') {
    return;
  }
  const next = !state.debugMode;
  dispatchAction({ type: 'debugSetEnabled', enabled: next });
  if (state.debugMode === next) {
    sfx.play('ui');
    tooltip.hide();
    input?.clearSelection();
    syncDebugUi(next);
    hud.showBanner(next ? 'Debug mode: on' : 'Debug mode: off', 'expand');
  }
});

getEl<HTMLButtonElement>('mode-btn').addEventListener('click', () => {
  openModeMenu();
});

getEl<HTMLButtonElement>('restart-btn').addEventListener('click', () => {
  tooltip.hide();
  sfx.unlock();
  sfx.play('ui');
  if (state.puzzleId !== null) {
    startNewRun();
    return;
  }
  hud.showRestartConfirm(() => startNewRun());
});

renderer.reset();
syncDebugUi(state.debugMode);
hud.setSoundMuted(sfx.isMuted());
updateUi(false);
if (restoredFromStorage) {
  if (!showStableStateUi()) {
    hud.showBanner('Run restored', 'wave');
  }
} else {
  hud.showOnboardingTip();
  hud.showBanner(startBannerLabel(), 'wave');
  persistRun();
}

function frame(now: number): void {
  renderer.draw(state, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

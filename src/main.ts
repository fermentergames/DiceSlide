import '@fontsource-variable/fredoka/index.css';
import './styles.css';
import { Sfx } from './audio/sfx';
import { findMoveTargetInDirection } from './game/movement';
import { findMergeTargetInDirection } from './game/merging';
import { createInitialState, dispatch } from './game/rules';
import type { GameAction, GameEvent, GameState, Pos, ReducerResult } from './game/types';
import { WAVES } from './game/waves';
import { ARENA_EXPAND_ANIM_MS, BoardRenderer } from './view/boardRenderer';
import { Hud } from './view/hud';
import { BoardInput } from './view/input';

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

function animationLockMs(events: GameEvent[]): number {
  if (events.length === 0) {
    return 140;
  }
  if (events.some((event) => event.type === 'arenaExpanded')) {
    return ARENA_EXPAND_ANIM_MS;
  }
  if (events.some((event) => event.type === 'victory' || event.type === 'defeat')) {
    return 560;
  }
  if (events.some((event) => event.type === 'coreDamaged' || event.type === 'battle')) {
    return 480;
  }
  if (events.some((event) => event.type === 'enemySpawned')) {
    return 420;
  }
  if (events.some((event) => event.type === 'enemyMoved')) {
    return 300;
  }
  if (events.some((event) => event.type === 'diceMerged' || event.type === 'diePlaced')) {
    return 240;
  }
  if (events.some((event) => event.type === 'dieMoved')) {
    return 220;
  }
  if (
    events.some(
      (event) => event.type === 'placementStarted' || event.type === 'placementCancelled',
    )
  ) {
    return 0;
  }
  return 160;
}

const canvas = getEl<HTMLCanvasElement>('board');
const renderer = new BoardRenderer(canvas);
const sfx = new Sfx();

let state: GameState = createInitialState(randomSeed());
let busy = false;
let busyTimer: ReturnType<typeof setTimeout> | null = null;
let busyToken = 0;

const hud = new Hud({
  onDeploy: () => handleDeploy(),
  onWait: () => handleWait(),
});

function handleDeploy(): void {
  if (busy) {
    return;
  }
  sfx.unlock();
  dispatchAction({ type: state.pendingRoll ? 'cancelPlacement' : 'rollDie' });
}

function handleWait(): void {
  if (busy) {
    return;
  }
  sfx.unlock();
  dispatchAction({ type: 'wait' });
}

function startNewRun(seed?: number): void {
  busyToken += 1;
  if (busyTimer !== null) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  busy = false;
  state = createInitialState(seed ?? randomSeed());
  renderer.reset();
  hud.hideModal();
  hud.update(state, false);
  hud.showBanner('Wave 1', 'wave');
}

function handleEvents(events: GameEvent[]): void {
  const expanded = events.some((event) => event.type === 'arenaExpanded');
  const waveSpawned = events.find(
    (event): event is Extract<GameEvent, { type: 'waveSpawned' }> => event.type === 'waveSpawned',
  );
  const victory = events.some((event) => event.type === 'victory');
  const defeat = events.some((event) => event.type === 'defeat');

  for (const event of events) {
    switch (event.type) {
      case 'placementStarted':
      case 'placementCancelled':
        sfx.play('ui');
        break;
      case 'diePlaced':
        sfx.play('place');
        break;
      case 'diceMerged':
        sfx.play('merge');
        break;
      case 'dieMoved':
        sfx.play('move');
        break;
      case 'battle':
        sfx.play('hit');
        break;
      case 'coreDamaged':
        sfx.play('hurt');
        break;
      default:
        break;
    }
  }

  if (waveSpawned) {
    const wave = WAVES[waveSpawned.waveIndex];
    const label = wave?.label ?? `Wave ${waveSpawned.waveIndex + 1}`;
    if (expanded) {
      sfx.play('expand');
      hud.showBanner(`Board grows! ${label}`, 'expand');
    } else {
      sfx.play('wave');
      hud.showBanner(label, 'wave');
    }
  } else if (expanded) {
    sfx.play('expand');
    hud.showBanner('The board grows!', 'expand');
  }

  if (victory) {
    sfx.play('win');
  } else if (defeat) {
    sfx.play('lose');
  }
}

function finishBusy(token: number): void {
  if (token !== busyToken) {
    return;
  }
  busy = false;
  busyTimer = null;
  hud.update(state, false);
  if (state.phase !== 'playing') {
    hud.showEnd(state, () => startNewRun());
  }
}

function applyResult(prev: GameState, result: ReducerResult): void {
  state = result.state;
  const now = performance.now();
  renderer.sync(prev, state, result.events, now);
  handleEvents(result.events);
  hud.update(state, busy);

  const lockMs = animationLockMs(result.events);
  if (lockMs > 0) {
    busyToken += 1;
    const token = busyToken;
    busy = true;
    hud.update(state, true);
    if (busyTimer !== null) {
      clearTimeout(busyTimer);
    }
    busyTimer = setTimeout(() => finishBusy(token), lockMs);
  }
}

function dispatchAction(action: GameAction): void {
  if (busy || state.phase !== 'playing') {
    return;
  }
  const prev = state;
  const result = dispatch(state, action);
  if (!result.changed) {
    return;
  }
  applyResult(prev, result);
}

function handleSwipe(from: Pos, to: Pos): void {
  if (busy || state.phase !== 'playing') {
    return;
  }
  const prev = state;
  const direction: Pos = { c: to.c - from.c, r: to.r - from.r };
  const mergeTarget = findMergeTargetInDirection(state, from, direction);
  let result: ReducerResult;
  if (mergeTarget) {
    result = dispatch(state, { type: 'swipeMerge', from, to: mergeTarget });
  } else {
    const moveTarget = findMoveTargetInDirection(state, from, direction);
    result = moveTarget
      ? dispatch(state, { type: 'moveDie', from, to: moveTarget })
      : dispatch(state, { type: 'attackEnemy', from, to });
  }
  if (!result.changed) {
    result = dispatch(state, { type: 'attackEnemy', from, to });
  }
  if (!result.changed) {
    return;
  }
  applyResult(prev, result);
}

new BoardInput(canvas, renderer, {
  getState: () => state,
  isBusy: () => busy || state.phase !== 'playing',
  onSwipe: (from, to) => handleSwipe(from, to),
  onCellTap: (pos) => dispatchAction({ type: 'placeRolledDie', pos }),
});

document.addEventListener('pointerdown', () => sfx.unlock(), { passive: true });

getEl<HTMLButtonElement>('help-btn').addEventListener('click', () => {
  sfx.unlock();
  sfx.play('ui');
  hud.showHelp();
});

getEl<HTMLButtonElement>('sound-btn').addEventListener('click', () => {
  sfx.unlock();
  const muted = sfx.toggleMuted();
  hud.setSoundMuted(muted);
  if (!muted) {
    sfx.play('ui');
  }
});

getEl<HTMLButtonElement>('restart-btn').addEventListener('click', () => {
  sfx.unlock();
  sfx.play('ui');
  hud.showRestartConfirm(() => startNewRun());
});

renderer.reset();
hud.setSoundMuted(sfx.isMuted());
hud.update(state, false);
hud.showBanner('Wave 1', 'wave');

function frame(now: number): void {
  renderer.draw(state, now);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

import { BALANCE } from '../game/balance';
import { getNextDieValue, getRollAvailability } from '../game/supply';
import type { GameState } from '../game/types';
import { WAVES } from '../game/waves';

export interface HudCallbacks {
  onDeploy: () => void;
  onWait: () => void;
}

type ButtonVariant = 'primary' | 'secondary' | 'coral' | 'mint';

export interface ModalButton {
  label: string;
  variant?: ButtonVariant;
  onClick: () => void;
}

export interface ModalConfig {
  title: string;
  body: HTMLElement[];
  actions: ModalButton[];
  dismissible?: boolean;
}

function getById<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function ruleItem(label: string, text: string): HTMLLIElement {
  const item = document.createElement('li');
  const strong = document.createElement('strong');
  strong.textContent = `${label} `;
  item.append(strong, document.createTextNode(text));
  return item;
}

function statBox(label: string, value: string): HTMLDivElement {
  const box = makeEl('div', 'result-stat');
  box.append(makeEl('span', 'result-stat-label', label), makeEl('span', 'result-stat-value', value));
  return box;
}

export class Hud {
  private readonly callbacks: HudCallbacks;

  private readonly deployBtn: HTMLButtonElement;
  private readonly waitBtn: HTMLButtonElement;
  private readonly deployMain: HTMLElement;
  private readonly deploySub: HTMLElement;
  private readonly nextDie: HTMLElement;
  private readonly nextDieLabel: HTMLElement;
  private readonly nextDieFace: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpValue: HTMLElement;
  private readonly waveValue: HTMLElement;
  private readonly actionsValue: HTMLElement;
  private readonly energyValue: HTMLElement;
  private readonly energyMax: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly tip: HTMLElement;
  private readonly modal: HTMLElement;
  private readonly modalTitle: HTMLElement;
  private readonly modalBody: HTMLElement;
  private readonly modalActions: HTMLElement;

  private state: GameState | null = null;
  private busy = false;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private modalDismissible = false;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.deployBtn = getById<HTMLButtonElement>('deploy-btn');
    this.waitBtn = getById<HTMLButtonElement>('wait-btn');
    this.deployMain = getById('deploy-main');
    this.deploySub = getById('deploy-sub');
    this.nextDie = getById('next-die');
    this.nextDieLabel = getById('next-die-label');
    this.nextDieFace = getById('next-die-face');
    this.hpFill = getById('hp-fill');
    this.hpValue = getById('hp-value');
    this.waveValue = getById('wave-value');
    this.actionsValue = getById('actions-value');
    this.energyValue = getById('energy-value');
    this.energyMax = getById('energy-max');
    this.banner = getById('banner');
    this.tip = getById('tip');
    this.modal = getById('modal');
    this.modalTitle = getById('modal-title');
    this.modalBody = getById('modal-body');
    this.modalActions = getById('modal-actions');

    this.deployBtn.addEventListener('click', () => this.callbacks.onDeploy());
    this.waitBtn.addEventListener('click', () => this.callbacks.onWait());

    this.modal.addEventListener('click', (event) => {
      if (event.target === this.modal && this.modalDismissible) {
        this.hideModal();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.modal.hidden && this.modalDismissible) {
        this.hideModal();
      }
    });
  }

  update(state: GameState, busy = false): void {
    this.state = state;
    this.busy = busy;
    this.render();
  }

  private render(): void {
    const state = this.state;
    if (!state) {
      return;
    }

    const hpPercent = state.core.maxHp > 0 ? Math.max(0, state.core.hp / state.core.maxHp) * 100 : 0;
    this.hpFill.style.width = `${hpPercent}%`;
    this.hpValue.textContent = String(state.core.hp);
    this.waveValue.textContent = `${state.waveIndex + 1} / ${WAVES.length}`;
    this.actionsValue.textContent = `${state.actionsTaken} ${state.actionsTaken === 1 ? 'turn' : 'turns'}`;
    this.energyValue.textContent = String(state.energy);
    this.energyMax.textContent = `/ ${BALANCE.maxEnergy}`;

    const playing = state.phase === 'playing';
    const pending = state.pendingRoll !== null;
    const roll = getRollAvailability(state);
    const previewValue = pending && state.pendingRoll ? state.pendingRoll.value : getNextDieValue(state);
    this.nextDieLabel.textContent = pending ? 'Now' : 'Next';
    this.nextDieFace.dataset.value = String(previewValue);
    this.nextDie.setAttribute('aria-label', pending ? `Placing die: ${previewValue}` : `Next die: ${previewValue}`);

    if (pending && state.pendingRoll) {
      this.deployMain.textContent = 'Cancel';
      this.deploySub.textContent = 'Tap to cancel';
      this.deployBtn.disabled = !playing || this.busy;
      this.deployBtn.classList.add('is-placing');
    } else {
      this.deployMain.textContent = 'Place';
      this.deploySub.textContent = `${BALANCE.deployCost} energy · tap to place`;
      this.deployBtn.disabled = !playing || this.busy || !roll.ok;
      this.deployBtn.classList.remove('is-placing');
    }

    this.waitBtn.disabled = !playing || this.busy || pending;

    if (!playing) {
      this.tip.textContent =
        state.phase === 'victory'
          ? 'Victory! Play again to start a fresh run.'
          : 'The Core cracked. Play again to try again.';
    } else if (pending && state.pendingRoll) {
      this.tip.textContent = `Tap a highlighted mint cell to place your ${state.pendingRoll.value}, or tap Cancel.`;
    } else if (roll.reason === 'zoneFull') {
      this.tip.textContent = 'Place zone is full — merge dice to make room.';
    } else if (state.energy < BALANCE.deployCost) {
      this.tip.textContent = 'Not enough energy — merge or wait to earn more.';
    } else {
      this.tip.textContent = 'Drag equal dice to merge, into an empty cell to move, or into an enemy to attack.';
    }
  }

  setSoundMuted(muted: boolean): void {
    const button = document.getElementById('sound-btn');
    if (!button) {
      return;
    }
    button.classList.toggle('is-muted', muted);
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    button.setAttribute('title', muted ? 'Unmute sound' : 'Mute sound');
  }

  showBanner(text: string, tone: 'wave' | 'expand' | 'danger' = 'wave'): void {
    this.banner.className = 'banner';
    if (tone === 'expand') {
      this.banner.classList.add('expand');
    } else if (tone === 'danger') {
      this.banner.classList.add('danger');
    }
    this.banner.textContent = text;
    // Force a reflow so the pop animation restarts when banners chain.
    void this.banner.offsetWidth;
    this.banner.classList.add('show');
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
    }
    this.bannerTimer = setTimeout(() => {
      this.banner.classList.remove('show');
      this.bannerTimer = null;
    }, 1600);
  }

  private hideBannerNow(): void {
    if (this.bannerTimer !== null) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.banner.classList.remove('show');
  }

  showModal(config: ModalConfig): void {
    this.hideBannerNow();
    this.modalTitle.textContent = config.title;
    this.modalBody.replaceChildren();
    for (const node of config.body) {
      this.modalBody.append(node);
    }
    this.modalActions.replaceChildren();
    this.modalDismissible = config.dismissible === true;

    let firstButton: HTMLButtonElement | null = null;
    for (const action of config.actions) {
      const variant = action.variant ?? 'primary';
      const button = makeEl('button', `btn btn-${variant}`);
      button.type = 'button';
      button.append(makeEl('span', 'btn-main', action.label));
      button.addEventListener('click', () => {
        this.hideModal();
        action.onClick();
      });
      this.modalActions.append(button);
      firstButton ??= button;
    }

    this.modal.hidden = false;
    firstButton?.focus({ preventScroll: true });
  }

  hideModal(): void {
    this.modal.hidden = true;
    this.modalBody.replaceChildren();
    this.modalActions.replaceChildren();
    this.modalDismissible = false;
  }

  showHelp(): void {
    const list = makeEl('ol', 'rules-list');
    list.append(
      ruleItem('Place:', `the button previews your next die (1–3). Press Place (${BALANCE.deployCost} energy), then tap a mint cell to drop it. Tap Cancel to back out and keep your energy.`),
      ruleItem('Move, merge, attack:', 'swipe a die toward an equal die anywhere in the same row or column to merge (the destination doubles, so two 2s make a 4), or one cell into an empty cell to move, or two cells over an adjacent die into the empty cell beyond it to jump, or one cell into an enemy to attack. Each costs one turn.'),
      ruleItem('Clock:', 'every merge, move, attack, placement, or Wait is one turn. Enemy counters tick down each turn; at 0 the enemy acts. Multi-turn enemies start with staggered counters, so some act sooner than others. Arrows preview what happens after your next turn.'),
      ruleItem('Combat:', 'clashes subtract the smaller value from the larger; ties remove both. The winner keeps the difference. A winning attacker steps into the defender\'s cell; a winning defender holds its ground. An enemy reaching the Core deals its value as damage.'),
      ruleItem('Enemy AI:', 'Grunt and Brute enemies hunt the nearest dice they would strictly beat before heading for the Core. Runners stay focused on the Core. Each enemy locks its next step when it spawns and after it acts, so intent arrows stay fixed until that enemy acts.'),
      ruleItem('Goal:', 'clear all three waves. The board grows before Wave 2 and again before Wave 3. Merging, moving, attacking, placing, and waiting each earn 1 energy.'),
    );
    this.showModal({
      title: 'How to play',
      body: [list],
      actions: [{ label: 'Got it', variant: 'primary', onClick: () => {} }],
      dismissible: true,
    });
  }

  showRestartConfirm(onConfirm: () => void): void {
    this.showModal({
      title: 'Restart run?',
      body: [makeEl('p', undefined, 'This starts a fresh Wave 1 with new dice.')],
      actions: [
        { label: 'Keep playing', variant: 'secondary', onClick: () => {} },
        { label: 'Restart', variant: 'coral', onClick: onConfirm },
      ],
      dismissible: true,
    });
  }

  showEnd(state: GameState, onPlayAgain: () => void): void {
    const victory = state.phase === 'victory';
    const title = victory ? 'Core saved!' : 'Core cracked';
    const message = victory
      ? `You held off all ${WAVES.length} waves with ${state.core.hp} HP to spare.`
      : `You fell on Wave ${state.waveIndex + 1} of ${WAVES.length}.`;

    const stats = makeEl('div', 'result-stats');
    const wavesCleared = victory ? WAVES.length : state.waveIndex;
    const biggestDie = state.dice.reduce((max, die) => Math.max(max, die.value), 0);
    stats.append(
      statBox('Waves cleared', `${wavesCleared} / ${WAVES.length}`),
      statBox('Turns taken', String(state.actionsTaken)),
      statBox('Core HP', `${state.core.hp} / ${state.core.maxHp}`),
      statBox('Biggest die', biggestDie > 0 ? String(biggestDie) : '—'),
    );

    this.showModal({
      title,
      body: [makeEl('p', undefined, message), stats],
      actions: [{ label: 'Play again', variant: victory ? 'primary' : 'coral', onClick: onPlayAgain }],
      dismissible: false,
    });
  }
}

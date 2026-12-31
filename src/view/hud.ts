import { BALANCE, CLASSIC_BALANCE } from '../game/balance';
import { isClassicMode, isLabMode, isPuzzleMode } from '../game/modes';
import {
  getTacticDef,
  TACTIC_CATEGORY_LABELS,
  TACTIC_DEFS,
  TACTIC_RARITY_LABELS,
  type CatalystId,
  type CommandId,
  type TacticCategory,
  type TacticId,
  type TacticRarity,
  type TempCatalystId,
} from '../game/tactics';
import { getNextWavePreview } from '../game/wavePreview';
import { TIER_UNLOCKS } from '../game/upgrades';
import type { GameEvent, GameState } from '../game/types';
import { CatalystStrip, type ActiveCatalystId } from './catalystStrip';
import { getBlockedPlacementMessage, type BlockedPlacementReason } from './placementFeedback';
import { createBuffIcon, TACTIC_BUFF_ICON } from './buffIcons';
import { buildTacticDescription } from './richText';
import { Tooltip } from './tooltip';
import { createUiIcon } from './uiIcons';
import { createWavePreviewElement } from './wavePreview';

export interface HudCallbacks {
  onWait: () => void;
  onUndo: () => void;
  onCatalystPreview: (id: ActiveCatalystId | null) => void;
}

type ButtonVariant = 'primary' | 'secondary' | 'coral' | 'mint';

export interface ModalButton {
  label: string;
  variant?: ButtonVariant;
  onClick: () => void;
}

export interface ModalConfig {
  title: string;
  subtitle?: string;
  helpText?: string;
  body: HTMLElement[];
  actions: ModalButton[];
  footer?: HTMLElement[];
  dismissible?: boolean;
  cardClass?: string;
  modalClass?: string;
}

export interface ModeMenuOptions {
  currentMode: 'endless' | 'classic' | 'puzzle';
  onEndless: () => void;
  onClassic: () => void;
  onHelp: () => void;
  onToggleSound: () => void;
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

function setIconText(element: HTMLElement, icon: SVGSVGElement, text: string): void {
  element.replaceChildren(icon, document.createTextNode(text));
}

const RARITY_PIP_COUNTS: Record<TacticRarity, number> = {
  common: 1,
  rare: 2,
  epic: 3,
};

function createRarityPips(rarity: TacticRarity, accessible = false): HTMLSpanElement {
  const pips = makeEl('span', 'tactic-rarity-pips');
  if (accessible) {
    pips.setAttribute('role', 'img');
    pips.setAttribute('aria-label', `Rarity: ${TACTIC_RARITY_LABELS[rarity]}`);
  } else {
    pips.setAttribute('aria-hidden', 'true');
  }
  for (let index = 0; index < RARITY_PIP_COUNTS[rarity]; index += 1) {
    pips.append(makeEl('span', 'tactic-rarity-pip'));
  }
  return pips;
}

function createPeekIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const outline = document.createElementNS(namespace, 'path');
  outline.setAttribute('d', 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z');
  const pupil = document.createElementNS(namespace, 'circle');
  pupil.setAttribute('cx', '12');
  pupil.setAttribute('cy', '12');
  pupil.setAttribute('r', '2.6');
  svg.append(outline, pupil);
  return svg;
}

export class Hud {
  private readonly callbacks: HudCallbacks;

  private readonly waitBtn: HTMLButtonElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly hpFill: HTMLElement;
  private readonly hpValue: HTMLElement;
  private readonly modeLabel: HTMLElement;
  private readonly waveValue: HTMLElement;
  private readonly actionsValue: HTMLElement;
  private readonly spawnTimerPill: HTMLElement;
  private readonly catalystHud: HTMLElement;
  private readonly upgradeBtn: HTMLButtonElement;
  private readonly banner: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly rackTip: HTMLElement;
  private readonly rackRoot: HTMLElement;
  private readonly modal: HTMLElement;
  private readonly modalCard: HTMLElement;
  private readonly modalTitle: HTMLElement;
  private readonly modalHeader: HTMLElement;
  private readonly modalSubtitleRow: HTMLElement;
  private readonly modalSubtitle: HTMLElement;
  private readonly modalHelpBtn: HTMLButtonElement;
  private readonly modalHelpPopover: HTMLElement;
  private readonly modalBody: HTMLElement;
  private readonly modalFooter: HTMLElement;
  private readonly modalActions: HTMLElement;
  private readonly catalystStrip: CatalystStrip;
  private readonly previewTooltip: Tooltip;

  private state: GameState | null = null;
  private busy = false;
  private undoAvailable = false;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastKey: string | null = null;
  private modalDismissible = false;
  private helpOpen = false;
  private peekActive = false;
  private peekBtn: HTMLButtonElement | null = null;
  private soundMuted = false;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.waitBtn = getById<HTMLButtonElement>('wait-btn');
    this.undoBtn = getById<HTMLButtonElement>('undo-btn');
    this.hpFill = getById('hp-fill');
    this.hpValue = getById('hp-value');
    this.modeLabel = getById('mode-label');
    this.waveValue = getById('wave-value');
    this.actionsValue = getById('actions-value');
    this.spawnTimerPill = getById('spawn-timer-pill');
    this.catalystHud = getById('catalyst-hud');
    this.upgradeBtn = getById<HTMLButtonElement>('upgrade-btn');
    this.banner = getById('banner');
    this.toast = getById('toast');
    this.rackTip = getById('rack-tip');
    this.rackRoot = getById('dice-rack');
    this.modal = getById('modal');
    this.modalCard = this.modal.querySelector<HTMLElement>('.modal-card') ?? this.modal;
    this.modalTitle = getById('modal-title');
    this.modalHeader = this.modalTitle.parentElement ?? this.modalCard;
    this.modalSubtitleRow = getById('modal-subtitle-row');
    this.modalSubtitle = getById('modal-subtitle');
    this.modalHelpBtn = getById<HTMLButtonElement>('modal-help-btn');
    this.modalHelpPopover = getById('modal-help-popover');
    this.modalBody = getById('modal-body');
    this.modalFooter = getById('modal-footer');
    this.modalActions = getById('modal-actions');
    this.catalystStrip = new CatalystStrip(
      getById('catalyst-strip'),
      getById('catalyst-trigger-live'),
      (id) => this.callbacks.onCatalystPreview(id),
    );
    this.previewTooltip = new Tooltip('is-above-modal');

    this.waitBtn.addEventListener('click', () => this.callbacks.onWait());
    this.undoBtn.addEventListener('click', () => {
      if (!this.undoBtn.disabled) {
        this.callbacks.onUndo();
      }
    });
    this.upgradeBtn.addEventListener('click', () => {
      if (this.state) {
        this.showTacticList(this.state.catalysts, this.state.tempCatalysts);
      }
    });

    this.modalHelpBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.setHelpOpen(!this.helpOpen);
    });
    this.modal.addEventListener('click', (event) => {
      if (
        this.helpOpen &&
        event.target instanceof Node &&
        !this.modalHelpPopover.contains(event.target) &&
        event.target !== this.modalHelpBtn
      ) {
        this.setHelpOpen(false);
      }
      if (event.target === this.modal && this.modalDismissible) {
        this.hideModal();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.modal.hidden) {
        return;
      }
      if (this.helpOpen) {
        this.setHelpOpen(false);
        return;
      }
      if (this.peekActive) {
        this.stopPeek();
        return;
      }
      if (this.modalDismissible) {
        this.hideModal();
      }
    });
    window.addEventListener('blur', () => this.endPeek());
    window.addEventListener('pointerup', () => this.endPeek());
    window.addEventListener('pointercancel', () => this.endPeek());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.endPeek();
      }
    });
    window.addEventListener('resize', () => this.positionOnboardingTip(), { passive: true });
    document.fonts?.ready.then(() => this.positionOnboardingTip());
  }

  update(state: GameState, busy = false, undoAvailable = false): void {
    this.state = state;
    this.busy = busy;
    this.undoAvailable = undoAvailable;
    this.render();
  }

  pulseTriggers(
    events: readonly GameEvent[],
    timings: readonly { eventIndex: number; startMs: number }[],
    immediate = false,
  ): void {
    this.catalystStrip.pulse(events, timings, immediate);
  }

  private render(): void {
    const state = this.state;
    if (!state) {
      return;
    }

    const hpPercent = state.core.maxHp > 0 ? Math.max(0, state.core.hp / state.core.maxHp) * 100 : 0;
    this.hpFill.style.width = `${hpPercent}%`;
    this.hpValue.textContent = String(state.core.hp);
    const puzzle = isPuzzleMode(state);
    const classic = isClassicMode(state);
    this.modeLabel.textContent = puzzle ? 'Puzzle' : classic ? 'Surge' : 'Wave';
    this.waveValue.textContent = puzzle
      ? (state.puzzleId ?? '').toUpperCase()
      : String(state.waveIndex + 1);
    this.actionsValue.textContent = `${state.actionsTaken} ${state.actionsTaken === 1 ? 'turn' : 'turns'}`;
    const spawnTurns = state.spawnTurnsRemaining;
    this.spawnTimerPill.hidden = !classic || spawnTurns === null;
    if (classic && spawnTurns !== null) {
      setIconText(this.spawnTimerPill, createUiIcon('speed', 'pill-icon'), String(spawnTurns));
      const spawnLabel =
        spawnTurns <= 0
          ? 'Next surge is due — waiting for board space'
          : `Next surge in ${spawnTurns} ${spawnTurns === 1 ? 'turn' : 'turns'} — clear the board to speed it up`;
      this.spawnTimerPill.title = spawnLabel;
      this.spawnTimerPill.setAttribute('aria-label', spawnLabel);
    }
    this.catalystHud.hidden = classic;
    const activeCatalysts = [...state.catalysts, ...state.tempCatalysts];
    const catalystTotal = activeCatalysts.length;
    this.upgradeBtn.hidden = catalystTotal === 0;
    this.upgradeBtn.textContent = `✦ ${catalystTotal}`;
    this.upgradeBtn.setAttribute(
      'aria-label',
      `${catalystTotal} active catalyst${catalystTotal === 1 ? '' : 's'} — view build`,
    );
    this.upgradeBtn.title = 'View current catalysts';
    this.catalystStrip.update(activeCatalysts, state.pickHistory, {
      tacticHistory: state.tacticHistory,
      catalystCounters: state.catalystCounters,
      catalystWaveFlags: state.catalystWaveFlags,
    });

    const playing = state.phase === 'playing';
    this.waitBtn.disabled = !playing || this.busy;
    this.undoBtn.disabled = !this.undoAvailable;
    const undoLabel = this.undoAvailable ? 'Undo last turn' : 'Nothing to undo';
    this.undoBtn.setAttribute('aria-label', undoLabel);
    this.undoBtn.title = this.undoAvailable ? `${undoLabel} (Ctrl+Z / Cmd+Z)` : undoLabel;
  }

  showOnboardingTip(): void {
    this.rackTip.hidden = false;
    this.positionOnboardingTip();
  }

  hideOnboardingTip(): void {
    this.rackTip.hidden = true;
  }

  private positionOnboardingTip(): void {
    const tip = this.rackTip;
    if (tip.hidden) {
      return;
    }
    const rackRect = this.rackRoot.getBoundingClientRect();
    const margin = 8;
    const gap = 10;
    tip.classList.remove('below');
    tip.style.left = '0px';
    tip.style.top = '0px';
    const tipRect = tip.getBoundingClientRect();
    const rackCenter = rackRect.left + rackRect.width / 2;
    let left = rackCenter - tipRect.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));
    let top = rackRect.top - tipRect.height - gap;
    if (top < margin) {
      top = rackRect.bottom + gap;
      tip.classList.add('below');
    }
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    const caretX = Math.max(18, Math.min(tipRect.width - 18, rackCenter - left));
    tip.style.setProperty('--caret-x', `${Math.round(caretX)}px`);
  }

  showBlockedPlacement(state: GameState, reason: BlockedPlacementReason): void {
    this.showToast(getBlockedPlacementMessage(state, reason));
  }

  private showToast(message: string | null): void {
    const key = message === null ? null : message.replace(/\d+/g, '#');
    if (key === this.toastKey && this.toastTimer !== null) {
      return;
    }
    this.toastKey = key;
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (message === null) {
      this.toast.classList.remove('show');
      this.toast.hidden = true;
      return;
    }
    this.toast.textContent = message;
    this.toast.hidden = false;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
    this.toastTimer = setTimeout(() => {
      this.toast.classList.remove('show');
      this.toast.hidden = true;
      this.toastTimer = null;
      this.toastKey = null;
    }, 2600);
  }

  setSoundMuted(muted: boolean): void {
    this.soundMuted = muted;
    const button = document.getElementById('sound-btn');
    if (button) {
      this.applySoundOptionState(button, muted);
    }
  }

  private applySoundOptionState(button: HTMLElement, muted: boolean): void {
    button.classList.toggle('is-muted', muted);
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    button.setAttribute('title', muted ? 'Unmute sound' : 'Mute sound');
    const title = button.querySelector<HTMLElement>('.mode-option-title');
    if (title) {
      title.textContent = muted ? 'Sound: Muted' : 'Sound: On';
    }
    const desc = button.querySelector<HTMLElement>('.mode-option-desc');
    if (desc) {
      desc.textContent = muted ? 'Tap to unmute sound effects.' : 'Tap to mute sound effects.';
    }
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

  showModeMenu(options: ModeMenuOptions): void {
    const body: HTMLElement[] = [];
    // body.push(
    //   makeEl(
    //     'p',
    //     undefined,
    //     'Choose Endless or Classic. Classic has no drafts or builds and uses die pips as HP and power.',
    //   ),
    // );

    const modeList = makeEl('div', 'mode-list');
    const endlessActive = options.currentMode === 'endless';
    const endlessBtn = makeEl('button', `mode-option${endlessActive ? ' is-active' : ''}`);
    endlessBtn.type = 'button';
    endlessBtn.append(
      makeEl('span', 'mode-option-title', endlessActive ? 'Endless (current)' : 'Endless'),
      makeEl('span', 'mode-option-desc', 'Seeded endless waves, pick-3 tactical cards, bosses, and twists.'),
    );
    endlessBtn.addEventListener('click', () => {
      this.hideModal();
      options.onEndless();
    });
    modeList.append(endlessBtn);

    const classicActive = options.currentMode === 'classic';
    const classicBtn = makeEl('button', `mode-option${classicActive ? ' is-active' : ''}`);
    classicBtn.type = 'button';
    classicBtn.append(
      makeEl('span', 'mode-option-title', classicActive ? 'Classic (current)' : 'Classic'),
      makeEl(
        'span',
        'mode-option-desc',
        'No drafts or builds — die pips are HP and power. Steady surges, a growing board, max die Lv6.',
      ),
    );
    classicBtn.addEventListener('click', () => {
      this.hideModal();
      options.onClassic();
    });
    modeList.append(classicBtn);
    body.push(modeList);

    body.push(makeEl('div', 'mode-section-title', 'Options'));

    const optionsList = makeEl('div', 'mode-list');

    const helpBtn = makeEl('button', 'mode-option');
    helpBtn.type = 'button';
    helpBtn.append(
      makeEl('span', 'mode-option-title', 'How to play'),
      makeEl('span', 'mode-option-desc', 'Rules, controls, and enemy guide.'),
    );
    helpBtn.addEventListener('click', () => {
      options.onHelp();
    });
    optionsList.append(helpBtn);

    const soundBtn = makeEl('button', 'mode-option');
    soundBtn.id = 'sound-btn';
    soundBtn.type = 'button';
    soundBtn.append(
      makeEl('span', 'mode-option-title', 'Sound: On'),
      makeEl('span', 'mode-option-desc', 'Tap to mute sound effects.'),
    );
    this.applySoundOptionState(soundBtn, this.soundMuted);
    soundBtn.addEventListener('click', () => {
      options.onToggleSound();
    });
    optionsList.append(soundBtn);

    body.push(optionsList);

    this.showModal({
      title: 'Menu',
      body,
      actions: [{ label: 'Close', variant: 'secondary', onClick: () => {} }],
      dismissible: true,
    });
  }

  showDebugUpgradeCatalog(
    ownedCatalysts: readonly CatalystId[],
    activeTempCatalysts: readonly TempCatalystId[],
    onPick: (tacticId: TacticId) => void,
  ): void {
    const intro = makeEl(
      'p',
      'debug-upgrade-intro',
      'Choose any upgrade from the full catalog. Catalysts are granted permanently; temporary catalysts last until this wave ends; commands (live dice only) and field cards apply immediately. Debug choices spend no turn.',
    );
    const list = makeEl('div', 'debug-upgrade-list');
    const sections: readonly { category: TacticCategory; title: string }[] = [
      { category: 'catalyst', title: 'Catalysts' },
      { category: 'tempCatalyst', title: 'Temporary Catalysts' },
      { category: 'command', title: 'Commands' },
      { category: 'field', title: 'Field Cards' },
    ];

    for (const section of sections) {
      const defs = TACTIC_DEFS.filter((def) => def.category === section.category);
      const group = makeEl('section', 'debug-upgrade-group');
      group.append(
        makeEl(
          'h3',
          'debug-upgrade-heading',
          `${section.title} · ${defs.length}`,
        ),
      );
      for (const def of defs) {
        const owned =
          (def.category === 'catalyst' && ownedCatalysts.includes(def.id as CatalystId)) ||
          (def.category === 'tempCatalyst' &&
            activeTempCatalysts.includes(def.id as TempCatalystId));
        const stateLabel =
          owned && def.category === 'tempCatalyst'
            ? 'Active'
            : owned
              ? 'Owned'
              : def.category === 'catalyst'
                ? 'Grant'
                : def.category === 'tempCatalyst'
                  ? 'Activate'
                  : 'Apply';
        const rarityLabel = TACTIC_RARITY_LABELS[def.rarity];
        const typeLabel = TACTIC_CATEGORY_LABELS[def.category];
        const item = makeEl(
          'button',
          `debug-upgrade-item category-${def.category} rarity-${def.rarity}${owned ? ' is-owned' : ''}`,
        );
        item.type = 'button';
        item.dataset.tactic = def.id;
        item.dataset.rarity = def.rarity;
        item.disabled = owned;
        item.setAttribute(
          'aria-label',
          `${def.name} (${rarityLabel} ${typeLabel})${owned ? ` — ${stateLabel.toLowerCase()}` : ''}: ${def.description}`,
        );

        const head = makeEl('span', 'debug-upgrade-head');
        const icon = createBuffIcon(TACTIC_BUFF_ICON[def.id], 'debug-upgrade-icon is-svg');
        head.append(
          icon,
          makeEl('span', 'debug-upgrade-name', def.name),
          createRarityPips(def.rarity),
          makeEl('span', 'debug-upgrade-action', stateLabel),
        );
        const description = makeEl('span', 'debug-upgrade-desc');
        description.append(buildTacticDescription(def.description));
        item.append(head, description);
        item.addEventListener('click', () => {
          if (owned) {
            return;
          }
          this.hideModal();
          onPick(def.id);
        });
        group.append(item);
      }
      list.append(group);
    }

    this.showModal({
      title: 'Debug upgrades',
      subtitle: 'Choose any upgrade',
      helpText:
        'Catalysts are added permanently. Temporary catalysts last until the current wave ends. Commands affect live dice only and apply immediately, as do field cards. Debug choices spend no turn or advance the wave.',
      body: [intro, list],
      actions: [{ label: 'Close', variant: 'secondary', onClick: () => {} }],
      dismissible: true,
      cardClass: 'is-debug-upgrades',
      modalClass: 'is-debug-upgrades',
    });
  }

  showTacticChoice(
    waveNumber: number,
    offers: readonly TacticId[],
    state: GameState,
    onChoose: (id: TacticId) => void,
    onUndo?: () => void,
  ): void {
    const choices = makeEl('div', 'upgrade-choices tactic-choice-grid');
    for (const id of offers) {
      const def = getTacticDef(id);
      const button = makeEl(
        'button',
        `upgrade-choice tactic-choice category-${def.category} rarity-${def.rarity}`,
      );
      button.type = 'button';
      button.dataset.tactic = id;
      button.dataset.rarity = def.rarity;
      const typeLabel = TACTIC_CATEGORY_LABELS[def.category];
      const rarityLabel = TACTIC_RARITY_LABELS[def.rarity];
      button.setAttribute(
        'aria-label',
        `${def.name} (${rarityLabel} ${typeLabel}): ${def.description}`,
      );

      const head = makeEl('span', 'upgrade-choice-head');
      const icon = createBuffIcon(TACTIC_BUFF_ICON[id], 'upgrade-choice-icon is-svg');
      const meta = makeEl('span', 'tactic-meta-row');
      meta.append(makeEl('span', 'tactic-type-label', typeLabel), createRarityPips(def.rarity));
      head.append(icon, makeEl('span', 'upgrade-choice-name', def.name), meta);

      const description = makeEl('span', 'upgrade-choice-desc');
      description.append(buildTacticDescription(def.description));
      button.append(head, description);

      button.addEventListener('click', () => {
        this.hideModal();
        onChoose(id);
      });
      choices.append(button);
    }

    const controls = makeEl('div', 'tactic-modal-footer');
    const leftSlot = makeEl('div', 'tactic-footer-slot is-left');
    if (onUndo) {
      const undoBtn = makeEl('button', 'tactic-undo-btn');
      undoBtn.type = 'button';
      undoBtn.setAttribute('aria-label', 'Undo last turn');
      undoBtn.title = 'Undo last turn';
      undoBtn.append(makeEl('span', undefined, '↶'), makeEl('span', undefined, 'Undo last turn'));
      undoBtn.addEventListener('click', () => {
        this.hideModal();
        onUndo();
      });
      leftSlot.append(undoBtn);
    }
    const centerSlot = makeEl('div', 'tactic-footer-slot is-center');
    centerSlot.append(this.createPeekButton());
    const rightSlot = makeEl('div', 'tactic-footer-slot is-right');
    rightSlot.setAttribute('aria-hidden', 'true');
    controls.append(leftSlot, centerSlot, rightSlot);

    const nextPreview = getNextWavePreview(state);
    const body: HTMLElement[] = [];
    if (nextPreview) {
      body.push(createWavePreviewElement(nextPreview, this.previewTooltip));
    }
    body.push(choices);

    this.showModal({
      title: `Wave ${waveNumber} Cleared!`,
      subtitle: 'Pick 1 upgrade',
      helpText:
        'Catalysts are unique run rules; temporary catalysts last until this wave ends; commands and field cards are one-time effects and commands only affect live dice. Drafts include both catalyst and non-catalyst picks while available. More pips = rarer.',
      body,
      footer: [controls],
      actions: [],
      dismissible: false,
      cardClass: 'is-tactic-choice',
      modalClass: 'is-tactic-choice',
    });
    this.modalBody.insertBefore(this.modalSubtitleRow, choices);
    this.modalBody.insertBefore(this.modalHelpPopover, this.modalSubtitleRow);
    this.modalBody.querySelector<HTMLButtonElement>('.tactic-choice')?.focus({ preventScroll: true });
  }

  showCarePackageChoice(
    offers: readonly CommandId[],
    _state: GameState,
    onChoose: (id: CommandId) => void,
    onUndo?: () => void,
  ): void {
    const choices = makeEl('div', 'upgrade-choices tactic-choice-grid');
    for (const id of offers) {
      const def = getTacticDef(id);
      const button = makeEl(
        'button',
        `upgrade-choice tactic-choice category-${def.category} rarity-${def.rarity}`,
      );
      button.type = 'button';
      button.dataset.tactic = id;
      button.dataset.rarity = def.rarity;
      const typeLabel = TACTIC_CATEGORY_LABELS[def.category];
      const rarityLabel = TACTIC_RARITY_LABELS[def.rarity];
      button.setAttribute(
        'aria-label',
        `${def.name} (${rarityLabel} ${typeLabel}): ${def.description}`,
      );

      const head = makeEl('span', 'upgrade-choice-head');
      const icon = createBuffIcon(TACTIC_BUFF_ICON[id], 'upgrade-choice-icon is-svg');
      const meta = makeEl('span', 'tactic-meta-row');
      meta.append(makeEl('span', 'tactic-type-label', typeLabel), createRarityPips(def.rarity));
      head.append(icon, makeEl('span', 'upgrade-choice-name', def.name), meta);

      const description = makeEl('span', 'upgrade-choice-desc');
      description.append(buildTacticDescription(def.description));
      button.append(head, description);

      button.addEventListener('click', () => {
        this.hideModal();
        onChoose(id);
      });
      choices.append(button);
    }

    const controls = makeEl('div', 'tactic-modal-footer');
    const leftSlot = makeEl('div', 'tactic-footer-slot is-left');
    if (onUndo) {
      const undoBtn = makeEl('button', 'tactic-undo-btn');
      undoBtn.type = 'button';
      undoBtn.setAttribute('aria-label', 'Undo last turn');
      undoBtn.title = 'Undo last turn';
      undoBtn.append(makeEl('span', undefined, '↶'), makeEl('span', undefined, 'Undo last turn'));
      undoBtn.addEventListener('click', () => {
        this.hideModal();
        onUndo();
      });
      leftSlot.append(undoBtn);
    }
    const centerSlot = makeEl('div', 'tactic-footer-slot is-center');
    centerSlot.append(this.createPeekButton());
    const rightSlot = makeEl('div', 'tactic-footer-slot is-right');
    rightSlot.setAttribute('aria-hidden', 'true');
    controls.append(leftSlot, centerSlot, rightSlot);

    this.showModal({
      title: 'Care Package Opened!',
      subtitle: 'Pick 1 command',
      helpText:
        'Your die reached the supply drop. Pick one command upgrade to apply immediately to live dice.',
      body: [choices],
      footer: [controls],
      actions: [],
      dismissible: false,
      cardClass: 'is-tactic-choice',
      modalClass: 'is-tactic-choice',
    });
    this.modalBody.querySelector<HTMLButtonElement>('.tactic-choice')?.focus({ preventScroll: true });
  }

  private createPeekButton(): HTMLButtonElement {
    const button = makeEl('button', 'tactic-peek-btn');
    button.type = 'button';
    button.setAttribute('aria-label', 'Hold to peek at the board');
    button.setAttribute('aria-pressed', 'false');
    button.title = 'Hold to peek at the board';
    button.append(createPeekIcon(), makeEl('span', undefined, 'Hold to Peek'));

    const begin = (): void => this.startPeek(button);
    const end = (): void => this.stopPeek(button);

    button.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }
      event.preventDefault();
      button.focus({ preventScroll: true });
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is not available for every synthetic/browser event path.
      }
      begin();
    });
    button.addEventListener('pointerup', end);
    button.addEventListener('pointercancel', end);
    button.addEventListener('lostpointercapture', end);
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('dragstart', (event) => event.preventDefault());
    button.addEventListener('keydown', (event) => {
      if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
        event.preventDefault();
        begin();
      }
    });
    button.addEventListener('keyup', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        end();
      }
    });
    button.addEventListener('blur', end);
    return button;
  }

  private startPeek(button: HTMLButtonElement): void {
    if (this.peekActive) {
      return;
    }
    this.setHelpOpen(false);
    this.peekActive = true;
    this.peekBtn = button;
    button.setAttribute('aria-pressed', 'true');
    this.modal.classList.add('is-peeking');
  }

  private stopPeek(button?: HTMLButtonElement): void {
    if (!this.peekActive) {
      return;
    }
    if (button && this.peekBtn && button !== this.peekBtn) {
      return;
    }
    this.peekActive = false;
    const activeButton = this.peekBtn;
    this.peekBtn = null;
    activeButton?.setAttribute('aria-pressed', 'false');
    this.modal.classList.remove('is-peeking');
  }

  private endPeek(): void {
    this.stopPeek();
  }

  private setHelpOpen(open: boolean): void {
    this.helpOpen = open;
    this.modalHelpBtn.setAttribute('aria-expanded', String(open));
    this.modalHelpPopover.hidden = !open || this.modalHelpPopover.textContent.trim().length === 0;
  }

  private resetModalTransientState(): void {
    this.endPeek();
    this.previewTooltip.hide();
    this.helpOpen = false;
    this.modalHelpBtn.setAttribute('aria-expanded', 'false');
    this.modalHelpPopover.hidden = true;
    this.peekBtn = null;
  }

  showTacticList(
    catalysts: readonly CatalystId[],
    tempCatalysts: readonly TempCatalystId[] = [],
  ): void {
    const body: HTMLElement[] = [];
    const nextPreview = this.state ? getNextWavePreview(this.state) : null;
    if (nextPreview) {
      body.push(createWavePreviewElement(nextPreview, this.previewTooltip));
    }
    const activeIds = [...catalysts, ...tempCatalysts];
    if (activeIds.length === 0) {
      body.push(
        makeEl(
          'p',
          undefined,
          'No catalysts yet. Clear a wave in endless and choose a tactic to start your build.',
        ),
      );
    } else {
      body.push(
        makeEl(
          'p',
          undefined,
          'Catalysts for this run. Temporary catalysts expire when the current wave ends. Commands affect live dice only; commands and field cards are one-time effects. More pips = rarer.',
        ),
      );
      const list = makeEl('div', 'upgrade-list');
      for (const id of activeIds) {
        const def = getTacticDef(id);
        const item = makeEl('div', 'upgrade-list-item');
        const head = makeEl('div', 'upgrade-list-head');
        head.append(
          createBuffIcon(TACTIC_BUFF_ICON[id], 'upgrade-list-icon is-svg'),
          makeEl('span', 'upgrade-list-name', def.name),
          makeEl('span', 'upgrade-list-category', TACTIC_CATEGORY_LABELS[def.category]),
          createRarityPips(def.rarity, true),
        );
        const description = makeEl('span', 'upgrade-list-desc');
        description.append(buildTacticDescription(def.description));
        item.append(head, description);
        list.append(item);
      }
      body.push(list);
    }
    this.showModal({
      title: 'Current catalysts',
      body,
      actions: [{ label: 'Close', variant: 'secondary', onClick: () => {} }],
      dismissible: true,
    });
  }

  showModal(config: ModalConfig): void {
    this.hideBannerNow();
    this.resetModalTransientState();
    this.modalHeader.append(this.modalSubtitleRow);
    this.modalCard.insertBefore(this.modalHelpPopover, this.modalBody);
    this.modalTitle.textContent = config.title;
    this.modalSubtitle.textContent = config.subtitle ?? '';
    this.modalSubtitle.hidden = !config.subtitle;
    this.modalHelpBtn.hidden = !config.helpText;
    this.modalHelpPopover.textContent = config.helpText ?? '';
    this.modalHelpPopover.hidden = true;
    this.modalSubtitleRow.hidden = !(config.subtitle || config.helpText);

    this.modalBody.replaceChildren();
    for (const node of config.body) {
      this.modalBody.append(node);
    }
    this.modalFooter.replaceChildren();
    if (config.footer && config.footer.length > 0) {
      for (const node of config.footer) {
        this.modalFooter.append(node);
      }
      this.modalFooter.hidden = false;
    } else {
      this.modalFooter.hidden = true;
    }
    this.modalActions.replaceChildren();
    this.modalDismissible = config.dismissible === true;
    this.modal.className = config.modalClass ? `modal ${config.modalClass}` : 'modal';
    this.modalCard.className = config.cardClass
      ? `modal-card ${config.cardClass}`
      : 'modal-card';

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
    this.modalCard.scrollTop = 0;
    firstButton?.focus({ preventScroll: true });
  }

  hideModal(): void {
    this.resetModalTransientState();
    this.modal.hidden = true;
    this.modalBody.replaceChildren();
    this.modalFooter.replaceChildren();
    this.modalFooter.hidden = true;
    this.modalActions.replaceChildren();
    this.modalTitle.textContent = '';
    this.modalSubtitle.textContent = '';
    this.modalSubtitle.hidden = true;
    this.modalSubtitleRow.hidden = true;
    this.modalHelpBtn.hidden = true;
    this.modalHelpPopover.textContent = '';
    this.modalHelpPopover.hidden = true;
    this.modal.className = 'modal';
    this.modalCard.className = 'modal-card';
    this.modalDismissible = false;
  }

  showHelp(): void {
    const list = makeEl('ol', 'rules-list');
    const tierText = TIER_UNLOCKS.map((unlock) => `${unlock.level}+: ${unlock.name}`).join(' · ');
    list.append(
      ruleItem('Rack:', 'the rack holds up to three ready dice. Drag a die from a rack slot onto a highlighted mint deploy cell to place it, or tap the slot to select it and then tap a mint cell. Placed dice take a turn. Empty slots fill one at a time, taking 3 turns each; the empty slot closest to finishing fills next. A slot shows only progress until its new die is ready. Tactics like Rack Surge and Loaded Dice can fill rack slots. In Endless, the field can hold at most 6 live dice until Field Expansion raises the cap; merge or clear dice to make room.'),
      ruleItem('Swipe:', 'a short drag moves one cell into an empty cell or into an enemy to attack, even when an equal die lies farther along that row or column. Drag beyond the die\'s movement reach in a direction to merge with an equal die along that row or column (the destination rises by 1 level and repairs to full HP, so two 2s make a 3); if no move or attack is possible, a short drag into an equal die still merges. When several equal dice line up, drag to the nearer or farther one to choose which merge you get; in endless every die can leapfrog an adjacent die or the Core by default. Diagonal drags target diagonal strikes, never row or column merges. Stride moves in a straight line up to its distance; only walls block its path, and the landing cell must be free. Crossing friendly dice or the Core triggers Leapfrog; crossing enemies normally does not, though Giant Leap lets a 2-cell jump hop an enemy and count as a Leapfrog. The 2-cell default Leapfrog is free; other multi-cell Stride moves spend a pre-existing charge. Stride 3, Diagonal, and Pierce charges come from temporary tactics; Core Stride and Corner Stride grant Stride 5 while standing there, and Corner Cut lets corner dice move one cell diagonally. Puzzles and the lab keep fixed level tiers.'),
      ruleItem('Inspect:', 'tap any enemy or die for a concise tooltip: stats and gimmick for enemies, or a die\'s temporary buffs and move/attack charges (fixed unlocks in puzzles and the lab). Buff icons and numbers also appear directly over dice on the board; the HUD tray lists catalysts, commands, and field cards in pick order as history stamps (periodic catalysts show a progress chip and once-per-wave catalysts show a checkmark once used this wave); the ✦ button lists your catalysts and active temporary catalysts. The wave-clear upgrade pick and Current catalysts list show the next wave\'s enemy kinds and counts; hover or focus an enemy portrait for its stats. Hover or focus a catalyst chip to preview its affected tiles and effect icons on the board.'),
      ruleItem('Tap to target:', 'tap a die to show every legal target, then tap a highlighted cell. Tap-to-target is needed for diagonal strikes and piercing attacks at range; mint attack rings mean the enemy deals no return damage.'),
      ruleItem('Stats:', 'a die\'s level is its maximum HP. In endless every die deals 1 base damage, while buffs and catalysts add power — Heavy Pips gives level 3+ dice +1 power, Reinforced Pips gives level 4+ dice +1, Titan Pips gives level 5+ dice +1, Last Stand gives a die at 1 HP +2 power, and Wounded Pips gives +1 power per 2 missing HP (rounded up); Lone Wolves and Pack Tactics add +1 power at 3 or fewer and 6 or more live dice. Damage dims a die\'s pips but never lowers its attack. Puzzles, the lab, and Classic keep attack equal to level (Classic caps at Lv6 and merging two Lv6 dice repairs one to full HP). An enemy\'s sword number is its attack; the small segmented bar above its badge is its HP, one segment per HP. Wounded enemies still hit at full attack.'),
      ruleItem('Attack timing:', 'attacking an enemy whose counter is 2+ is safe: it is not acting this turn, so it deals no return damage. Attacking a pulsing-1 enemy is safe if your die stands outside its marked attack path or lane; if your die is in that direction, it counterattacks at full attack and still acts this turn if it survives.'),
      ruleItem('Clock:', 'every merge, move, attack, placement, or Wait is one turn. Enemy counters and rack fill progress tick down each turn; at 0 the enemy acts. Multi-turn enemies start with staggered counters, so some act sooner than others. Stunned enemies (swirl eyes) skip their action, show no countdown, intent, or danger preview, and wake with a fresh countdown and plan after the stun expires. Player-applied stuns survive the immediate enemy phase and then count down, so player-applied Stun N skips N+1 enemy phases; Rhino self-stuns keep their normal duration. Mass-stun effects (Head Start, Core Surge, Renewal, Into the Breach, and Tactical Reserve) stun all enemies for 1–2 turns, stack additively, and trigger Concussive Shock; Kill Chain instead stuns only enemies 8-adjacent to each killed enemy. Recursive Kill Chain/Concussive Shock chains are allowed and terminate because each recursive shock kill removes an enemy. Arrows, rays, lanes, and red danger tiles preview what happens after your next turn.'),
      ruleItem('Undo:', 'press Undo beside Wait or Ctrl/Cmd+Z to rewind the last full turn — your action and the enemy response, including rack progress and RNG. Up to 100 turns are kept per run, and history clears when you restart or switch modes. Undo also cancels a turn that is still resolving, and is available after a puzzle failure, victory, or defeat. The tactic pick belongs to the wave-clearing turn; undoing while the pick-3 modal is open or after choosing returns to before that turn and discards the pick.'),
      ruleItem('Enemies:', 'All walker enemies (Grunt, Brute, Runner, Crawler, Dasher, Torch, Toxic, Bomb Dropper, Mother, Teleporter) attack any die within 2 path steps regardless of odds when that die is strictly closer than the Core; if the Core is the same distance or closer, they go for the Core. Beyond that range, Grunt and Brute hunt dice they can beat while Runners rush the Core. Dashers cover two cells per action. Strikers are diagonal walkers: they move and attack only diagonally and can slip past adjacent units. Gunners fire along a straight line at the first die or the Core; with no shot they reposition toward a firing line on the nearest die (or the Core as a fallback), and gunners, launchers, and Flame Throwers prefer spawn cells outside the Core column. Launchers fire a straight projectile that must be blocked — it dies on contact. Torches leave fire where they walk; Toxics leave a poison cloud when defeated. Bomb Droppers leave a timed bomb on death. Flame Throwers shoot like gunners and ignite their whole lane for 2 turns. Tridents hit the three cells in front of them. Cross enemies hit all four adjacent cells. Mothers spawn Runners in free orthogonal neighbors on death. Teleporters leap to a random free cell in the top two rows when damaged but still alive. Rhinos charge one cell straight per action until a wall stops them, then rest 1-2 turns and turn. New enemy spawns never overlap your dice and relocate above or beside them to stay inside the top third of the board. Wave and surge spawns enter on top-third edge cells and never on the row directly above the deploy zone; if the top third is full, a spawn spills into the next free row below, still never the deploy-adjacent row.'),
      ruleItem('Hazards:', 'fire lasts 2 turns and hurts a die that enters it; poison lasts 4 turns and hurts dice standing in it at the end of the enemy phase. Bombs explode after 3 turns in a radius-2 cross; their blast is shown with red diagonal danger stripes. Hazards never hurt enemies and clear when a wave ends.'),
      ruleItem('Terrain:', 'void tiles cannot be moved or placed on, but projectiles, shots, flame, pierce, and bomb blasts pass over them. Walls cannot be moved or placed on and also stop projectiles, shots, flame, pierce, bomb blast arms, and Stride. Void can be crossed during Stride but not landed on.'),
      ruleItem('Endless tactics:', 'in endless, clearing a wave opens a 3-card pick-1 tactic draft in place of the next wave. Every die deals 1 base damage; spells and catalysts add power, including Heavy Pips (level 3+ dice +1), Reinforced Pips (level 4+ dice +1), Titan Pips (level 5+ dice +1), Last Stand (1 HP: +2 power), Wounded Pips (+1 power per 2 missing HP, rounded up), and stronger Leapfrog rewards (Momentum/Shockwave +2, Vitality heal 3, plus stride-granting Step/Relay). Catalysts are unique persistent trigger rules; temporary catalysts are repeatable wave-scoped rules that affect every current and later die until the wave ends (Warpath +2 power on every attack, Ironhide grants Resist 1, Sanguine Rite heals 2 HP on damaging attacks); commands and field cards are repeatable one-time effects (Field Expansion is a very common repeatable Field card that raises the max live dice on the field by 1, starting from 6), and command power scales by rarity (Common +2, Rare +5). Commands only affect live dice currently on the field. Commands include Plated Edge (+1 next-attack power per 2 Armor a die currently has), Trident Strike (next attack hits the 3-cell Trident shape), Spin Slash (next attack hits all 8 adjacent enemies), and Outpost (places a permanent extra deploy spot in the middle or top third, repeatable). Rarity pips run from one (Common) to three (Epic) with an Epic glow; each draft guarantees at least one catalyst and one non-catalyst while those pools remain, with rarity weighting. Catalysts can reward attacking outside an enemy\'s locked path (Backstab, Opportunist) or inside it (Brawler, Toe to Toe, Press Forward, Into the Breach). Merge Blast deals 2 damage to enemies adjacent to a merge, and Clean Slate destroys all live dice and fills every rack slot with a 4; Dirty Slate clears ready rack dice and gives all lowest-level live dice +1 next-attack power per cleared die. Head Start, Core Surge, Renewal, Into the Breach, and Tactical Reserve stun all enemies for 1–2 turns instead of granting extra actions, while Kill Chain stuns only enemies 8-adjacent to each killed enemy. Most buffs stay on dice until consumed; a next-turn buff such as Merge Pulse expires after the very next player turn if unused. Rampage only works on level 1 dice: +1 power per consecutive attack, reset on any turn without an attack, on merge, or on leveling up. Combat Experience promotes a level 1 die to level 2 and heals it to full on its first direct kill. Care packages from Supply Drop or Air Drop land on random free tiles; reaching one pauses for a 3-Command pick, with Air Drop excluded from package contents. Leapfrog Quake hits the landing row for a sideways leap or the landing column for a vertical leap, travelling both ways until walls; Merge Fault hits the full row or column and is stopped by walls. Chain Reaction makes enemies with max HP 3+ deal 1 damage to adjacent enemies on death, and such blasts can chain through other max HP 3+ deaths. Formation gives +1 power when an ally shares its row, column, or adjacent cell; Stride-By damages enemies crossed by a Stride; Rack Salvage advances the rack on friendly deaths; Giant Slayer gives level 1–2 dice +2 power against max HP 3+ enemies; Core Retribution damages adjacent enemies when the Core takes damage; Wave Mending heals live dice 1 HP on wave clear; Patient Edge gives a random bottom-row die +1 next-attack power on wait, and Sky Dive gives a random top-row die Stride 3 on wait. Formation catalysts work only while their shape stands: Siege Tower (vertical trio) deals 1 damage to enemies in adjacent tiles at enemy-phase start, Shield Wall (horizontal trio) gives members Armor 2, Battle Square (2x2) gives members +2 next-attack power, Encircle deals 2 damage to an enemy surrounded on all 4 sides each enemy phase (and immediately if an enemy enters a surround during the enemy phase), while all 4 corners hold dice Corner Might gives every die +2 next-attack power, and the first time in a wave all 4 corners hold dice Corner Bastion gives every die persistent Armor 3 (capped at 10 total from Corner Bastion; breaking the corners does not remove it). Formation Armor and power charges refresh at the end of each real enemy phase and vanish immediately when the shape breaks. Wild Merge lets the lowest-level live die merge once with any level, upgrading the higher level by 1. Deflect negates the next damaging hit per charge, Armor is a depleting pool that absorbs damage one-for-one and carries the remainder forward (capped at twice the die\'s level across its pool and formation Armor), and Resist reduces every incoming hit by its amount without depleting. Deflect resolves before Armor, then Resist; enemy attacks and projectiles use this order, while fire and poison hazards bypass Armor and Resist (Deflect still negates them). Merging dice keeps the higher of the two Armor totals instead of adding them. Stride moves in a line up to its distance: only walls block its path and the landing cell must be free. Crossing friendly dice or the Core triggers Leapfrog; crossing enemies normally does not, though Giant Leap lets a 2-cell jump hop an enemy and count as a Leapfrog; every crossed friendly die is hopped. The 2-cell default Leapfrog is free; other multi-cell Stride moves spend a pre-existing charge, and a newly granted Step charge cannot pay for that move. Diagonal and Pierce charges are spent only by those attacks. Family mastery catalysts double the numeric effects of their catalyst family: Formation Doctrine doubles Formation, Siege Tower, Shield Wall, Battle Square, Encircle, Corner Bastion, Corner Might, Linked Pips, and Shoulder to Shoulder; Leapfrog Mastery doubles Leapfrog Momentum/Shockwave/Vitality/Step/Relay/Quake/Rhythm; Merge Mastery doubles Merge Pulse/Blast/Fault/Deflect/Tempering/Concussive Merge; and Reaper\'s Doctrine doubles Executioner\'s Chain, Soul Harvest, Death Throes, Vengeance, Killer\'s Stride, Intimidating Kill, Chain Reaction, and Kill Chain. Inspiring Orders adds +1 to every combat buff and ability charge granted by a Command. Lone Wolves gives every die +1 power at 3 or fewer live dice, Pack Tactics gives +1 power at 6 or more live dice, and Scattered Steps lets every die move and attack diagonally at 3 or fewer live dice without spending diagonal charges. Reinforcements places a level 1 die on a random free deploy tile at wave start while below the field-dice cap. Six-Shooter makes level 6+ dice fire a 2-damage, 4-cell projectile after any move in the movement direction; it passes friendly dice and stops at the first enemy or wall. Cornered Fury is offered only with 3 or fewer live dice and grants all dice +1 next-attack power and Deflect 1; Phalanx is offered only with 6 or more live dice and grants all dice Armor 1. No automatic level-based unlocks apply in endless. Additional catalysts: Ember Trail makes level 2+ dice leave player-owned fire (1 damage, 2 turns) on the origin and crossed cells, never the landing cell; enemies entering or standing in it at enemy-phase start are burned and dice are not. Extended Reach makes Pierce attacks reach 1 cell further. Giant Leap lets a 2-cell leap hop enemies as if they were dice and counts as a Leapfrog. Air Mail drops a care package on the origin of the first Leapfrog each wave. Leapfrog Rhythm grants a random live die 1 Stride charge every third Leapfrog. Core Boost raises the jumper by 1 level (HP set to the new level) on the first Leapfrog over the Core each wave. Concussive Merge stuns enemies in the 4 adjacent cells for 1 turn on merge; player-applied stuns survive the immediate enemy phase, so Stun N skips N+1 enemy phases. Tempering grants a random live die Armor 2 every third merge. Linked Pips connects consecutive level 3+ dice in a row or column when no wall lies between them; the cells between form a persistent beam that deals 1 damage when an enemy enters it or at enemy-phase start. Toppling splashes half (minimum 1) of direct attack damage to 8-adjacent enemies without chaining. Shoulder to Shoulder gives Armor 1 to dice 4-adjacent to another die, refreshed each enemy phase while adjacent. Centerpiece makes the grid-center tile add +1 next-attack power and +1 Armor at the start of each player turn while a die stands on it, stacking until the die leaves. Concussive Shock makes player-caused stuns (including re-stuns and the teleporter reaction) deal 1 damage; Rhino self-stuns do not. Recursive Kill Chain/Concussive Shock chains are allowed and terminate because each recursive shock kill removes an enemy. Roll Call spawns a level 1 die on a free deploy tile whenever no dice remain on the field. Core Cannon fires up the Core column on every Wait for 2 damage to the first enemy, stopped by walls. Fresh Roll grants a random live die +1 next-attack power whenever any rack slot becomes ready, including field cards and Rack Salvage. Drill Sergeant adds +ceil(die level/2) to Command grants of next-attack power, Armor, or Stride charges per affected die. Double Trouble makes merges also trigger Leapfrog catalysts and Leapfrogs also trigger Merge catalysts, advancing both counters. War Drums gives dice within 2 tiles of a killed enemy +2 power on the next turn. Razor Plate deals 1 damage to each enemy 8-adjacent to a die whenever that die gains Armor.'),
      ruleItem('Classic:', `Classic is the pared-down mode: no tactics, drafts, catalysts, commands, buffs, bosses, or twists. Every die uses its level as both maximum HP and attack power, up to level ${CLASSIC_BALANCE.maxDieLevel}; merging two Lv${CLASSIC_BALANCE.maxDieLevel} dice leaves one Lv${CLASSIC_BALANCE.maxDieLevel} die at full HP. All dice can Leapfrog; Lv3 unlocks Diagonal strike, Lv4 unlocks Stride ${BALANCE.strideDistance}, Lv5 unlocks Resist 1, and Lv6 unlocks Pierce ${BALANCE.pierceLength}. Surges spawn on a ${CLASSIC_BALANCE.spawnInterval}-turn clock (${CLASSIC_BALANCE.lateSpawnInterval} turns from Surge ${CLASSIC_BALANCE.lateSpawnFromCycle + 1}); clearing the board fast-forwards the clock to ${CLASSIC_BALANCE.clearFastForwardTurns} turn, and spawning waits while the live cap is full. The board grows from 3×5 to 5×6 before Surge ${CLASSIC_BALANCE.growth[0].cycle + 1}, and to 7×8 before Surge ${CLASSIC_BALANCE.growth[1].cycle + 1}. Only Grunt, Runner, Crawler, Dasher, Striker, Gunner, Launcher, and Brute appear; Crawler is 1 HP / 1 attack / 2 countdown and Brute is 5 HP / 4 attack in Classic. The Core starts at ${CLASSIC_BALANCE.coreHp} HP and never heals; the run ends when it reaches 0. Enemies cannot move into a cell where a die was defeated until the next turn.`),
      ruleItem('Puzzle & lab tiers:', `puzzles and the lab keep fixed, cumulative level unlocks — ${tierText}. Jump level 2: over an adjacent die or the Core. Diagonal level 3: diagonal attacks. Pierce level 4: cardinal attacks hit every enemy in the next ${BALANCE.pierceLength} cells and advance to the chosen target if it dies. Resist level 6: each incoming hit is reduced by 1. Stride level 8: move ${BALANCE.strideDistance} cells in a line; only walls block and the landing cell must be free.`),
      ruleItem('Core:', 'when an enemy reaches the Core it deals its attack; gunners and projectiles can also hit the Core from range. If the Core reaches 0 HP the run ends.'),
      ruleItem('Debug mode:', 'the topbar bug button toggles a sandbox mode: wave clear/victory is paused, and a debug panel appears above the controls. Choose any upgrade from the full catalog (catalysts are granted permanently; temporary catalysts activate until this wave ends; commands and field cards apply immediately), pick any enemy then tap a free cell to spawn it, or pick a die level from 1–6 to tap-place it on any free non-wall cell. You can also drag a die level chip onto the board. The "Can\'t lose" toggle is remembered across reloads; while on, the Core floors at 1 HP instead of being defeated. Debug actions cost no turn and do not fire placement effects.'),
      ruleItem('Goal:', 'survive the endless waves. In endless, clear each wave, then pick one tactic from three offers to shape your build; permanent catalysts stay with you for the run, temporary catalysts expire when the wave ends, and one-time tactics can be repeated. New enemy types unlock in a different seeded order each run; every third wave is a boss wave, and later waves add seeded twists. The board grows before Wave 5 and again before Wave 13. Merge or place dice to build strength while the rack refills over turns.'),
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
      body: [
        makeEl(
          'p',
          undefined,
          'This restarts the current run from its starting conditions and clears undo history.',
        ),
      ],
      actions: [
        { label: 'Keep playing', variant: 'secondary', onClick: () => {} },
        { label: 'Restart', variant: 'coral', onClick: onConfirm },
      ],
      dismissible: true,
    });
  }

  showEnd(
    state: GameState,
    onPlayAgain: () => void,
    onOpenModes?: () => void,
    onUndo?: () => void,
  ): void {
    const puzzle = isPuzzleMode(state);
    const lab = isLabMode(state);
    const classic = isClassicMode(state);
    const victory = state.phase === 'victory';
    const title = puzzle
      ? victory
        ? 'Puzzle solved!'
        : 'Puzzle failed'
      : victory
        ? lab
          ? 'Lab cleared!'
          : 'Core saved!'
        : 'Core cracked';
    const puzzleDiceLost = state.puzzleDiceLost ?? 0;
    const message = puzzle
      ? victory
        ? `You cleared ${state.puzzleTitle ?? 'the puzzle'} in ${state.actionsTaken} ${
            state.actionsTaken === 1 ? 'turn' : 'turns'
          } with the Core untouched.`
        : 'Puzzles fail when the Core takes damage — losing dice is allowed. Try a different line.'
      : classic
        ? `The Core cracked on Surge ${state.waveIndex + 1} after ${state.actionsTaken} ${
            state.actionsTaken === 1 ? 'turn' : 'turns'
          }.`
        : victory
          ? lab
            ? 'You cleared the lab.'
            : `You survived ${state.waveIndex + 1} waves with ${state.core.hp} HP left.`
          : `You fell on Wave ${state.waveIndex + 1} after clearing ${state.waveIndex} ${
              state.waveIndex === 1 ? 'wave' : 'waves'
            }.`;

    const stats = makeEl('div', 'result-stats');
    const biggestDie = state.dice.reduce((max, die) => Math.max(max, die.level), 0);
    if (puzzle) {
      stats.append(
        statBox('Turns taken', String(state.actionsTaken)),
        statBox('Core HP', `${state.core.hp} / ${state.core.maxHp}`),
        statBox('Biggest die', biggestDie > 0 ? String(biggestDie) : '—'),
        statBox('Dice lost', String(puzzleDiceLost)),
      );
    } else if (classic) {
      stats.append(
        statBox('Surge reached', String(state.waveIndex + 1)),
        statBox('Turns taken', String(state.actionsTaken)),
        statBox('Core HP', `${state.core.hp} / ${state.core.maxHp}`),
        statBox('Biggest die', biggestDie > 0 ? String(biggestDie) : '—'),
      );
    } else {
      const wavesCleared = victory ? state.waveIndex + 1 : state.waveIndex;
      stats.append(
        statBox('Waves cleared', String(wavesCleared)),
        statBox('Turns taken', String(state.actionsTaken)),
        statBox('Core HP', `${state.core.hp} / ${state.core.maxHp}`),
        statBox('Biggest die', biggestDie > 0 ? String(biggestDie) : '—'),
      );
    }

    const actions: ModalButton[] = [];
    if (puzzle && onOpenModes) {
      actions.push({ label: 'Puzzle list', variant: 'secondary', onClick: onOpenModes });
    }
    if (onUndo) {
      actions.push({ label: 'Undo last turn', variant: 'secondary', onClick: onUndo });
    }
    actions.push({
      label: puzzle ? (victory ? 'Replay puzzle' : 'Retry puzzle') : 'Play again',
      variant: victory ? 'primary' : 'coral',
      onClick: onPlayAgain,
    });

    const body: HTMLElement[] = [makeEl('p', undefined, message), stats];
    if (puzzle && victory) {
      body.push(
        makeEl(
          'p',
          'result-note',
          puzzleDiceLost === 0
            ? 'Perfect — no dice lost!'
            : `Dice lost: ${puzzleDiceLost}. The Core is what matters.`,
        ),
      );
    }
    this.showModal({
      title,
      body,
      actions,
      dismissible: false,
    });
  }
}

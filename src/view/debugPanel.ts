import { DEBUG_MAX_DIE_LEVEL, ENEMY_STATS } from '../game/balance';
import type { EnemyKind } from '../game/types';
import { createUiIcon } from './uiIcons';

const ENEMY_ORDER: readonly EnemyKind[] = [
  'grunt',
  'runner',
  'crawler',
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

const DIE_LEVELS: readonly number[] = Array.from(
  { length: DEBUG_MAX_DIE_LEVEL },
  (_, index) => index + 1,
);

export interface DebugPanelCallbacks {
  onSelect: (kind: EnemyKind | null) => void;
  onClear: () => void;
  onToggleCantLose: (enabled: boolean) => void;
  onToggleCounterattack: (enabled: boolean) => void;
  onChooseUpgrade: () => void;
  onSelectDieLevel: (level: number | null) => void;
  onDieDragStart: (level: number) => void;
  onDieDragMove: (level: number, clientX: number, clientY: number) => void;
  onDieDrop: (level: number, clientX: number, clientY: number) => void;
  onDieDragCancel: () => void;
  isBusy?: () => boolean;
}

interface DieDrag {
  level: number;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

function createDieFace(value: number): HTMLElement {
  const face = document.createElement('span');
  face.className = 'debug-die-face';
  face.dataset.value = String(value);
  face.setAttribute('aria-hidden', 'true');
  face.textContent = String(value);
  return face;
}

export class DebugPanel {
  private readonly root: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly upgradeBtn: HTMLButtonElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly cantLoseBtn: HTMLButtonElement;
  private readonly counterattackBtn: HTMLButtonElement;
  private readonly buttons = new Map<EnemyKind, HTMLButtonElement>();
  private readonly diceButtons = new Map<number, HTMLButtonElement>();
  private readonly callbacks: DebugPanelCallbacks;
  private selected: EnemyKind | null = null;
  private selectedDieLevel: number | null = null;
  private dieDrag: DieDrag | null = null;
  private cantLose = true;
  private counterattack = false;
  private enabled = false;

  constructor(callbacks: DebugPanelCallbacks) {
    this.callbacks = callbacks;
    this.root = requireEl('debug-panel');
    this.hint = requireEl('debug-hint');
    this.upgradeBtn = requireEl<HTMLButtonElement>('debug-upgrade-btn');
    this.clearBtn = requireEl<HTMLButtonElement>('debug-clear-btn');
    this.cantLoseBtn = requireEl<HTMLButtonElement>('debug-cantlose-btn');
    this.counterattackBtn = requireEl<HTMLButtonElement>('debug-counterattack-btn');
    const enemyList = requireEl('debug-enemy-list');
    const diceList = requireEl('debug-dice-list');

    this.upgradeBtn.addEventListener('click', () => {
      if (this.enabled && !(this.callbacks.isBusy?.() ?? false)) {
        this.callbacks.onChooseUpgrade();
      }
    });

    for (const kind of ENEMY_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'debug-enemy-btn';
      button.dataset.kind = kind;
      button.setAttribute('aria-pressed', 'false');
      const icon = document.createElement('span');
      icon.className = 'debug-enemy-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.append(createUiIcon('enemy'));
      const label = document.createElement('span');
      label.className = 'debug-enemy-name';
      label.textContent = ENEMY_STATS[kind].name;
      button.append(icon, label);
      button.addEventListener('click', () => {
        if (!this.enabled || (this.callbacks.isBusy?.() ?? false)) {
          return;
        }
        const next = this.selected === kind ? null : kind;
        this.selected = next;
        this.render();
        this.callbacks.onSelect(next);
      });
      this.buttons.set(kind, button);
      enemyList.append(button);
    }

    for (const level of DIE_LEVELS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'debug-die-btn';
      button.dataset.level = String(level);
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', `Debug die level ${level}`);
      button.title = `Level ${level} die — tap to arm or drag onto the board`;
      button.append(createDieFace(level));
      button.addEventListener('pointerdown', (event) => this.handleDiePointerDown(level, event));
      button.addEventListener('click', (event) => {
        if (
          event.detail !== 0 ||
          !this.enabled ||
          (this.callbacks.isBusy?.() ?? false)
        ) {
          return;
        }
        this.toggleDieLevel(level);
      });
      this.diceButtons.set(level, button);
      diceList.append(button);
    }

    this.clearBtn.addEventListener('click', () => {
      if (this.enabled && !(this.callbacks.isBusy?.() ?? false)) {
        this.callbacks.onClear();
      }
    });
    this.cantLoseBtn.addEventListener('click', () => {
      if (!this.enabled || (this.callbacks.isBusy?.() ?? false)) {
        return;
      }
      const next = !this.cantLose;
      this.cantLose = next;
      this.render();
      this.callbacks.onToggleCantLose(next);
    });
    this.counterattackBtn.addEventListener('click', () => {
      if (!this.enabled || (this.callbacks.isBusy?.() ?? false)) {
        return;
      }
      const next = !this.counterattack;
      this.counterattack = next;
      this.render();
      this.callbacks.onToggleCounterattack(next);
    });

    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.render();
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) {
      return;
    }
    this.enabled = enabled;
    this.root.hidden = !enabled;
    if (!enabled && this.selected !== null) {
      this.selected = null;
      this.callbacks.onSelect(null);
    }
    if (!enabled && this.selectedDieLevel !== null) {
      this.selectedDieLevel = null;
      this.callbacks.onSelectDieLevel(null);
    }
    this.render();
  }

  setSelected(kind: EnemyKind | null): void {
    this.selected = kind;
    this.render();
  }

  setSelectedDieLevel(level: number | null): void {
    this.selectedDieLevel = level;
    this.render();
  }

  setCantLose(enabled: boolean): void {
    this.cantLose = enabled;
    this.render();
  }

  setCounterattack(enabled: boolean): void {
    this.counterattack = enabled;
    this.render();
  }

  private render(): void {
    this.root.hidden = !this.enabled;
    for (const [kind, button] of this.buttons) {
      const active = this.enabled && this.selected === kind;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = !this.enabled;
    }
    this.upgradeBtn.disabled = !this.enabled;
    for (const [level, button] of this.diceButtons) {
      const active = this.enabled && this.selectedDieLevel === level;
      const dragging = this.enabled && this.dieDrag?.active === true && this.dieDrag.level === level;
      button.classList.toggle('is-selected', active);
      button.classList.toggle('is-dragging', dragging);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = !this.enabled;
    }
    this.clearBtn.disabled = !this.enabled;
    this.cantLoseBtn.disabled = !this.enabled;
    this.cantLoseBtn.classList.toggle('is-active', this.enabled && this.cantLose);
    this.cantLoseBtn.setAttribute('aria-pressed', String(this.enabled && this.cantLose));
    this.counterattackBtn.disabled = !this.enabled;
    this.counterattackBtn.classList.toggle('is-active', this.enabled && this.counterattack);
    this.counterattackBtn.setAttribute('aria-pressed', String(this.enabled && this.counterattack));
    if (this.selected) {
      this.hint.textContent = `Tap a free cell to spawn ${ENEMY_STATS[this.selected].name}.`;
    } else if (this.selectedDieLevel !== null) {
      this.hint.textContent = `Tap a free cell to place a Lv${this.selectedDieLevel} die, or drag a level onto the board.`;
    } else {
      this.hint.textContent =
        'Choose an upgrade, pick an enemy or die level, or drag a die level to a free cell.';
    }
  }

  private handleDiePointerDown = (level: number, event: PointerEvent): void => {
    if (
      event.button !== 0 ||
      !this.enabled ||
      (this.callbacks.isBusy?.() ?? false) ||
      this.dieDrag !== null
    ) {
      return;
    }
    event.preventDefault();
    const button = this.diceButtons.get(level);
    this.dieDrag = {
      level,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
    try {
      button?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional; window listeners still track the drag.
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const drag = this.dieDrag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active && Math.hypot(dx, dy) >= 8) {
      drag.active = true;
      this.diceButtons.get(drag.level)?.classList.add('is-dragging');
      this.callbacks.onDieDragStart(drag.level);
    }
    if (!drag.active) {
      return;
    }
    event.preventDefault();
    this.callbacks.onDieDragMove(drag.level, event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const drag = this.dieDrag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    this.dieDrag = null;
    const button = this.diceButtons.get(drag.level);
    button?.classList.remove('is-dragging');
    try {
      button?.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture release failures.
    }
    if (drag.active) {
      this.callbacks.onDieDrop(drag.level, event.clientX, event.clientY);
      return;
    }
    this.toggleDieLevel(drag.level);
  };

  private toggleDieLevel(level: number): void {
    const next = this.selectedDieLevel === level ? null : level;
    this.selectedDieLevel = next;
    this.render();
    this.callbacks.onSelectDieLevel(next);
  }

  private handlePointerCancel = (event: PointerEvent): void => {
    const drag = this.dieDrag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    this.dieDrag = null;
    this.diceButtons.get(drag.level)?.classList.remove('is-dragging');
    if (drag.active) {
      this.callbacks.onDieDragCancel();
    }
  };
}

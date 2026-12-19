import { ENEMY_STATS } from '../game/balance';
import type { EnemyKind } from '../game/types';
import { getEnemyIcon } from './tooltip';

const ENEMY_ORDER: readonly EnemyKind[] = [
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

export interface DebugPanelCallbacks {
  onSelect: (kind: EnemyKind | null) => void;
  onClear: () => void;
  onToggleCantLose: (enabled: boolean) => void;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

export class DebugPanel {
  private readonly root: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly cantLoseBtn: HTMLButtonElement;
  private readonly buttons = new Map<EnemyKind, HTMLButtonElement>();
  private readonly callbacks: DebugPanelCallbacks;
  private selected: EnemyKind | null = null;
  private cantLose = true;
  private enabled = false;

  constructor(callbacks: DebugPanelCallbacks) {
    this.callbacks = callbacks;
    this.root = requireEl('debug-panel');
    this.hint = requireEl('debug-hint');
    this.clearBtn = requireEl<HTMLButtonElement>('debug-clear-btn');
    this.cantLoseBtn = requireEl<HTMLButtonElement>('debug-cantlose-btn');
    const list = requireEl('debug-enemy-list');

    for (const kind of ENEMY_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'debug-enemy-btn';
      button.dataset.kind = kind;
      button.setAttribute('aria-pressed', 'false');
      const icon = document.createElement('span');
      icon.className = 'debug-enemy-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = getEnemyIcon(kind);
      const label = document.createElement('span');
      label.className = 'debug-enemy-name';
      label.textContent = ENEMY_STATS[kind].name;
      button.append(icon, label);
      button.addEventListener('click', () => {
        if (!this.enabled) {
          return;
        }
        const next = this.selected === kind ? null : kind;
        this.selected = next;
        this.render();
        this.callbacks.onSelect(next);
      });
      this.buttons.set(kind, button);
      list.append(button);
    }

    this.clearBtn.addEventListener('click', () => {
      if (this.enabled) {
        this.callbacks.onClear();
      }
    });
    this.cantLoseBtn.addEventListener('click', () => {
      if (!this.enabled) {
        return;
      }
      const next = !this.cantLose;
      this.cantLose = next;
      this.render();
      this.callbacks.onToggleCantLose(next);
    });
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
    this.render();
  }

  setSelected(kind: EnemyKind | null): void {
    this.selected = kind;
    this.render();
  }

  setCantLose(enabled: boolean): void {
    this.cantLose = enabled;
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
    this.clearBtn.disabled = !this.enabled;
    this.cantLoseBtn.disabled = !this.enabled;
    this.cantLoseBtn.classList.toggle('is-active', this.enabled && this.cantLose);
    this.cantLoseBtn.setAttribute('aria-pressed', String(this.enabled && this.cantLose));
    if (this.selected) {
      this.hint.textContent = `Tap an empty cell to spawn ${ENEMY_STATS[this.selected].name}.`;
    } else {
      this.hint.textContent = 'Pick an enemy, then tap an empty cell.';
    }
  }
}

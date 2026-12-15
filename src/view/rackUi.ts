import { BALANCE } from '../game/balance';
import type { GameState } from '../game/types';

export interface RackUiCallbacks {
  getState: () => GameState;
  isBusy: () => boolean;
  onSelect: (slot: number) => void;
  onDragStart: (slot: number) => void;
  onDrop: (slot: number, clientX: number, clientY: number) => void;
  onDragCancel: () => void;
}

interface RackDrag {
  slot: number;
  pointerId: number;
  value: number;
  startX: number;
  startY: number;
  active: boolean;
  ghost: HTMLElement | null;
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
  face.className = 'die-preview rack-die-face';
  face.dataset.value = String(value);
  for (const key of ['a', 'b', 'c'] as const) {
    const pip = document.createElement('span');
    pip.className = `die-pip pip-${key}`;
    face.append(pip);
  }
  return face;
}

export class RackUi {
  private readonly root: HTMLElement;
  private readonly callbacks: RackUiCallbacks;
  private readonly slots: HTMLButtonElement[] = [];
  private selected: number | null = null;
  private drag: RackDrag | null = null;

  constructor(callbacks: RackUiCallbacks) {
    this.callbacks = callbacks;
    this.root = requireEl('dice-rack');
    for (let index = 0; index < BALANCE.rackSlots; index += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rack-slot is-empty';
      button.dataset.slot = String(index);
      button.addEventListener('pointerdown', (event) => this.handlePointerDown(index, event));
      this.slots.push(button);
      this.root.append(button);
    }
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
  }

  update(state: GameState, busy: boolean): void {
    const playing = state.phase === 'playing';
    for (let index = 0; index < this.slots.length; index += 1) {
      const button = this.slots[index];
      if (!button) {
        continue;
      }
      const slot = state.rack[index];
      const isEmpty = !slot || slot.die === null;
      button.disabled = busy || !playing || isEmpty;
      button.classList.toggle('is-ready', !isEmpty);
      button.classList.toggle('is-empty', isEmpty);
      button.classList.toggle('is-selected', this.selected === index && !isEmpty);
      button.replaceChildren();
      if (isEmpty) {
        const fill = slot ? slot.fillTurns : 0;
        const dots = document.createElement('span');
        dots.className = 'rack-fill-dots';
        for (let pip = 0; pip < BALANCE.rackFillTurns; pip += 1) {
          const dot = document.createElement('span');
          dot.className = `rack-fill-dot${pip < fill ? ' is-filled' : ''}`;
          dots.append(dot);
        }
        const caption = document.createElement('span');
        caption.className = 'rack-slot-caption';
        caption.textContent = `${fill}/${BALANCE.rackFillTurns}`;
        button.append(dots, caption);
        const remaining = BALANCE.rackFillTurns - fill;
        const label = `Empty rack slot ${index + 1}, fills in ${remaining} ${
          remaining === 1 ? 'turn' : 'turns'
        }`;
        button.setAttribute('aria-label', label);
        button.title = label;
      } else {
        const value = slot.die as number;
        button.append(createDieFace(value));
        const label = `Rack die ${value} in slot ${index + 1}`;
        button.setAttribute('aria-label', label);
        button.title = `${label} — drag to a mint cell or tap to select`;
      }
    }
  }

  setSelected(slot: number | null): void {
    this.selected = slot;
    this.slots.forEach((button, index) => {
      button.classList.toggle('is-selected', index === slot && button.classList.contains('is-ready'));
    });
  }

  private handlePointerDown = (slotIndex: number, event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    const state = this.callbacks.getState();
    if (this.callbacks.isBusy() || state.phase !== 'playing') {
      return;
    }
    const slot = state.rack[slotIndex];
    if (!slot || slot.die === null) {
      return;
    }
    event.preventDefault();
    this.drag = {
      slot: slotIndex,
      pointerId: event.pointerId,
      value: slot.die,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      ghost: null,
    };
    try {
      this.slots[slotIndex]?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional; window listeners still track the drag.
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active && Math.hypot(dx, dy) >= 8) {
      drag.active = true;
      const ghost = document.createElement('div');
      ghost.className = 'rack-drag-ghost';
      ghost.append(createDieFace(drag.value));
      document.body.append(ghost);
      drag.ghost = ghost;
      this.callbacks.onDragStart(drag.slot);
    }
    if (!drag.active) {
      return;
    }
    event.preventDefault();
    if (drag.ghost) {
      drag.ghost.style.left = `${event.clientX}px`;
      drag.ghost.style.top = `${event.clientY}px`;
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    this.drag = null;
    drag.ghost?.remove();
    try {
      this.slots[drag.slot]?.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture release failures.
    }
    if (drag.active) {
      this.callbacks.onDrop(drag.slot, event.clientX, event.clientY);
    } else {
      this.callbacks.onSelect(drag.slot);
    }
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    this.drag = null;
    drag.ghost?.remove();
    if (drag.active) {
      this.callbacks.onDragCancel();
    }
  };
}

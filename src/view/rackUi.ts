import { BALANCE } from '../game/balance';
import { getRackAvailability } from '../game/supply';
import type { GameState } from '../game/types';
import type { BlockedPlacementReason } from './placementFeedback';

export interface RackUiCallbacks {
  getState: () => GameState;
  isBusy: () => boolean;
  onSelect: (slot: number) => void;
  onBlockedPlacement: (reason: BlockedPlacementReason) => void;
  onDragStart: (slot: number) => void;
  onDragMove: (slot: number, clientX: number, clientY: number) => void;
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
    const fieldFull = getRackAvailability(state).reason === 'fieldFull';
    const fillTurns = BALANCE.rackFillTurns;
    for (let index = 0; index < this.slots.length; index += 1) {
      const button = this.slots[index];
      if (!button) {
        continue;
      }
      const slot = state.rack[index];
      const isEmpty = !slot || slot.die === null;
      const unavailable = busy || !playing || isEmpty || fieldFull;
      button.disabled = busy || !playing;
      button.setAttribute('aria-disabled', String(unavailable));
      button.tabIndex = unavailable ? -1 : 0;
      button.classList.toggle('is-ready', !isEmpty);
      button.classList.toggle('is-empty', isEmpty);
      button.classList.toggle('is-selected', this.selected === index && !isEmpty);
      button.classList.toggle('is-dragging', this.drag?.active === true && this.drag.slot === index);
      button.replaceChildren();
      if (isEmpty) {
        const fill = Math.min(fillTurns, slot ? slot.fillTurns : 0);
        const dots = document.createElement('span');
        dots.className = 'rack-fill-dots';
        for (let pip = 0; pip < fillTurns; pip += 1) {
          const dot = document.createElement('span');
          dot.className = `rack-fill-dot${pip < fill ? ' is-filled' : ''}`;
          dots.append(dot);
        }
        const caption = document.createElement('span');
        caption.className = 'rack-slot-caption';
        caption.textContent = `${fill}/${fillTurns}`;
        button.append(dots, caption);
        const remaining = Math.max(0, fillTurns - fill);
        const timing =
          remaining === 0
            ? 'fills next turn'
            : `fills in ${remaining} ${remaining === 1 ? 'turn' : 'turns'}`;
        const label = `Empty rack slot ${index + 1}, ${timing}`;
        button.setAttribute('aria-label', label);
        button.title = label;
      } else {
        const value = slot.die as number;
        button.append(createDieFace(value));
        const label = `Rack die ${value} in slot ${index + 1}`;
        button.setAttribute('aria-label', fieldFull ? `${label} (field full)` : label);
        button.title = fieldFull
          ? `Field at its ${state.maxFieldDice}-die limit — merge or clear dice to place`
          : `${label} — drag to a mint cell or tap to select`;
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
      event.preventDefault();
      this.callbacks.onBlockedPlacement('rackFilling');
      return;
    }
    if (getRackAvailability(state).reason === 'fieldFull') {
      event.preventDefault();
      this.callbacks.onBlockedPlacement('fieldFull');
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
      this.slots[drag.slot]?.classList.add('is-dragging');
      this.callbacks.onDragStart(drag.slot);
    }
    if (!drag.active) {
      return;
    }
    event.preventDefault();
    this.callbacks.onDragMove(drag.slot, event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    this.drag = null;
    this.slots[drag.slot]?.classList.remove('is-dragging');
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
    this.slots[drag.slot]?.classList.remove('is-dragging');
    if (drag.active) {
      this.callbacks.onDragCancel();
    }
  };
}

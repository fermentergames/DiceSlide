import { findDieAt } from '../game/grid';
import {
  getMergeHighlights,
  getValidAttackTargets,
  getValidMoveTargets,
} from '../game/selectors';
import type { GameState, Pos } from '../game/types';
import type { BoardRenderer } from './boardRenderer';

export interface InputCallbacks {
  getState: () => GameState;
  isBusy: () => boolean;
  onSwipe: (from: Pos, to: Pos) => void;
  onCellTap: (pos: Pos) => void;
}

export class BoardInput {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: BoardRenderer;
  private readonly callbacks: InputCallbacks;

  private pointerId: number | null = null;
  private dragFrom: Pos | null = null;
  private dragDieId: number | null = null;
  private startX = 0;
  private startY = 0;

  constructor(canvas: HTMLCanvasElement, renderer: BoardRenderer, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.callbacks = callbacks;

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (this.callbacks.isBusy() || this.pointerId !== null) {
      return;
    }
    const state = this.callbacks.getState();
    if (state.phase !== 'playing') {
      return;
    }
    const pos = this.renderer.posFromClient(event.clientX, event.clientY, state);
    if (!pos) {
      return;
    }

    if (state.pendingRoll) {
      this.callbacks.onCellTap(pos);
      return;
    }

    const die = findDieAt(state.dice, pos);
    if (!die) {
      return;
    }

    event.preventDefault();
    this.pointerId = event.pointerId;
    this.dragFrom = pos;
    this.dragDieId = die.id;
    this.startX = event.clientX;
    this.startY = event.clientY;
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nice-to-have; dragging still works without it.
    }
    this.emitDrag(state, 0, 0);
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId || !this.dragFrom || this.dragDieId === null) {
      return;
    }
    const state = this.callbacks.getState();
    const slot = this.renderer.getSlotSize(state);
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    const maxOffset = slot * 0.42;
    const length = Math.hypot(dx, dy);
    const scale = length > maxOffset && length > 0 ? maxOffset / length : 1;
    this.emitDrag(state, dx * scale, dy * scale);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) {
      return;
    }
    const from = this.dragFrom;
    this.finishDrag(event.pointerId);
    if (!from) {
      return;
    }
    if (this.callbacks.isBusy()) {
      return;
    }
    const state = this.callbacks.getState();
    const slot = this.renderer.getSlotSize(state);
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    const threshold = Math.max(14, slot * 0.22);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) {
      return;
    }
    const to: Pos =
      Math.abs(dx) >= Math.abs(dy)
        ? { c: from.c + (dx > 0 ? 1 : -1), r: from.r }
        : { c: from.c, r: from.r + (dy > 0 ? 1 : -1) };
    this.callbacks.onSwipe(from, to);
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) {
      return;
    }
    this.finishDrag(event.pointerId);
  };

  private emitDrag(state: GameState, offsetX: number, offsetY: number): void {
    if (!this.dragFrom || this.dragDieId === null) {
      return;
    }
    this.renderer.setDrag({
      dieId: this.dragDieId,
      from: this.dragFrom,
      offsetX,
      offsetY,
      mergeTargets: getMergeHighlights(state, this.dragFrom),
      moveTargets: getValidMoveTargets(state, this.dragFrom),
      attackTargets: getValidAttackTargets(state, this.dragFrom),
    });
  }

  private finishDrag(pointerId: number): void {
    this.pointerId = null;
    this.dragFrom = null;
    this.dragDieId = null;
    this.renderer.setDrag(null);
    try {
      if (this.canvas.hasPointerCapture(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore capture release failures.
    }
  }
}

import { BALANCE } from '../game/balance';
import { findDieAt, findEnemyAt, isSamePos } from '../game/grid';
import {
  getMergeHighlights,
  getValidAttackTargets,
  getValidMoveTargets,
  previewPlayerAttack,
} from '../game/selectors';
import type { GameState, Pos } from '../game/types';
import { getDieAbilities } from '../game/upgrades';
import type { BoardRenderer, DragVisual } from './boardRenderer';

export interface InputCallbacks {
  getState: () => GameState;
  isBusy: () => boolean;
  onSwipe: (from: Pos, to: Pos) => void;
  onCellTap: (pos: Pos) => void;
  onTarget: (from: Pos, to: Pos) => void;
  onInspectEnemy: (pos: Pos) => void;
  onInspectDie: (pos: Pos) => void;
  onDebugCellTap: (pos: Pos) => void;
}

/**
 * Picks the highlighted target from a drag gesture. Alignment picks the
 * direction, while radial distance lets a longer drag reach further targets
 * (jump/stride/pierce lines). Merge targets keep swipe priority.
 */
export function resolveDragHoverTarget(drag: DragVisual, slot: number): Pos | null {
  const magnitude = Math.hypot(drag.offsetX, drag.offsetY);
  const threshold = Math.max(14, slot * 0.22);
  if (magnitude < threshold) {
    return null;
  }
  const targets = [...drag.mergeTargets, ...drag.moveTargets, ...drag.attackTargets];
  let best: Pos | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const target of targets) {
    const dc = target.c - drag.from.c;
    const dr = target.r - drag.from.r;
    const distance = Math.hypot(dc, dr);
    if (distance < 1) {
      continue;
    }
    const targetX = dc * slot;
    const targetY = dr * slot;
    const targetMagnitude = Math.hypot(targetX, targetY);
    const alignment = (targetX * drag.offsetX + targetY * drag.offsetY) / (targetMagnitude * magnitude);
    if (alignment < 0.55) {
      continue;
    }
    const distanceError = Math.abs(targetMagnitude - magnitude) / slot;
    const isMerge = drag.mergeTargets.some((mergeTarget) => isSamePos(mergeTarget, target));
    const score = alignment * 2 - distanceError * 0.35 + (isMerge ? 1.5 : 0);
    if (best === null || score > bestScore) {
      bestScore = score;
      best = target;
    }
  }
  return best;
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
  private pointerStartedSelected = false;
  private selected: { dieId: number; from: Pos } | null = null;

  constructor(canvas: HTMLCanvasElement, renderer: BoardRenderer, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.callbacks = callbacks;

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
  }

  clearSelection(): void {
    this.selected = null;
    if (this.pointerId === null) {
      this.renderer.setDrag(null);
    }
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
      if (findEnemyAt(state.enemies, pos)) {
        event.preventDefault();
        this.callbacks.onInspectEnemy(pos);
        return;
      }
      if (findDieAt(state.dice, pos)) {
        event.preventDefault();
        this.callbacks.onInspectDie(pos);
        return;
      }
      this.clearSelection();
      this.callbacks.onCellTap(pos);
      return;
    }

    let startedSelected = false;
    if (this.selected) {
      const selectedDie = findDieAt(state.dice, this.selected.from);
      if (!selectedDie) {
        this.clearSelection();
      } else if (this.isLegalTarget(state, this.selected.from, pos)) {
        event.preventDefault();
        const from = this.selected.from;
        this.clearSelection();
        this.callbacks.onTarget(from, pos);
        return;
      } else {
        const tapped = findDieAt(state.dice, pos);
        if (!tapped) {
          this.clearSelection();
          if (findEnemyAt(state.enemies, pos)) {
            event.preventDefault();
            this.callbacks.onInspectEnemy(pos);
          } else if (state.debugMode) {
            event.preventDefault();
            this.callbacks.onDebugCellTap(pos);
          }
          return;
        }
        startedSelected = tapped.id === this.selected.dieId;
        this.clearSelection();
      }
    }

    const die = findDieAt(state.dice, pos);
    if (!die) {
      if (findEnemyAt(state.enemies, pos)) {
        event.preventDefault();
        this.callbacks.onInspectEnemy(pos);
      } else if (state.debugMode) {
        event.preventDefault();
        this.callbacks.onDebugCellTap(pos);
      }
      return;
    }

    event.preventDefault();
    this.pointerId = event.pointerId;
    this.dragFrom = pos;
    this.dragDieId = die.id;
    this.pointerStartedSelected = startedSelected;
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
    const offset = this.clampOffset(state, this.dragFrom, slot, dx, dy);
    this.emitDrag(state, offset.x, offset.y);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) {
      return;
    }
    const from = this.dragFrom;
    const dieId = this.dragDieId;
    const startedSelected = this.pointerStartedSelected;
    const state = this.callbacks.getState();
    const slot = this.renderer.getSlotSize(state);
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    const threshold = Math.max(14, slot * 0.22);
    const isTap = Math.max(Math.abs(dx), Math.abs(dy)) < threshold;
    let hoveredTarget: Pos | null = null;
    if (!isTap && from && dieId !== null) {
      const offset = this.clampOffset(state, from, slot, dx, dy);
      hoveredTarget = this.buildDragVisual(
        state,
        dieId,
        from,
        offset.x,
        offset.y,
        slot,
      ).hoveredTarget;
    }
    this.finishDrag(event.pointerId);
    if (!from || dieId === null) {
      return;
    }
    if (this.callbacks.isBusy()) {
      this.clearSelection();
      return;
    }
    const liveState = this.callbacks.getState();
    if (!findDieAt(liveState.dice, from)) {
      this.clearSelection();
      return;
    }
    if (isTap) {
      if (startedSelected) {
        this.clearSelection();
      } else {
        this.selected = { dieId, from };
        this.showSelection(liveState);
      }
      this.callbacks.onInspectDie(from);
      return;
    }

    if (hoveredTarget) {
      this.callbacks.onTarget(from, hoveredTarget);
      return;
    }

    let to: Pos;
    if (Math.min(Math.abs(dx), Math.abs(dy)) >= threshold) {
      to = { c: from.c + (dx > 0 ? 1 : -1), r: from.r + (dy > 0 ? 1 : -1) };
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      to = { c: from.c + (dx > 0 ? 1 : -1), r: from.r };
    } else {
      to = { c: from.c, r: from.r + (dy > 0 ? 1 : -1) };
    }
    this.callbacks.onSwipe(from, to);
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) {
      return;
    }
    this.finishDrag(event.pointerId);
    this.clearSelection();
  };

  private isLegalTarget(state: GameState, from: Pos, pos: Pos): boolean {
    const targets = [
      ...getMergeHighlights(state, from),
      ...getValidMoveTargets(state, from),
      ...getValidAttackTargets(state, from),
    ];
    return targets.some((target) => isSamePos(target, pos));
  }

  private buildDragVisual(
    state: GameState,
    dieId: number,
    from: Pos,
    offsetX: number,
    offsetY: number,
    slot: number,
  ): DragVisual {
    const mergeTargets = getMergeHighlights(state, from);
    const moveTargets = getValidMoveTargets(state, from);
    const attackTargets = getValidAttackTargets(state, from);
    const safeAttackTargets = attackTargets.filter((target) => {
      const preview = previewPlayerAttack(state, from, target);
      if (!preview) {
        return false;
      }
      return preview.kind === 'pierce'
        ? preview.targets.every((entry) => entry.returnDamage === 0)
        : preview.returnDamage === 0;
    });
    const visual: DragVisual = {
      dieId,
      from,
      offsetX,
      offsetY,
      mergeTargets,
      moveTargets,
      attackTargets,
      safeAttackTargets,
      hoveredTarget: null,
    };
    visual.hoveredTarget = resolveDragHoverTarget(visual, slot);
    return visual;
  }

  private maxDragOffset(state: GameState, from: Pos, slot: number): number {
    const die = findDieAt(state.dice, from);
    if (!die) {
      return slot * 0.42;
    }
    const abilities = getDieAbilities(die.level);
    let reach = 1;
    if (abilities.jump) {
      reach = Math.max(reach, 2);
    }
    if (abilities.stride) {
      reach = Math.max(reach, BALANCE.strideDistance);
    }
    if (abilities.pierce) {
      reach = Math.max(reach, BALANCE.pierceLength);
    }
    return slot * (reach > 1 ? reach + 0.35 : 0.42);
  }

  private clampOffset(
    state: GameState,
    from: Pos,
    slot: number,
    dx: number,
    dy: number,
  ): { x: number; y: number } {
    const maxOffset = this.maxDragOffset(state, from, slot);
    const length = Math.hypot(dx, dy);
    if (length > maxOffset && length > 0) {
      const scale = maxOffset / length;
      return { x: dx * scale, y: dy * scale };
    }
    return { x: dx, y: dy };
  }

  private showSelection(state: GameState): void {
    if (!this.selected) {
      this.renderer.setDrag(null);
      return;
    }
    const slot = this.renderer.getSlotSize(state);
    this.renderer.setDrag(
      this.buildDragVisual(state, this.selected.dieId, this.selected.from, 0, 0, slot),
    );
  }

  private emitDrag(state: GameState, offsetX: number, offsetY: number): void {
    if (!this.dragFrom || this.dragDieId === null) {
      return;
    }
    const slot = this.renderer.getSlotSize(state);
    this.renderer.setDrag(
      this.buildDragVisual(state, this.dragDieId, this.dragFrom, offsetX, offsetY, slot),
    );
  }

  private finishDrag(pointerId: number): void {
    this.pointerId = null;
    this.dragFrom = null;
    this.dragDieId = null;
    this.pointerStartedSelected = false;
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

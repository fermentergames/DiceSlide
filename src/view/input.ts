import { isMultiAttackPreview } from '../game/combat';
import { getAdjacent8Cells, findDieAt, findEnemyAt, isSamePos, rayCellsUntilWall } from '../game/grid';
import {
  getMergeHighlights,
  getValidAttackTargets,
  getValidMoveTargets,
  previewPlayerAttack,
} from '../game/selectors';
import type { GameState, Pos } from '../game/types';
import { getDieAbilities, getPierceReach } from '../game/tactics';
import type { BoardRenderer, DragVisual } from './boardRenderer';

export interface InputCallbacks {
  getState: () => GameState;
  isBusy: () => boolean;
  onSwipe: (from: Pos, to: Pos) => void;
  onCellTap: (pos: Pos) => void;
  onTarget: (from: Pos, to: Pos) => void;
  onInspectEnemy: (pos: Pos) => void;
  onInspectDie: (pos: Pos) => void;
  onInspectCore: (pos: Pos) => void;
}

const DIAGONAL_DRAG_RATIO = Math.tan(Math.PI / 6);

/** Drags in the 30°-60° sector are diagonal; all others are cardinal. */
function isDiagonalDragIntent(offsetX: number, offsetY: number): boolean {
  const absX = Math.abs(offsetX);
  const absY = Math.abs(offsetY);
  return (
    absX > 0 &&
    absY > 0 &&
    Math.min(absX, absY) >= Math.max(absX, absY) * DIAGONAL_DRAG_RATIO
  );
}

/**
 * Picks the highlighted target from a drag gesture. Alignment picks the
 * direction, radial distance reaches further move/pierce targets, and a merge
 * in the same direction only activates once the drag goes beyond the movement
 * available that way. This keeps a short drag a move even when an equal die is
 * waiting further down the row or column.
 */
export function resolveDragHoverTarget(drag: DragVisual, slot: number): Pos | null {
  const magnitude = Math.hypot(drag.offsetX, drag.offsetY);
  const threshold = Math.max(14, slot * 0.22);
  if (magnitude < threshold) {
    return null;
  }
  const diagonalIntent = isDiagonalDragIntent(drag.offsetX, drag.offsetY);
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
    const targetIsDiagonal = dc !== 0 && dr !== 0;
    if (targetIsDiagonal !== diagonalIntent) {
      continue;
    }
    const targetX = dc * slot;
    const targetY = dr * slot;
    const targetMagnitude = Math.hypot(targetX, targetY);
    const alignment = (targetX * drag.offsetX + targetY * drag.offsetY) / (targetMagnitude * magnitude);
    if (alignment < 0.55) {
      continue;
    }
    const isMerge = drag.mergeTargets.some((mergeTarget) => isSamePos(mergeTarget, target));
    let hasCloserAttack = false;
    if (isMerge) {
      let closerMoveReach = 0;
      let hasCloserMove = false;
      const targetDirC = dc / distance;
      const targetDirR = dr / distance;
      for (const moveTarget of drag.moveTargets) {
        const mdc = moveTarget.c - drag.from.c;
        const mdr = moveTarget.r - drag.from.r;
        const moveDistance = Math.hypot(mdc, mdr);
        if (moveDistance <= 0) {
          continue;
        }
        const sameDirection = (mdc / moveDistance) * targetDirC + (mdr / moveDistance) * targetDirR;
        if (sameDirection < 0.999) {
          continue;
        }
        if (moveDistance < distance - 1e-6) {
          hasCloserMove = true;
          closerMoveReach = Math.max(closerMoveReach, moveDistance);
        }
      }
      if (hasCloserMove && magnitude <= closerMoveReach * slot + 0.5) {
        continue;
      }
      for (const attackTarget of drag.attackTargets) {
        const adc = attackTarget.c - drag.from.c;
        const adr = attackTarget.r - drag.from.r;
        const attackDistance = Math.hypot(adc, adr);
        if (attackDistance <= 0) {
          continue;
        }
        const sameDirection = (adc / attackDistance) * targetDirC + (adr / attackDistance) * targetDirR;
        if (sameDirection < 0.999) {
          continue;
        }
        if (attackDistance < distance - 1e-6) {
          hasCloserAttack = true;
          break;
        }
      }
    }
    const distanceError = Math.abs(targetMagnitude - magnitude) / slot;
    // Prefer a merge over a farther move (jump landing/stride) only while the
    // drag has not passed the merge cell, and never over a closer attack.
    const mergeBias =
      isMerge && !hasCloserAttack && magnitude <= targetMagnitude + 0.5 * slot ? 1.5 : 0;
    const score = alignment * 2 - distanceError * 0.35 + mergeBias;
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
          event.preventDefault();
          this.inspectOrTap(state, pos);
          return;
        }
        startedSelected = tapped.id === this.selected.dieId;
        this.clearSelection();
      }
    }

    const die = findDieAt(state.dice, pos);
    if (!die) {
      event.preventDefault();
      this.inspectOrTap(state, pos);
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
    if (isDiagonalDragIntent(dx, dy)) {
      to = { c: from.c + (dx > 0 ? 1 : -1), r: from.r + (dy > 0 ? 1 : -1) };
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      to = { c: from.c + (dx > 0 ? 1 : -1), r: from.r };
    } else {
      to = { c: from.c, r: from.r + (dy > 0 ? 1 : -1) };
    }
    this.callbacks.onSwipe(from, to);
  };

  private inspectOrTap(state: GameState, pos: Pos): void {
    if (findEnemyAt(state.enemies, pos)) {
      this.callbacks.onInspectEnemy(pos);
    } else if (isSamePos(pos, state.core.pos)) {
      this.callbacks.onInspectCore(pos);
    } else {
      this.callbacks.onCellTap(pos);
    }
  }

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
      return isMultiAttackPreview(preview)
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
      reachCells: this.computeReachCells(state, from),
      hoveredTarget: null,
    };
    visual.hoveredTarget = resolveDragHoverTarget(visual, slot);
    return visual;
  }

  private computeReachCells(state: GameState, from: Pos): Pos[] {
    const die = findDieAt(state.dice, from);
    if (!die) {
      return [];
    }
    const cells: Pos[] = [];
    const push = (pos: Pos): void => {
      if (!cells.some((cell) => isSamePos(cell, pos))) {
        cells.push({ ...pos });
      }
    };
    if (die.buffs.spinSlashCharges > 0 || die.buffs.tridentCharges > 0) {
      for (const cell of getAdjacent8Cells(state.grid, from)) {
        push(cell);
      }
    }
    const abilities = getDieAbilities(state, die);
    if (abilities.pierce) {
      const range = getPierceReach(state, die);
      for (const dir of [
        { c: 0, r: -1 },
        { c: 1, r: 0 },
        { c: 0, r: 1 },
        { c: -1, r: 0 },
      ]) {
        for (const cell of rayCellsUntilWall(state.grid, state.terrain, from, dir, range)) {
          push(cell);
        }
      }
    }
    return cells;
  }

  private maxDragOffset(state: GameState, from: Pos, slot: number): number {
    const die = findDieAt(state.dice, from);
    if (!die) {
      return slot * 0.42;
    }
    const abilities = getDieAbilities(state, die);
    let reach = 1;
    if (abilities.jump) {
      reach = Math.max(reach, 2);
    }
    if (abilities.stride) {
      reach = Math.max(reach, abilities.strideDistance);
    }
    if (abilities.pierce) {
      reach = Math.max(reach, getPierceReach(state, die));
    }
    return slot * (reach + 0.35);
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

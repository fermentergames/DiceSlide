import { describe, expect, it } from 'vitest';
import type { DragVisual } from './boardRenderer';
import { resolveDragHoverTarget } from './input';

const SLOT = 80;

function makeDrag(overrides: Partial<DragVisual> = {}): DragVisual {
  return {
    dieId: 1,
    from: { c: 1, r: 1 },
    offsetX: 0,
    offsetY: 0,
    mergeTargets: [],
    moveTargets: [],
    attackTargets: [],
    safeAttackTargets: [],
    reachCells: [],
    hoveredTarget: null,
    ...overrides,
  };
}

describe('drag hover target resolution', () => {
  it('switches from an adjacent move to a further move as the drag gets longer', () => {
    const drag = makeDrag({
      from: { c: 1, r: 1 },
      moveTargets: [{ c: 2, r: 1 }, { c: 3, r: 1 }],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 0.4 }, SLOT)).toEqual({ c: 2, r: 1 });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 1.9 }, SLOT)).toEqual({ c: 3, r: 1 });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 2.2 }, SLOT)).toEqual({ c: 3, r: 1 });
  });

  it('lets a long pierce drag hover a farther enemy in the line', () => {
    const drag = makeDrag({
      from: { c: 0, r: 2 },
      attackTargets: [{ c: 1, r: 2 }, { c: 2, r: 2 }, { c: 3, r: 2 }],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 0.45 }, SLOT)).toEqual({ c: 1, r: 2 });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 3 }, SLOT)).toEqual({ c: 3, r: 2 });
  });

  it('moves on a short drag and merges only when the drag passes movement reach', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      offsetX: SLOT * 0.4,
      mergeTargets: [{ c: 3, r: 0 }],
      moveTargets: [{ c: 1, r: 0 }],
    });
    expect(resolveDragHoverTarget(drag, SLOT)).toEqual({ c: 1, r: 0 });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 1.2 }, SLOT)).toEqual({
      c: 3,
      r: 0,
    });
  });

  it('still merges on a short drag when no movement is possible toward the equal die', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      offsetX: SLOT * 0.4,
      mergeTargets: [{ c: 1, r: 0 }],
    });
    expect(resolveDragHoverTarget(drag, SLOT)).toEqual({ c: 1, r: 0 });
  });

  it('uses the full movement reach before allowing a merge for long-reach dice', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      offsetX: SLOT * 1.9,
      mergeTargets: [{ c: 4, r: 0 }],
      moveTargets: [
        { c: 1, r: 0 },
        { c: 2, r: 0 },
      ],
    });
    expect(resolveDragHoverTarget(drag, SLOT)).toEqual({ c: 2, r: 0 });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 2.2 }, SLOT)).toEqual({
      c: 4,
      r: 0,
    });
  });

  it('jumps over an equal die when the drag reaches the landing beyond it', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      mergeTargets: [{ c: 1, r: 0 }],
      moveTargets: [{ c: 2, r: 0 }],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 0.6 }, SLOT)).toEqual({
      c: 1,
      r: 0,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 2 }, SLOT)).toEqual({
      c: 2,
      r: 0,
    });
  });

  it('attacks an adjacent enemy instead of merging with a farther equal die in the same row', () => {
    const drag = makeDrag({
      from: { c: 1, r: 4 },
      mergeTargets: [{ c: 4, r: 4 }],
      attackTargets: [{ c: 2, r: 4 }],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 0.6 }, SLOT)).toEqual({
      c: 2,
      r: 4,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 1.2 }, SLOT)).toEqual({
      c: 2,
      r: 4,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 2.2 }, SLOT)).toEqual({
      c: 4,
      r: 4,
    });
  });

  it('lets a stride drag choose a landing beyond an adjacent enemy', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      attackTargets: [{ c: 1, r: 0 }],
      moveTargets: [
        { c: 2, r: 0 },
        { c: 3, r: 0 },
      ],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 0.6 }, SLOT)).toEqual({
      c: 1,
      r: 0,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 2 }, SLOT)).toEqual({
      c: 2,
      r: 0,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetX: SLOT * 3 }, SLOT)).toEqual({
      c: 3,
      r: 0,
    });
  });

  it('keeps a diagonal strike when a row or column merge is also available', () => {
    const drag = makeDrag({
      from: { c: 1, r: 4 },
      mergeTargets: [{ c: 4, r: 4 }],
      attackTargets: [{ c: 2, r: 3 }],
    });
    expect(
      resolveDragHoverTarget({ ...drag, offsetX: SLOT, offsetY: -SLOT }, SLOT),
    ).toEqual({ c: 2, r: 3 });
  });

  it('does not merge on a diagonal drag with no diagonal target', () => {
    const drag = makeDrag({
      from: { c: 1, r: 4 },
      mergeTargets: [{ c: 4, r: 4 }],
      moveTargets: [{ c: 2, r: 4 }],
    });
    expect(
      resolveDragHoverTarget({ ...drag, offsetX: SLOT, offsetY: SLOT }, SLOT),
    ).toBeNull();
  });

  it('picks a nearer or farther equal die in the same direction by drag distance', () => {
    const drag = makeDrag({
      from: { c: 1, r: 4 },
      mergeTargets: [
        { c: 1, r: 3 },
        { c: 1, r: 2 },
      ],
    });
    expect(resolveDragHoverTarget({ ...drag, offsetY: -SLOT * 0.5 }, SLOT)).toEqual({
      c: 1,
      r: 3,
    });
    expect(resolveDragHoverTarget({ ...drag, offsetY: -SLOT * 1.7 }, SLOT)).toEqual({
      c: 1,
      r: 2,
    });
  });
});

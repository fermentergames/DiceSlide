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

  it('keeps merge priority when a merge target shares the swipe direction', () => {
    const drag = makeDrag({
      from: { c: 0, r: 0 },
      offsetX: SLOT * 0.4,
      mergeTargets: [{ c: 3, r: 0 }],
      moveTargets: [{ c: 1, r: 0 }],
    });
    expect(resolveDragHoverTarget(drag, SLOT)).toEqual({ c: 3, r: 0 });
  });
});

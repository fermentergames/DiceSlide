import { describe, expect, it } from 'vitest';
import { UndoHistory } from './history';
import { createInitialState, dispatch } from './rules';

function makeState(hp: number) {
  const state = createInitialState(1);
  state.core.hp = hp;
  return state;
}

describe('UndoHistory', () => {
  it('undoes several turns in reverse order', () => {
    const history = new UndoHistory();
    const initial = createInitialState(4242);
    history.push(initial);
    const second = dispatch(initial, { type: 'wait' }).state;
    history.push(second);
    const third = dispatch(second, { type: 'wait' }).state;
    history.push(third);

    expect(history.size).toBe(3);
    expect(history.undo()).toEqual(third);
    expect(history.undo()).toEqual(second);
    expect(history.undo()).toEqual(initial);
    expect(history.undo()).toBeNull();
    expect(history.canUndo).toBe(false);
  });

  it('drops the oldest snapshots past the limit', () => {
    const history = new UndoHistory(2);
    const first = makeState(8);
    const second = makeState(6);
    const third = makeState(4);
    history.push(first);
    history.push(second);
    history.push(third);

    expect(history.size).toBe(2);
    expect(history.undo()).toEqual(third);
    expect(history.undo()).toEqual(second);
    expect(history.undo()).toBeNull();
  });

  it('clones snapshots on push and clears on demand', () => {
    const history = new UndoHistory();
    const state = makeState(7);
    history.push(state);
    state.core.hp = 1;

    expect(history.canUndo).toBe(true);
    expect(history.undo()?.core.hp).toBe(7);
    history.push(makeState(5));
    history.clear();
    expect(history.canUndo).toBe(false);
    expect(history.size).toBe(0);
    expect(history.undo()).toBeNull();
  });

  it('restores the exact pre-turn state, including enemy phase and RNG', () => {
    const history = new UndoHistory();
    const initial = createInitialState(4242);
    history.push(initial);
    const acted = dispatch(initial, { type: 'wait' });

    expect(acted.changed).toBe(true);
    expect(acted.state).not.toEqual(initial);

    const restored = history.undo();
    expect(restored).toEqual(initial);
    expect(dispatch(restored!, { type: 'wait' }).state).toEqual(acted.state);
  });
});

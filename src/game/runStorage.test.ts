import { describe, expect, it } from 'vitest';
import { createClassicState, createInitialState, dispatch } from './rules';
import {
  RUN_SAVE_VERSION,
  RUN_STORAGE_KEY,
  clearRun,
  loadRun,
  saveRun,
  type RunStorage,
} from './runStorage';
import { TACTIC_DEFS, emptyDieBuffs, type CommandId, type OneTimeTacticId } from './tactics';

class MemoryStorage implements RunStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('run storage', () => {
  it('round-trips advanced Endless and Classic states', () => {
    for (const initial of [createInitialState(4242), createClassicState(7)]) {
      const storage = new MemoryStorage();
      const state = dispatch(dispatch(initial, { type: 'wait' }).state, { type: 'wait' }).state;
      expect(state.phase).toBe('playing');

      expect(saveRun(storage, state)).toBe(true);
      const restored = loadRun(storage);

      expect(restored).toEqual(state);
      expect(restored).not.toBe(state);
    }
  });

  it('defaults parry charges when loading an older die-buff save', () => {
    const state = createInitialState(4242);
    state.dice = [
      { id: 1, pos: { ...state.core.pos }, level: 1, hp: 1, buffs: emptyDieBuffs() },
    ];
    const raw = JSON.parse(
      JSON.stringify({ version: RUN_SAVE_VERSION, state }),
    ) as { version: number; state: { dice: Array<{ buffs: Record<string, unknown> }> } };
    delete raw.state.dice[0]!.buffs.parryCharges;

    const storage = new MemoryStorage();
    storage.setItem(RUN_STORAGE_KEY, JSON.stringify(raw));
    const restored = loadRun(storage);

    expect(restored?.dice[0]?.buffs.parryCharges).toBe(0);
  });

  it('round-trips a specialist die and rejects unknown specialist kinds', () => {
    const state = createInitialState(4242);
    state.dice = [
      {
        id: 1,
        pos: { ...state.core.pos },
        level: 1,
        hp: 1,
        buffs: emptyDieBuffs(),
        special: 'cleric',
      },
    ];
    const storage = new MemoryStorage();
    expect(saveRun(storage, state)).toBe(true);
    expect(loadRun(storage)?.dice[0]?.special).toBe('cleric');

    const raw = JSON.parse(JSON.stringify({ version: RUN_SAVE_VERSION, state })) as {
      version: number;
      state: { dice: Array<{ special?: string }> };
    };
    raw.state.dice[0]!.special = 'notASpecialist';
    const bad = new MemoryStorage();
    bad.setItem(RUN_STORAGE_KEY, JSON.stringify(raw));
    expect(loadRun(bad)).toBeNull();
  });

  it('round-trips runs waiting on a care package or reward choice', () => {
    const storage = new MemoryStorage();
    const careState = createInitialState(4242);
    careState.pendingCarePackage = {
      packageId: careState.nextId + 100,
      pos: { ...careState.core.pos },
      dieId: 99,
      offers: [TACTIC_DEFS.find((def) => def.category === 'command')!.id as CommandId],
    };
    careState.catalysts = ['leapfrogMomentum'];
    careState.tempCatalysts = ['warpath'];
    careState.pickHistory = [
      TACTIC_DEFS.find((def) => def.category === 'field')!.id as OneTimeTacticId,
    ];

    expect(saveRun(storage, careState)).toBe(true);
    expect(loadRun(storage)).toEqual(careState);

    const rewardState = createInitialState(4242);
    rewardState.phase = 'reward';
    rewardState.pendingTacticOffers = [TACTIC_DEFS[0]!.id];
    expect(saveRun(storage, rewardState)).toBe(true);
    expect(loadRun(storage)).toEqual(rewardState);
  });

  it('clears malformed, stale, and non-resumable payloads', () => {
    const base = createInitialState(1);
    const payloads = [
      'not json',
      JSON.stringify({ version: RUN_SAVE_VERSION + 1, state: base }),
      JSON.stringify({ version: RUN_SAVE_VERSION, state: { ...base, grid: { cols: 0, rows: 4 } } }),
      JSON.stringify({ version: RUN_SAVE_VERSION, state: { ...base, phase: 'transition' } }),
      JSON.stringify({ version: RUN_SAVE_VERSION, state: { ...base, rack: [] } }),
      JSON.stringify({ version: RUN_SAVE_VERSION, state: { ...base, catalysts: ['unknown'] } }),
      JSON.stringify({
        version: RUN_SAVE_VERSION,
        state: { ...base, phase: 'reward', pendingTacticOffers: null },
      }),
    ];

    for (const raw of payloads) {
      const storage = new MemoryStorage();
      storage.setItem(RUN_STORAGE_KEY, raw);

      expect(loadRun(storage)).toBeNull();
      expect(storage.getItem(RUN_STORAGE_KEY)).toBeNull();
    }
  });

  it('refuses to save a transient transition state', () => {
    const storage = new MemoryStorage();
    const state = createInitialState(1);
    state.phase = 'transition';

    expect(saveRun(storage, state)).toBe(false);
    expect(storage.getItem(RUN_STORAGE_KEY)).toBeNull();
  });

  it('handles missing, blocked, and failing storage safely', () => {
    const storage = new MemoryStorage();
    expect(loadRun(storage)).toBeNull();

    const readFailure: RunStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(loadRun(readFailure)).toBeNull();

    const writeFailure: RunStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    expect(saveRun(writeFailure, createInitialState(1))).toBe(false);

    const removeFailure: RunStorage = {
      getItem: () => 'not json',
      setItem: () => {},
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadRun(removeFailure)).toBeNull();

    storage.setItem('other', 'value');
    clearRun(storage);
    expect(storage.getItem('other')).toBe('value');
  });
});

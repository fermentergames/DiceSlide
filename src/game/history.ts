import type { GameState } from './types';

export const DEFAULT_UNDO_HISTORY_LIMIT = 100;

/** Bounded LIFO stack of full-turn state snapshots. */
export class UndoHistory {
  private readonly states: GameState[] = [];
  private readonly limit: number;

  constructor(limit: number = DEFAULT_UNDO_HISTORY_LIMIT) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  push(state: GameState): void {
    this.states.push(structuredClone(state));
    if (this.states.length > this.limit) {
      this.states.shift();
    }
  }

  undo(): GameState | null {
    return this.states.pop() ?? null;
  }

  clear(): void {
    this.states.length = 0;
  }

  get canUndo(): boolean {
    return this.states.length > 0;
  }

  get size(): number {
    return this.states.length;
  }
}

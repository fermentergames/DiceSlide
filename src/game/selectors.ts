import { getValidMergeTargets } from './merging';
import { chooseEnemyStep } from './pathing';
import { simulateNextEnemyPhase } from './rules';
import { getEmptyDeployCells, getRollAvailability } from './supply';
import type { GameState, Pos } from './types';

export type EnemyPreview =
  | { kind: 'move'; to: Pos; value: number }
  | {
      kind: 'battle';
      to: Pos;
      dieId: number;
      dieValue: number;
      enemyAfter: number;
      dieAfter: number;
      outcome: 'enemyWins' | 'dieWins' | 'tie';
    }
  | { kind: 'core'; coreDamage: number }
  | { kind: 'wait' };

export interface EnemyIntent {
  enemyId: number;
  countdown: number;
  nextStep: Pos | null;
  actsNextAction: boolean;
  preview: EnemyPreview | null;
}

/** Exact preview of each enemy's next action, plus its general next path step. */
export function getEnemyIntents(state: GameState): EnemyIntent[] {
  if (state.phase !== 'playing' || state.enemies.length === 0) {
    return [];
  }

  const previews = new Map<number, EnemyPreview>();
  for (const event of simulateNextEnemyPhase(state)) {
    switch (event.type) {
      case 'enemyMoved':
        previews.set(event.enemyId, { kind: 'move', to: event.to, value: event.value });
        break;
      case 'battle':
        previews.set(event.enemyId, {
          kind: 'battle',
          to: event.diePos,
          dieId: event.dieId,
          dieValue: event.dieValue,
          enemyAfter: event.enemyAfter,
          dieAfter: event.dieAfter,
          outcome: event.outcome,
        });
        break;
      case 'coreDamaged':
        previews.set(event.enemyId, { kind: 'core', coreDamage: event.amount });
        break;
      case 'enemyWaited':
        previews.set(event.enemyId, { kind: 'wait' });
        break;
      default:
        break;
    }
  }

  return state.enemies.map((enemy) => {
    const actsNextAction = enemy.countdown === 1;
    return {
      enemyId: enemy.id,
      countdown: enemy.countdown,
      nextStep: enemy.intent ?? chooseEnemyStep(state, enemy),
      actsNextAction,
      preview: actsNextAction ? (previews.get(enemy.id) ?? null) : null,
    };
  });
}

export function getMergeHighlights(state: GameState, from: Pos): Pos[] {
  return getValidMergeTargets(state, from);
}

export { getValidMoveTargets } from './movement';
export { getValidAttackTargets } from './combat';

export { getRollAvailability };
export type { RollAvailability, RollBlockReason } from './supply';
export { getEmptyDeployCells };

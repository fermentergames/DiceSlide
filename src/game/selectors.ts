import { isEnemyStunned } from './combat';
import { getValidMergeTargets } from './merging';
import { planEnemyIntent } from './pathing';
import { simulateNextEnemyPhase } from './rules';
import { getEmptyDeployCells } from './supply';
import type { EnemyIntentPlan, EnemyMultiHitResult, GameState, Pos } from './types';

export type EnemyPreview =
  | { kind: 'move'; to: Pos; path: Pos[] }
  | {
      kind: 'battle';
      to: Pos;
      dieId: number;
      enemyHpAfter: number;
      dieHpAfter: number;
      enemyRemoved: boolean;
      dieRemoved: boolean;
      attackKind: 'melee' | 'diagonal';
    }
  | { kind: 'core'; coreDamage: number }
  | {
      kind: 'shoot';
      dir: Pos;
      target: 'die' | 'core' | 'wall';
      targetPos: Pos | null;
      dieId: number | null;
      dieHpAfter: number | null;
    }
  | {
      kind: 'flame';
      dir: Pos;
      target: 'die' | 'core' | 'wall';
      targetPos: Pos | null;
      dieId: number | null;
      dieHpAfter: number | null;
      fireCells: Pos[];
    }
  | {
      kind: 'trident' | 'cross';
      dir: Pos | null;
      cells: Pos[];
      enemyHpAfter: number;
      enemyRemoved: boolean;
      hits: EnemyMultiHitResult[];
    }
  | { kind: 'launch'; dir: Pos; spawnPos: Pos }
  | { kind: 'wait' };

export interface EnemyIntent {
  enemyId: number;
  countdown: number;
  stunned: boolean;
  actsNextAction: boolean;
  plan: EnemyIntentPlan | null;
  preview: EnemyPreview | null;
}

/** Exact preview of each enemy's next action, plus its locked plan. */
export function getEnemyIntents(state: GameState): EnemyIntent[] {
  if (state.phase !== 'playing' || state.enemies.length === 0) {
    return [];
  }

  const previews = new Map<number, EnemyPreview>();
  for (const event of simulateNextEnemyPhase(state)) {
    switch (event.type) {
      case 'enemyMoved':
        previews.set(event.enemyId, { kind: 'move', to: event.to, path: event.path });
        break;
      case 'battle':
        if (event.attacker === 'enemy') {
          previews.set(event.enemyId, {
            kind: 'battle',
            to: event.diePos,
            dieId: event.dieId,
            enemyHpAfter: event.enemyHpAfter,
            dieHpAfter: event.dieHpAfter,
            enemyRemoved: event.enemyHpAfter <= 0,
            dieRemoved: event.dieHpAfter <= 0,
            attackKind: event.attackKind === 'diagonal' ? 'diagonal' : 'melee',
          });
        }
        break;
      case 'enemyShot':
        previews.set(event.enemyId, {
          kind: 'shoot',
          dir: event.dir,
          target: event.target,
          targetPos: event.targetPos,
          dieId: event.dieId,
          dieHpAfter: event.dieHpAfter,
        });
        break;
      case 'enemyFlame':
        previews.set(event.enemyId, {
          kind: 'flame',
          dir: event.dir,
          target: event.target,
          targetPos: event.targetPos,
          dieId: event.dieId,
          dieHpAfter: event.dieHpAfter,
          fireCells: event.fireCells,
        });
        break;
      case 'enemyMultiAttack':
        previews.set(event.enemyId, {
          kind: event.attackKind,
          dir: event.dir,
          cells: event.cells,
          enemyHpAfter: event.enemyHpAfter,
          enemyRemoved: event.enemyRemoved,
          hits: event.hits,
        });
        break;
      case 'projectileLaunched':
        previews.set(event.enemyId, {
          kind: 'launch',
          dir: event.dir,
          spawnPos: event.pos,
        });
        break;
      case 'enemyWaited':
        previews.set(event.enemyId, { kind: 'wait' });
        break;
      case 'coreDamaged': {
        if (event.enemyId === null) {
          break;
        }
        const existing = previews.get(event.enemyId);
        if (
          existing?.kind !== 'shoot' &&
          existing?.kind !== 'launch' &&
          existing?.kind !== 'flame' &&
          existing?.kind !== 'trident' &&
          existing?.kind !== 'cross'
        ) {
          previews.set(event.enemyId, { kind: 'core', coreDamage: event.amount });
        }
        break;
      }
      default:
        break;
    }
  }

  return state.enemies.map((enemy) => {
    const stunned = isEnemyStunned(enemy);
    const actsNextAction =
      !stunned && state.extraActions === 0 && enemy.countdown === 1;
    return {
      enemyId: enemy.id,
      countdown: stunned ? 0 : enemy.countdown,
      stunned,
      actsNextAction,
      plan: stunned ? null : (enemy.intent ?? planEnemyIntent(state, enemy)),
      preview: actsNextAction ? (previews.get(enemy.id) ?? null) : null,
    };
  });
}

/** Primary target cell for an intent hint, used for hover/preview helpers. */
export function getEnemyIntentTarget(state: GameState, intent: EnemyIntent): Pos | null {
  if (intent.stunned) {
    return null;
  }
  if (intent.actsNextAction && intent.preview) {
    switch (intent.preview.kind) {
      case 'move':
      case 'battle':
        return intent.preview.to;
      case 'core':
        return state.core.pos;
      case 'shoot':
        return intent.preview.targetPos;
      case 'flame':
        return intent.preview.targetPos ?? intent.preview.fireCells[0] ?? null;
      case 'trident':
      case 'cross':
        return intent.preview.cells[0] ?? null;
      case 'launch':
        return intent.preview.spawnPos;
      case 'wait':
        return null;
    }
  }
  const plan = intent.plan;
  if (!plan) {
    return null;
  }
  switch (plan.kind) {
    case 'move':
      return plan.path[plan.path.length - 1] ?? null;
    case 'diagonal':
      return plan.target;
    case 'shoot':
    case 'launch':
    case 'flame':
    case 'trident':
    case 'cross':
      return null;
  }
}

export function getMergeHighlights(state: GameState, from: Pos): Pos[] {
  return getValidMergeTargets(state, from);
}

export { getValidMoveTargets } from './movement';
export { getAttackTargetStatuses, getValidAttackTargets, previewPlayerAttack } from './combat';
export type { AttackPreview, AttackTargetStatus } from './combat';

export { getRackAvailability } from './supply';
export type { RackAvailability, RackAvailabilityReason } from './supply';
export { getEmptyDeployCells };

import type {
  Enemy,
  GameEvent,
  PlayerDie,
  Pos,
  TacticTriggerEffect,
  TacticTriggeredEvent,
  TacticTriggerSource,
  TacticTriggerTarget,
} from './types';

type TriggerActor = TacticTriggeredEvent['actor'];

export function pushTacticTrigger(
  events: GameEvent[],
  source: TacticTriggerSource,
  effects: readonly TacticTriggerEffect[],
  actor?: TriggerActor,
  options?: { quiet?: boolean; presentation?: 'action' },
): void {
  const activeEffects = effects.filter((effect) => effect.targets.length > 0);
  if (activeEffects.length === 0) {
    return;
  }
  events.push({
    type: 'tacticTriggered',
    source,
    ...(actor ? { actor: { ...actor, pos: { ...actor.pos } } } : {}),
    ...(options?.quiet ? { quiet: true } : {}),
    ...(options?.presentation ? { presentation: options.presentation } : {}),
    effects: activeEffects.map((effect) => ({
      ...effect,
      targets: effect.targets.map((target) => ({
        ...target,
        ...(target.pos ? { pos: { ...target.pos } } : {}),
      })),
      ...(effect.cells ? { cells: effect.cells.map((cell) => ({ ...cell })) } : {}),
    })),
  });
}

export function dieTriggerTarget(
  die: PlayerDie,
  amount?: number,
  label?: string,
): TacticTriggerTarget {
  return {
    kind: 'die',
    id: die.id,
    pos: { ...die.pos },
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function enemyTriggerTarget(
  enemy: Pick<Enemy, 'id' | 'pos'>,
  amount?: number,
  label?: string,
): TacticTriggerTarget {
  return {
    kind: 'enemy',
    id: enemy.id,
    pos: { ...enemy.pos },
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function positionTriggerTarget(
  kind: 'tile' | 'die' | 'enemy',
  pos: Pos,
  amount?: number,
  label?: string,
): TacticTriggerTarget {
  return {
    kind,
    pos: { ...pos },
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function coreTriggerTarget(
  pos: Pos,
  amount?: number,
  label?: string,
): TacticTriggerTarget {
  return {
    kind: 'core',
    pos: { ...pos },
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function rackTriggerTarget(
  slot: number,
  amount?: number,
  label?: string,
): TacticTriggerTarget {
  return {
    kind: 'rack',
    slot,
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function actionTriggerTarget(amount?: number, label?: string): TacticTriggerTarget {
  return {
    kind: 'action',
    ...(amount !== undefined ? { amount } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

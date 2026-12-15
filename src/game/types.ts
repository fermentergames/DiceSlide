export interface Pos {
  c: number;
  r: number;
}

export interface GridSize {
  cols: number;
  rows: number;
}

export type GridPresetName = 'tiny' | 'small' | 'large';

export interface PlayerDie {
  id: number;
  pos: Pos;
  value: number;
}

export type EnemyKind = 'grunt' | 'runner' | 'brute';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: Pos;
  value: number;
  speed: number;
  countdown: number;
  /** Locked next cell for this enemy's upcoming action; arrows preview this exact step. */
  intent: Pos | null;
}

export interface CoreState {
  pos: Pos;
  hp: number;
  maxHp: number;
}

export type Phase = 'playing' | 'victory' | 'defeat';

export interface PendingRoll {
  value: number;
}

export interface WaveSpawnDef {
  kind: EnemyKind;
  pos: Pos;
}

export interface WaveDef {
  label: string;
  grid: GridPresetName;
  expandAfterClear: boolean;
  spawns: WaveSpawnDef[];
}

export interface GameState {
  seed: number;
  rngState: number;
  nextId: number;
  grid: GridSize;
  core: CoreState;
  dice: PlayerDie[];
  enemies: Enemy[];
  energy: number;
  pendingRoll: PendingRoll | null;
  actionsTaken: number;
  waveIndex: number;
  phase: Phase;
}

export type GameAction =
  | { type: 'rollDie' }
  | { type: 'cancelPlacement' }
  | { type: 'placeRolledDie'; pos: Pos }
  | { type: 'swipeMerge'; from: Pos; to: Pos }
  | { type: 'moveDie'; from: Pos; to: Pos }
  | { type: 'attackEnemy'; from: Pos; to: Pos }
  | { type: 'wait' };

export type BattleOutcome = 'enemyWins' | 'dieWins' | 'tie';

export type GameEvent =
  | { type: 'placementStarted'; value: number }
  | { type: 'placementCancelled' }
  | { type: 'diePlaced'; dieId: number; pos: Pos; value: number }
  | {
      type: 'diceMerged';
      survivorId: number;
      sourceId: number;
      from: Pos;
      to: Pos;
      value: number;
    }
  | { type: 'dieMoved'; dieId: number; from: Pos; to: Pos; value: number }
  | { type: 'enemySpawned'; enemyId: number; kind: EnemyKind; pos: Pos; value: number }
  | { type: 'enemyMoved'; enemyId: number; from: Pos; to: Pos; value: number }
  | { type: 'enemyWaited'; enemyId: number; pos: Pos }
  | {
      type: 'battle';
      attacker: 'enemy' | 'die';
      enemyId: number;
      enemyPos: Pos;
      enemyValue: number;
      enemyAfter: number;
      enemyTo: Pos | null;
      dieId: number;
      diePos: Pos;
      dieValue: number;
      dieAfter: number;
      dieTo: Pos | null;
      outcome: BattleOutcome;
    }
  | { type: 'coreDamaged'; enemyId: number; enemyPos: Pos; amount: number; hp: number }
  | { type: 'waveCleared'; waveIndex: number }
  | { type: 'arenaExpanded'; grid: GridSize; shiftCols: number; shiftRows: number }
  | { type: 'waveSpawned'; waveIndex: number }
  | { type: 'victory' }
  | { type: 'defeat' };

export interface ReducerResult {
  state: GameState;
  events: GameEvent[];
  changed: boolean;
}

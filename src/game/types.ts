import type {
  CatalystId,
  CommandId,
  DieBuffs,
  OneTimeTacticId,
  TacticId,
  TempCatalystId,
} from './tactics';

export interface Pos {
  c: number;
  r: number;
}

export interface GridSize {
  cols: number;
  rows: number;
}

export type GridPresetName = 'tiny' | 'small' | 'large';

export type GameMode = 'endless' | 'classic' | 'puzzle' | 'lab';

export type SpecialDieKind =
  | 'cleric'
  | 'warden'
  | 'mender'
  | 'forgemaster'
  | 'martyr'
  | 'beacon'
  | 'timekeeper';

export interface PlayerDie {
  id: number;
  pos: Pos;
  /** Attack power and maximum HP of the die. */
  level: number;
  hp: number;
  /** Temporary per-die tactics buffs, charges, and defensive effects. */
  buffs: DieBuffs;
  /** Permanent specialist role: locks power to 0, projects an aura, cannot attack or merge. */
  special?: SpecialDieKind;
}

export type EnemyKind =
  | 'grunt'
  | 'runner'
  | 'crawler'
  | 'brute'
  | 'dasher'
  | 'striker'
  | 'gunner'
  | 'launcher'
  | 'torch'
  | 'toxic'
  | 'bombDropper'
  | 'flameThrower'
  | 'trident'
  | 'cross'
  | 'mother'
  | 'teleporter'
  | 'rhino';

export type EnemyBehavior =
  | 'walker'
  | 'striker'
  | 'gunner'
  | 'launcher'
  | 'torch'
  | 'toxic'
  | 'flamer'
  | 'trident'
  | 'cross'
  | 'rhino';

export type EnemyIntentPlan =
  | { kind: 'move'; path: Pos[] }
  | { kind: 'diagonal'; target: Pos }
  | { kind: 'shoot'; dir: Pos }
  | { kind: 'launch'; dir: Pos }
  | { kind: 'flame'; dir: Pos }
  | { kind: 'trident'; dir: Pos }
  | { kind: 'cross' };

export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: Pos;
  hp: number;
  maxHp: number;
  attack: number;
  speed: number;
  countdown: number;
  /** Locked action for this enemy's upcoming turn; arrows preview this exact plan. */
  intent: EnemyIntentPlan | null;
  /** Empowered boss/elite variant. */
  elite?: boolean;
  /** Rhino's current straight-line cardinal heading. */
  heading?: Pos;
  /** Turns the enemy remains stunned, doing nothing with no intent or countdown. */
  stunTurns?: number;
  /** A player-applied stun that has not yet skipped its free enemy phase. */
  stunFresh?: boolean;
}

export interface Projectile {
  id: number;
  pos: Pos;
  dir: Pos;
  damage: number;
  speed: number;
}

export type HazardKind = 'fire' | 'poison' | 'bomb';

export type HazardOwner = 'player' | 'enemy';

export type TerrainKind = 'void' | 'wall';

export interface TerrainTile {
  pos: Pos;
  kind: TerrainKind;
}

export interface Hazard {
  id: number;
  kind: HazardKind;
  pos: Pos;
  turnsLeft: number;
  damage: number;
  /** Action counter when this hazard appeared, so it keeps its full duration for the next player turn. */
  createdAtAction: number;
  /** Player-owned hazards damage enemies; omitted means enemy-owned. */
  owner?: HazardOwner;
}

export interface CarePackage {
  id: number;
  pos: Pos;
}

export interface PendingCarePackage {
  packageId: number;
  pos: Pos;
  dieId: number;
  offers: CommandId[];
}

export interface CoreState {
  pos: Pos;
  hp: number;
  maxHp: number;
  /** Number of upcoming Core damaging hits that are fully negated. */
  deflectCharges: number;
}

export type Phase = 'playing' | 'transition' | 'reward' | 'victory' | 'defeat';

export interface RackSlot {
  /** Die value 1–3 when ready; null while empty/filling. */
  die: number | null;
  /** Completed turns of progress toward the next die while empty. */
  fillTurns: number;
}

export interface WaveSpawnDef {
  kind: EnemyKind;
  pos: Pos;
  elite?: boolean;
  hpBonus?: number;
  attackBonus?: number;
}

export interface WaveDef {
  label: string;
  grid: GridPresetName;
  expandAfterClear: boolean;
  spawns: WaveSpawnDef[];
  terrain?: TerrainTile[];
  isBoss?: boolean;
  twist?: string | null;
}

export interface PuzzleDieDef {
  pos: Pos;
  level: number;
  hp?: number;
}

export interface PuzzleEnemyDef {
  kind: EnemyKind;
  pos: Pos;
  /** Initial action timer; HP, attack, and speed always come from ENEMY_STATS. */
  countdown?: number;
  elite?: boolean;
}

export type PuzzleDifficulty = 'easy' | 'medium' | 'hard';

export interface PuzzleDef {
  id: string;
  title: string;
  description: string;
  grid: GridPresetName | GridSize;
  /** Core position; defaults to bottom-center of the grid when omitted. */
  corePos?: Pos;
  /** Defaults to 1 HP for puzzles because any Core damage fails. */
  coreHp?: number;
  difficulty?: PuzzleDifficulty;
  dice: PuzzleDieDef[];
  enemies: PuzzleEnemyDef[];
  terrain?: TerrainTile[];
  /** Fixed starting rack values; puzzle racks do not refill. */
  rack?: Array<number | null>;
}

export interface GameState {
  seed: number;
  rngState: number;
  nextId: number;
  grid: GridSize;
  core: CoreState;
  /** Maximum number of live dice allowed on the field in Endless. */
  maxFieldDice: number;
  dice: PlayerDie[];
  enemies: Enemy[];
  projectiles: Projectile[];
  hazards: Hazard[];
  carePackages: CarePackage[];
  pendingCarePackage: PendingCarePackage | null;
  terrain: TerrainTile[];
  /** Extra deploy tiles granted by Commands; add to the grid deploy zone. */
  deploySpots: Pos[];
  /** Cells of dice defeated this turn; enemy movement cannot enter them until next turn. */
  defeatedDiceCells: Pos[];
  rack: RackSlot[];
  catalysts: CatalystId[];
  /** Wave-scoped catalysts; cleared when the wave is cleared. */
  tempCatalysts: TempCatalystId[];
  /** Run-scoped catalyst trigger counters. */
  catalystCounters: {
    leapfrogs: number;
    merges: number;
    heals: number;
  };
  /** Once-per-wave catalyst bookkeeping, reset whenever a wave spawns. */
  catalystWaveFlags: {
    airMailUsed: boolean;
    coreBoostUsed: boolean;
    cornerBastionUsed: boolean;
    intoTheBreachUsed: boolean;
  };
  /** Chronological Field card and Command picks for this run. */
  pickHistory: OneTimeTacticId[];
  /** Every tactic pick (catalysts, temp catalysts, commands, fields) in pick order for the HUD tray. */
  tacticHistory: TacticId[];
  pendingTacticOffers: TacticId[] | null;
  actionsTaken: number;
  /** Turns of mass stun queued for the next wave (Tactical Reserve). */
  pendingWaveStunTurns: number;
  waveIndex: number;
  /** Turns until the next Classic surge spawns; null outside Classic. */
  spawnTurnsRemaining: number | null;
  phase: Phase;
  debugMode: boolean;
  cantLose: boolean;
  mode: GameMode;
  labMode: boolean;
  puzzleId: string | null;
  puzzleTitle: string | null;
  puzzleDiceLost?: number;
}

export type GameAction =
  | { type: 'placeRackDie'; slot: number; pos: Pos }
  | { type: 'swipeMerge'; from: Pos; to: Pos }
  | { type: 'moveDie'; from: Pos; to: Pos }
  | { type: 'attackEnemy'; from: Pos; to: Pos }
  | { type: 'chooseTactic'; tacticId: TacticId }
  | { type: 'chooseCarePackageCommand'; commandId: CommandId }
  | { type: 'wait' }
  | { type: 'debugSetEnabled'; enabled: boolean }
  | { type: 'debugSetCantLose'; enabled: boolean }
  | { type: 'debugPlaceEnemy'; kind: EnemyKind; pos: Pos }
  | { type: 'debugClearEnemies' }
  | { type: 'debugApplyTactic'; tacticId: TacticId }
  | { type: 'debugPlaceDie'; level: number; pos: Pos };

export type BattleOutcome = 'enemyWins' | 'dieWins' | 'tie' | 'bothSurvive';

export type AttackKind = 'melee' | 'diagonal' | 'leapfrog' | 'pierce' | 'trident' | 'spin';

export type EnemyStrikeKind = 'melee' | 'diagonal' | 'trident' | 'cross';

export type AbilityId = 'jump' | 'diagonal' | 'pierce' | 'resist' | 'stride';

export type TacticTriggerSource =
  | { kind: 'catalyst'; id: CatalystId }
  | { kind: 'tempCatalyst'; id: TempCatalystId }
  | { kind: 'tactic'; id: TacticId }
  | { kind: 'ability'; id: AbilityId };

export type TacticTriggerEffectKind =
  | 'power'
  | 'nextTurnPower'
  | 'backstab'
  | 'leech'
  | 'armor'
  | 'deflect'
  | 'parry'
  | 'stride'
  | 'heal'
  | 'stun'
  | 'damage'
  | 'coreMaxHp'
  | 'promote'
  | 'rackFill'
  | 'carePackage'
  | 'wildMerge'
  | 'reinforce'
  | 'jump'
  | 'diagonal'
  | 'pierce'
  | 'resist'
  | 'specialize';

export type TacticTriggerTargetKind = 'die' | 'enemy' | 'core' | 'tile' | 'rack';

export interface TacticTriggerTarget {
  kind: TacticTriggerTargetKind;
  id?: number;
  pos?: Pos;
  /** Rack slot index for rack targets. */
  slot?: number;
  amount?: number;
  label?: string;
}

export type TacticTriggerCellsShape = 'path' | 'area';

export interface TacticTriggerEffect {
  kind: TacticTriggerEffectKind;
  targets: TacticTriggerTarget[];
  /** Path or area cells used for trail/area highlighting. */
  cells?: Pos[];
  /** How `cells` should be visualized; defaults to a path trail. */
  cellsShape?: TacticTriggerCellsShape;
  label?: string;
}

export interface TacticTriggeredEvent {
  type: 'tacticTriggered';
  source: TacticTriggerSource;
  actor?: { kind: 'die' | 'enemy' | 'core'; id?: number; pos: Pos };
  effects: TacticTriggerEffect[];
  /** Chip-only trigger: flash its catalyst chip, with no beat or board callout. */
  quiet?: boolean;
  /** Direct player movement/action feedback: render immediately without a callout bubble or beat. */
  presentation?: 'action';
}

export interface EnemyMultiHitResult {
  pos: Pos;
  target: 'die' | 'core';
  dieId: number | null;
  dieHpBefore: number | null;
  dieHpAfter: number | null;
  returnDamage: number;
  damage: number;
  coreHp: number | null;
}

export interface PierceTargetResult {
  enemyId: number;
  enemyPos: Pos;
  enemyAttack: number;
  enemyHpBefore: number;
  enemyHpAfter: number;
  attackDamage: number;
  returnDamage: number;
  enemyRemoved: boolean;
}

export interface MergeBlastHit {
  enemyId: number;
  enemyPos: Pos;
  enemyHpBefore: number;
  enemyHpAfter: number;
  enemyRemoved: boolean;
}

export type EnemyDamageCause =
  | 'leapfrogQuake'
  | 'strideBy'
  | 'deathBlast'
  | 'coreRetribution'
  | 'mergeLine'
  | 'siegeTower'
  | 'encircle'
  | 'sixShooter'
  | 'emberTrail'
  | 'linkedPips'
  | 'toppling'
  | 'coreCannon'
  | 'concussiveShock'
  | 'cauterizingPulse'
  | 'thornplate'
  | 'razorPlate'
  | 'barbedShell'
  | 'spikedPlating'
  | 'brambleBurst'
  | 'barbedParry'
  | 'martyrBlast';

export type EnemyDamageHit = MergeBlastHit;

export interface EnemyDamagedEvent {
  type: 'enemyDamaged';
  cause: EnemyDamageCause;
  /** Origin used for knockback direction and wavefront timing. */
  origin?: Pos;
  /** Axis for row/column wavefront damage. */
  axis?: 'row' | 'column';
  /** Direction of travel for Stride-By timing and knockback. */
  dir?: Pos;
  /** Total stride distance for normalizing per-cell Stride-By timing. */
  travelDistance?: number;
  hits: EnemyDamageHit[];
}

export type GameEvent =
  | { type: 'rackSlotFilled'; slot: number; value: number }
  | { type: 'rackSlotCleared'; slot: number; value: number }
  | { type: 'diePlaced'; dieId: number; pos: Pos; level: number; hp: number }
  | { type: 'diceDestroyed'; dieIds: number[] }
  | {
      type: 'diceMerged';
      survivorId: number;
      sourceId: number;
      from: Pos;
      to: Pos;
      level: number;
      hp: number;
    }
  | {
      type: 'mergeBlast';
      dieId: number;
      pos: Pos;
      damage: number;
      hits: MergeBlastHit[];
    }
  | { type: 'dieMoved'; dieId: number; from: Pos; to: Pos; level: number; hp: number }
  | {
      type: 'enemySpawned';
      enemyId: number;
      kind: EnemyKind;
      pos: Pos;
      hp: number;
      attack: number;
    }
  | {
      type: 'enemyMoved';
      enemyId: number;
      from: Pos;
      to: Pos;
      path: Pos[];
      hp: number;
      attack: number;
      speed: number;
    }
  | { type: 'enemyWaited'; enemyId: number; pos: Pos }
  | {
      type: 'enemyStrike';
      enemyId: number;
      enemyKind: EnemyKind;
      enemyPos: Pos;
      attackKind: EnemyStrikeKind;
      cells: Pos[];
    }
  | {
      type: 'enemyMultiAttack';
      attackKind: 'trident' | 'cross';
      enemyId: number;
      enemyKind: EnemyKind;
      enemyPos: Pos;
      enemyHpBefore: number;
      enemyHpAfter: number;
      enemyRemoved: boolean;
      dir: Pos | null;
      cells: Pos[];
      hits: EnemyMultiHitResult[];
    }
  | {
      type: 'enemyFlame';
      enemyId: number;
      enemyPos: Pos;
      dir: Pos;
      targetPos: Pos | null;
      target: 'die' | 'core' | 'wall';
      dieId: number | null;
      dieHpBefore: number | null;
      dieHpAfter: number | null;
      damage: number;
      coreHp: number | null;
      fireCells: Pos[];
    }
  | {
      type: 'bombExploded';
      hazardId: number;
      pos: Pos;
      cells: Pos[];
      damage: number;
      hits: EnemyMultiHitResult[];
    }
  | {
      type: 'battle';
      attacker: 'enemy' | 'die';
      attackKind: AttackKind;
      enemyId: number;
      enemyKind: EnemyKind;
      enemyPos: Pos;
      enemyHpBefore: number;
      enemyHpAfter: number;
      enemyTo: Pos | null;
      dieId: number;
      diePos: Pos;
      dieLevel: number;
      dieHpBefore: number;
      dieHpAfter: number;
      dieTo: Pos | null;
      dieAttack: number;
      enemyAttack: number;
      safeWindow: boolean;
      outcome: BattleOutcome;
    }
  | {
      type: 'pierce';
      dieId: number;
      diePos: Pos;
      dieTo: Pos | null;
      dieLevel: number;
      dieHpBefore: number;
      dieHpAfter: number;
      dir: Pos;
      targets: PierceTargetResult[];
      dieRemoved: boolean;
      dieAttack: number;
    }
  | {
      type: 'areaAttack';
      attackKind: 'trident' | 'spin';
      dieId: number;
      diePos: Pos;
      dieTo: Pos | null;
      dieLevel: number;
      dieHpBefore: number;
      dieHpAfter: number;
      cells: Pos[];
      targets: PierceTargetResult[];
      dieRemoved: boolean;
      dieAttack: number;
    }
  | {
      type: 'enemyShot';
      enemyId: number;
      enemyPos: Pos;
      dir: Pos;
      targetPos: Pos | null;
      target: 'die' | 'core' | 'wall';
      dieId: number | null;
      dieHpBefore: number | null;
      dieHpAfter: number | null;
      damage: number;
      coreHp: number | null;
    }
  | {
      type: 'projectileLaunched';
      projectileId: number;
      enemyId: number;
      pos: Pos;
      dir: Pos;
      damage: number;
    }
  | { type: 'projectileMoved'; projectileId: number; from: Pos; to: Pos; dir: Pos }
  | {
      type: 'projectileHit';
      projectileId: number;
      pos: Pos;
      target: 'die' | 'core' | 'wall';
      dieId: number | null;
      dieHpBefore: number | null;
      dieHpAfter: number | null;
      damage: number;
      coreHp: number | null;
    }
  | {
      type: 'dieShot';
      dieId: number;
      from: Pos;
      dir: Pos;
      cells: Pos[];
      targetEnemyId: number | null;
      targetPos: Pos | null;
      damage: number;
    }
  | {
      type: 'coreShot';
      from: Pos;
      dir: Pos;
      cells: Pos[];
      targetEnemyId: number | null;
      targetPos: Pos | null;
      damage: number;
    }
  | {
      type: 'hazardCreated';
      hazardId: number;
      kind: HazardKind;
      pos: Pos;
      turnsLeft: number;
      damage: number;
      owner?: HazardOwner;
    }
  | {
      type: 'hazardTriggered';
      hazardId: number;
      kind: HazardKind;
      pos: Pos;
      dieId: number;
      dieHpBefore: number;
      dieHpAfter: number;
      amount: number;
    }
  | { type: 'hazardExpired'; hazardId: number; kind: HazardKind; pos: Pos }
  | { type: 'carePackageDropped'; packageId: number; pos: Pos }
  | { type: 'carePackageExpired'; packageId: number; pos: Pos }
  | { type: 'carePackageCollected'; packageId: number; pos: Pos; dieId: number }
  | {
      type: 'carePackageOpened';
      packageId: number;
      pos: Pos;
      dieId: number;
      commandId: CommandId;
    }
  | { type: 'coreDamaged'; enemyId: number | null; enemyPos: Pos; amount: number; hp: number }
  | { type: 'dieHealed'; dieId: number; pos: Pos; amount: number; hp: number }
  | { type: 'coreHealed'; amount: number; hp: number }
  | { type: 'waveCleared'; waveIndex: number }
  | { type: 'tacticChosen'; tacticId: TacticId }
  | TacticTriggeredEvent
  | EnemyDamagedEvent
  | {
      type: 'enemyTeleported';
      enemyId: number;
      enemyKind: EnemyKind;
      from: Pos;
      to: Pos;
    }
  | { type: 'arenaExpanded'; grid: GridSize; shiftCols: number; shiftRows: number }
  | {
      type: 'waveSpawned';
      waveIndex: number;
      label?: string;
      isBoss?: boolean;
      twist?: string | null;
    }
  | { type: 'victory' }
  | { type: 'defeat' };

export interface ReducerResult {
  state: GameState;
  events: GameEvent[];
  changed: boolean;
}

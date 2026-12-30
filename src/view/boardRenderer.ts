import {
  addPos,
  findDieAt,
  findTerrainAt,
  getBombBlastCells,
  getCrossCells,
  getExpansionShift,
  getGridCenter,
  getTridentCells,
  isDeployCell,
  isInBounds,
  isSamePos,
  getAxisCellsUntilWall,
  isVoidAt,
  isWallAt,
  keyOf,
  rayCellsUntilWall,
} from '../game/grid';
import { getDieCombatSummary, isEnemyStunned, type DieCombatSummary } from '../game/combat';
import { getLinkedPipsBeams } from '../game/beams';
import { isEndlessMode } from '../game/modes';
import { getEnemyIntentTarget, getEnemyIntents, type EnemyIntent } from '../game/selectors';
import { canDebugPlaceDie } from '../game/rules';
import { getPlacementCells } from '../game/supply';
import { hasCatalyst } from '../game/tactics';
import { getSpecialDef } from '../game/specials';
import type {
  EnemyIntentPlan,
  EnemyKind,
  GameEvent,
  GameState,
  GridSize,
  Pos,
  SpecialDieKind,
  TacticTriggerEffect,
  TacticTriggeredEvent,
  TerrainKind,
} from '../game/types';
import {
  AREA_DAMAGE_LEAD_MS,
  AREA_DAMAGE_STEP_MS,
  buildEnemyBattleBeats,
  buildEnemyStrikeBeats,
  buildPlayerStrikeBeats,
  COMBAT_ENEMY_DEATH_MS,
  COMBAT_IMPACT_HOLD_MS,
  COMBAT_LUNGE_MS,
  COMBAT_RETURN_MS,
  ENEMY_STRIKE_LEAD_MS,
  getEnemyDamageTimings,
  getTacticTriggerTimings,
  type EnemyBattleBeat,
  type EnemyBattleDie,
  type EnemyBattleEnemy,
  type EnemyStrikeBeat,
  type PlayerStrikeBeat,
} from './combatPresentation';
import {
  ENEMY_DEATH_FX_MS,
  ENEMY_SPAWN_FX_MS,
  enemyDeathFxFrame,
  enemyDeathShakeAmount,
  enemyHurtFxFrame,
  enemySpawnFxFrame,
  type EnemyDeathFxFrame,
  type EnemyHurtFxFrame,
  type EnemySpawnFxFrame,
} from './enemyVfx';
import { COLORS, ENEMY_LOOKS, FONT, getDieLevelTint } from './theme';
import { DieBuffOverlay } from './buffOverlay';
import { TacticFxOverlay, type TargetIconBadge } from './tacticFxOverlay';
import type { CatalystPreview } from './catalystPreview';
import {
  CORE_LINK_BEAT_MS,
  CORE_LINK_TRAIL_MS,
  CORE_LINK_TRAVEL_MS,
  getCoreBuffTriggerTargets,
  getCoreLinkLeadMs,
  TRIGGER_FX_MS,
  TRIGGER_REDUCED_FX_MS,
} from './triggerPresentation';
import {
  formatTriggerTargetLabel,
  getTriggerEffectColor,
  getTriggerEffectIconKey,
  getTriggerEffectPalette,
} from './triggerMeta';
import {
  clamp01,
  easeOutBack,
  easeOutCubic,
  idleSquish,
  lerp,
  progressBetween,
  type IdleSquish,
} from './tween';

export const EXPAND_ZOOM_MS = 360;
const EXPAND_POP_MS = 280;
const EXPAND_STAGGER_MS = 60;
const ELITE_ENEMY_SCALE = 1.3;
export const ARENA_EXPAND_ANIM_MS = 840;

interface IdleConfig {
  period: number;
  amount: number;
  lift: number;
}

const IDLE_NEUTRAL: IdleSquish = { scaleX: 1, scaleY: 1, lift: 0 };

const IDLE_ANIM: Record<EnemyKind | 'core' | 'die', IdleConfig> = {
  core: { period: 2600, amount: 0.04, lift: 0.03 },
  die: { period: 1900, amount: 0.032, lift: 0.022 },
  grunt: { period: 1600, amount: 0.055, lift: 0.032 },
  runner: { period: 900, amount: 0.05, lift: 0.055 },
  crawler: { period: 1500, amount: 0.05, lift: 0.025 },
  brute: { period: 2900, amount: 0.042, lift: 0.018 },
  dasher: { period: 1100, amount: 0.05, lift: 0.04 },
  striker: { period: 1500, amount: 0.05, lift: 0.032 },
  gunner: { period: 1900, amount: 0.04, lift: 0.022 },
  launcher: { period: 2200, amount: 0.045, lift: 0.022 },
  torch: { period: 850, amount: 0.065, lift: 0.045 },
  toxic: { period: 1800, amount: 0.05, lift: 0.03 },
  bombDropper: { period: 1700, amount: 0.05, lift: 0.03 },
  flameThrower: { period: 1000, amount: 0.05, lift: 0.04 },
  trident: { period: 1600, amount: 0.045, lift: 0.028 },
  cross: { period: 1400, amount: 0.055, lift: 0.035 },
  mother: { period: 2400, amount: 0.04, lift: 0.022 },
  teleporter: { period: 1700, amount: 0.055, lift: 0.04 },
  rhino: { period: 2600, amount: 0.045, lift: 0.02 },
};

function idlePhaseOffset(seed: number, period: number): number {
  return ((seed * 0.6180339887498949) % 1) * period;
}

interface GazeDirection {
  x: number;
  y: number;
}

const NEUTRAL_GAZE: GazeDirection = { x: 0, y: 0 };

function intentGazeDirection(from: Pos, target: Pos | null): GazeDirection {
  if (!target) {
    return NEUTRAL_GAZE;
  }
  const dc = target.c - from.c;
  const dr = target.r - from.r;
  const distance = Math.hypot(dc, dr);
  if (distance < 1) {
    return NEUTRAL_GAZE;
  }
  return { x: dc / distance, y: dr / distance };
}

function isAttackIntent(
  state: GameState,
  intent: EnemyIntent | undefined,
  target: Pos | null,
): boolean {
  if (!intent || !target) {
    return false;
  }
  if (intent.actsNextAction && intent.preview) {
    return (
      intent.preview.kind === 'battle' ||
      intent.preview.kind === 'core' ||
      intent.preview.kind === 'launch' ||
      intent.preview.kind === 'trident' ||
      intent.preview.kind === 'cross' ||
      ((intent.preview.kind === 'shoot' || intent.preview.kind === 'flame') &&
        intent.preview.target !== 'wall')
    );
  }
  if (isSamePos(target, state.core.pos)) {
    return true;
  }
  return state.dice.some((die) => isSamePos(die.pos, target));
}

export interface IntentArrowTarget {
  target: Pos | null;
  spawnMarker: Pos | null;
}

/**
 * Resolves the cell an intent arrow points at (and launcher spawn marker).
 * A blocked move keeps its locked path target visible so the player can see
 * which tile the enemy will enter once the blocker is gone.
 */
export function resolveIntentArrow(
  state: GameState,
  enemyPos: Pos,
  intent: EnemyIntent,
): IntentArrowTarget {
  let target: Pos | null = null;
  let spawnMarker: Pos | null = null;
  const plan = intent.plan;
  if (plan) {
    switch (plan.kind) {
      case 'move':
        target = plan.path[plan.path.length - 1] ?? null;
        break;
      case 'diagonal':
        target = plan.target;
        break;
      case 'shoot':
      case 'launch':
      case 'flame': {
        const ray = rayCellsUntilWall(state.grid, state.terrain, enemyPos, plan.dir);
        target = ray[ray.length - 1] ?? null;
        if (plan.kind === 'launch' && ray[0]) {
          spawnMarker = ray[0];
        }
        break;
      }
      case 'trident':
        target = addPos(enemyPos, plan.dir);
        break;
      case 'cross':
        target = null;
        break;
      default:
        break;
    }
  }

  if (intent.actsNextAction && intent.preview) {
    switch (intent.preview.kind) {
      case 'shoot':
        if (intent.preview.targetPos) {
          target = intent.preview.targetPos;
        }
        break;
      case 'flame':
        if (intent.preview.targetPos) {
          target = intent.preview.targetPos;
        } else if (intent.preview.fireCells.length > 0) {
          target = intent.preview.fireCells[intent.preview.fireCells.length - 1] ?? target;
        }
        break;
      case 'launch':
        if (intent.preview.spawnPos) {
          spawnMarker = intent.preview.spawnPos;
        }
        break;
      case 'wait':
        if (
          plan?.kind !== 'move' &&
          plan?.kind !== 'diagonal' &&
          plan?.kind !== 'trident' &&
          plan?.kind !== 'cross'
        ) {
          target = null;
        }
        break;
      default:
        break;
    }
  }

  return { target, spawnMarker };
}

interface Layout {
  originX: number;
  originY: number;
  slot: number;
  gap: number;
}

function enemySizeFactor(kind: EnemyKind): number {
  if (kind === 'brute') {
    return 0.84;
  }
  if (kind === 'runner') {
    return 0.72;
  }
  if (kind === 'crawler') {
    return 0.68;
  }
  if (kind === 'launcher') {
    return 0.8;
  }
  if (kind === 'mother') {
    return 0.86;
  }
  if (kind === 'bombDropper') {
    return 0.82;
  }
  if (kind === 'trident' || kind === 'cross') {
    return 0.76;
  }
  return 0.78;
}

export function enemyVisualScale(baseScale: number, elite: boolean): number {
  return elite ? baseScale * ELITE_ENEMY_SCALE : baseScale;
}

/** X positions of the vertical dividers that split an enemy HP bar into 1-HP segments. */
export function hpSegmentDividers(
  maxHp: number,
  innerX: number,
  innerWidth: number,
  minSegmentWidth = 2,
): number[] {
  if (maxHp <= 1 || innerWidth <= 0) {
    return [];
  }
  const segmentWidth = innerWidth / maxHp;
  const step = segmentWidth >= minSegmentWidth ? 1 : Math.ceil(minSegmentWidth / segmentWidth);
  if (step >= maxHp) {
    return [];
  }
  const dividers: number[] = [];
  for (let hp = step; hp < maxHp; hp += step) {
    dividers.push(innerX + (innerWidth * hp) / maxHp);
  }
  return dividers;
}

export const STUN_SPIN_PERIOD_MS = 1400;

export function stunSpinAngle(now: number, reducedMotion: boolean): number {
  if (reducedMotion) {
    return 0;
  }
  const phase = ((now % STUN_SPIN_PERIOD_MS) + STUN_SPIN_PERIOD_MS) % STUN_SPIN_PERIOD_MS;
  return (phase / STUN_SPIN_PERIOD_MS) * Math.PI * 2;
}

/** Distance from the cell center up to the baseline for the boss crown. */
function enemyCrownAnchor(kind: EnemyKind, layout: Layout, scale: number): number {
  const tile = layout.slot - layout.gap;
  return tile * 0.035 + tile * enemySizeFactor(kind) * scale * 0.44;
}

interface AttackBump {
  kind: 'die' | 'enemy';
  id: number;
  from: Pos;
  to: Pos;
  start: number;
  duration: number;
  /** Travel the full distance (leapfrog attack) instead of a short nudge. */
  leap?: boolean;
}

type ActiveEnemyBattleBeat = EnemyBattleBeat & {
  startAt: number;
  lungeEndAt: number;
  holdEndAt: number;
  returnEndAt: number;
  endAt: number;
};

type ActiveEnemyStrikeBeat = EnemyStrikeBeat & {
  startAt: number;
  lungeEndAt: number;
  holdEndAt: number;
  endAt: number;
};

type ActivePlayerStrikeBeat = PlayerStrikeBeat & {
  startAt: number;
  lungeEndAt: number;
  holdEndAt: number;
  endAt: number;
};

type ActiveStrikeBeat = {
  startAt: number;
  lungeEndAt: number;
  holdEndAt: number;
  endAt: number;
  origin: Pos;
  cells: Pos[];
  attackKind: string;
};

type EffectPoint =
  | { kind: 'pos'; pos: Pos }
  | { kind: 'midpoint'; a: Pos; b: Pos };

type ScheduledEffect =
  | {
      at: number;
      kind: 'particles';
      origin: EffectPoint;
      count: number;
      palette: readonly string[];
    }
  | {
      at: number;
      kind: 'floater';
      pos: Pos;
      text: string;
      color: string;
      sizeFactor: number;
      liftFactor: number;
    }
  | {
      at: number;
      kind: 'trigger';
      event: TacticTriggeredEvent;
      stackIndex: number;
    }
  | {
      at: number;
      kind: 'enemyHit';
      enemyId: number;
      pos: Pos;
      origin: Pos | null;
      amount: number;
    };

interface EnemyHitFeedback {
  enemyId: number;
  pos: Pos;
  start: number;
  dirX: number;
  dirY: number;
  hasDirection: boolean;
}

interface EnemySpawnFx {
  enemyId: number;
  pos: Pos;
  kind: EnemyKind;
  elite: boolean;
  start: number;
  emitted: boolean;
}

interface EnemyDeathFx {
  enemyId: number;
  pos: Pos;
  kind: EnemyKind;
  elite: boolean;
  start: number;
  emitted: boolean;
}

interface EnemyPainVisual {
  flash: number;
  painBlink: boolean;
  shakeX: number;
  shakeY: number;
}

const NEUTRAL_PAIN: EnemyPainVisual = {
  flash: 0,
  painBlink: false,
  shakeX: 0,
  shakeY: 0,
};

interface PendingEnemyDamage {
  enemyId: number;
  hpBefore: number;
  hpAfter: number;
  impactAt: number;
}

interface StagedRemovedEnemy {
  enemy: {
    id: number;
    pos: Pos;
    kind: EnemyKind;
    hp: number;
    maxHp: number;
    attack: number;
    elite?: boolean;
  };
  deathAt: number;
}

const HIT_FEEDBACK_MS = 440;
const HIT_FLASH_MS = 145;
const HIT_BLINK_MS = 195;
const HIT_BUMP_MS = 360;
const HIT_SHAKE_MS = 290;
const AREA_WAVE_FADE_MS = 540;

interface AreaWaveEffect {
  origin: Pos;
  cells: Pos[];
  start: number;
  maxDistance: number;
  color: string;
}

interface TriggerHighlight {
  pos: Pos;
  start: number;
  duration: number;
  color: string;
}

interface TriggerAreaEffect {
  cells: Pos[];
  start: number;
  duration: number;
  color: string;
}

interface TriggerTrail {
  cells: Pos[];
  start: number;
  duration: number;
  color: string;
}

interface CoreLink {
  from: Pos;
  to: Pos;
  start: number;
  duration: number;
  color: string;
}

interface StagedEnemyVisual {
  center: { x: number; y: number };
  hp: number;
  scale: number;
  alpha: number;
  enemy: EnemyBattleEnemy;
}

interface StagedDieVisual {
  center: { x: number; y: number };
  hp: number;
  scale: number;
  alpha: number;
  die: EnemyBattleDie;
}

export interface DragVisual {
  dieId: number;
  from: Pos;
  offsetX: number;
  offsetY: number;
  mergeTargets: Pos[];
  moveTargets: Pos[];
  attackTargets: Pos[];
  safeAttackTargets: Pos[];
  reachCells: Pos[];
  hoveredTarget: Pos | null;
}

export interface PlacementDragVisual {
  value: number;
  clientX: number;
  clientY: number;
  hoveredCell: Pos | null;
  valid: boolean;
}

interface PrevEnemySnapshot {
  id: number;
  pos: Pos;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  attack: number;
  elite?: boolean;
}

interface PrevSnapshot {
  grid: GridSize;
  corePos: Pos;
  dice: Map<number, Pos>;
  enemies: Map<number, PrevEnemySnapshot>;
}

type Ghost =
  | {
      kind: 'die';
      level: number;
      hp: number;
      fromPos: Pos;
      toPos: Pos | null;
      grid: GridSize;
      start: number;
      duration: number;
    }
  | {
      kind: 'enemy';
      enemyKind: EnemyKind;
      elite: boolean;
      attack: number;
      hp: number;
      maxHp: number;
      fromPos: Pos;
      toPos: Pos | null;
      grid: GridSize;
      start: number;
      duration: number;
    };

type ParticleShape = 'circle' | 'shard' | 'star' | 'puff';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  start: number;
  duration: number;
  size: number;
  color: string;
  shape?: ParticleShape;
  rotation?: number;
  spin?: number;
  alpha?: number;
}

interface Floater {
  text: string;
  x: number;
  y: number;
  start: number;
  duration: number;
  color: string;
  size: number;
}

interface ShotEffect {
  from: { x: number; y: number };
  to: { x: number; y: number };
  start: number;
  duration: number;
  width: number;
}

const PIP_LAYOUTS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[0, 0]],
  2: [
    [-1, -1],
    [1, 1],
  ],
  3: [
    [-1, -1],
    [0, 0],
    [1, 1],
  ],
  4: [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ],
  5: [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ],
  6: [
    [-1, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 1],
  ],
};

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points: number,
  rotation = 0,
): void {
  ctx.beginPath();
  for (let index = 0; index < points * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = rotation + (Math.PI * index) / points;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
}

function heartPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.92);
  // Full, rounded left side and lobe.
  ctx.bezierCurveTo(cx - s * 0.74, cy + s * 0.54, cx - s * 1.05, cy + s * 0.18, cx - s * 0.96, cy - s * 0.22);
  ctx.bezierCurveTo(cx - s * 0.89, cy - s * 0.68, cx - s * 0.34, cy - s * 0.8, cx, cy - s * 0.28);
  // Mirrored right lobe and side.
  ctx.bezierCurveTo(cx + s * 0.34, cy - s * 0.8, cx + s * 0.89, cy - s * 0.68, cx + s * 0.96, cy - s * 0.22);
  ctx.bezierCurveTo(cx + s * 1.05, cy + s * 0.18, cx + s * 0.74, cy + s * 0.54, cx, cy + s * 0.92);
  ctx.closePath();
}

function drawFireHazardGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
): void {
  ctx.lineWidth = Math.max(1.6, size * 0.042);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COLORS.ink;
  ctx.fillStyle = COLORS.fire;

  // Wide, three-tipped outer flame.
  ctx.beginPath();
  ctx.moveTo(cx, cy + size * 0.32);
  ctx.quadraticCurveTo(cx - size * 0.16, cy + size * 0.34, cx - size * 0.27, cy + size * 0.22);
  ctx.quadraticCurveTo(cx - size * 0.4, cy + size * 0.1, cx - size * 0.38, cy - size * 0.12);
  ctx.quadraticCurveTo(cx - size * 0.28, cy - size * 0.05, cx - size * 0.19, cy - size * 0.02);
  ctx.quadraticCurveTo(cx - size * 0.12, cy - size * 0.15, cx, cy - size * 0.45);
  ctx.quadraticCurveTo(cx + size * 0.08, cy - size * 0.18, cx + size * 0.17, cy - size * 0.03);
  ctx.quadraticCurveTo(cx + size * 0.28, cy - size * 0.08, cx + size * 0.39, cy - size * 0.18);
  ctx.quadraticCurveTo(cx + size * 0.41, cy + size * 0.06, cx + size * 0.29, cy + size * 0.19);
  ctx.quadraticCurveTo(cx + size * 0.18, cy + size * 0.31, cx, cy + size * 0.32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLORS.sunny;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.22);
  ctx.quadraticCurveTo(cx + size * 0.12, cy - size * 0.06, cx + size * 0.12, cy + size * 0.07);
  ctx.quadraticCurveTo(cx + size * 0.12, cy + size * 0.19, cx, cy + size * 0.23);
  ctx.quadraticCurveTo(cx - size * 0.12, cy + size * 0.19, cx - size * 0.12, cy + size * 0.07);
  ctx.quadraticCurveTo(cx - size * 0.12, cy - size * 0.06, cx, cy - size * 0.22);
  ctx.closePath();
  ctx.fill();
}

function textInkOffset(ctx: CanvasRenderingContext2D, text: string): { dx: number; dy: number } {
  const metrics = ctx.measureText(text);
  const left = metrics.actualBoundingBoxLeft;
  const right = metrics.actualBoundingBoxRight;
  const ascent = metrics.actualBoundingBoxAscent;
  const descent = metrics.actualBoundingBoxDescent;
  if (![left, right, ascent, descent].every(Number.isFinite)) {
    return { dx: 0, dy: 0 };
  }
  return { dx: (left - right) / 2, dy: (ascent - descent) / 2 };
}

function fillInkCentered(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const { dx, dy } = textInkOffset(ctx, text);
  ctx.fillText(text, cx + dx, cy + dy);
}

function drawSwordGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  iconH: number,
  color: string,
): void {
  const bladeHalf = iconH * 0.16;
  const guardY = iconH * 0.13;
  const gripEndY = iconH * 0.4;
  const guardHalf = iconH * 0.24;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -iconH * 0.55);
  ctx.lineTo(bladeHalf, -iconH * 0.2);
  ctx.lineTo(bladeHalf, guardY);
  ctx.lineTo(-bladeHalf, guardY);
  ctx.lineTo(-bladeHalf, -iconH * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = Math.max(1.1, iconH * 0.11);
  ctx.beginPath();
  ctx.moveTo(-guardHalf, guardY);
  ctx.lineTo(guardHalf, guardY);
  ctx.stroke();
  ctx.lineWidth = Math.max(1.1, iconH * 0.12);
  ctx.beginPath();
  ctx.moveTo(0, guardY);
  ctx.lineTo(0, gripEndY);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, gripEndY + iconH * 0.01, Math.max(0.85, iconH * 0.075), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShieldGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  fill: string | null,
  stroke: string | null,
  mark: 'check' | 'bar' | null = null,
): void {
  const w = size * 0.42;
  const top = cy - size * 0.5;
  const shoulderY = cy - size * 0.3;
  const bottom = cy + size * 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.quadraticCurveTo(cx + w * 0.55, top + size * 0.12, cx + w, shoulderY);
  ctx.lineTo(cx + w, cy - size * 0.04);
  ctx.quadraticCurveTo(cx + w, cy + size * 0.3, cx, bottom);
  ctx.quadraticCurveTo(cx - w, cy + size * 0.3, cx - w, cy - size * 0.04);
  ctx.lineTo(cx - w, shoulderY);
  ctx.quadraticCurveTo(cx - w * 0.55, top + size * 0.12, cx, top);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1, size * 0.12);
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  if (mark) {
    ctx.strokeStyle = stroke ?? COLORS.ink;
    ctx.lineWidth = Math.max(1, size * 0.14);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (mark === 'check') {
      ctx.moveTo(cx - size * 0.17, cy - size * 0.02);
      ctx.lineTo(cx - size * 0.03, cy + size * 0.12);
      ctx.lineTo(cx + size * 0.18, cy - size * 0.13);
    } else {
      ctx.moveTo(cx - size * 0.16, cy - size * 0.01);
      ctx.lineTo(cx + size * 0.16, cy - size * 0.01);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function cellCenter(pos: Pos, layout: Layout): { x: number; y: number } {
  return {
    x: layout.originX + (pos.c + 0.5) * layout.slot,
    y: layout.originY + (pos.r + 0.5) * layout.slot,
  };
}

function lerpPoint(
  from: { x: number; y: number },
  to: { x: number; y: number },
  t: number,
): { x: number; y: number } {
  return { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) };
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function contactPoints(
  enemyPos: Pos,
  diePos: Pos,
  layout: Layout,
): { enemy: { x: number; y: number }; die: { x: number; y: number }; midpoint: { x: number; y: number } } {
  const enemyCenter = cellCenter(enemyPos, layout);
  const dieCenter = cellCenter(diePos, layout);
  const midpoint = {
    x: (enemyCenter.x + dieCenter.x) / 2,
    y: (enemyCenter.y + dieCenter.y) / 2,
  };
  const dx = dieCenter.x - enemyCenter.x;
  const dy = dieCenter.y - enemyCenter.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  // Offset both tokens from the exact midpoint so their bodies clash without completely hiding each other.
  const offset = layout.slot * 0.24;
  return {
    midpoint,
    enemy: { x: midpoint.x - ux * offset, y: midpoint.y - uy * offset },
    die: { x: midpoint.x + ux * offset, y: midpoint.y + uy * offset },
  };
}

function tileBox(pos: Pos, layout: Layout): { x: number; y: number; size: number } {
  const size = layout.slot - layout.gap;
  return {
    x: layout.originX + pos.c * layout.slot + layout.gap / 2,
    y: layout.originY + pos.r * layout.slot + layout.gap / 2,
    size,
  };
}

function popScale(now: number, start: number, duration: number, instant: boolean): number {
  const p = progressBetween(now, start, duration, instant);
  return 0.55 + 0.45 * easeOutBack(p);
}

function pulseScale(now: number, start: number, duration: number, amount: number, instant: boolean): number {
  const p = progressBetween(now, start, duration, instant);
  return 1 + Math.sin(p * Math.PI) * amount;
}

export interface TriggerHighlightFrame {
  tileFillAlpha: number;
  tileStrokeAlpha: number;
  ringAlpha: number;
  ringRadiusFactor: number;
}

export function getCornerStrideCueCells(
  state: Pick<GameState, 'grid' | 'terrain' | 'catalysts' | 'mode'>,
): Pos[] {
  if (!isEndlessMode(state) || !hasCatalyst(state, 'cornerStride')) {
    return [];
  }
  return [
    { c: 0, r: 0 },
    { c: state.grid.cols - 1, r: 0 },
    { c: 0, r: state.grid.rows - 1 },
    { c: state.grid.cols - 1, r: state.grid.rows - 1 },
  ].filter((pos) => findTerrainAt(state.terrain, pos) === undefined);
}

export function triggerHighlightFrame(progress: number, pulseWave = 0): TriggerHighlightFrame {
  const c = clamp01(progress);
  const fade = 1 - c * c * (3 - 2 * c);
  const pulse = 0.85 + 0.15 * Math.max(-1, Math.min(1, pulseWave));
  return {
    tileFillAlpha: 0.26 * fade,
    tileStrokeAlpha: 0.9 * fade * pulse,
    ringAlpha: 0.85 * fade,
    ringRadiusFactor: 0.3 + 0.42 * easeOutCubic(c),
  };
}

export interface TriggerAreaFrame {
  tileFillAlpha: number;
  tileStrokeAlpha: number;
}

export function triggerAreaFrame(progress: number, pulseWave = 0): TriggerAreaFrame {
  const c = clamp01(progress);
  const fade =
    c < 0.68 ? 1 : 1 - easeOutCubic(clamp01((c - 0.68) / 0.32));
  const pulse = 0.88 + 0.12 * Math.max(-1, Math.min(1, pulseWave));
  return {
    tileFillAlpha: 0.2 * fade,
    tileStrokeAlpha: 0.84 * fade * pulse,
  };
}

export interface CoreLinkFrame {
  /** Eased travel progress of the trail head along the beam, 0..1. */
  travel: number;
  /** Opacity multiplier for the connecting line. */
  alpha: number;
  /** Opacity multiplier for the bright trail head. */
  headAlpha: number;
  /** Subtle pulse applied to the glow while connected. */
  pulse: number;
}

export function coreLinkFrame(ageMs: number): CoreLinkFrame | null {
  if (ageMs < 0 || ageMs >= CORE_LINK_TRAIL_MS) {
    return null;
  }
  const travel = easeOutCubic(clamp01(ageMs / CORE_LINK_TRAVEL_MS));
  const fade =
    ageMs <= CORE_LINK_BEAT_MS
      ? 1
      : 1 -
        easeOutCubic(
          clamp01((ageMs - CORE_LINK_BEAT_MS) / (CORE_LINK_TRAIL_MS - CORE_LINK_BEAT_MS)),
        );
  const headAlpha = ageMs <= CORE_LINK_TRAVEL_MS ? 1 : fade;
  const pulse = 0.85 + 0.15 * Math.sin(ageMs / 55);
  return { travel, alpha: fade, headAlpha, pulse };
}

export class BoardRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private scaleX = 1;
  private scaleY = 1;

  private prev: PrevSnapshot | null = null;
  private prevValues = new Map<string, number>();
  private ghosts: Ghost[] = [];
  private battleBumps: AttackBump[] = [];
  private enemyBattleBeats: ActiveEnemyBattleBeat[] = [];
  private enemyStrikes: ActiveEnemyStrikeBeat[] = [];
  private playerStrikes: ActivePlayerStrikeBeat[] = [];
  private scheduledEffects: ScheduledEffect[] = [];
  private holdState: GameState | null = null;
  private holdUntil = 0;
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private shots: ShotEffect[] = [];
  private pulseDice = new Set<number>();
  private animStart = 0;
  private expandedFrom: GridSize | null = null;
  private expansionStart = 0;
  private coreHitStart = 0;
  private pendingEnemyDamage: PendingEnemyDamage[] = [];
  private stagedRemovedEnemies: StagedRemovedEnemy[] = [];
  private enemyHitFeedback: EnemyHitFeedback[] = [];
  private enemySpawnFx: EnemySpawnFx[] = [];
  private enemySpawnFxStarted = new Set<number>();
  private enemyDeathFx: EnemyDeathFx[] = [];
  private areaWaves: AreaWaveEffect[] = [];

  private drag: DragVisual | null = null;
  private placementDrag: PlacementDragVisual | null = null;
  private debugPlacementPreview: number | null = null;
  private deployPreview = false;
  private reducedMotion = false;

  private intentState: GameState | null = null;
  private intents: EnemyIntent[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private readonly buffOverlay: DieBuffOverlay | null;
  private readonly tacticFxOverlay: TacticFxOverlay | null;
  private triggerHighlights: TriggerHighlight[] = [];
  private triggerAreas: TriggerAreaEffect[] = [];
  private triggerTrails: TriggerTrail[] = [];
  private coreLinks: CoreLink[] = [];
  private catalystPreview: CatalystPreview | null = null;
  private previewOverlayRef: CatalystPreview | null = null;
  private previewOverlaySlot = 0;
  private overlayShakeX = 0;
  private overlayShakeY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('2D canvas context is not available');
    }
    this.ctx = context;
    this.buffOverlay = canvas.parentElement ? new DieBuffOverlay(canvas.parentElement) : null;
    this.tacticFxOverlay = canvas.parentElement
      ? new TacticFxOverlay(canvas.parentElement)
      : null;

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = media.matches;
      media.addEventListener('change', (event) => {
        this.reducedMotion = event.matches;
      });
    }

    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    }
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    const backingWidth = Math.max(1, Math.round(this.width * dpr));
    const backingHeight = Math.max(1, Math.round(this.height * dpr));
    if (this.canvas.width !== backingWidth || this.canvas.height !== backingHeight) {
      this.canvas.width = backingWidth;
      this.canvas.height = backingHeight;
    }
    // Map CSS coordinates onto the rounded backing store so fractional mobile
    // viewport sizes don't clip or scale the canvas contents.
    this.scaleX = backingWidth / this.width;
    this.scaleY = backingHeight / this.height;
  }

  reset(): void {
    this.buffOverlay?.clear();
    this.tacticFxOverlay?.clear();
    this.prev = null;
    this.prevValues.clear();
    this.ghosts = [];
    this.battleBumps = [];
    this.enemyBattleBeats = [];
    this.enemyStrikes = [];
    this.playerStrikes = [];
    this.scheduledEffects = [];
    this.triggerHighlights = [];
    this.triggerAreas = [];
    this.triggerTrails = [];
    this.coreLinks = [];
    this.catalystPreview = null;
    this.previewOverlayRef = null;
    this.previewOverlaySlot = 0;
    this.holdState = null;
    this.holdUntil = 0;
    this.particles = [];
    this.floaters = [];
    this.shots = [];
    this.pulseDice.clear();
    this.pendingEnemyDamage = [];
    this.stagedRemovedEnemies = [];
    this.enemyHitFeedback = [];
    this.enemySpawnFx = [];
    this.enemySpawnFxStarted.clear();
    this.enemyDeathFx = [];
    this.areaWaves = [];
    this.expandedFrom = null;
    this.expansionStart = 0;
    this.coreHitStart = 0;
    this.animStart = 0;
    this.drag = null;
    this.placementDrag = null;
    this.debugPlacementPreview = null;
    this.deployPreview = false;
    this.intentState = null;
    this.intents = [];
  }

  setDrag(drag: DragVisual | null): void {
    this.drag = drag;
  }

  setCatalystPreview(preview: CatalystPreview | null): void {
    this.catalystPreview = preview;
    this.previewOverlayRef = null;
    if (!preview) {
      this.tacticFxOverlay?.setPreviewBadges([]);
    }
  }

  setPlacementDrag(drag: PlacementDragVisual | null): void {
    this.placementDrag = drag;
  }

  setDeployPreview(active: boolean): void {
    this.deployPreview = active;
  }

  setDebugPlacementPreview(level: number | null): void {
    this.debugPlacementPreview = level;
  }

  getSlotSize(state: GameState): number {
    return this.computeLayout(state.grid).slot;
  }

  clientCenterForCell(pos: Pos, state: GameState): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const layout = this.computeLayout(state.grid);
    const center = cellCenter(pos, layout);
    return { x: rect.left + center.x, y: rect.top + center.y };
  }

  posFromClient(clientX: number, clientY: number, state: GameState): Pos | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const layout = this.computeLayout(state.grid);
    const c = Math.floor((x - layout.originX) / layout.slot);
    const r = Math.floor((y - layout.originY) / layout.slot);
    if (c < 0 || c >= state.grid.cols || r < 0 || r >= state.grid.rows) {
      return null;
    }
    return { c, r };
  }

  private computeLayout(grid: GridSize): Layout {
    const pad = Math.max(8, Math.min(this.width, this.height) * 0.03);
    const usableW = Math.max(1, this.width - pad * 2);
    const usableH = Math.max(1, this.height - pad * 2);
    const slot = Math.min(usableW / grid.cols, usableH / grid.rows);
    const gap = Math.max(2.5, slot * 0.075);
    const originX = (this.width - grid.cols * slot) / 2;
    const originY = (this.height - grid.rows * slot) / 2;
    return { originX, originY, slot, gap };
  }

  sync(prev: GameState, next: GameState, events: GameEvent[], now: number): void {
    this.animStart = now;
    this.prevValues.clear();
    this.pulseDice.clear();
    this.ghosts = [];
    this.battleBumps = [];
    this.enemyBattleBeats = [];
    this.enemyStrikes = [];
    this.playerStrikes = [];
    this.scheduledEffects = [];
    this.triggerHighlights = [];
    this.triggerAreas = [];
    this.triggerTrails = [];
    this.coreLinks = [];
    this.catalystPreview = null;
    this.previewOverlayRef = null;
    this.previewOverlaySlot = 0;
    this.tacticFxOverlay?.clear();
    this.holdState = null;
    this.holdUntil = 0;
    this.particles = [];
    this.floaters = [];
    this.shots = [];
    this.pendingEnemyDamage = [];
    this.stagedRemovedEnemies = [];
    this.enemyHitFeedback = [];
    this.enemySpawnFx = [];
    this.enemySpawnFxStarted.clear();
    this.enemyDeathFx = [];
    this.areaWaves = [];
    this.expandedFrom =
      prev.grid.cols !== next.grid.cols || prev.grid.rows !== next.grid.rows
        ? { ...prev.grid }
        : null;
    this.expansionStart = now;

    const prevDice = new Map<number, Pos>();
    for (const die of prev.dice) {
      prevDice.set(die.id, { ...die.pos });
      this.prevValues.set(`die-${die.id}`, die.level * 10000 + die.hp);
    }
    const prevEnemies = new Map<number, PrevEnemySnapshot>();
    for (const enemy of prev.enemies) {
      prevEnemies.set(enemy.id, {
        id: enemy.id,
        pos: { ...enemy.pos },
        kind: enemy.kind,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        attack: enemy.attack,
        elite: enemy.elite === true,
      });
      this.prevValues.set(`enemy-${enemy.id}`, enemy.attack * 10000 + enemy.hp);
    }
    for (const event of events) {
      if (event.type === 'enemyTeleported') {
        const entry = prevEnemies.get(event.enemyId);
        if (entry) {
          entry.pos = { ...event.to };
        }
      }
    }
    this.prev = {
      grid: { ...prev.grid },
      corePos: { ...prev.core.pos },
      dice: prevDice,
      enemies: prevEnemies,
    };

    const enemyDamageTimings = getEnemyDamageTimings(events);
    const enemyDamageTimingByEventIndex = new Map(
      enemyDamageTimings.map((timing) => [timing.eventIndex, timing]),
    );
    const pendingRemovedEnemyIds = new Set<number>();
    for (const timing of enemyDamageTimings) {
      const event = events[timing.eventIndex];
      if (!event || event.type !== 'enemyDamaged') {
        continue;
      }
      for (const hit of event.hits) {
        const hitTiming = timing.hits.find((candidate) => candidate.enemyId === hit.enemyId);
        if (!hitTiming) {
          continue;
        }
        const impactAt = now + hitTiming.impactMs;
        this.pendingEnemyDamage.push({
          enemyId: hit.enemyId,
          hpBefore: hit.enemyHpBefore,
          hpAfter: hit.enemyHpAfter,
          impactAt,
        });
        if (hit.enemyRemoved) {
          pendingRemovedEnemyIds.add(hit.enemyId);
          const prevEnemy = this.prev.enemies.get(hit.enemyId);
          if (prevEnemy) {
            const existing = this.stagedRemovedEnemies.find(
              (candidate) => candidate.enemy.id === hit.enemyId,
            );
            if (existing) {
              existing.deathAt = Math.max(existing.deathAt, impactAt);
            } else {
              this.stagedRemovedEnemies.push({
                enemy: { ...prevEnemy, pos: { ...prevEnemy.pos } },
                deathAt: impactAt,
              });
            }
          }
        }
      }
    }

    const rawBeats = this.reducedMotion ? [] : buildEnemyBattleBeats(prev, events);
    const combatByDieId = new Map(
      prev.dice.map((die) => [die.id, getDieCombatSummary(prev, die)]),
    );
    this.enemyBattleBeats = rawBeats.map((beat) => {
      const combat = combatByDieId.get(beat.die.id);
      return {
        ...beat,
        ...(combat ? { die: { ...beat.die, combat } } : {}),
        startAt: now + beat.startMs,
        lungeEndAt: now + beat.lungeEndMs,
        holdEndAt: now + beat.holdEndMs,
        returnEndAt: now + beat.returnEndMs,
        endAt: now + beat.endMs,
      };
    });
    const rawStrikes = this.reducedMotion ? [] : buildEnemyStrikeBeats(events);
    this.enemyStrikes = rawStrikes.map((strike) => ({
      ...strike,
      startAt: now + strike.startMs,
      lungeEndAt: now + strike.lungeEndMs,
      holdEndAt: now + strike.holdEndMs,
      endAt: now + strike.endMs,
    }));
    const rawPlayerStrikes = this.reducedMotion ? [] : buildPlayerStrikeBeats(events);
    this.playerStrikes = rawPlayerStrikes.map((strike) => ({
      ...strike,
      startAt: now + strike.startMs,
      lungeEndAt: now + strike.lungeEndMs,
      holdEndAt: now + strike.holdEndMs,
      endAt: now + strike.endMs,
    }));
    const beatByEventIndex = new Map(
      this.enemyBattleBeats.map((beat) => [beat.eventIndex, beat]),
    );
    const stagedDieIds = new Set(this.enemyBattleBeats.map((beat) => beat.die.id));
    const stagedEnemyIds = new Set(this.enemyBattleBeats.map((beat) => beat.enemy.id));
    for (const staged of this.stagedRemovedEnemies) {
      this.queueEnemyDeathFx(
        staged.enemy.id,
        staged.enemy.kind,
        staged.enemy.pos,
        staged.enemy.elite === true,
        staged.deathAt,
      );
    }
    for (const beat of this.enemyBattleBeats) {
      if (!beat.enemy.killed) {
        continue;
      }
      this.queueEnemyDeathFx(
        beat.enemy.id,
        beat.enemy.kind,
        beat.enemy.endPos,
        beat.enemy.elite,
        beat.returnEndAt,
      );
    }
    for (const event of events) {
      if (event.type !== 'enemyMultiAttack' || !event.enemyRemoved) {
        continue;
      }
      const prevEnemy = this.prev.enemies.get(event.enemyId);
      if (!prevEnemy) {
        continue;
      }
      this.queueEnemyDeathFx(
        event.enemyId,
        event.enemyKind,
        event.enemyPos,
        prevEnemy.elite === true,
        now + (this.reducedMotion ? 0 : COMBAT_LUNGE_MS),
      );
    }
    if (
      this.enemyBattleBeats.length > 0 &&
      events.some((event) => event.type === 'waveSpawned' || event.type === 'arenaExpanded')
    ) {
      this.holdState = prev;
      this.holdUntil = Math.max(...this.enemyBattleBeats.map((beat) => beat.endAt));
    }

    const nextDiceIds = new Set(next.dice.map((die) => die.id));
    const nextEnemyIds = new Set(next.enemies.map((enemy) => enemy.id));
    const ghostDuration = this.reducedMotion ? 1 : 220;

    for (const die of prev.dice) {
      if (nextDiceIds.has(die.id) || stagedDieIds.has(die.id)) {
        continue;
      }
      const merged = events.find(
        (event): event is Extract<GameEvent, { type: 'diceMerged' }> =>
          event.type === 'diceMerged' && event.sourceId === die.id,
      );
      this.ghosts.push({
        kind: 'die',
        level: die.level,
        hp: die.hp,
        fromPos: { ...die.pos },
        toPos: merged ? { ...merged.to } : null,
        grid: { ...prev.grid },
        start: now,
        duration: ghostDuration,
      });
    }
    for (const enemy of prev.enemies) {
      if (
        nextEnemyIds.has(enemy.id) ||
        stagedEnemyIds.has(enemy.id) ||
        pendingRemovedEnemyIds.has(enemy.id)
      ) {
        continue;
      }
      const coreHit = events.find(
        (event): event is Extract<GameEvent, { type: 'coreDamaged' }> =>
          event.type === 'coreDamaged' && event.enemyId === enemy.id,
      );
      if (!coreHit) {
        this.queueEnemyDeathFx(enemy.id, enemy.kind, enemy.pos, enemy.elite === true, now);
      }
      this.ghosts.push({
        kind: 'enemy',
        enemyKind: enemy.kind,
        elite: enemy.elite === true,
        attack: enemy.attack,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        fromPos: { ...enemy.pos },
        toPos: coreHit ? { ...prev.core.pos } : null,
        grid: { ...prev.grid },
        start: now,
        duration: ghostDuration,
      });
    }

    const layout = this.computeLayout(next.grid);
    const triggerTimingByEventIndex = new Map(
      getTacticTriggerTimings(events).map((timing) => [timing.eventIndex, timing]),
    );
    let triggerStackIndex = 0;
    let sixShooterTriggerStartMs = 0;
    for (const timing of triggerTimingByEventIndex.values()) {
      const triggerEvent = events[timing.eventIndex];
      if (
        triggerEvent?.type === 'tacticTriggered' &&
        triggerEvent.source.kind === 'catalyst' &&
        triggerEvent.source.id === 'sixShooter'
      ) {
        sixShooterTriggerStartMs = timing.startMs;
        break;
      }
    }
    const addFloater = (
      pos: Pos,
      text: string,
      color: string,
      sizeFactor = 0.32,
      liftFactor = 0.18,
    ): void => {
      this.pushFloater(pos, text, color, sizeFactor, liftFactor, now, layout);
    };

    for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
      const event = events[eventIndex];
      if (!event) {
        continue;
      }
      switch (event.type) {
        case 'tacticTriggered': {
          if (event.quiet) {
            break;
          }
          const timing = triggerTimingByEventIndex.get(eventIndex);
          const at = now + (this.reducedMotion ? 0 : timing?.startMs ?? 0);
          const leadMs = !this.reducedMotion && timing ? getCoreLinkLeadMs(event) : 0;
          if (leadMs > 0) {
            for (const target of getCoreBuffTriggerTargets(event)) {
              this.coreLinks.push({
                from: { ...next.core.pos },
                to: { ...target.pos },
                start: at,
                duration: CORE_LINK_TRAIL_MS,
                color: target.color,
              });
            }
          }
          this.scheduledEffects.push({
            at: at + leadMs,
            kind: 'trigger',
            event,
            stackIndex: event.presentation === 'action' ? 0 : triggerStackIndex,
          });
          if (event.presentation !== 'action') {
            triggerStackIndex += 1;
          }
          break;
        }
        case 'diceMerged':
          this.pulseDice.add(event.survivorId);
          this.spawnParticles(cellCenter(event.to, layout), layout.slot, 7, [
            COLORS.sunny,
            COLORS.sunny,
            COLORS.mint,
            COLORS.card,
          ], now);
          break;
        case 'mergeBlast': {
          for (const hit of event.hits) {
            const amount = hit.enemyHpBefore - hit.enemyHpAfter;
            if (amount > 0) {
              this.queueEnemyHit(hit.enemyId, hit.enemyPos, event.pos, amount, now);
            }
          }
          break;
        }
        case 'diceDestroyed': {
          for (const dieId of event.dieIds) {
            const die = prev.dice.find((candidate) => candidate.id === dieId);
            if (!die) {
              continue;
            }
            this.spawnParticles(cellCenter(die.pos, layout), layout.slot, 7, [
              COLORS.coral,
              COLORS.card,
              COLORS.sunny,
            ], now);
          }
          break;
        }
        case 'carePackageDropped': {
          this.spawnParticles(cellCenter(event.pos, layout), layout.slot, 8, [
            COLORS.sunny,
            COLORS.mint,
            COLORS.card,
          ], now);
          addFloater(event.pos, 'Care package', COLORS.coralDark, 0.26, 0.14);
          break;
        }
        case 'carePackageExpired':
          break;
        case 'carePackageCollected': {
          this.spawnParticles(cellCenter(event.pos, layout), layout.slot, 8, [
            COLORS.sunny,
            COLORS.coral,
            COLORS.card,
          ], now);
          addFloater(event.pos, 'Package!', COLORS.coralDark, 0.28, 0.16);
          break;
        }
        case 'carePackageOpened': {
          this.spawnParticles(cellCenter(event.pos, layout), layout.slot, 9, [
            COLORS.lilacDark,
            COLORS.sunny,
            COLORS.card,
          ], now);
          break;
        }
        case 'battle': {
          const beat = beatByEventIndex.get(eventIndex);
          if (beat) {
            this.scheduleEnemyBattleEffects(beat);
            break;
          }
          const attackerMoved = event.attacker === 'die' ? event.dieTo !== null : event.enemyTo !== null;
          if (!attackerMoved) {
            this.battleBumps.push({
              kind: event.attacker === 'die' ? 'die' : 'enemy',
              id: event.attacker === 'die' ? event.dieId : event.enemyId,
              from: event.attacker === 'die' ? { ...event.diePos } : { ...event.enemyPos },
              to: event.attacker === 'die' ? { ...event.enemyPos } : { ...event.diePos },
              start: now,
              duration: 220,
              ...(event.attacker === 'die' && event.attackKind === 'leapfrog' ? { leap: true } : {}),
            });
          }
          const impactPos = event.attacker === 'die' ? event.enemyPos : event.diePos;
          if (event.attacker === 'enemy') {
            this.spawnParticles(cellCenter(impactPos, layout), layout.slot, 9, [
              COLORS.coral,
              COLORS.coralDark,
              COLORS.card,
              COLORS.sunny,
            ], now);
          }
          const enemyDamage = event.enemyHpBefore - event.enemyHpAfter;
          if (enemyDamage > 0) {
            this.queueEnemyHit(event.enemyId, event.enemyPos, event.diePos, enemyDamage, now);
          }
          if (event.enemyAttack > 0) {
            addFloater(event.diePos, `-${event.enemyAttack}`, COLORS.inkSoft, 0.28, 0.04);
          }
          break;
        }
        case 'enemyDamaged': {
          const timing = enemyDamageTimingByEventIndex.get(eventIndex);
          if (!timing) {
            break;
          }
          if (
            (event.cause === 'leapfrogQuake' || event.cause === 'mergeLine') &&
            event.origin &&
            event.axis
          ) {
            const cells = getAxisCellsUntilWall(
              next.grid,
              next.terrain,
              event.origin,
              event.axis,
            );
            if (cells.length > 0) {
              const maxDistance = Math.max(
                ...cells.map(
                  (cell) =>
                    Math.abs(cell.c - event.origin!.c) + Math.abs(cell.r - event.origin!.r),
                ),
              );
              this.areaWaves.push({
                origin: { ...event.origin },
                cells: cells.map((cell) => ({ ...cell })),
                start: now + timing.startMs + AREA_DAMAGE_LEAD_MS,
                maxDistance,
                color: COLORS.coralDark,
              });
            }
          }
          for (const hit of event.hits) {
            const hitTiming = timing.hits.find((candidate) => candidate.enemyId === hit.enemyId);
            if (!hitTiming) {
              continue;
            }
            const amount = hit.enemyHpBefore - hit.enemyHpAfter;
            if (amount <= 0) {
              continue;
            }
            this.queueEnemyHit(
              hit.enemyId,
              hit.enemyPos,
              event.origin ?? null,
              amount,
              now + hitTiming.impactMs,
            );
          }
          break;
        }
        case 'pierce':
        case 'areaAttack': {
          const firstTarget = event.targets[0];
          if (event.dieTo === null && firstTarget) {
            this.battleBumps.push({
              kind: 'die',
              id: event.dieId,
              from: { ...event.diePos },
              to: { ...firstTarget.enemyPos },
              start: now,
              duration: 220,
            });
          }
          for (const target of event.targets) {
            const amount = target.enemyHpBefore - target.enemyHpAfter;
            if (amount > 0) {
              this.queueEnemyHit(target.enemyId, target.enemyPos, event.diePos, amount, now);
            }
          }
          if (event.dieHpBefore > event.dieHpAfter) {
            addFloater(event.diePos, `-${event.dieHpBefore - event.dieHpAfter}`, COLORS.inkSoft, 0.28, 0.04);
          }
          break;
        }
        case 'dieShot': {
          const startMs = this.reducedMotion ? 0 : sixShooterTriggerStartMs;
          const distance = Math.max(1, event.cells.length);
          const duration = AREA_DAMAGE_LEAD_MS + distance * AREA_DAMAGE_STEP_MS;
          const from = cellCenter(event.from, layout);
          const targetCell = event.targetPos ?? event.cells[event.cells.length - 1] ?? event.from;
          const to = cellCenter(targetCell, layout);
          if (!this.reducedMotion) {
            this.shots.push({
              from,
              to,
              start: now + startMs,
              duration,
              width: Math.max(8, layout.slot * 0.22),
            });
          }
          this.spawnParticles(
            from,
            layout.slot,
            4,
            [COLORS.sunny, COLORS.card, COLORS.coral],
            now + startMs,
          );
          break;
        }
        case 'coreShot': {
          const from = cellCenter(event.from, layout);
          const targetCell = event.targetPos ?? event.cells[event.cells.length - 1] ?? event.from;
          const to = cellCenter(targetCell, layout);
          if (!this.reducedMotion) {
            this.shots.push({
              from,
              to,
              start: now,
              duration: 420,
              width: Math.max(10, layout.slot * 0.24),
            });
          }
          this.spawnParticles(
            from,
            layout.slot,
            5,
            [COLORS.sky, COLORS.sunny, COLORS.card],
            now,
          );
          if (event.targetPos) {
            this.spawnParticles(
              to,
              layout.slot,
              6,
              [COLORS.coral, COLORS.sunny, COLORS.card],
              now,
            );
          }
          break;
        }
        case 'enemyShot': {
          const from = cellCenter(event.enemyPos, layout);
          const ray = rayCellsUntilWall(next.grid, next.terrain, event.enemyPos, event.dir);
          const targetCell = event.targetPos ?? ray[ray.length - 1] ?? event.enemyPos;
          const to = cellCenter(targetCell, layout);
          this.shots.push({
            from,
            to,
            start: now,
            duration: 420,
            width: Math.max(10, layout.slot * 0.24),
          });
          this.spawnParticles(from, layout.slot, 4, [COLORS.sunny, COLORS.coral, COLORS.card], now);
          if (event.targetPos) {
            this.spawnParticles(cellCenter(event.targetPos, layout), layout.slot, 7, [
              COLORS.coral,
              COLORS.projectile,
              COLORS.card,
            ], now);
            if (event.target === 'die' && event.damage > 0) {
              addFloater(event.targetPos, `-${event.damage}`, COLORS.inkSoft, 0.28, 0.04);
            }
          } else {
            this.spawnParticles(to, layout.slot, 4, [COLORS.coral, COLORS.sunny, COLORS.card], now);
          }
          break;
        }
        case 'enemyFlame': {
          const from = cellCenter(event.enemyPos, layout);
          const ray = rayCellsUntilWall(next.grid, next.terrain, event.enemyPos, event.dir);
          const targetCell = event.targetPos ?? ray[ray.length - 1] ?? event.enemyPos;
          const to = cellCenter(targetCell, layout);
          this.shots.push({
            from,
            to,
            start: now,
            duration: 460,
            width: Math.max(12, layout.slot * 0.28),
          });
          this.spawnParticles(from, layout.slot, 5, [COLORS.fire, COLORS.sunny, COLORS.card], now);
          for (const cell of event.fireCells) {
            this.spawnParticles(cellCenter(cell, layout), layout.slot, 3, [
              COLORS.fire,
              COLORS.sunny,
              COLORS.card,
            ], now);
          }
          if (event.target === 'die' && event.targetPos && event.damage > 0) {
            addFloater(event.targetPos, `-${event.damage}`, COLORS.inkSoft, 0.28, 0.04);
          }
          break;
        }
        case 'enemyMultiAttack': {
          const impactAt = now + COMBAT_LUNGE_MS;
          const enemyDamage = event.enemyHpBefore - event.enemyHpAfter;
          if (enemyDamage > 0) {
            this.queueEnemyHit(event.enemyId, event.enemyPos, null, enemyDamage, impactAt);
          }
          for (const hit of event.hits) {
            this.scheduledEffects.push({
              at: impactAt,
              kind: 'particles',
              origin: { kind: 'pos', pos: { ...hit.pos } },
              count: 7,
              palette: [COLORS.coral, COLORS.sunny, COLORS.card],
            });
            if (hit.target === 'die' && hit.damage > 0) {
              this.scheduledEffects.push({
                at: impactAt,
                kind: 'floater',
                pos: { ...hit.pos },
                text: `-${hit.damage}`,
                color: COLORS.inkSoft,
                sizeFactor: 0.28,
                liftFactor: 0.04,
              });
            }
          }
          break;
        }
        case 'bombExploded': {
          this.triggerAreas.push({
            cells: event.cells.map((cell) => ({ ...cell })),
            start: now,
            duration: TRIGGER_FX_MS,
            color: COLORS.bomb,
          });
          for (const cell of event.cells) {
            this.spawnParticles(cellCenter(cell, layout), layout.slot, 8, [
              COLORS.bomb,
              COLORS.sunny,
              COLORS.card,
            ], now);
          }
          for (const hit of event.hits) {
            if (hit.target === 'die' && hit.damage > 0) {
              addFloater(hit.pos, `-${hit.damage}`, COLORS.inkSoft, 0.28, 0.04);
            }
          }
          break;
        }
        case 'projectileHit':
          if (event.target !== 'wall') {
            this.spawnParticles(cellCenter(event.pos, layout), layout.slot, 8, [
              COLORS.projectile,
              COLORS.coral,
              COLORS.card,
            ], now);
          }
          if (event.target === 'die' && event.damage > 0) {
            addFloater(event.pos, `-${event.damage}`, COLORS.inkSoft, 0.28, 0.04);
          }
          break;
        case 'hazardTriggered': {
          const isFire = event.kind === 'fire';
          const center = cellCenter(event.pos, layout);
          const color = isFire ? COLORS.fire : COLORS.poison;
          const palette = isFire
            ? [COLORS.fire, COLORS.sunny, COLORS.coral, COLORS.card]
            : [COLORS.poison, COLORS.mintSoft, COLORS.lilacDark, COLORS.card];
          this.spawnParticles(center, layout.slot, isFire ? 12 : 10, palette, now);
          if (!this.reducedMotion) {
            this.triggerHighlights.push({
              pos: { ...event.pos },
              start: now,
              duration: 700,
              color,
            });
          }
          if (event.amount > 0) {
            addFloater(event.pos, `-${event.amount}`, color, 0.34, 0.1);
          }
          break;
        }
        case 'dieMoved':
          this.spawnParticles(cellCenter(event.from, layout), layout.slot, 5, [
            COLORS.cell,
            COLORS.mintSoft,
            COLORS.card,
          ], now);
          break;
        case 'enemyTeleported': {
          const from = cellCenter(event.from, layout);
          const to = cellCenter(event.to, layout);
          this.spawnParticles(from, layout.slot, 8, [COLORS.sky, COLORS.card, COLORS.coral], now);
          this.spawnParticles(to, layout.slot, 8, [COLORS.sky, COLORS.card, COLORS.coral], now);
          break;
        }
        case 'coreDamaged': {
          this.coreHitStart = now;
          const center = cellCenter(next.core.pos, layout);
          this.floaters.push({
            text: `-${event.amount}`,
            x: center.x,
            y: center.y - layout.slot * 0.2,
            start: now,
            duration: 1550,
            color: COLORS.coralDark,
            size: Math.max(20, layout.slot * 0.42),
          });
          this.spawnParticles(center, layout.slot, 10, [
            COLORS.coral,
            COLORS.coralDark,
            COLORS.card,
          ], now);
          break;
        }
        case 'dieHealed':
          if (event.amount > 0) {
            addFloater(event.pos, `+${event.amount}`, COLORS.mint, 0.34, 0.08);
          }
          break;
        case 'coreHealed': {
          const center = cellCenter(next.core.pos, layout);
          this.floaters.push({
            text: `+${event.amount}`,
            x: center.x,
            y: center.y - layout.slot * 0.2,
            start: now,
            duration: 1450,
            color: COLORS.mint,
            size: Math.max(20, layout.slot * 0.42),
          });
          break;
        }
        default:
          break;
      }
    }
  }

  private queueEnemyHit(
    enemyId: number,
    pos: Pos,
    origin: Pos | null,
    amount: number,
    at: number,
  ): void {
    this.scheduledEffects.push({
      at,
      kind: 'enemyHit',
      enemyId,
      pos: { ...pos },
      origin: origin ? { ...origin } : null,
      amount,
    });
  }

  private queueEnemyDeathFx(
    enemyId: number,
    kind: EnemyKind,
    pos: Pos,
    elite: boolean,
    start: number,
  ): void {
    if (this.enemyDeathFx.some((effect) => effect.enemyId === enemyId)) {
      return;
    }
    this.enemyDeathFx.push({
      enemyId,
      kind,
      pos: { ...pos },
      elite,
      start,
      emitted: false,
    });
  }

  private activateEnemyHit(
    enemyId: number,
    pos: Pos,
    origin: Pos | null,
    amount: number,
    at: number,
    layout: Layout,
  ): void {
    const center = cellCenter(pos, layout);
    let dirX = 0;
    let dirY = 0;
    if (origin) {
      const source = cellCenter(origin, layout);
      dirX = center.x - source.x;
      dirY = center.y - source.y;
      const length = Math.hypot(dirX, dirY);
      if (length > 0.5) {
        dirX /= length;
        dirY /= length;
      } else {
        dirX = 0;
        dirY = 0;
      }
    }
    const hasDirection = Math.hypot(dirX, dirY) > 0.01;
    this.enemyHitFeedback.push({
      enemyId,
      pos: { ...pos },
      start: at,
      dirX,
      dirY,
      hasDirection,
    });
    this.spawnHitParticles(center, dirX, dirY, layout.slot, at);
    this.pushFloater(pos, `-${amount}`, COLORS.coralDark, 0.3, 0.2, at, layout);
  }

  private spawnHitParticles(
    origin: { x: number; y: number },
    dirX: number,
    dirY: number,
    slot: number,
    now: number,
  ): void {
    if (this.reducedMotion) {
      return;
    }
    const hasDir = Math.hypot(dirX, dirY) > 0.01;
    const baseAngle = hasDir ? Math.atan2(dirY, dirX) : 0;
    const palette = [COLORS.coral, COLORS.sunny, COLORS.card, COLORS.white] as const;
    for (let i = 0; i < 11; i += 1) {
      const angle = hasDir
        ? baseAngle + (Math.random() - 0.5) * 2.2
        : (Math.PI * 2 * i) / 11 + Math.random() * 0.6;
      const speed = (0.0018 + Math.random() * 0.0024) * slot;
      const shape: ParticleShape = i % 4 === 0 ? 'star' : i % 3 === 0 ? 'shard' : 'circle';
      this.particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - slot * 0.0007,
        start: now,
        duration: 280 + Math.random() * 190,
        size: Math.max(2, slot * (0.04 + Math.random() * 0.03)),
        color: palette[i % palette.length] ?? COLORS.sunny,
        shape,
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.018,
      });
    }
  }

  private spawnEnemySpawnParticles(
    origin: { x: number; y: number },
    slot: number,
    kind: EnemyKind,
    elite: boolean,
    now: number,
  ): void {
    const look = ENEMY_LOOKS[kind];
    const palette = [look.fill, look.dark, COLORS.sunny, COLORS.card, COLORS.white];
    const count = elite ? 18 : 14;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.55;
      const speed = (0.0015 + Math.random() * 0.0024) * slot * (elite ? 1.12 : 1);
      const shape: ParticleShape = i % 5 === 0 ? 'star' : i % 3 === 0 ? 'shard' : 'circle';
      this.particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - slot * (0.0009 + Math.random() * 0.0005),
        start: now,
        duration: 320 + Math.random() * 170,
        size: Math.max(
          2,
          slot * (shape === 'circle' ? 0.035 + Math.random() * 0.025 : 0.05 + Math.random() * 0.025),
        ),
        color: palette[i % palette.length] ?? COLORS.sunny,
        shape,
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.02,
      });
    }
    for (let i = 0; i < 5; i += 1) {
      const angle = (Math.PI * 2 * i) / 5 + 0.2;
      const distance = slot * (0.18 + Math.random() * 0.08);
      this.particles.push({
        x: origin.x + Math.cos(angle) * distance,
        y: origin.y + Math.sin(angle) * distance * 0.55 + slot * 0.08,
        vx: Math.cos(angle) * slot * 0.0009,
        vy: -slot * (0.0002 + Math.random() * 0.0003),
        start: now,
        duration: 330 + Math.random() * 110,
        size: Math.max(3, slot * (0.1 + Math.random() * 0.045)),
        color: i % 2 === 0 ? COLORS.card : look.fill,
        shape: 'puff',
        alpha: 0.55,
      });
    }
  }

  private spawnEnemyDeathParticles(
    origin: { x: number; y: number },
    slot: number,
    kind: EnemyKind,
    elite: boolean,
    now: number,
  ): void {
    const look = ENEMY_LOOKS[kind];
    const palette = [look.fill, look.dark, COLORS.sunny, COLORS.coral, COLORS.card, COLORS.white];
    const count = elite ? 32 : 24;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.45;
      const speed = (0.0016 + Math.random() * 0.0032) * slot * (elite ? 1.12 : 1);
      const shape: ParticleShape = i % 6 === 0 ? 'star' : i % 2 === 0 ? 'shard' : 'circle';
      this.particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - slot * 0.001,
        start: now,
        duration: 310 + Math.random() * 130,
        size: Math.max(
          2,
          slot * (shape === 'circle' ? 0.04 + Math.random() * 0.028 : 0.052 + Math.random() * 0.03),
        ),
        color: palette[i % palette.length] ?? COLORS.sunny,
        shape,
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.03,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI * 2 * i) / 6 + 0.3;
      const distance = slot * (0.13 + Math.random() * 0.08);
      this.particles.push({
        x: origin.x + Math.cos(angle) * distance,
        y: origin.y + Math.sin(angle) * distance * 0.6,
        vx: Math.cos(angle) * slot * 0.0012,
        vy: -slot * (0.0004 + Math.random() * 0.0005),
        start: now,
        duration: 310 + Math.random() * 110,
        size: Math.max(4, slot * (0.12 + Math.random() * 0.06)),
        color: i % 2 === 0 ? COLORS.card : look.fill,
        shape: 'puff',
        alpha: 0.5,
      });
    }
  }

  private displayEnemyHp(enemyId: number, finalHp: number, now: number): number {
    const pending = this.pendingEnemyDamage
      .filter((hit) => hit.enemyId === enemyId && hit.impactAt > now)
      .sort((a, b) => a.impactAt - b.impactAt);
    if (pending.length === 0) {
      return finalHp;
    }
    return pending[0]?.hpBefore ?? finalHp;
  }

  private activeEnemyHit(enemyId: number, now: number): EnemyHitFeedback | null {
    let active: EnemyHitFeedback | null = null;
    for (const hit of this.enemyHitFeedback) {
      if (hit.enemyId !== enemyId) {
        continue;
      }
      if (now < hit.start || now > hit.start + HIT_FEEDBACK_MS) {
        continue;
      }
      active = hit;
    }
    return active;
  }

  private enemyBumpOffset(
    enemyId: number,
    layout: Layout,
    now: number,
  ): { x: number; y: number } {
    if (this.reducedMotion) {
      return { x: 0, y: 0 };
    }
    const hit = this.activeEnemyHit(enemyId, now);
    if (!hit || !hit.hasDirection) {
      return { x: 0, y: 0 };
    }
    const elapsed = now - hit.start;
    if (elapsed < 0 || elapsed > HIT_BUMP_MS) {
      return { x: 0, y: 0 };
    }
    const kick = Math.sin((elapsed / HIT_BUMP_MS) * Math.PI);
    const amplitude = layout.slot * 0.18;
    return { x: hit.dirX * amplitude * kick, y: hit.dirY * amplitude * kick };
  }

  private enemyPainVisual(enemyId: number, layout: Layout, now: number): EnemyPainVisual {
    const hit = this.activeEnemyHit(enemyId, now);
    if (!hit) {
      return NEUTRAL_PAIN;
    }
    const elapsed = now - hit.start;
    const flash = elapsed < HIT_FLASH_MS ? 1 - elapsed / HIT_FLASH_MS : 0;
    const painBlink = elapsed < HIT_BLINK_MS;
    if (this.reducedMotion) {
      return { flash, painBlink, shakeX: 0, shakeY: 0 };
    }
    const decay = Math.max(0, 1 - elapsed / HIT_SHAKE_MS);
    const amplitude = layout.slot * 0.04 * decay;
    return {
      flash,
      painBlink,
      shakeX: Math.sin(elapsed * 0.18) * amplitude,
      shakeY: Math.cos(elapsed * 0.21) * amplitude,
    };
  }

  private spawnParticles(
    origin: { x: number; y: number },
    slot: number,
    count: number,
    palette: readonly string[],
    now: number,
  ): void {
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.7;
      const speed = (0.0012 + Math.random() * 0.0028) * slot;
      this.particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - slot * 0.0008,
        start: now,
        duration: 440 + Math.random() * 330,
        size: Math.max(2, slot * (0.045 + Math.random() * 0.04)),
        color: palette[i % palette.length] ?? COLORS.sunny,
      });
    }
  }

  private scheduleEnemyBattleEffects(beat: ActiveEnemyBattleBeat): void {
    this.scheduledEffects.push({
      at: beat.lungeEndAt,
      kind: 'particles',
      origin: { kind: 'midpoint', a: beat.enemy.pos, b: beat.die.pos },
      count: 11,
      palette: [COLORS.coral, COLORS.coralDark, COLORS.card, COLORS.sunny],
    });
    const dieDamage = beat.enemy.hpBefore - beat.enemy.hpAfter;
    if (dieDamage > 0) {
      this.queueEnemyHit(beat.enemy.id, beat.enemy.pos, beat.die.pos, dieDamage, beat.lungeEndAt);
    }
    const enemyDamage = beat.die.hpBefore - beat.die.hpAfter;
    if (enemyDamage > 0) {
      this.scheduledEffects.push({
        at: beat.lungeEndAt,
        kind: 'floater',
        pos: beat.die.pos,
        text: `-${enemyDamage}`,
        color: COLORS.inkSoft,
        sizeFactor: 0.28,
        liftFactor: 0.04,
      });
    }
    if (beat.die.killed) {
      this.scheduledEffects.push({
        at: beat.holdEndAt,
        kind: 'particles',
        origin: { kind: 'midpoint', a: beat.enemy.pos, b: beat.die.pos },
        count: 10,
        palette: [COLORS.mint, COLORS.mintSoft, COLORS.card],
      });
    }
  }

  private pushFloater(
    pos: Pos,
    text: string,
    color: string,
    sizeFactor: number,
    liftFactor: number,
    start: number,
    layout: Layout,
  ): void {
    const center = cellCenter(pos, layout);
    this.floaters.push({
      text,
      x: center.x,
      y: center.y - layout.slot * liftFactor,
      start,
      duration: 1550,
      color,
      size: Math.max(13, layout.slot * sizeFactor),
    });
  }

  private flushScheduledEffects(now: number, layout: Layout): void {
    if (this.scheduledEffects.length === 0) {
      return;
    }
    const due: ScheduledEffect[] = [];
    const pending: ScheduledEffect[] = [];
    for (const effect of this.scheduledEffects) {
      if (effect.at <= now) {
        due.push(effect);
      } else {
        pending.push(effect);
      }
    }
    if (due.length === 0) {
      return;
    }
    this.scheduledEffects = pending;
    due.sort((a, b) => a.at - b.at);
    for (const effect of due) {
      if (effect.kind === 'trigger') {
        this.activateTriggerEffect(effect.event, effect.at, layout, effect.stackIndex);
        continue;
      }
      if (effect.kind === 'enemyHit') {
        this.activateEnemyHit(
          effect.enemyId,
          effect.pos,
          effect.origin,
          effect.amount,
          effect.at,
          layout,
        );
        continue;
      }
      if (effect.kind === 'particles') {
        const origin =
          effect.origin.kind === 'pos'
            ? cellCenter(effect.origin.pos, layout)
            : (() => {
                const a = cellCenter(effect.origin.a, layout);
                const b = cellCenter(effect.origin.b, layout);
                return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
              })();
        this.spawnParticles(origin, layout.slot, effect.count, effect.palette, effect.at);
      } else {
        this.pushFloater(
          effect.pos,
          effect.text,
          effect.color,
          effect.sizeFactor,
          effect.liftFactor,
          effect.at,
          layout,
        );
      }
    }
  }

  private firstTriggerTargetPos(effects: readonly TacticTriggerEffect[]): Pos | null {
    for (const effect of effects) {
      for (const target of effect.targets) {
        if (target.pos) {
          return target.pos;
        }
      }
    }
    return null;
  }

  private activateTriggerEffect(
    event: TacticTriggeredEvent,
    at: number,
    layout: Layout,
    stackIndex: number,
  ): void {
    if (event.effects.length === 0) {
      return;
    }
    const action = event.presentation === 'action';
    const primaryColor = getTriggerEffectColor(event.effects[0]!.kind);
    const anchorPos = event.actor?.pos ?? this.firstTriggerTargetPos(event.effects) ?? null;
    const anchorCenter = anchorPos
      ? cellCenter(anchorPos, layout)
      : { x: this.width / 2, y: this.height * 0.16 };
    const duration = action
      ? this.reducedMotion
        ? 320
        : 620
      : this.reducedMotion
        ? TRIGGER_REDUCED_FX_MS
        : TRIGGER_FX_MS;
    const stackLift = stackIndex * layout.slot * 0.86;
    const bubbleY = Math.max(layout.slot * 1.1, anchorCenter.y - layout.slot * 0.36);
    const targetBadges: TargetIconBadge[] = [];
    const iconOffsets = new Map<string, number>();

    for (const effect of event.effects) {
      const color = getTriggerEffectColor(effect.kind);
      const palette = getTriggerEffectPalette(effect.kind);
      const isDamageEffect = effect.kind === 'damage';
      const iconKey = action || isDamageEffect ? null : getTriggerEffectIconKey(effect.kind);
      if (anchorPos && !action && !isDamageEffect) {
        this.spawnParticles(anchorCenter, layout.slot, 6, palette, at);
      }
      if (effect.cells && effect.cells.length > 0 && effect.cellsShape === 'area' && !action) {
        this.triggerAreas.push({
          cells: effect.cells.map((cell) => ({ ...cell })),
          start: at,
          duration,
          color,
        });
      } else if (
        !isDamageEffect &&
        effect.cells &&
        effect.cells.length > 1 &&
        effect.cellsShape !== 'area'
      ) {
        this.triggerTrails.push({
          cells: effect.cells.map((cell) => ({ ...cell })),
          start: at,
          duration,
          color,
        });
      }
      for (const target of effect.targets) {
        const label = formatTriggerTargetLabel(effect, target);
        const targetPos = target.pos ?? null;
        if (targetPos) {
          const center = cellCenter(targetPos, layout);
          if (!action && !isDamageEffect) {
            this.spawnParticles(center, layout.slot, 7, palette, at);
          }
          if (!isDamageEffect) {
            this.triggerHighlights.push({
              pos: { ...targetPos },
              start: at,
              duration,
              color,
            });
          }
          if (iconKey) {
            const key = `${targetPos.c},${targetPos.r}`;
            const offsetIndex = iconOffsets.get(key) ?? 0;
            iconOffsets.set(key, offsetIndex + 1);
            const badgeSize = Math.max(16, layout.slot * 0.32);
            targetBadges.push({
              x: center.x + layout.slot * 0.24,
              y: center.y - layout.slot * 0.24 + offsetIndex * badgeSize * 0.88,
              size: badgeSize,
              color,
              iconKey,
            });
          }
          if (label && !action && !isDamageEffect && effect.kind !== 'heal') {
            this.pushFloater(
              targetPos,
              label,
              color,
              0.28,
              0.22 + Math.min(stackIndex, 4) * 0.15,
              at,
              layout,
            );
          }
        } else if (label && !action && !isDamageEffect) {
          this.floaters.push({
            text: label,
            x: anchorCenter.x,
            y: anchorCenter.y - stackLift * 0.4,
            start: at,
            duration: 1400,
            color,
            size: Math.max(15, layout.slot * 0.3),
          });
        }
      }
    }

    if (targetBadges.length > 0) {
      this.tacticFxOverlay?.showTargetIcons(targetBadges, duration);
    }

    if (!action) {
      this.tacticFxOverlay?.show(
        event,
        anchorCenter.x + this.overlayShakeX,
        bubbleY + this.overlayShakeY,
        layout.slot,
        primaryColor,
        duration,
      );
    }
  }

  private combatantEndAt(kind: 'die' | 'enemy', beat: ActiveEnemyBattleBeat): number {
    return kind === 'enemy' ? beat.endAt : beat.returnEndAt;
  }

  private isCombatantStaged(kind: 'die' | 'enemy', id: number, now: number): boolean {
    for (const beat of this.enemyBattleBeats) {
      const combatant = kind === 'enemy' ? beat.enemy : beat.die;
      if (combatant.id === id && now < this.combatantEndAt(kind, beat)) {
        return true;
      }
    }
    return false;
  }

  private stagedCombatantIds(kind: 'die' | 'enemy', now: number): Set<number> {
    const ids = new Set<number>();
    for (const beat of this.enemyBattleBeats) {
      const combatant = kind === 'enemy' ? beat.enemy : beat.die;
      if (now < this.combatantEndAt(kind, beat)) {
        ids.add(combatant.id);
      }
    }
    return ids;
  }

  private drawEnemyBattleBeats(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    tokenLayout: Layout,
    now: number,
  ): void {
    if (this.enemyBattleBeats.length === 0) {
      return;
    }
    const dieIds = new Set(this.enemyBattleBeats.map((beat) => beat.die.id));
    for (const id of dieIds) {
      const visual = this.resolveStagedDie(id, layout, now);
      if (!visual) {
        continue;
      }
      ctx.save();
      ctx.globalAlpha = visual.alpha;
      this.drawDie(
        ctx,
        visual.center.x,
        visual.center.y,
        visual.die.level,
        visual.hp,
        tokenLayout,
        visual.scale,
        false,
        IDLE_NEUTRAL,
        visual.die.special,
        visual.die.combat,
      );
      ctx.restore();
    }

    const enemyIds = new Set(this.enemyBattleBeats.map((beat) => beat.enemy.id));
    for (const id of enemyIds) {
      const visual = this.resolveStagedEnemy(id, layout, now);
      if (!visual) {
        continue;
      }
      const scale = enemyVisualScale(visual.scale, visual.enemy.elite === true);
      const bump = this.enemyBumpOffset(visual.enemy.id, layout, now);
      const pain = this.enemyPainVisual(visual.enemy.id, layout, now);
      ctx.save();
      ctx.globalAlpha = visual.alpha;
      this.drawEnemyBody(
        ctx,
        visual.center.x + bump.x,
        visual.center.y + bump.y,
        visual.enemy.kind,
        visual.enemy.attack,
        visual.hp,
        visual.enemy.maxHp,
        tokenLayout,
        scale,
        IDLE_NEUTRAL,
        NEUTRAL_GAZE,
        false,
        false,
        pain,
      );
      if (visual.enemy.elite) {
        this.drawEliteCrown(
          ctx,
          visual.center.x + bump.x,
          visual.center.y + bump.y - enemyCrownAnchor(visual.enemy.kind, tokenLayout, scale),
          tokenLayout.slot * scale,
        );
      }
      ctx.restore();
    }
  }

  private drawStagedRemovedEnemies(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    tokenLayout: Layout,
    now: number,
  ): void {
    if (this.stagedRemovedEnemies.length === 0) {
      return;
    }
    this.stagedRemovedEnemies = this.stagedRemovedEnemies.filter(
      (candidate) => now < candidate.deathAt + COMBAT_ENEMY_DEATH_MS,
    );
    for (const staged of this.stagedRemovedEnemies) {
      const center = cellCenter(staged.enemy.pos, layout);
      const bump = this.enemyBumpOffset(staged.enemy.id, layout, now);
      const hp = this.displayEnemyHp(staged.enemy.id, 0, now);
      let alpha = 1;
      let scale = 1;
      if (now >= staged.deathAt) {
        const progress = clamp01((now - staged.deathAt) / COMBAT_ENEMY_DEATH_MS);
        const fade = easeOutCubic(progress);
        alpha = 1 - fade;
        scale = 1 - 0.18 * fade;
      }
      scale = enemyVisualScale(scale, staged.enemy.elite === true);
      const pain = this.enemyPainVisual(staged.enemy.id, layout, now);
      ctx.save();
      ctx.globalAlpha = alpha;
      this.drawEnemyBody(
        ctx,
        center.x + bump.x,
        center.y + bump.y,
        staged.enemy.kind,
        staged.enemy.attack,
        hp,
        staged.enemy.maxHp,
        tokenLayout,
        scale,
        IDLE_NEUTRAL,
        NEUTRAL_GAZE,
        false,
        false,
        pain,
      );
      if (staged.enemy.elite) {
        this.drawEliteCrown(
          ctx,
          center.x + bump.x,
          center.y + bump.y - enemyCrownAnchor(staged.enemy.kind, tokenLayout, scale),
          tokenLayout.slot * scale,
        );
      }
      ctx.restore();
    }
  }

  private drawEnemyVfx(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    now: number,
  ): void {
    this.enemySpawnFx = this.enemySpawnFx.filter(
      (effect) => now - effect.start < ENEMY_SPAWN_FX_MS,
    );
    this.enemyDeathFx = this.enemyDeathFx.filter(
      (effect) => now - effect.start < ENEMY_DEATH_FX_MS,
    );
    if (this.reducedMotion) {
      return;
    }

    for (const effect of this.enemySpawnFx) {
      if (now < effect.start) {
        continue;
      }
      const center = cellCenter(effect.pos, layout);
      if (!effect.emitted) {
        effect.emitted = true;
        this.spawnEnemySpawnParticles(center, layout.slot, effect.kind, effect.elite, now);
      }
      const frame = enemySpawnFxFrame(now - effect.start, effect.elite);
      if (frame) {
        this.drawEnemySpawnBurst(ctx, center, layout, effect, frame);
      }
    }

    for (const effect of this.enemyDeathFx) {
      if (now < effect.start) {
        continue;
      }
      const center = cellCenter(effect.pos, layout);
      if (!effect.emitted) {
        effect.emitted = true;
        this.spawnEnemyDeathParticles(center, layout.slot, effect.kind, effect.elite, now);
      }
      const frame = enemyDeathFxFrame(now - effect.start, effect.elite);
      if (frame) {
        this.drawEnemyDeathBurst(ctx, center, layout, effect, frame);
      }
    }

    for (const hit of this.enemyHitFeedback) {
      const frame = enemyHurtFxFrame(now - hit.start);
      if (frame) {
        this.drawEnemyHurtBurst(ctx, cellCenter(hit.pos, layout), layout, hit, frame);
      }
    }
  }

  private drawEnemySpawnBurst(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    layout: Layout,
    effect: EnemySpawnFx,
    frame: EnemySpawnFxFrame,
  ): void {
    const look = ENEMY_LOOKS[effect.kind];
    const slot = layout.slot;
    const grow = effect.elite ? 1.15 : 1;
    ctx.save();
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI * 2 * i) / 6 + 0.3;
      const radius = slot * frame.puffRadius * (0.62 + 0.18 * (i % 2));
      const x = center.x + Math.cos(angle) * radius * 0.78;
      const y = center.y + Math.sin(angle) * radius * 0.45 + slot * 0.12;
      ctx.globalAlpha = frame.puffAlpha;
      ctx.fillStyle = i % 2 === 0 ? COLORS.card : look.fill;
      ctx.beginPath();
      ctx.arc(x, y, slot * (0.11 + 0.04 * (i % 3)) * grow, 0, Math.PI * 2);
      ctx.fill();
    }
    if (frame.ringAlpha > 0.01) {
      ctx.globalAlpha = frame.ringAlpha;
      ctx.lineCap = 'round';
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(3, slot * 0.075);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(1.8, slot * 0.035);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (frame.sparkleAlpha > 0.01) {
      const sparkleCount = effect.elite ? 8 : 6;
      for (let i = 0; i < sparkleCount; i += 1) {
        const angle = (Math.PI * 2 * i) / sparkleCount - Math.PI / 2 + 0.2;
        const radius = slot * frame.sparkleRadius * (0.78 + 0.12 * (i % 2));
        const x = center.x + Math.cos(angle) * radius;
        const y = center.y + Math.sin(angle) * radius - slot * frame.hop * 0.6;
        ctx.globalAlpha = frame.sparkleAlpha;
        ctx.fillStyle = i % 2 === 0 ? COLORS.sunny : COLORS.card;
        starPath(ctx, x, y, slot * 0.11 * grow, slot * 0.035 * grow, 4, angle + Math.PI / 4);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawEnemyDeathBurst(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    layout: Layout,
    effect: EnemyDeathFx,
    frame: EnemyDeathFxFrame,
  ): void {
    const look = ENEMY_LOOKS[effect.kind];
    const slot = layout.slot;
    ctx.save();
    ctx.globalAlpha = frame.flashAlpha;
    ctx.fillStyle = COLORS.white;
    ctx.beginPath();
    ctx.arc(center.x, center.y, slot * frame.flashRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = frame.coreAlpha;
    ctx.fillStyle = look.fill;
    ctx.beginPath();
    ctx.arc(center.x, center.y, slot * frame.coreRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineCap = 'round';
    if (frame.ringAlpha > 0.01) {
      ctx.globalAlpha = frame.ringAlpha;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(3, slot * 0.085);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(1.8, slot * 0.04);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (frame.ring2Alpha > 0.01) {
      ctx.globalAlpha = frame.ring2Alpha;
      ctx.strokeStyle = look.fill;
      ctx.lineWidth = Math.max(2.5, slot * 0.07);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ring2Radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (frame.burstAlpha > 0.01) {
      const outer = slot * frame.burstRadius;
      const points = effect.elite ? 10 : 8;
      ctx.globalAlpha = frame.burstAlpha;
      ctx.lineJoin = 'round';
      ctx.fillStyle = look.fill;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(3, slot * 0.075);
      starPath(ctx, center.x, center.y, outer, outer * 0.56, points, frame.burstRotation);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.sunny;
      starPath(
        ctx,
        center.x,
        center.y,
        outer * 0.55,
        outer * 0.27,
        points,
        frame.burstRotation + Math.PI / points,
      );
      ctx.fill();
      ctx.fillStyle = COLORS.card;
      starPath(ctx, center.x, center.y, outer * 0.3, outer * 0.13, points, frame.burstRotation);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawEnemyHurtBurst(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    layout: Layout,
    hit: EnemyHitFeedback,
    frame: EnemyHurtFxFrame,
  ): void {
    const slot = layout.slot;
    ctx.save();
    ctx.lineCap = 'round';
    if (frame.ringAlpha > 0.01) {
      ctx.globalAlpha = frame.ringAlpha;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(2.5, slot * 0.06);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(1.4, slot * 0.028);
      ctx.beginPath();
      ctx.arc(center.x, center.y, slot * frame.ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (frame.sparkAlpha > 0.01) {
      const hasDir = hit.hasDirection;
      const baseAngle = hasDir ? Math.atan2(hit.dirY, hit.dirX) : 0;
      const spikes = hasDir ? 5 : 6;
      ctx.globalAlpha = frame.sparkAlpha;
      for (let i = 0; i < spikes; i += 1) {
        const angle = hasDir
          ? baseAngle + (i - (spikes - 1) / 2) * 0.42
          : (Math.PI * 2 * i) / spikes + 0.35;
        const inner = slot * frame.ringRadius * 0.55;
        const outer = slot * frame.sparkReach * (i % 2 === 0 ? 1 : 0.8);
        const x1 = center.x + Math.cos(angle) * inner;
        const y1 = center.y + Math.sin(angle) * inner;
        const x2 = center.x + Math.cos(angle) * outer;
        const y2 = center.y + Math.sin(angle) * outer;
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = Math.max(2.2, slot * frame.sparkWidth * 1.5);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.strokeStyle = i % 2 === 0 ? COLORS.sunny : COLORS.card;
        ctx.lineWidth = Math.max(1.2, slot * frame.sparkWidth * 0.75);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawStrikes(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    now: number,
    strikes: readonly ActiveStrikeBeat[],
    isMultiKind: (kind: string) => boolean,
    color: string,
  ): void {
    if (this.reducedMotion || strikes.length === 0) {
      return;
    }
    for (const strike of strikes) {
      if (now < strike.startAt || now >= strike.endAt) {
        continue;
      }
      const origin = cellCenter(strike.origin, layout);
      const isMulti = isMultiKind(strike.attackKind);

      let reach: number;
      if (now < strike.lungeEndAt) {
        reach = easeOutCubic(progressBetween(now, strike.startAt, COMBAT_LUNGE_MS, false));
      } else if (now < strike.holdEndAt) {
        reach = 1;
      } else {
        const retract = progressBetween(now, strike.holdEndAt, COMBAT_RETURN_MS, false);
        reach = clamp01(1 - easeOutCubic(retract));
      }

      let impactScale = 0;
      if (now >= strike.lungeEndAt && now < strike.holdEndAt) {
        const p = progressBetween(now, strike.lungeEndAt, COMBAT_IMPACT_HOLD_MS, false);
        impactScale = easeOutBack(Math.min(1, p * 1.35));
      } else if (now >= strike.holdEndAt && now < strike.endAt) {
        const p = progressBetween(now, strike.holdEndAt, COMBAT_RETURN_MS, false);
        impactScale = 1 - easeOutCubic(p);
      }

      const originInset = layout.slot * (isMulti ? 0.3 : 0.16);
      const impactTargets: Array<{ x: number; y: number }> = [];
      for (const cell of strike.cells) {
        const target = cellCenter(cell, layout);
        const dx = target.x - origin.x;
        const dy = target.y - origin.y;
        const distance = Math.hypot(dx, dy);
        if (distance < 1) {
          continue;
        }
        const ux = dx / distance;
        const uy = dy / distance;
        const inset = Math.min(originInset, distance * 0.42);
        const start = { x: origin.x + ux * inset, y: origin.y + uy * inset };
        const remaining = distance - inset;
        const tipDistance = remaining * reach;
        const minTipDistance = Math.max(5, layout.slot * 0.14);
        if (tipDistance >= minTipDistance) {
          const tip = {
            x: start.x + ux * tipDistance,
            y: start.y + uy * tipDistance,
          };
          this.drawStrikeBlade(ctx, start, tip, ux, uy, layout, isMulti, color);
        }
        if (impactScale > 0.08) {
          impactTargets.push(target);
        }
      }
      for (const target of impactTargets) {
        this.drawStrikeImpact(ctx, target, layout, impactScale, color);
      }
    }
  }

  private drawEnemyStrikes(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    now: number,
  ): void {
    this.drawStrikes(
      ctx,
      layout,
      now,
      this.enemyStrikes,
      (kind) => kind === 'trident' || kind === 'cross',
      COLORS.damageRed,
    );
  }

  private drawPlayerStrikes(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    now: number,
  ): void {
    this.drawStrikes(
      ctx,
      layout,
      now,
      this.playerStrikes,
      (kind) => kind === 'pierce' || kind === 'trident' || kind === 'spin',
      COLORS.mint,
    );
  }

  private drawStrikeBlade(
    ctx: CanvasRenderingContext2D,
    start: { x: number; y: number },
    tip: { x: number; y: number },
    ux: number,
    uy: number,
    layout: Layout,
    isMulti: boolean,
    color: string,
  ): void {
    const dx = tip.x - start.x;
    const dy = tip.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) {
      return;
    }
    const px = -uy;
    const py = ux;
    const outline = Math.max(3, layout.slot * 0.058);
    const half = Math.max(outline * 1.15, layout.slot * (isMulti ? 0.085 : 0.115));
    const baseHalf = half * 0.58;
    const shoulderDistance = Math.max(
      length - Math.min(length * 0.72, layout.slot * (isMulti ? 0.12 : 0.18)),
      length * 0.25,
    );
    const shoulderX = start.x + ux * shoulderDistance;
    const shoulderY = start.y + uy * shoulderDistance;
    const rearX = start.x + ux * shoulderDistance * 0.55;
    const rearY = start.y + uy * shoulderDistance * 0.55;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = color;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = outline;
    ctx.beginPath();
    ctx.moveTo(start.x + px * baseHalf, start.y + py * baseHalf);
    ctx.quadraticCurveTo(
      rearX + px * half,
      rearY + py * half,
      shoulderX + px * half,
      shoulderY + py * half,
    );
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(shoulderX - px * half, shoulderY - py * half);
    ctx.quadraticCurveTo(
      rearX - px * half,
      rearY - py * half,
      start.x - px * baseHalf,
      start.y - py * baseHalf,
    );
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawStrikeImpact(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    layout: Layout,
    scale: number,
    color: string,
  ): void {
    const outer = layout.slot * 0.24 * scale;
    const inner = outer * 0.48;
    const outline = Math.max(3, layout.slot * 0.058);
    if (outer <= outline * 0.75) {
      return;
    }
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = color;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = outline;
    ctx.beginPath();
    for (let index = 0; index < 8; index += 1) {
      const radius = index % 2 === 0 ? outer : inner;
      const angle = (Math.PI / 4) * index;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private resolveStagedEnemy(
    id: number,
    layout: Layout,
    now: number,
  ): StagedEnemyVisual | null {
    const beats = this.enemyBattleBeats.filter((beat) => beat.enemy.id === id);
    if (beats.length === 0) {
      return null;
    }
    const first = beats[0];
    if (!first) {
      return null;
    }
    const lastEnd = Math.max(...beats.map((beat) => beat.endAt));
    if (now >= lastEnd) {
      return null;
    }
    if (now < first.startAt) {
      return {
        center: cellCenter(first.enemy.pos, layout),
        hp: first.enemy.hpBefore,
        scale: 1,
        alpha: 1,
        enemy: first.enemy,
      };
    }
    let current = first;
    for (const beat of beats) {
      if (now >= beat.startAt) {
        current = beat;
      }
    }
    if (now >= current.endAt) {
      return {
        center: cellCenter(current.enemy.endPos, layout),
        hp: current.enemy.hpAfter,
        scale: 1,
        alpha: 1,
        enemy: current.enemy,
      };
    }
    return this.enemyBeatVisual(current, layout, now);
  }

  private enemyBeatVisual(
    beat: ActiveEnemyBattleBeat,
    layout: Layout,
    now: number,
  ): StagedEnemyVisual {
    const start = cellCenter(beat.enemy.pos, layout);
    const contact = contactPoints(beat.enemy.pos, beat.die.pos, layout);
    const end = cellCenter(beat.enemy.endPos, layout);
    let center = start;
    let hp = beat.enemy.hpBefore;
    let scale = 1;
    let alpha = 1;

    if (now < beat.lungeEndAt) {
      const p = progressBetween(now, beat.startAt, COMBAT_LUNGE_MS, false);
      center = lerpPoint(start, contact.enemy, easeOutCubic(p));
      scale = 1 + 0.06 * Math.sin(Math.PI * p);
    } else if (now < beat.holdEndAt) {
      center = contact.enemy;
      hp = beat.enemy.hpAfter;
      const p = progressBetween(now, beat.lungeEndAt, COMBAT_IMPACT_HOLD_MS, false);
      scale = 1 + 0.16 * Math.sin(Math.PI * p);
    } else if (now < beat.returnEndAt) {
      const p = progressBetween(now, beat.holdEndAt, COMBAT_RETURN_MS, false);
      center = lerpPoint(contact.enemy, end, easeInOutCubic(p));
      hp = beat.enemy.hpAfter;
    } else {
      center = end;
      hp = beat.enemy.hpAfter;
      const p = progressBetween(now, beat.returnEndAt, COMBAT_ENEMY_DEATH_MS, false);
      const burst = Math.sin(Math.PI * Math.min(1, p * 1.6));
      scale = 1 + 0.2 * burst - 0.55 * easeOutCubic(clamp01((p - 0.25) / 0.75));
      alpha = 1 - easeOutCubic(clamp01((p - 0.15) / 0.85));
    }

    return { center, hp, scale, alpha, enemy: beat.enemy };
  }

  private resolveStagedDie(
    id: number,
    layout: Layout,
    now: number,
  ): StagedDieVisual | null {
    const beats = this.enemyBattleBeats.filter((beat) => beat.die.id === id);
    if (beats.length === 0) {
      return null;
    }
    const first = beats[0];
    if (!first) {
      return null;
    }
    const lastEnd = Math.max(...beats.map((beat) => beat.returnEndAt));
    if (now >= lastEnd) {
      return null;
    }
    if (now < first.startAt) {
      return {
        center: cellCenter(first.die.pos, layout),
        hp: first.die.hpBefore,
        scale: 1,
        alpha: 1,
        die: first.die,
      };
    }
    let current = first;
    for (const beat of beats) {
      if (now >= beat.startAt) {
        current = beat;
      }
    }
    if (now >= current.returnEndAt) {
      return {
        center: cellCenter(current.die.endPos, layout),
        hp: current.die.hpAfter,
        scale: 1,
        alpha: 1,
        die: current.die,
      };
    }
    return this.dieBeatVisual(current, layout, now);
  }

  private dieBeatVisual(
    beat: ActiveEnemyBattleBeat,
    layout: Layout,
    now: number,
  ): StagedDieVisual {
    const start = cellCenter(beat.die.pos, layout);
    const contact = contactPoints(beat.enemy.pos, beat.die.pos, layout);
    const end = cellCenter(beat.die.endPos, layout);
    let center = start;
    let hp = beat.die.hpBefore;
    let scale = 1;
    let alpha = 1;

    if (now < beat.lungeEndAt) {
      const p = progressBetween(now, beat.startAt, COMBAT_LUNGE_MS, false);
      center = lerpPoint(start, contact.die, easeOutCubic(p));
      scale = 1 + 0.06 * Math.sin(Math.PI * p);
    } else if (now < beat.holdEndAt) {
      center = contact.die;
      hp = beat.die.hpAfter;
      const p = progressBetween(now, beat.lungeEndAt, COMBAT_IMPACT_HOLD_MS, false);
      scale = 1 + 0.16 * Math.sin(Math.PI * p);
    } else {
      const p = progressBetween(now, beat.holdEndAt, COMBAT_RETURN_MS, false);
      hp = beat.die.hpAfter;
      if (beat.die.killed) {
        center = contact.die;
        const fade = easeOutCubic(p);
        alpha = 1 - fade;
        scale = 1 - 0.25 * fade;
      } else {
        center = lerpPoint(contact.die, end, easeInOutCubic(p));
      }
    }

    return { center, hp, scale, alpha, die: beat.die };
  }

  private getIntents(state: GameState): EnemyIntent[] {
    if (this.intentState !== state) {
      this.intentState = state;
      this.intents = getEnemyIntents(state);
    }
    return this.intents;
  }

  draw(state: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    this.enemyBattleBeats = this.enemyBattleBeats.filter((beat) => now < beat.endAt);
    this.enemyStrikes = this.enemyStrikes.filter((strike) => now < strike.endAt);
    this.playerStrikes = this.playerStrikes.filter((strike) => now < strike.endAt);
    let activeState = state;
    let holding = false;
    if (this.holdState) {
      if (now < this.holdUntil) {
        activeState = this.holdState;
        holding = true;
      } else {
        this.flushScheduledEffects(now, this.computeLayout(this.holdState.grid));
        this.holdState = null;
        this.holdUntil = 0;
        this.animStart = now;
        this.expansionStart = now;
        this.enemyBattleBeats = [];
        this.enemyStrikes = [];
        this.playerStrikes = [];
        this.scheduledEffects = [];
      }
    }

    const layout = this.computeLayout(activeState.grid);
    this.syncCatalystPreviewOverlay(layout);
    this.flushScheduledEffects(now, layout);
    const gridChanged = holding ? false : this.expandedFrom !== null;
    const oldLayout =
      gridChanged && this.expandedFrom ? this.computeLayout(this.expandedFrom) : layout;
    const zoomEase = gridChanged ? this.expansionZoomEase(now) : 1;
    const tokenLayout: Layout = gridChanged
      ? {
          ...layout,
          slot: lerp(oldLayout.slot, layout.slot, zoomEase),
          gap: lerp(oldLayout.gap, layout.gap, zoomEase),
        }
      : layout;

    let shakeX = 0;
    let shakeY = 0;
    if (!this.reducedMotion && this.coreHitStart > 0) {
      const elapsed = now - this.coreHitStart;
      if (elapsed >= 0 && elapsed < 380) {
        const amp = Math.min(layout.slot * 0.11, 8) * (1 - elapsed / 380);
        shakeX = Math.sin(elapsed * 0.085) * amp;
        shakeY = Math.cos(elapsed * 0.11) * amp;
      }
    }
    if (!this.reducedMotion) {
      let deathShakeAmp = 0;
      for (const effect of this.enemyDeathFx) {
        const amount = enemyDeathShakeAmount(now - effect.start, effect.elite);
        if (amount > 0) {
          deathShakeAmp = Math.max(deathShakeAmp, Math.min(layout.slot * amount, 10));
        }
      }
      if (deathShakeAmp > 0) {
        shakeX += Math.sin(now * 0.13) * deathShakeAmp;
        shakeY += Math.cos(now * 0.17) * deathShakeAmp;
      }
    }

    ctx.save();
    ctx.translate(shakeX, shakeY);
    this.overlayShakeX = shakeX;
    this.overlayShakeY = shakeY;

    const intents = this.getIntents(activeState);
    const stagedEnemyIds = this.stagedCombatantIds('enemy', now);
    const visibleIntents =
      stagedEnemyIds.size > 0
        ? intents.filter((intent) => !stagedEnemyIds.has(intent.enemyId))
        : intents;

    this.drawCells(ctx, activeState, layout, now);
    this.drawCornerStrideCues(ctx, activeState, layout, now);
    this.drawTriggerAreas(ctx, layout, now);
    this.drawAreaWaves(ctx, layout, now);
    this.drawDebugPlacementPreview(ctx, activeState, layout, now);
    this.drawBombDanger(ctx, activeState, layout, now);
    this.drawHazards(ctx, activeState, layout, now);
    this.drawLinkedPipsBeams(ctx, activeState, layout, now);
    this.drawCenterpieceMarker(ctx, activeState, layout, now);
    this.drawCarePackages(ctx, activeState, layout, now);
    this.drawIntents(ctx, activeState, layout, visibleIntents, now);
    this.drawCore(ctx, activeState, layout, oldLayout, gridChanged, now, tokenLayout);
    this.buffOverlay?.beginFrame();
    this.drawDice(ctx, activeState, layout, oldLayout, gridChanged, now, tokenLayout);
    this.buffOverlay?.endFrame();
    this.drawEnemies(
      ctx,
      activeState,
      layout,
      oldLayout,
      gridChanged,
      visibleIntents,
      now,
      tokenLayout,
    );
    this.drawStagedRemovedEnemies(ctx, layout, tokenLayout, now);
    this.drawEnemyBattleBeats(ctx, layout, tokenLayout, now);
    this.drawDangerTargets(ctx, activeState, layout, visibleIntents, now);
    this.drawProjectiles(ctx, activeState, layout, now);
    this.drawGhosts(ctx, activeState, layout, oldLayout, gridChanged, tokenLayout, now);
    this.drawEnemyVfx(ctx, layout, now);
    this.drawPlayerStrikes(ctx, layout, now);
    this.drawEnemyStrikes(ctx, layout, now);
    this.drawPlacementHover(ctx, layout, now);
    this.drawPlacementDie(ctx, layout, now);
    this.drawShots(ctx, now);
    this.drawTriggerTrails(ctx, layout, now);
    this.drawCoreLinks(ctx, layout, now);
    this.drawTriggerHighlights(ctx, layout, now);
    this.drawParticles(ctx, now);
    this.drawFloaters(ctx, now);

    ctx.restore();
  }

  private syncCatalystPreviewOverlay(layout: Layout): void {
    const preview = this.catalystPreview;
    if (
      preview === this.previewOverlayRef &&
      (!preview || Math.abs(layout.slot - this.previewOverlaySlot) < 0.01)
    ) {
      return;
    }
    const hadPreview = this.previewOverlayRef !== null;
    this.previewOverlayRef = preview;
    this.previewOverlaySlot = layout.slot;
    if (!preview) {
      if (hadPreview) {
        this.tacticFxOverlay?.setPreviewBadges([]);
      }
      return;
    }
    const size = Math.max(16, layout.slot * 0.32);
    const badges: TargetIconBadge[] = preview.iconCells.map((pos) => {
      const center = cellCenter(pos, layout);
      return {
        x: center.x + layout.slot * 0.24,
        y: center.y - layout.slot * 0.24,
        size,
        color: preview.color,
        iconKey: preview.iconKey,
      };
    });
    this.tacticFxOverlay?.setPreviewBadges(badges);
  }

  private drawTriggerAreas(
    ctx: CanvasRenderingContext2D,
    layout: Layout,
    now: number,
  ): void {
    const preview = this.catalystPreview;
    if (preview) {
      const pulse = this.reducedMotion ? 0 : Math.sin(now / 210);
      for (const cell of preview.cells) {
        this.drawTriggerAreaCell(
          ctx,
          cell,
          layout,
          preview.color,
          0.12 + 0.035 * pulse,
          0.58 + 0.16 * pulse,
        );
      }
    }

    this.triggerAreas = this.triggerAreas.filter(
      (area) => now < area.start + area.duration,
    );
    for (const area of this.triggerAreas) {
      if (now < area.start || area.cells.length === 0) {
        continue;
      }
      const progress = clamp01((now - area.start) / area.duration);
      const frame = triggerAreaFrame(
        progress,
        this.reducedMotion ? 0 : Math.sin(now / 110),
      );
      for (const cell of area.cells) {
        this.drawTriggerAreaCell(
          ctx,
          cell,
          layout,
          area.color,
          frame.tileFillAlpha,
          frame.tileStrokeAlpha,
        );
      }
    }
  }

  private drawTriggerAreaCell(
    ctx: CanvasRenderingContext2D,
    pos: Pos,
    layout: Layout,
    color: string,
    fillAlpha: number,
    strokeAlpha: number,
  ): void {
    if (fillAlpha <= 0.001 && strokeAlpha <= 0.001) {
      return;
    }
    const center = cellCenter(pos, layout);
    const size = layout.slot * 0.84;
    ctx.save();
    roundedRectPath(
      ctx,
      center.x - size / 2,
      center.y - size / 2,
      size,
      size,
      layout.slot * 0.2,
    );
    ctx.fillStyle = color;
    ctx.globalAlpha = fillAlpha;
    ctx.fill();
    ctx.globalAlpha = strokeAlpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, layout.slot * 0.05);
    ctx.stroke();
    ctx.restore();
  }

  private drawAreaWaves(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    if (this.areaWaves.length === 0) {
      return;
    }
    this.areaWaves = this.areaWaves.filter(
      (wave) =>
        now <
        wave.start + wave.maxDistance * AREA_DAMAGE_STEP_MS + AREA_WAVE_FADE_MS,
    );
    for (const wave of this.areaWaves) {
      if (now < wave.start) {
        continue;
      }
      for (const cell of wave.cells) {
        const distance =
          Math.abs(cell.c - wave.origin.c) + Math.abs(cell.r - wave.origin.r);
        const arrival = wave.start + distance * AREA_DAMAGE_STEP_MS;
        const age = now - arrival;
        if (age < 0 || age > AREA_WAVE_FADE_MS) {
          continue;
        }
        const fade = 1 - easeOutCubic(clamp01(age / AREA_WAVE_FADE_MS));
        const center = cellCenter(cell, layout);
        const size = layout.slot * (distance === 0 ? 0.7 : 0.78);
        ctx.save();
        roundedRectPath(
          ctx,
          center.x - size / 2,
          center.y - size / 2,
          size,
          size,
          layout.slot * 0.18,
        );
        ctx.globalAlpha = 0.2 * fade;
        ctx.fillStyle = COLORS.sunny;
        ctx.fill();
        ctx.globalAlpha = 0.8 * fade;
        ctx.strokeStyle = wave.color;
        ctx.lineWidth = Math.max(2, layout.slot * 0.055);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private drawTriggerTrails(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    this.triggerTrails = this.triggerTrails.filter(
      (trail) => now < trail.start + trail.duration,
    );
    for (const trail of this.triggerTrails) {
      if (trail.cells.length < 2 || now < trail.start) {
        continue;
      }
      const progress = clamp01((now - trail.start) / trail.duration);
      const alpha = easeOutCubic(1 - progress) * 0.8;
      ctx.save();
      ctx.strokeStyle = trail.color;
      ctx.fillStyle = trail.color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const cell of trail.cells) {
        const center = cellCenter(cell, layout);
        const size = layout.slot * 0.74;
        roundedRectPath(
          ctx,
          center.x - size / 2,
          center.y - size / 2,
          size,
          size,
          layout.slot * 0.16,
        );
        ctx.globalAlpha = alpha * 0.15;
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(3, layout.slot * 0.12);
      ctx.beginPath();
      trail.cells.forEach((cell, index) => {
        const center = cellCenter(cell, layout);
        if (index === 0) {
          ctx.moveTo(center.x, center.y);
        } else {
          ctx.lineTo(center.x, center.y);
        }
      });
      ctx.stroke();
      const headIndex = Math.min(
        trail.cells.length - 1,
        Math.floor(easeOutCubic(progress) * (trail.cells.length - 1)),
      );
      const head = cellCenter(trail.cells[headIndex]!, layout);
      ctx.beginPath();
      ctx.arc(head.x, head.y, layout.slot * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private coreLinkGlow(now: number): number {
    if (this.reducedMotion) {
      return 0;
    }
    let glow = 0;
    for (const link of this.coreLinks) {
      const elapsed = now - link.start;
      if (elapsed < 0 || elapsed > CORE_LINK_BEAT_MS) {
        continue;
      }
      glow = Math.max(glow, Math.sin((elapsed / CORE_LINK_BEAT_MS) * Math.PI));
    }
    return glow;
  }

  private drawCoreLinks(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    if (this.coreLinks.length === 0) {
      return;
    }
    this.coreLinks = this.coreLinks.filter((link) => now < link.start + link.duration);
    for (const link of this.coreLinks) {
      const frame = coreLinkFrame(now - link.start);
      if (!frame || frame.alpha <= 0) {
        continue;
      }
      const from = cellCenter(link.from, layout);
      const to = cellCenter(link.to, layout);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const dist = Math.hypot(dx, dy) || 1;
      const arc = Math.min(dist * 0.16, layout.slot * 0.45);
      const cx = (from.x + to.x) / 2 + (-dy / dist) * arc;
      const cy = (from.y + to.y) / 2 + (dx / dist) * arc;
      const pointAt = (t: number): { x: number; y: number } => {
        const inv = 1 - t;
        return {
          x: inv * inv * from.x + 2 * inv * t * cx + t * t * to.x,
          y: inv * inv * from.y + 2 * inv * t * cy + t * t * to.y,
        };
      };
      const head = pointAt(frame.travel);
      const trace = (): void => {
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        if (frame.travel >= 1) {
          ctx.quadraticCurveTo(cx, cy, to.x, to.y);
          return;
        }
        const segments = 18;
        for (let index = 1; index <= segments; index += 1) {
          const point = pointAt((index / segments) * frame.travel);
          ctx.lineTo(point.x, point.y);
        }
      };
      const baseWidth = Math.max(2, layout.slot * 0.085);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      trace();
      ctx.strokeStyle = link.color;
      ctx.globalAlpha = frame.alpha * frame.pulse * 0.22;
      ctx.lineWidth = baseWidth * 3.4;
      ctx.stroke();
      trace();
      ctx.globalAlpha = frame.alpha * frame.pulse * 0.6;
      ctx.lineWidth = baseWidth * 1.7;
      ctx.stroke();
      trace();
      ctx.strokeStyle = COLORS.white;
      ctx.globalAlpha = frame.alpha * frame.pulse * 0.95;
      ctx.lineWidth = baseWidth * 0.62;
      ctx.stroke();

      const headRadius = Math.max(2, layout.slot * 0.075);
      ctx.fillStyle = link.color;
      ctx.globalAlpha = frame.headAlpha * frame.pulse * 0.35;
      ctx.beginPath();
      ctx.arc(head.x, head.y, headRadius * 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = COLORS.white;
      ctx.globalAlpha = frame.headAlpha * frame.pulse;
      ctx.beginPath();
      ctx.arc(head.x, head.y, headRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawTriggerHighlights(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    this.triggerHighlights = this.triggerHighlights.filter(
      (highlight) => now < highlight.start + highlight.duration,
    );
    for (const highlight of this.triggerHighlights) {
      if (now < highlight.start) {
        continue;
      }
      const progress = clamp01((now - highlight.start) / highlight.duration);
      const frame = triggerHighlightFrame(progress, Math.sin(now / 95));
      const center = cellCenter(highlight.pos, layout);
      const size = layout.slot * 0.86;
      ctx.save();
      ctx.fillStyle = highlight.color;
      ctx.strokeStyle = highlight.color;
      roundedRectPath(
        ctx,
        center.x - size / 2,
        center.y - size / 2,
        size,
        size,
        layout.slot * 0.2,
      );
      ctx.globalAlpha = frame.tileFillAlpha;
      ctx.fill();
      ctx.globalAlpha = frame.tileStrokeAlpha;
      ctx.lineWidth = Math.max(2, layout.slot * 0.055);
      ctx.stroke();
      ctx.globalAlpha = frame.ringAlpha;
      ctx.lineWidth = Math.max(1.5, layout.slot * 0.045);
      ctx.beginPath();
      ctx.arc(center.x, center.y, layout.slot * frame.ringRadiusFactor, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private expansionZoomRaw(now: number): number {
    return progressBetween(now, this.expansionStart, EXPAND_ZOOM_MS, this.reducedMotion);
  }

  private expansionZoomEase(now: number): number {
    return easeOutCubic(this.expansionZoomRaw(now));
  }

  private expansionPopForCell(pos: Pos, state: GameState, now: number): number {
    if (!this.expandedFrom) {
      return 1;
    }
    if (this.expansionZoomRaw(now) < 1) {
      return 0;
    }
    const { dc, dr } = getExpansionShift(this.expandedFrom, state.grid);
    const colMin = dc;
    const colMax = dc + this.expandedFrom.cols - 1;
    const rowMin = dr;
    const rowMax = dr + this.expandedFrom.rows - 1;
    const dx = pos.c < colMin ? colMin - pos.c : pos.c > colMax ? pos.c - colMax : 0;
    const dy = pos.r < rowMin ? rowMin - pos.r : pos.r > rowMax ? pos.r - rowMax : 0;
    const delay = Math.max(0, dx + dy - 1) * EXPAND_STAGGER_MS;
    if (this.reducedMotion) {
      return 1;
    }
    return clamp01((now - this.expansionStart - EXPAND_ZOOM_MS - delay) / EXPAND_POP_MS);
  }

  private paintCell(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    deploy: boolean,
    highlighted: boolean,
    pulse: number,
    terrain: TerrainKind | null = null,
    alpha = 1,
  ): void {
    const radius = Math.max(6, size * 0.22);
    ctx.save();
    if (alpha < 1) {
      ctx.globalAlpha = alpha;
    }
    roundedRectPath(ctx, x, y, size, size, radius);
    ctx.fillStyle = highlighted ? COLORS.mintSoft : deploy ? COLORS.deploy : COLORS.cell;
    ctx.fill();

    if (terrain === 'void') {
      const inset = size * 0.09;
      roundedRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, radius * 0.62);
      ctx.fillStyle = COLORS.void;
      ctx.fill();
      ctx.strokeStyle = COLORS.voidDark;
      ctx.lineWidth = Math.max(1.5, size * 0.035);
      ctx.setLineDash([Math.max(3, size * 0.08), Math.max(2, size * 0.06)]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COLORS.board;
      ctx.globalAlpha *= 0.5;
      ctx.beginPath();
      ctx.arc(x + size * 0.36, y + size * 0.62, size * 0.055, 0, Math.PI * 2);
      ctx.arc(x + size * 0.62, y + size * 0.4, size * 0.04, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha < 1 ? alpha : 1;
    } else if (terrain === 'wall') {
      const inset = size * 0.06;
      const wallRadius = Math.max(4, radius * 0.72);
      roundedRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, wallRadius);
      ctx.fillStyle = COLORS.wall;
      ctx.fill();
      ctx.save();
      roundedRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, wallRadius);
      ctx.clip();
      ctx.strokeStyle = COLORS.wallDark;
      ctx.lineWidth = Math.max(1.3, size * 0.03);
      ctx.beginPath();
      ctx.moveTo(x + inset, y + size * 0.5);
      ctx.lineTo(x + size - inset, y + size * 0.5);
      ctx.moveTo(x + size * 0.5, y + inset);
      ctx.lineTo(x + size * 0.5, y + size * 0.5);
      ctx.moveTo(x + size * 0.3, y + size * 0.5);
      ctx.lineTo(x + size * 0.3, y + size - inset);
      ctx.moveTo(x + size * 0.7, y + size * 0.5);
      ctx.lineTo(x + size * 0.7, y + size - inset);
      ctx.stroke();
      ctx.restore();
      roundedRectPath(ctx, x + inset, y + inset, size - inset * 2, size - inset * 2, wallRadius);
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.8, size * 0.04);
      ctx.stroke();
    }

    if (highlighted && terrain === null) {
      ctx.save();
      ctx.globalAlpha = (alpha < 1 ? alpha : 1) * (0.75 + 0.25 * pulse);
      roundedRectPath(ctx, x + 2.5, y + 2.5, size - 5, size - 5, Math.max(4, radius - 2));
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(2.5, size * 0.055);
      ctx.stroke();
      const cx = x + size / 2;
      const cy = y + size / 2;
      const plus = size * 0.15;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(2.5, size * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - plus, cy);
      ctx.lineTo(cx + plus, cy);
      ctx.moveTo(cx, cy - plus);
      ctx.lineTo(cx, cy + plus);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawDebugPlacementPreview(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    if (this.debugPlacementPreview === null) {
      return;
    }
    const pulse = 0.65 + 0.35 * Math.sin(now / 180);
    ctx.save();
    ctx.fillStyle = COLORS.mint;
    ctx.strokeStyle = COLORS.mint;
    ctx.lineWidth = Math.max(1.5, layout.slot * 0.035);
    for (let r = 0; r < state.grid.rows; r += 1) {
      for (let c = 0; c < state.grid.cols; c += 1) {
        const pos = { c, r };
        if (!canDebugPlaceDie(state, pos)) {
          continue;
        }
        const box = tileBox(pos, layout);
        const inset = Math.max(2.5, box.size * 0.055);
        const radius = Math.max(5, box.size * 0.19);
        roundedRectPath(
          ctx,
          box.x + inset,
          box.y + inset,
          box.size - inset * 2,
          box.size - inset * 2,
          radius,
        );
        ctx.globalAlpha = 0.1 + 0.05 * pulse;
        ctx.fill();
        ctx.globalAlpha = 0.5 + 0.25 * pulse;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private isDeployTile(state: GameState, pos: Pos): boolean {
    return (
      isDeployCell(state.grid, state.core.pos, pos) ||
      state.deploySpots.some((spot) => isSamePos(spot, pos))
    );
  }

  private drawCells(ctx: CanvasRenderingContext2D, state: GameState, layout: Layout, now: number): void {
    const emptyCells = this.deployPreview
      ? new Set(getPlacementCells(state).map((pos) => keyOf(pos)))
      : null;
    const pulse = 0.72 + 0.28 * Math.sin(now / 190);

    if (this.expandedFrom) {
      const oldGrid = this.expandedFrom;
      const oldLayout = this.computeLayout(oldGrid);
      const { dc, dr } = getExpansionShift(oldGrid, state.grid);
      const zoomRaw = this.expansionZoomRaw(now);

      // Phase 1: camera zooms out. Only the old cells are drawn, shrinking smoothly
      // from their old framing into the subgrid they occupy in the new layout.
      if (zoomRaw < 1) {
        const zoomEase = easeOutCubic(zoomRaw);
        for (let r = 0; r < oldGrid.rows; r += 1) {
          for (let c = 0; c < oldGrid.cols; c += 1) {
            const oldBox = tileBox({ c, r }, oldLayout);
            const targetPos = { c: c + dc, r: r + dr };
            const targetBox = tileBox(targetPos, layout);
            const x = lerp(oldBox.x, targetBox.x, zoomEase);
            const y = lerp(oldBox.y, targetBox.y, zoomEase);
            const size = lerp(oldBox.size, targetBox.size, zoomEase);
            const deploy = this.isDeployTile(state, targetPos);
            const highlighted = emptyCells !== null && emptyCells.has(keyOf(targetPos));
            this.paintCell(
              ctx,
              x,
              y,
              size,
              deploy,
              highlighted,
              pulse,
              findTerrainAt(state.terrain, targetPos)?.kind ?? null,
            );
          }
        }
        return;
      }

      // Phase 2: camera is in place. Old cells stay put; new outer cells pop in
      // with a small stagger starting from the edge of the old board.
      const popElapsed = now - this.expansionStart - EXPAND_ZOOM_MS;
      const colMin = dc;
      const colMax = dc + oldGrid.cols - 1;
      const rowMin = dr;
      const rowMax = dr + oldGrid.rows - 1;

      for (let r = 0; r < state.grid.rows; r += 1) {
        for (let c = 0; c < state.grid.cols; c += 1) {
          const pos = { c, r };
          const deploy = this.isDeployTile(state, pos);
          const highlighted = emptyCells !== null && emptyCells.has(keyOf(pos));
          const box = tileBox(pos, layout);
          const isOld = c >= colMin && c <= colMax && r >= rowMin && r <= rowMax;
          const terrain = findTerrainAt(state.terrain, pos)?.kind ?? null;
          if (isOld) {
            this.paintCell(ctx, box.x, box.y, box.size, deploy, highlighted, pulse, terrain);
            continue;
          }

          const dx = c < colMin ? colMin - c : c > colMax ? c - colMax : 0;
          const dy = r < rowMin ? rowMin - r : r > rowMax ? r - rowMax : 0;
          const delay = Math.max(0, dx + dy - 1) * EXPAND_STAGGER_MS;
          const p = this.reducedMotion ? 1 : clamp01((popElapsed - delay) / EXPAND_POP_MS);
          if (p <= 0) {
            continue;
          }
          const scale = 0.35 + 0.65 * easeOutBack(p);
          const size = box.size * scale;
          const cx = box.x + box.size / 2;
          const cy = box.y + box.size / 2;
          this.paintCell(
            ctx,
            cx - size / 2,
            cy - size / 2,
            size,
            deploy,
            highlighted,
            pulse,
            terrain,
            Math.min(1, p * 2),
          );
        }
      }
      return;
    }

    for (let r = 0; r < state.grid.rows; r += 1) {
      for (let c = 0; c < state.grid.cols; c += 1) {
        const pos = { c, r };
        const deploy = this.isDeployTile(state, pos);
        const highlighted = emptyCells !== null && emptyCells.has(keyOf(pos));
        const box = tileBox(pos, layout);
        this.paintCell(
          ctx,
          box.x,
          box.y,
          box.size,
          deploy,
          highlighted,
          pulse,
          findTerrainAt(state.terrain, pos)?.kind ?? null,
        );
      }
    }
  }

  private drawCornerStrideCues(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    if (this.expandedFrom && this.expansionZoomRaw(now) < 1) {
      return;
    }
    const cells = getCornerStrideCueCells(state);
    if (cells.length === 0) {
      return;
    }
    const pulse = this.reducedMotion ? 1 : 0.82 + 0.18 * Math.sin(now / 260);
    for (const pos of cells) {
      const box = tileBox(pos, layout);
      const inset = Math.max(2.5, box.size * 0.075);
      const radius = Math.max(5, box.size * 0.19);
      const chevron = box.size * 0.11;
      const cx = box.x + box.size - box.size * 0.24;
      const cy = box.y + box.size * 0.24;
      ctx.save();
      ctx.strokeStyle = COLORS.stride;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.42 + 0.28 * pulse;
      ctx.lineWidth = Math.max(1.5, box.size * 0.045);
      roundedRectPath(
        ctx,
        box.x + inset,
        box.y + inset,
        box.size - inset * 2,
        box.size - inset * 2,
        radius,
      );
      ctx.stroke();
      ctx.globalAlpha = 0.72 + 0.18 * pulse;
      ctx.lineWidth = Math.max(1.6, box.size * 0.05);
      ctx.beginPath();
      ctx.moveTo(cx - chevron * 1.45, cy - chevron);
      ctx.lineTo(cx - chevron * 0.45, cy);
      ctx.lineTo(cx - chevron * 1.45, cy + chevron);
      ctx.moveTo(cx - chevron * 0.25, cy - chevron);
      ctx.lineTo(cx + chevron * 0.75, cy);
      ctx.lineTo(cx - chevron * 0.25, cy + chevron);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBombDanger(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    for (const hazard of state.hazards) {
      if (hazard.kind !== 'bomb') {
        continue;
      }
      const cells = getBombBlastCells(state.grid, state.terrain, hazard.pos);
      const urgent = hazard.turnsLeft <= 1;
      for (const cell of cells) {
        this.drawDangerCell(ctx, cell, layout, now, urgent);
      }
    }
  }

  private drawLinkedPipsBeams(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    const beams = getLinkedPipsBeams(state);
    if (beams.length === 0) {
      return;
    }
    const pulse = 0.72 + 0.28 * Math.sin(now / 170);
    for (const beam of beams) {
      const from = cellCenter(beam.diePositions[0], layout);
      const to = cellCenter(beam.diePositions[1], layout);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = COLORS.sky;
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = Math.max(8, layout.slot * 0.3);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.globalAlpha = 0.9 * pulse;
      ctx.strokeStyle = COLORS.skyDark;
      ctx.lineWidth = Math.max(2, layout.slot * 0.08);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawCenterpieceMarker(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    if (!hasCatalyst(state, 'centerpiece')) {
      return;
    }
    const box = tileBox(getGridCenter(state.grid), layout);
    const cx = box.x + box.size / 2;
    const cy = box.y + box.size / 2;
    const pulse = 0.7 + 0.3 * Math.sin(now / 240);
    ctx.save();
    ctx.globalAlpha = 0.5 * pulse;
    ctx.strokeStyle = COLORS.sunny;
    ctx.lineWidth = Math.max(2, layout.slot * 0.06);
    ctx.beginPath();
    ctx.arc(cx, cy, box.size * 0.26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = COLORS.sunnySoft;
    ctx.beginPath();
    ctx.arc(cx, cy, box.size * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawHazards(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    const pulse = 0.8 + 0.2 * Math.sin(now / 220);
    for (const hazard of state.hazards) {
      const box = tileBox(hazard.pos, layout);
      const size = box.size;
      const radius = Math.max(6, size * 0.22);
      const cx = box.x + size / 2;
      const cy = box.y + size / 2;
      const playerOwned = hazard.kind === 'fire' && hazard.owner === 'player';
      const color = playerOwned
        ? COLORS.sky
        : hazard.kind === 'fire'
          ? COLORS.fire
          : hazard.kind === 'poison'
            ? COLORS.poison
            : COLORS.bomb;
      const soft = playerOwned
        ? COLORS.void
        : hazard.kind === 'fire'
          ? COLORS.fireSoft
          : hazard.kind === 'poison'
            ? COLORS.poisonSoft
            : COLORS.bombSoft;
      if (hazard.kind === 'fire') {
        ctx.save();
        ctx.globalAlpha = 0.32 * pulse;
        ctx.fillStyle = COLORS.fireSoft;
        ctx.beginPath();
        ctx.arc(cx, cy, size * 0.62, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      roundedRectPath(ctx, box.x, box.y, size, size, radius);
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = soft;
      ctx.fill();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, layout.slot * 0.04);
      ctx.setLineDash([Math.max(4, size * 0.12), Math.max(3, size * 0.08)]);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.9 * pulse;
      ctx.strokeStyle = playerOwned ? COLORS.skyDark : COLORS.ink;
      if (hazard.kind === 'fire') {
        drawFireHazardGlyph(ctx, cx, cy, size);
      } else if (hazard.kind === 'poison') {
        ctx.fillStyle = COLORS.poison;
        ctx.lineWidth = Math.max(1.1, size * 0.028);
        const bubbles: ReadonlyArray<readonly [number, number, number]> = [
          [0, 0, 0.16],
          [-0.16, 0.12, 0.09],
          [0.16, 0.1, 0.08],
        ];
        for (const [dx, dy, r] of bubbles) {
          ctx.beginPath();
          ctx.arc(cx + dx * size, cy + dy * size, r * size, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = COLORS.bombBody;
        ctx.lineWidth = Math.max(1.4, size * 0.032);
        ctx.beginPath();
        ctx.arc(cx, cy + size * 0.04, size * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx + size * 0.1, cy - size * 0.16);
        ctx.quadraticCurveTo(cx + size * 0.19, cy - size * 0.29, cx + size * 0.08, cy - size * 0.36);
        ctx.stroke();
        ctx.fillStyle = COLORS.sunny;
        ctx.beginPath();
        ctx.arc(cx + size * 0.08, cy - size * 0.37, size * 0.06, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      const chipR = Math.max(5.5, layout.slot * 0.095);
      const chipX = box.x + chipR * 0.9;
      const chipY = box.y + size - chipR * 0.9;
      ctx.save();
      ctx.beginPath();
      ctx.arc(chipX, chipY, chipR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(1.4, layout.slot * 0.025);
      ctx.stroke();
      ctx.fillStyle = COLORS.white;
      ctx.font = `600 ${Math.max(8, chipR * 1.25)}px ${FONT}`;
      fillInkCentered(ctx, String(hazard.turnsLeft), chipX, chipY);
      ctx.restore();
    }
  }

  private drawCarePackages(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    const pulse = 0.85 + 0.15 * Math.sin(now / 190);
    for (const carePackage of state.carePackages) {
      const box = tileBox(carePackage.pos, layout);
      const size = box.size;
      const cx = box.x + size / 2;
      const cy = box.y + size / 2;
      const inset = size * 0.16;
      ctx.save();
      ctx.globalAlpha = 0.28 * pulse;
      ctx.fillStyle = COLORS.sunny;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.96;
      roundedRectPath(ctx, box.x + inset, box.y + inset, size - inset * 2, size - inset * 2, Math.max(5, size * 0.12));
      ctx.fillStyle = COLORS.sunny;
      ctx.fill();
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.8, size * 0.045);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(box.x + inset, cy);
      ctx.lineTo(box.x + size - inset, cy);
      ctx.moveTo(cx, box.y + inset);
      ctx.lineTo(cx, box.y + size - inset);
      ctx.stroke();
      ctx.fillStyle = COLORS.ink;
      ctx.font = `700 ${Math.max(12, size * 0.34)}px ${FONT}`;
      fillInkCentered(ctx, '?', cx, cy);
      ctx.restore();
    }
  }

  private drawIntents(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    intents: EnemyIntent[],
    now: number,
  ): void {
    for (const projectile of state.projectiles) {
      const cells = rayCellsUntilWall(state.grid, state.terrain, projectile.pos, projectile.dir);
      const last = cells[cells.length - 1] ?? projectile.pos;
      const a = cellCenter(projectile.pos, layout);
      const b = cellCenter(last, layout);
      ctx.save();
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = COLORS.projectileDark;
      ctx.lineWidth = Math.max(2, layout.slot * 0.04);
      ctx.setLineDash([Math.max(4, layout.slot * 0.09), Math.max(3, layout.slot * 0.07)]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    for (const intent of intents) {
      const enemy = state.enemies.find((candidate) => candidate.id === intent.enemyId);
      if (!enemy) {
        continue;
      }
      if (this.expandedFrom && this.prev && !this.prev.enemies.has(enemy.id)) {
        if (this.expansionPopForCell(enemy.pos, state, now) <= 0.35) {
          continue;
        }
      }
      const { target, spawnMarker } = resolveIntentArrow(state, enemy.pos, intent);
      const plan = intent.plan;

      let color: string = COLORS.inkSoft;
      let alpha = 0.42;
      let widthFactor = 0.07;

      if (intent.actsNextAction) {
        if (intent.preview) {
          switch (intent.preview.kind) {
            case 'move':
              color = COLORS.ink;
              alpha = 0.86;
              widthFactor = 0.085;
              break;
            case 'battle':
            case 'core':
              color = COLORS.coralDark;
              alpha = 0.96;
              widthFactor = 0.1;
              break;
            case 'shoot':
            case 'flame':
            case 'trident':
            case 'cross':
              color = COLORS.coralDark;
              alpha = 0.96;
              widthFactor = 0.1;
              break;
            case 'launch':
              color = COLORS.coralDark;
              alpha = 0.86;
              widthFactor = 0.085;
              break;
            case 'wait':
              break;
          }
        } else {
          color = COLORS.ink;
          alpha = 0.86;
          widthFactor = 0.085;
        }
      }

      if (!target || isSamePos(target, enemy.pos)) {
        continue;
      }
      const a = cellCenter(enemy.pos, layout);
      const b = cellCenter(target, layout);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < 1) {
        continue;
      }
      const ux = dx / length;
      const uy = dy / length;
      const startDist = layout.slot * 0.34;
      const endDist = layout.slot * 0.36;
      let sx = a.x + ux * startDist;
      let sy = a.y + uy * startDist;
      let ex = b.x - ux * endDist;
      let ey = b.y - uy * endDist;
      if (Math.hypot(ex - sx, ey - sy) < layout.slot * 0.08) {
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        sx = midX - ux * 7;
        sy = midY - uy * 7;
        ex = midX + ux * 7;
        ey = midY + uy * 7;
      }

      const pulseWave = intent.actsNextAction && !this.reducedMotion
        ? Math.sin(now / 150)
        : 0;
      const breathe = 0.9 + 0.1 * pulseWave;
      const lengthPulse = 1.05 + 0.08 * pulseWave;
      ex = sx + (ex - sx) * lengthPulse;
      ey = sy + (ey - sy) * lengthPulse;
      const lineWidth = Math.max(4, layout.slot * widthFactor);
      const shaftHalf = lineWidth / 2;
      const head = layout.slot * 0.17;
      const headLength = head * Math.cos(0.55);
      const headHalf = head * Math.sin(0.55);
      const angle = Math.atan2(uy, ux);
      const baseX = ex - ux * headLength;
      const baseY = ey - uy * headLength;
      const perpX = -uy;
      const perpY = ux;

      ctx.save();
      ctx.globalAlpha = alpha * breathe;
      ctx.fillStyle = color;
      // One continuous arrow silhouette so group opacity never darkens an overlap seam.
      ctx.beginPath();
      ctx.moveTo(sx + perpX * shaftHalf, sy + perpY * shaftHalf);
      ctx.lineTo(baseX + perpX * shaftHalf, baseY + perpY * shaftHalf);
      ctx.lineTo(baseX + perpX * headHalf, baseY + perpY * headHalf);
      ctx.lineTo(ex, ey);
      ctx.lineTo(baseX - perpX * headHalf, baseY - perpY * headHalf);
      ctx.lineTo(baseX - perpX * shaftHalf, baseY - perpY * shaftHalf);
      ctx.lineTo(sx - perpX * shaftHalf, sy - perpY * shaftHalf);
      ctx.arc(
        sx,
        sy,
        shaftHalf,
        angle - Math.PI / 2,
        angle - (Math.PI * 3) / 2,
        true,
      );
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      if (plan?.kind === 'move' && plan.path.length > 1) {
        for (let index = 0; index < plan.path.length - 1; index += 1) {
          const cell = plan.path[index];
          if (!cell) {
            continue;
          }
          const point = cellCenter(cell, layout);
          ctx.save();
          ctx.globalAlpha = alpha * breathe;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(point.x, point.y, Math.max(2.5, layout.slot * 0.055), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (spawnMarker) {
        const point = cellCenter(spawnMarker, layout);
        ctx.save();
        ctx.globalAlpha = alpha * breathe;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, layout.slot * 0.04);
        ctx.beginPath();
        ctx.arc(point.x, point.y, layout.slot * 0.16, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private enemyAttackTargets(
    state: GameState,
    enemyPos: Pos,
    plan: EnemyIntentPlan | null,
  ): Pos[] {
    if (!plan) {
      return [];
    }
    if (plan.kind === 'diagonal') {
      return [{ ...plan.target }];
    }
    if (plan.kind === 'move') {
      const last = plan.path[plan.path.length - 1];
      if (!last) {
        return [];
      }
      if (isSamePos(last, state.core.pos) || findDieAt(state.dice, last)) {
        return [{ ...last }];
      }
      return [];
    }
    if (plan.kind === 'trident') {
      return getTridentCells(enemyPos, plan.dir).filter(
        (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
      );
    }
    if (plan.kind === 'cross') {
      return getCrossCells(enemyPos).filter(
        (cell) => isInBounds(state.grid, cell) && !isWallAt(state.terrain, cell),
      );
    }
    if (plan.kind === 'flame') {
      return rayCellsUntilWall(state.grid, state.terrain, enemyPos, plan.dir).filter(
        (cell) => !isVoidAt(state.terrain, cell),
      );
    }
    for (const cell of rayCellsUntilWall(state.grid, state.terrain, enemyPos, plan.dir)) {
      if (isSamePos(cell, state.core.pos) || findDieAt(state.dice, cell)) {
        return [{ ...cell }];
      }
    }
    return [];
  }

  private drawDangerTargets(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    intents: EnemyIntent[],
    now: number,
  ): void {
    for (const intent of intents) {
      const enemy = state.enemies.find((candidate) => candidate.id === intent.enemyId);
      if (!enemy) {
        continue;
      }
      if (this.expandedFrom && this.prev && !this.prev.enemies.has(enemy.id)) {
        if (this.expansionPopForCell(enemy.pos, state, now) <= 0.35) {
          continue;
        }
      }
      for (const target of this.enemyAttackTargets(state, enemy.pos, intent.plan)) {
        this.drawDangerCell(ctx, target, layout, now, intent.actsNextAction);
      }
    }
  }

  private drawDangerCell(
    ctx: CanvasRenderingContext2D,
    pos: Pos,
    layout: Layout,
    now: number,
    urgent: boolean,
  ): void {
    const box = tileBox(pos, layout);
    const size = box.size;
    const radius = Math.max(6, size * 0.22);
    const pulse = 0.5 + 0.5 * Math.sin(now / 130 + (pos.c + pos.r) * 0.55);

    ctx.save();
    roundedRectPath(ctx, box.x, box.y, size, size, radius);
    ctx.fillStyle = COLORS.coral;
    ctx.globalAlpha = (urgent ? 0.16 : 0.1) + 0.06 * pulse;
    ctx.fill();

    ctx.save();
    roundedRectPath(ctx, box.x, box.y, size, size, radius);
    ctx.clip();
    ctx.strokeStyle = COLORS.coralDark;
    ctx.globalAlpha = (urgent ? 0.24 : 0.15) + 0.09 * pulse;
    ctx.lineWidth = Math.max(4, layout.slot * 0.08);
    const step = Math.max(9, size * 0.22);
    for (let offset = -size; offset < size * 2; offset += step) {
      ctx.beginPath();
      ctx.moveTo(box.x + offset, box.y);
      ctx.lineTo(box.x + offset - size, box.y + size);
      ctx.stroke();
    }
    ctx.restore();

    roundedRectPath(ctx, box.x + 1.5, box.y + 1.5, size - 3, size - 3, Math.max(4, radius - 2));
    ctx.globalAlpha = (urgent ? 0.8 : 0.56) + 0.24 * pulse;
    ctx.strokeStyle = COLORS.coralDark;
    ctx.lineWidth = Math.max(2.5, layout.slot * (urgent ? 0.056 : 0.045));
    ctx.setLineDash(urgent ? [] : [Math.max(5, size * 0.12), Math.max(3, size * 0.08)]);
    ctx.stroke();
    ctx.restore();
  }

  private drawProjectiles(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    now: number,
  ): void {
    for (const projectile of state.projectiles) {
      const center = cellCenter(projectile.pos, layout);
      const radius = Math.max(5, layout.slot * 0.12);
      const pulse = 1 + 0.08 * Math.sin(now / 150 + projectile.id);
      const angle = Math.atan2(projectile.dir.r, projectile.dir.c);
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate(angle);
      ctx.fillStyle = COLORS.projectileDark;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.5, layout.slot * 0.03);
      ctx.beginPath();
      ctx.moveTo(-radius * 1.65, 0);
      ctx.lineTo(-radius * 0.35, -radius * 0.9);
      ctx.lineTo(-radius * 0.35, radius * 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, radius * pulse, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.projectile;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private entityCenter(
    prevPos: Pos,
    nextPos: Pos,
    layout: Layout,
    oldLayout: Layout,
    gridChanged: boolean,
    now: number,
    duration: number,
    startDelayMs = 0,
  ): { x: number; y: number } {
    const to = cellCenter(nextPos, layout);
    if (!this.prev) {
      return to;
    }
    if (isSamePos(prevPos, nextPos) && !gridChanged) {
      return to;
    }
    const from = cellCenter(prevPos, gridChanged ? oldLayout : layout);
    const p = gridChanged
      ? progressBetween(now, this.expansionStart, EXPAND_ZOOM_MS, this.reducedMotion)
      : progressBetween(now, this.animStart + startDelayMs, duration, this.reducedMotion);
    const eased = easeOutCubic(p);
    return { x: lerp(from.x, to.x, eased), y: lerp(from.y, to.y, eased) };
  }

  private drawCore(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    oldLayout: Layout,
    gridChanged: boolean,
    now: number,
    tokenLayout: Layout,
  ): void {
    let center = cellCenter(state.core.pos, layout);
    if (this.prev && (gridChanged || !isSamePos(this.prev.corePos, state.core.pos))) {
      center = this.entityCenter(this.prev.corePos, state.core.pos, layout, oldLayout, gridChanged, now, 200);
    }
    let scale = 1;
    if (!this.reducedMotion && this.coreHitStart > 0) {
      const t = (now - this.coreHitStart) / 320;
      if (t >= 0 && t < 1) {
        scale += 0.13 * Math.sin(t * Math.PI);
      }
    }
    const linkGlow = this.coreLinkGlow(now);
    if (linkGlow > 0) {
      scale += 0.08 * linkGlow;
    }
    const size = tokenLayout.slot * 0.68 * scale;
    const stroke = Math.max(2.2, tokenLayout.slot * 0.052);
    const idle = idleSquish(
      now,
      IDLE_ANIM.core.period,
      0,
      IDLE_ANIM.core.amount,
      this.reducedMotion,
    );
    const bottomY = center.y + size * 0.46;
    const liftPx = idle.lift * IDLE_ANIM.core.lift * size;

    if (linkGlow > 0) {
      ctx.save();
      ctx.globalAlpha = 0.28 * linkGlow;
      ctx.fillStyle = COLORS.mint;
      ctx.beginPath();
      ctx.arc(center.x, center.y - liftPx, size * (0.8 + 0.24 * linkGlow), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(center.x, bottomY - liftPx);
    ctx.scale(idle.scaleX, idle.scaleY);
    ctx.translate(-center.x, -bottomY);
    heartPath(ctx, center.x, center.y, size);
    ctx.fillStyle = COLORS.mint;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = stroke;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    const anchorY = bottomY - liftPx;
    const eyeSpread = size * 0.16 * idle.scaleX;
    const eyeY = anchorY + (center.y - size * 0.05 - bottomY) * idle.scaleY;
    const smileY = anchorY + (center.y + size * 0.07 - bottomY) * idle.scaleY;
    const eyeR = Math.max(1.7, tokenLayout.slot * 0.034);
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(center.x - eyeSpread, eyeY, eyeR, 0, Math.PI * 2);
    ctx.arc(center.x + eyeSpread, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.8, tokenLayout.slot * 0.032);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(center.x, smileY, size * 0.13, 0.16 * Math.PI, 0.84 * Math.PI);
    ctx.stroke();
  }

  private drawDice(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    oldLayout: Layout,
    gridChanged: boolean,
    now: number,
    tokenLayout: Layout,
  ): void {
    const drag = this.drag;
    const hoveredTarget = drag?.hoveredTarget ?? null;
    const isHoveredTarget = (pos: Pos): boolean =>
      hoveredTarget !== null && isSamePos(hoveredTarget, pos);
    const sorted = [...state.dice].sort(
      (a, b) => Number(a.id === drag?.dieId) - Number(b.id === drag?.dieId),
    );

    for (const die of sorted) {
      if (this.isCombatantStaged('die', die.id, now)) {
        continue;
      }
      const prevPos = this.prev?.dice.get(die.id);
      const isNew = this.prev !== null && prevPos === undefined;
      let center: { x: number; y: number };
      if (prevPos) {
        center = this.entityCenter(prevPos, die.pos, layout, oldLayout, gridChanged, now, 200);
      } else {
        center = cellCenter(die.pos, layout);
      }

      let scale = 1;
      if (isNew) {
        scale = popScale(now, this.animStart, 240, this.reducedMotion);
      } else if (this.pulseDice.has(die.id)) {
        scale = pulseScale(now, this.animStart, 260, 0.15, this.reducedMotion);
      } else if (this.prevValues.get(`die-${die.id}`) !== die.level * 10000 + die.hp) {
        scale = pulseScale(now, this.animStart, 220, 0.09, this.reducedMotion);
      }

      let offsetX = 0;
      let offsetY = 0;
      const isDragged = drag !== null && drag.dieId === die.id;
      if (drag && isDragged) {
        offsetX = drag.offsetX;
        offsetY = drag.offsetY;
        scale = Math.max(scale, 1.07);
      }
      const jumped =
        prevPos !== undefined &&
        (Math.abs(die.pos.c - prevPos.c) > 1 || Math.abs(die.pos.r - prevPos.r) > 1);
      if (jumped && !gridChanged && !this.reducedMotion) {
        const hop = Math.sin(Math.PI * progressBetween(now, this.animStart, 200, false));
        offsetY -= hop * layout.slot * 0.32;
        scale += 0.08 * hop;
      }

      const idle = idleSquish(
        now,
        IDLE_ANIM.die.period,
        idlePhaseOffset(die.id, IDLE_ANIM.die.period),
        IDLE_ANIM.die.amount,
        this.reducedMotion,
      );
      const bump = this.bumpOffset('die', die.id, layout, now);
      const combat = getDieCombatSummary(state, die);
      this.drawDie(
        ctx,
        center.x + offsetX + bump.x,
        center.y + offsetY + bump.y,
        die.level,
        die.hp,
        tokenLayout,
        scale,
        isDragged,
        idle,
        die.special,
        combat,
      );
      this.buffOverlay?.place(
        die,
        center.x + offsetX + bump.x + this.overlayShakeX,
        center.y + offsetY + bump.y + this.overlayShakeY,
        (tokenLayout.slot - tokenLayout.gap) * 0.88 * scale,
      );

      if (drag && drag.mergeTargets.some((target) => isSamePos(target, die.pos))) {
        this.drawTargetOutline(ctx, center.x, center.y, layout, now, COLORS.sunny, isHoveredTarget(die.pos));
      }
    }

    if (drag) {
      for (const cell of drag.reachCells) {
        const center = cellCenter(cell, layout);
        this.drawReachHighlight(ctx, center, layout, now);
      }
      for (const target of drag.moveTargets) {
        const center = cellCenter(target, layout);
        this.drawTargetOutline(ctx, center.x, center.y, layout, now, COLORS.sky, isHoveredTarget(target));
      }
      for (const target of drag.attackTargets) {
        const center = cellCenter(target, layout);
        const safe = drag.safeAttackTargets.some((candidate) => isSamePos(candidate, target));
        this.drawTargetOutline(
          ctx,
          center.x,
          center.y,
          layout,
          now,
          safe ? COLORS.mint : COLORS.coralDark,
          isHoveredTarget(target),
        );
      }
    }
  }

  private drawReachHighlight(
    ctx: CanvasRenderingContext2D,
    center: { x: number; y: number },
    layout: Layout,
    now: number,
  ): void {
    const size = (layout.slot - layout.gap) * 0.86;
    const half = size / 2;
    const pulse = 0.5 + 0.5 * Math.sin(now / 200);
    ctx.save();
    ctx.globalAlpha = 0.12 + 0.1 * pulse;
    ctx.fillStyle = COLORS.fire;
    ctx.fillRect(center.x - half, center.y - half, size, size);
    ctx.globalAlpha = 0.5 + 0.25 * pulse;
    ctx.strokeStyle = COLORS.fire;
    ctx.lineWidth = Math.max(2, layout.slot * 0.035);
    ctx.setLineDash([Math.max(3, layout.slot * 0.08), Math.max(3, layout.slot * 0.06)]);
    ctx.strokeRect(center.x - half, center.y - half, size, size);
    ctx.restore();
  }

  private drawTargetOutline(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    layout: Layout,
    now: number,
    color: string,
    hovered: boolean,
  ): void {
    const base = layout.slot - layout.gap;
    const size = base * (hovered ? 1.05 + 0.018 * Math.sin(now / 120) : 1.01 + 0.01 * Math.sin(now / 200));
    const radius = size * 0.24;
    ctx.save();
    if (hovered) {
      // Solid, full-strength outline for the direction currently being dragged.
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(3.5, layout.slot * 0.068);
      ctx.setLineDash([]);
    } else {
      // Faint dotted outline for other valid directions.
      ctx.globalAlpha = 0.48;
      ctx.lineWidth = Math.max(2.4, layout.slot * 0.048);
      ctx.lineCap = 'round';
      ctx.setLineDash([Math.max(4, layout.slot * 0.085), Math.max(3.5, layout.slot * 0.07)]);
    }
    roundedRectPath(ctx, cx - size / 2, cy - size / 2, size, size, radius);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  private bumpOffset(
    kind: 'die' | 'enemy',
    id: number,
    layout: Layout,
    now: number,
  ): { x: number; y: number } {
    if (this.reducedMotion) {
      return { x: 0, y: 0 };
    }
    this.battleBumps = this.battleBumps.filter((bump) => now - bump.start < bump.duration);
    const bump = this.battleBumps.find((candidate) => candidate.kind === kind && candidate.id === id);
    if (!bump) {
      return { x: 0, y: 0 };
    }
    const progress = clamp01((now - bump.start) / bump.duration);
    const from = cellCenter(bump.from, layout);
    const to = cellCenter(bump.to, layout);
    const arc = Math.sin(Math.PI * progress);
    if (bump.leap) {
      return {
        x: (to.x - from.x) * arc,
        y: (to.y - from.y) * arc - arc * layout.slot * 0.22,
      };
    }
    const kick = arc * 0.34;
    return { x: (to.x - from.x) * kick, y: (to.y - from.y) * kick };
  }

  private drawPlacementHover(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    const placement = this.placementDrag;
    if (!placement || !placement.hoveredCell) {
      return;
    }
    const center = cellCenter(placement.hoveredCell, layout);
    const base = layout.slot - layout.gap;
    const size = base * (1.02 + 0.015 * Math.sin(now / 110));
    const radius = size * 0.24;
    const color = placement.valid ? COLORS.mint : COLORS.coralDark;
    ctx.save();
    roundedRectPath(ctx, center.x - size / 2, center.y - size / 2, size, size, radius);
    ctx.globalAlpha = placement.valid ? 0.24 : 0.2;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    this.drawTargetOutline(ctx, center.x, center.y, layout, now, color, true);
  }

  private drawPlacementDie(ctx: CanvasRenderingContext2D, layout: Layout, now: number): void {
    const placement = this.placementDrag;
    if (!placement) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const x = placement.clientX - rect.left;
    const y = placement.clientY - rect.top;
    const bob = this.reducedMotion ? 0 : Math.sin(now / 130) * 2;
    this.drawDie(
      ctx,
      x,
      y - 4 + bob,
      placement.value,
      placement.value,
      layout,
      1.09,
      true,
      IDLE_NEUTRAL,
    );
  }

  private drawDie(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    level: number,
    hp: number,
    layout: Layout,
    scale: number,
    lifted: boolean,
    idle: IdleSquish,
    special?: SpecialDieKind,
    combat?: DieCombatSummary,
  ): void {
    const base = (layout.slot - layout.gap) * 0.88 * scale;
    const half = base / 2;
    const radius = base * 0.22;

    if (lifted) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      roundedRectPath(ctx, cx - half + 3, cy - half + 7, base, base, radius);
      ctx.fillStyle = COLORS.ink;
      ctx.fill();
      ctx.restore();
    }

    const bottomY = cy + half;
    const liftPx = idle.lift * IDLE_ANIM.die.lift * base;
    ctx.save();
    ctx.translate(cx, bottomY - liftPx);
    ctx.scale(idle.scaleX, idle.scaleY);
    ctx.translate(-cx, -bottomY);

    roundedRectPath(ctx, cx - half, cy - half, base, base, radius);
    ctx.fillStyle = getDieLevelTint(level);
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(2, layout.slot * 0.05);
    ctx.stroke();
    if (combat) {
      this.drawDieDefenseRim(ctx, cx, cy, base, half, radius, layout, combat.defense);
    }

    if (special !== undefined) {
      const def = getSpecialDef(special);
      const iconSize = base * 0.52;
      ctx.fillStyle = COLORS.ink;
      ctx.font = `${iconSize}px ${FONT}`;
      fillInkCentered(ctx, def.icon, cx, cy);
    } else if (level <= 6) {
      const pips = PIP_LAYOUTS[level];
      if (pips) {
        const spread = base * 0.255;
        const pipRadius = Math.max(1.8, base * 0.075);
        ctx.fillStyle = COLORS.ink;
        for (let index = 0; index < pips.length; index += 1) {
          const pip = pips[index];
          if (!pip) {
            continue;
          }
          ctx.globalAlpha = index < hp ? 1 : 0.2;
          ctx.beginPath();
          ctx.arc(cx + pip[0] * spread, cy + pip[1] * spread, pipRadius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    } else {
      const digits = String(level).length;
      const fontSize = base * (digits >= 3 ? 0.34 : digits === 2 ? 0.4 : 0.46);
      ctx.fillStyle = COLORS.ink;
      ctx.font = `600 ${fontSize}px ${FONT}`;
      fillInkCentered(ctx, String(level), cx, cy - base * 0.03);
      const ratio = Math.max(0, Math.min(1, hp / level));
      const barWidth = base * 0.54;
      const barHeight = Math.max(2.5, base * 0.075);
      const barX = cx - barWidth / 2;
      const barY = cy + half * 0.58;
      roundedRectPath(ctx, barX, barY, barWidth, barHeight, barHeight / 2);
      ctx.fillStyle = 'rgba(36, 50, 74, 0.16)';
      ctx.fill();
      if (ratio > 0) {
        roundedRectPath(ctx, barX, barY, Math.max(barHeight, barWidth * ratio), barHeight, barHeight / 2);
        ctx.fillStyle = COLORS.mint;
        ctx.fill();
      }
    }
    ctx.restore();
    // Status overlays stay fixed while the die body breathes/squishes underneath.
    if (combat) {
      this.drawDieDefenseGlyphs(ctx, cx, cy, base, half, combat.defense);
      this.drawDieStatPills(ctx, cx, cy, base, half, layout, special, combat);
    }
  }

  private drawDieDefenseRim(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    base: number,
    half: number,
    radius: number,
    layout: Layout,
    defense: DieCombatSummary['defense'],
  ): void {
    const borderW = Math.max(2, layout.slot * 0.05);
    if (defense.deflect > 0) {
      const expand = base * 0.015;
      ctx.save();
      ctx.strokeStyle = COLORS.defenseDeflect;
      ctx.globalAlpha = 0.24;
      ctx.lineWidth = Math.max(3, base * 0.085);
      roundedRectPath(
        ctx,
        cx - half - expand,
        cy - half - expand,
        base + expand * 2,
        base + expand * 2,
        radius + expand,
      );
      ctx.stroke();
      ctx.globalAlpha = 0.78;
      ctx.lineWidth = Math.max(1.4, base * 0.03);
      roundedRectPath(ctx, cx - half, cy - half, base, base, radius);
      ctx.stroke();
      ctx.restore();
    }
    if (defense.armor > 0) {
      const inset = borderW * 0.9;
      const lineW = Math.max(1.6, base * 0.042);
      ctx.save();
      ctx.strokeStyle = COLORS.defenseArmor;
      ctx.lineWidth = lineW;
      roundedRectPath(
        ctx,
        cx - half + inset,
        cy - half + inset,
        base - inset * 2,
        base - inset * 2,
        Math.max(2, radius - inset * 0.35),
      );
      ctx.stroke();
      ctx.restore();
    }
    if (defense.resist > 0) {
      const armorLine = defense.armor > 0 ? Math.max(1.6, base * 0.042) : 0;
      const inset = borderW * 0.9 + armorLine + Math.max(1, base * 0.02);
      ctx.save();
      ctx.strokeStyle = COLORS.defenseResist;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(1.2, base * 0.028);
      roundedRectPath(
        ctx,
        cx - half + inset,
        cy - half + inset,
        base - inset * 2,
        base - inset * 2,
        Math.max(2, radius - inset * 0.5),
      );
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawDieDefenseGlyphs(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    base: number,
    half: number,
    defense: DieCombatSummary['defense'],
  ): void {
    const glyphs: Array<{ mark: 'check' | 'bar'; color: string; soft: string }> = [];
    if (defense.deflect > 0) {
      glyphs.push({
        mark: 'check',
        color: COLORS.defenseDeflect,
        soft: COLORS.defenseDeflectSoft,
      });
    }
    if (defense.resist > 0) {
      glyphs.push({
        mark: 'bar',
        color: COLORS.defenseResist,
        soft: COLORS.defenseResistSoft,
      });
    }
    if (glyphs.length === 0) {
      return;
    }
    const size = Math.max(8, base * 0.22);
    const step = size * 0.92;
    const startX = cx + half - size * 0.5;
    const y = cy - half + size * 0.16;
    ctx.save();
    for (let index = 0; index < glyphs.length; index += 1) {
      const glyph = glyphs[index];
      if (!glyph) {
        continue;
      }
      drawShieldGlyph(ctx, startX - index * step, y, size, glyph.soft, glyph.color, glyph.mark);
    }
    ctx.restore();
  }

  private drawDieStatPills(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    base: number,
    half: number,
    layout: Layout,
    special: SpecialDieKind | undefined,
    combat: DieCombatSummary,
  ): void {
    const specs: Array<{
      icon: 'sword' | 'shield';
      text: string;
      fill: string;
      stroke: string;
      iconColor: string;
    }> = [];
    if (special === undefined) {
      const boosted = combat.power.bonus > 0;
      specs.push({
        icon: 'sword',
        text: String(combat.power.effective),
        fill: boosted ? COLORS.powerBoostFill : COLORS.card,
        stroke: boosted ? COLORS.powerBoostBorder : COLORS.ink,
        iconColor: COLORS.ink,
      });
    }
    if (combat.defense.armor > 0) {
      specs.push({
        icon: 'shield',
        text: String(combat.defense.armor),
        fill: COLORS.defenseArmorSoft,
        stroke: COLORS.defenseArmor,
        iconColor: COLORS.defenseArmor,
      });
    }
    if (specs.length === 0) {
      return;
    }
    const pillH = Math.max(10, Math.min(15, base * 0.3));
    const padX = pillH * 0.3;
    const iconSize = pillH * 0.64;
    const iconW = iconSize * 0.8;
    const iconGap = pillH * 0.12;
    const gap = Math.max(1.5, pillH * 0.14);
    const font = Math.max(8, pillH * 0.64);
    ctx.save();
    ctx.font = `650 ${font}px ${FONT}`;
    const textWidths = specs.map((spec) => ctx.measureText(spec.text).width);
    const widths = specs.map((_, index) =>
      Math.max(pillH * 0.95, padX * 2 + iconW + iconGap + (textWidths[index] ?? 0)),
    );
    const total = widths.reduce((sum, width) => sum + width, 0) + gap * (specs.length - 1);
    let x = cx - total / 2;
    const centerY = cy + half + base * 0.015;
    const y = centerY - pillH / 2;
    for (let index = 0; index < specs.length; index += 1) {
      const spec = specs[index];
      const width = widths[index];
      if (!spec || width === undefined) {
        continue;
      }
      roundedRectPath(ctx, x, y, width, pillH, pillH * 0.48);
      ctx.fillStyle = spec.fill;
      ctx.fill();
      ctx.strokeStyle = spec.stroke;
      ctx.lineWidth = Math.max(1.3, layout.slot * 0.026);
      ctx.stroke();

      const iconCx = x + padX + iconSize * 0.4;
      if (spec.icon === 'sword') {
        drawSwordGlyph(ctx, iconCx, centerY, iconSize, spec.iconColor);
      } else {
        drawShieldGlyph(ctx, iconCx, centerY, iconSize * 1.2, spec.iconColor, null, null);
      }
      ctx.font = `650 ${font}px ${FONT}`;
      ctx.fillStyle = COLORS.ink;
      const textCx = x + padX + iconW + iconGap + (textWidths[index] ?? 0) / 2;
      fillInkCentered(ctx, spec.text, textCx, centerY);
      x += width + gap;
    }
    ctx.restore();
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    oldLayout: Layout,
    gridChanged: boolean,
    intents: EnemyIntent[],
    now: number,
    tokenLayout: Layout,
  ): void {
    const intentById = new Map(intents.map((intent) => [intent.enemyId, intent]));

    for (const enemy of state.enemies) {
      if (this.isCombatantStaged('enemy', enemy.id, now)) {
        continue;
      }
      const prev = this.prev?.enemies.get(enemy.id);
      const isNew = this.prev !== null && prev === undefined;
      let center: { x: number; y: number };
      if (prev) {
        center = this.entityCenter(
          prev.pos,
          enemy.pos,
          layout,
          oldLayout,
          gridChanged,
          now,
          200,
          ENEMY_STRIKE_LEAD_MS,
        );
      } else {
        center = cellCenter(enemy.pos, layout);
      }
      const bump = this.bumpOffset('enemy', enemy.id, layout, now);
      const hitBump = this.enemyBumpOffset(enemy.id, layout, now);
      center.x += bump.x + hitBump.x;
      center.y += bump.y + hitBump.y;
      const displayHp = this.displayEnemyHp(enemy.id, enemy.hp, now);
      let scale = 1;
      if (isNew) {
        if (gridChanged) {
          // Wave-spawned enemies wait for the camera zoom-out, then pop in with their new cells.
          const pop = this.expansionPopForCell(enemy.pos, state, now);
          if (pop <= 0) {
            continue;
          }
          scale = 0.35 + 0.65 * easeOutBack(pop);
        } else {
          scale = popScale(now, this.animStart, 280, this.reducedMotion);
        }
      } else if (this.prevValues.get(`enemy-${enemy.id}`) !== enemy.attack * 10000 + displayHp) {
        scale = pulseScale(now, this.animStart, 240, 0.12, this.reducedMotion);
      }

      scale = enemyVisualScale(scale, enemy.elite === true);
      if (isNew && !this.enemySpawnFxStarted.has(enemy.id)) {
        this.enemySpawnFxStarted.add(enemy.id);
        this.enemySpawnFx.push({
          enemyId: enemy.id,
          pos: { ...enemy.pos },
          kind: enemy.kind,
          elite: enemy.elite === true,
          start: now,
          emitted: false,
        });
      }
      const spawnFx = this.enemySpawnFx.find((effect) => effect.enemyId === enemy.id);
      if (spawnFx && !this.reducedMotion) {
        const spawnFrame = enemySpawnFxFrame(now - spawnFx.start, spawnFx.elite);
        if (spawnFrame) {
          center.y -= spawnFrame.hop * layout.slot;
        }
      }
      const idleConfig = IDLE_ANIM[enemy.kind];
      const idle = idleSquish(
        now,
        idleConfig.period,
        idlePhaseOffset(enemy.id, idleConfig.period),
        idleConfig.amount,
        this.reducedMotion,
      );
      const intent = intentById.get(enemy.id);
      const target = intent ? getEnemyIntentTarget(state, intent) : null;
      let gazeTarget: Pos | null = target;
      if (!gazeTarget && intent?.plan) {
        if (
          intent.plan.kind === 'shoot' ||
          intent.plan.kind === 'launch' ||
          intent.plan.kind === 'flame' ||
          intent.plan.kind === 'trident'
        ) {
          gazeTarget = addPos(enemy.pos, intent.plan.dir);
        } else if (intent.plan.kind === 'diagonal') {
          gazeTarget = intent.plan.target;
        }
      }
      const gaze = intentGazeDirection(enemy.pos, gazeTarget);
      const attacking = isAttackIntent(state, intent, target);
      const stunned = isEnemyStunned(enemy);
      const pain = this.enemyPainVisual(enemy.id, layout, now);
      this.drawEnemyBody(
        ctx,
        center.x,
        center.y,
        enemy.kind,
        enemy.attack,
        displayHp,
        enemy.maxHp,
        tokenLayout,
        scale,
        idle,
        gaze,
        attacking,
        stunned,
        pain,
        stunSpinAngle(now, this.reducedMotion),
      );
      if (enemy.elite) {
        this.drawEliteCrown(
          ctx,
          center.x,
          center.y - enemyCrownAnchor(enemy.kind, tokenLayout, scale),
          tokenLayout.slot * scale,
        );
      }
      if (!stunned) {
        const urgent = enemy.countdown === 1 || intent?.actsNextAction === true;
        this.drawCountdownChip(
          ctx,
          center.x,
          center.y,
          enemy.countdown,
          tokenLayout,
          now,
          urgent,
          enemy.elite ? ELITE_ENEMY_SCALE : 1,
        );
      }
    }
  }

  private drawEliteCrown(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    slot: number,
  ): void {
    const half = Math.max(6, slot * 0.17);
    const height = Math.max(5, slot * 0.13);
    ctx.save();
    ctx.fillStyle = COLORS.sunny;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.4, slot * 0.032);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - half, cy);
    ctx.lineTo(cx - half, cy - height);
    ctx.lineTo(cx - half * 0.35, cy - height * 0.45);
    ctx.lineTo(cx, cy - height * 1.3);
    ctx.lineTo(cx + half * 0.35, cy - height * 0.45);
    ctx.lineTo(cx + half, cy - height);
    ctx.lineTo(cx + half, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawEnemyBody(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    kind: EnemyKind,
    attack: number,
    hp: number,
    maxHp: number,
    layout: Layout,
    scale: number,
    idle: IdleSquish,
    gaze: GazeDirection,
    attacking: boolean,
    stunned: boolean,
    pain: EnemyPainVisual = NEUTRAL_PAIN,
    stunSpin = 0,
  ): void {
    const look = ENEMY_LOOKS[kind];
    const tile = layout.slot - layout.gap;
    const baseSize = tile * enemySizeFactor(kind) * scale;
    const bodyCx = cx + pain.shakeX;
    const bodyCy = cy - tile * 0.035 + pain.shakeY;
    const stroke = Math.max(2, layout.slot * 0.048);
    const bodyBottom =
      bodyCy + baseSize * (kind === 'runner' ? 0.46 : kind === 'brute' ? 0.43 : 0.42);
    const liftPx = idle.lift * IDLE_ANIM[kind].lift * baseSize;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = stroke;
    ctx.fillStyle = look.fill;

    ctx.save();
    ctx.translate(bodyCx, bodyBottom - liftPx);
    ctx.scale(idle.scaleX, idle.scaleY);
    ctx.translate(-bodyCx, -bodyBottom);

    if (kind === 'brute') {
      const earR = baseSize * 0.11;
      ctx.beginPath();
      ctx.arc(bodyCx - baseSize * 0.29, bodyCy - baseSize * 0.4, earR, 0, Math.PI * 2);
      ctx.arc(bodyCx + baseSize * 0.29, bodyCy - baseSize * 0.4, earR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const half = baseSize * 0.43;
      roundedRectPath(ctx, bodyCx - half, bodyCy - half, half * 2, half * 2, half * 0.55);
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'runner') {
      ctx.beginPath();
      ctx.ellipse(bodyCx, bodyCy, baseSize * 0.36, baseSize * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'dasher') {
      ctx.beginPath();
      ctx.moveTo(bodyCx, bodyCy - baseSize * 0.45);
      ctx.quadraticCurveTo(bodyCx + baseSize * 0.43, bodyCy, bodyCx, bodyCy + baseSize * 0.4);
      ctx.quadraticCurveTo(bodyCx - baseSize * 0.43, bodyCy, bodyCx, bodyCy - baseSize * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'striker') {
      const r = baseSize * 0.44;
      ctx.beginPath();
      ctx.moveTo(bodyCx, bodyCy - r);
      ctx.lineTo(bodyCx + r * 0.9, bodyCy);
      ctx.lineTo(bodyCx, bodyCy + r);
      ctx.lineTo(bodyCx - r * 0.9, bodyCy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'gunner' || kind === 'launcher') {
      const half = baseSize * 0.37;
      roundedRectPath(ctx, bodyCx - half, bodyCy - half, half * 2, half * 2, half * 0.6);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = look.dark;
      ctx.strokeStyle = COLORS.ink;
      if (kind === 'gunner') {
        roundedRectPath(
          ctx,
          bodyCx + baseSize * 0.24,
          bodyCy - baseSize * 0.1,
          baseSize * 0.3,
          baseSize * 0.2,
          baseSize * 0.06,
        );
      } else {
        ctx.beginPath();
        ctx.arc(bodyCx + baseSize * 0.2, bodyCy - baseSize * 0.25, baseSize * 0.14, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'torch') {
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, baseSize * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = COLORS.fire;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.4, stroke * 0.65);
      ctx.beginPath();
      ctx.moveTo(bodyCx, bodyCy - baseSize * 0.58);
      ctx.quadraticCurveTo(bodyCx + baseSize * 0.14, bodyCy - baseSize * 0.42, bodyCx, bodyCy - baseSize * 0.3);
      ctx.quadraticCurveTo(bodyCx - baseSize * 0.14, bodyCy - baseSize * 0.42, bodyCx, bodyCy - baseSize * 0.58);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'toxic') {
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, baseSize * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = COLORS.poison;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.2, stroke * 0.55);
      ctx.beginPath();
      ctx.arc(bodyCx + baseSize * 0.28, bodyCy - baseSize * 0.32, baseSize * 0.1, 0, Math.PI * 2);
      ctx.arc(bodyCx + baseSize * 0.4, bodyCy - baseSize * 0.14, baseSize * 0.065, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'bombDropper') {
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy + baseSize * 0.04, baseSize * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.4, stroke * 0.6);
      ctx.beginPath();
      ctx.moveTo(bodyCx + baseSize * 0.16, bodyCy - baseSize * 0.3);
      ctx.quadraticCurveTo(bodyCx + baseSize * 0.32, bodyCy - baseSize * 0.5, bodyCx + baseSize * 0.12, bodyCy - baseSize * 0.58);
      ctx.stroke();
      ctx.fillStyle = COLORS.sunny;
      ctx.beginPath();
      ctx.arc(bodyCx + baseSize * 0.12, bodyCy - baseSize * 0.6, baseSize * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'flameThrower') {
      const half = baseSize * 0.38;
      roundedRectPath(ctx, bodyCx - half, bodyCy - half, half * 2, half * 2, half * 0.6);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = look.dark;
      ctx.strokeStyle = COLORS.ink;
      roundedRectPath(
        ctx,
        bodyCx + baseSize * 0.26,
        bodyCy - baseSize * 0.11,
        baseSize * 0.34,
        baseSize * 0.22,
        baseSize * 0.06,
      );
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.fire;
      ctx.beginPath();
      ctx.moveTo(bodyCx - baseSize * 0.05, bodyCy - baseSize * 0.62);
      ctx.quadraticCurveTo(bodyCx + baseSize * 0.14, bodyCy - baseSize * 0.48, bodyCx, bodyCy - baseSize * 0.34);
      ctx.quadraticCurveTo(bodyCx - baseSize * 0.14, bodyCy - baseSize * 0.48, bodyCx - baseSize * 0.05, bodyCy - baseSize * 0.62);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'trident') {
      const r = baseSize * 0.42;
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = Math.max(1.8, stroke * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bodyCx - r * 0.45, bodyCy - r * 0.25);
      ctx.lineTo(bodyCx + r * 0.15, bodyCy - r * 0.25);
      ctx.moveTo(bodyCx - r * 0.15, bodyCy);
      ctx.moveTo(bodyCx + r * 0.15, bodyCy + r * 0.25);
      ctx.lineTo(bodyCx - r * 0.45, bodyCy + r * 0.25);
      ctx.moveTo(bodyCx - r * 0.15, bodyCy - r * 0.65);
      ctx.lineTo(bodyCx - r * 0.15, bodyCy + r * 0.65);
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'cross') {
      const r = baseSize * 0.42;
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = Math.max(2, stroke * 0.7);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bodyCx, bodyCy - r * 0.62);
      ctx.lineTo(bodyCx, bodyCy + r * 0.62);
      ctx.moveTo(bodyCx - r * 0.62, bodyCy);
      ctx.lineTo(bodyCx + r * 0.62, bodyCy);
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'mother') {
      const half = baseSize * 0.44;
      roundedRectPath(ctx, bodyCx - half, bodyCy - half, half * 2, half * 2, half * 0.7);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = COLORS.card;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.1, stroke * 0.45);
      const spots: ReadonlyArray<readonly [number, number]> = [
        [-0.32, 0.22],
        [0.3, 0.26],
        [-0.2, -0.34],
        [0.28, -0.3],
      ];
      for (const [dx, dy] of spots) {
        ctx.beginPath();
        ctx.arc(bodyCx + dx * baseSize, bodyCy + dy * baseSize, baseSize * 0.075, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    } else if (kind === 'teleporter') {
      const r = baseSize * 0.42;
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = Math.max(1.6, stroke * 0.55);
      ctx.beginPath();
      ctx.ellipse(bodyCx, bodyCy, r * 0.72, r * 0.32, Math.PI / 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(bodyCx, bodyCy, r * 0.72, r * 0.32, -Math.PI / 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'rhino') {
      const bodyW = baseSize * 0.9;
      const bodyH = baseSize * 0.6;
      roundedRectPath(
        ctx,
        bodyCx - bodyW / 2,
        bodyCy - bodyH / 2,
        bodyW,
        bodyH,
        bodyH * 0.42,
      );
      ctx.fill();
      ctx.stroke();
      ctx.save();
      ctx.fillStyle = COLORS.card;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.5, stroke * 0.55);
      ctx.beginPath();
      ctx.moveTo(bodyCx + bodyW * 0.28, bodyCy - bodyH * 0.18);
      ctx.lineTo(bodyCx + bodyW * 0.48, bodyCy - bodyH * 0.42);
      ctx.lineTo(bodyCx + bodyW * 0.36, bodyCy + bodyH * 0.02);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, baseSize * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    if (pain.flash > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.72, pain.flash * 0.72);
      ctx.fillStyle = COLORS.white;
      ctx.beginPath();
      ctx.ellipse(bodyCx, bodyCy, baseSize * 0.46, baseSize * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const eyeR = Math.max(1.5, baseSize * 0.1);
    const pupilR = Math.max(0.9, baseSize * 0.045);
    const anchorY = bodyBottom - liftPx;
    const eyeSpread = baseSize * 0.16 * idle.scaleX;
    const leftEyeX = bodyCx - eyeSpread;
    const rightEyeX = bodyCx + eyeSpread;
    const eyeY = anchorY + (bodyCy - baseSize * 0.05 - bodyBottom) * idle.scaleY;
    const pupilTravel =
      Math.max(0, eyeR - pupilR - Math.max(0.5, baseSize * 0.012)) * 0.8;
    const pupilOffsetX = gaze.x * pupilTravel;
    const pupilOffsetY = gaze.y * pupilTravel;
    const leftPupilX = leftEyeX + pupilOffsetX;
    const rightPupilX = rightEyeX + pupilOffsetX;
    const pupilY = eyeY + pupilOffsetY;

    if (pain.painBlink && !stunned) {
      ctx.save();
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = Math.max(1.8, baseSize * 0.07);
      ctx.lineCap = 'round';
      ctx.beginPath();
      const inwardY = eyeR * 0.65;
      const outwardY = eyeR * 0.65;
      const innerX = eyeR * 0.45;
      const outerX = eyeR * 0.85;
      ctx.moveTo(leftEyeX - outerX, eyeY - outwardY);
      ctx.lineTo(leftEyeX + innerX, eyeY);
      ctx.lineTo(leftEyeX - outerX, eyeY + inwardY);
      ctx.moveTo(rightEyeX + outerX, eyeY - outwardY);
      ctx.lineTo(rightEyeX - innerX, eyeY);
      ctx.lineTo(rightEyeX + outerX, eyeY + inwardY);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = COLORS.white;
      ctx.beginPath();
      ctx.arc(leftEyeX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.arc(rightEyeX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();

      if (stunned) {
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = Math.max(1.1, eyeR * 0.22);
        ctx.lineCap = 'round';
        for (const eyeX of [leftEyeX, rightEyeX]) {
          ctx.beginPath();
          const steps = 32;
          for (let step = 0; step <= steps; step += 1) {
            const t = step / steps;
            const angle = stunSpin + t * Math.PI * 2 * 1.5;
            const radius = eyeR * (0.16 + 0.64 * t);
            const x = eyeX + Math.cos(angle) * radius;
            const y = eyeY + Math.sin(angle) * radius;
            if (step === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = COLORS.ink;
        ctx.beginPath();
        ctx.arc(leftPupilX, pupilY, pupilR, 0, Math.PI * 2);
        ctx.arc(rightPupilX, pupilY, pupilR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = Math.max(1.8, baseSize * 0.072);
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (attacking) {
          ctx.moveTo(leftEyeX - eyeR * 1.0, eyeY - eyeR * 1.85);
          ctx.lineTo(leftEyeX + eyeR * 0.9, eyeY - eyeR * 0.8);
          ctx.moveTo(rightEyeX + eyeR * 1.0, eyeY - eyeR * 1.85);
          ctx.lineTo(rightEyeX - eyeR * 0.9, eyeY - eyeR * 0.8);
        } else {
          ctx.moveTo(leftEyeX - eyeR * 0.95, eyeY - eyeR * 1.5);
          ctx.lineTo(leftEyeX + eyeR * 0.85, eyeY - eyeR * 1.15);
          ctx.moveTo(rightEyeX + eyeR * 0.95, eyeY - eyeR * 1.5);
          ctx.lineTo(rightEyeX - eyeR * 0.85, eyeY - eyeR * 1.15);
        }
        ctx.stroke();
      }
    }

    const attackText = String(attack);
    const badgeH = baseSize * 0.34;
    const iconH = badgeH * 0.68;
    const iconW = badgeH * 0.58;
    const badgeFont = Math.max(9, badgeH * 0.68);
    ctx.font = `600 ${badgeFont}px ${FONT}`;
    const textWidth = ctx.measureText(attackText).width;
    const padX = badgeH * 0.36;
    const iconGap = badgeH * 0.24;
    const badgeW = Math.max(baseSize * 0.44, padX * 2 + iconW + iconGap + textWidth);
    const badgeX = cx - badgeW / 2;
    const badgeY = cy + tile * 0.35 - badgeH / 2;
    roundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH * 0.45);
    ctx.fillStyle = COLORS.card;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.6, layout.slot * 0.032);
    ctx.stroke();

    const iconCx = badgeX + padX + iconW / 2;
    const iconCy = badgeY + badgeH / 2;
    drawSwordGlyph(ctx, iconCx, iconCy, iconH, COLORS.ink);

    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const badgeText = textInkOffset(ctx, attackText);
    const badgeTextCx = badgeX + padX + iconW + iconGap + textWidth / 2;
    ctx.fillText(attackText, badgeTextCx + badgeText.dx, badgeY + badgeH / 2 + badgeText.dy);

    const hpBarHeight = Math.max(4, tile * 0.065);
    const hpBarWidth = badgeW;
    const hpBarX = badgeX;
    const hpBarY = badgeY - hpBarHeight - Math.max(1.5, tile * 0.025);
    roundedRectPath(ctx, hpBarX, hpBarY, hpBarWidth, hpBarHeight, hpBarHeight / 2);
    ctx.fillStyle = COLORS.card;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.1, layout.slot * 0.022);
    ctx.stroke();
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
    const innerPad = Math.max(1, layout.slot * 0.012);
    const innerWidth = Math.max(0, hpBarWidth - innerPad * 2);
    if (ratio > 0) {
      const fillWidth = innerWidth * ratio;
      if (fillWidth > 0.5) {
        roundedRectPath(
          ctx,
          hpBarX + innerPad,
          hpBarY + innerPad,
          Math.max(fillWidth, hpBarHeight - innerPad * 2),
          hpBarHeight - innerPad * 2,
          (hpBarHeight - innerPad * 2) / 2,
        );
        ctx.fillStyle = COLORS.mint;
        ctx.fill();
      }
    }
    const dividers = hpSegmentDividers(maxHp, hpBarX + innerPad, innerWidth);
    if (dividers.length > 0) {
      ctx.save();
      ctx.strokeStyle = COLORS.ink;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = Math.max(2, layout.slot * 0.028);
      ctx.beginPath();
      for (const x of dividers) {
        ctx.moveTo(x, hpBarY + innerPad);
        ctx.lineTo(x, hpBarY + hpBarHeight - innerPad);
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawCountdownChip(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    countdown: number,
    layout: Layout,
    now: number,
    urgent: boolean,
    offsetScale = 1,
  ): void {
    const radius = Math.max(7.5, layout.slot * 0.135);
    const pulse = urgent && !this.reducedMotion ? 1 + 0.09 * Math.sin(now / 170) : 1;
    const chipRadius = radius * pulse;
    const x = cx + layout.slot * 0.3 * offsetScale;
    const y = cy - layout.slot * 0.3 * offsetScale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, chipRadius, 0, Math.PI * 2);
    ctx.fillStyle = urgent ? COLORS.coralDark : COLORS.ink;
    ctx.fill();
    ctx.strokeStyle = COLORS.card;
    ctx.lineWidth = Math.max(1.6, layout.slot * 0.032);
    ctx.stroke();
    ctx.fillStyle = COLORS.white;
    ctx.font = `600 ${Math.max(9, radius * 1.25)}px ${FONT}`;
    fillInkCentered(ctx, String(countdown), x, y);
    ctx.restore();
  }

  private drawGhosts(
    ctx: CanvasRenderingContext2D,
    state: GameState,
    layout: Layout,
    oldLayout: Layout,
    gridChanged: boolean,
    tokenLayout: Layout,
    now: number,
  ): void {
    this.ghosts = this.ghosts.filter((ghost) => now - ghost.start < ghost.duration);
    if (this.reducedMotion) {
      return;
    }
    const zoomEase = gridChanged ? this.expansionZoomEase(now) : 1;
    const shift =
      gridChanged && this.expandedFrom
        ? getExpansionShift(this.expandedFrom, state.grid)
        : { dc: 0, dr: 0 };

    for (const ghost of this.ghosts) {
      const p = progressBetween(now, ghost.start, ghost.duration, false);
      const ghostIsOldGrid =
        gridChanged &&
        this.expandedFrom !== null &&
        ghost.grid.cols === this.expandedFrom.cols &&
        ghost.grid.rows === this.expandedFrom.rows;
      const ghostLayout = ghostIsOldGrid ? tokenLayout : this.computeLayout(ghost.grid);
      const mapPos = (pos: Pos): { x: number; y: number } => {
        if (!ghostIsOldGrid) {
          return cellCenter(pos, this.computeLayout(ghost.grid));
        }
        const fromCell = cellCenter(pos, oldLayout);
        const toCell = cellCenter(addPos(pos, { c: shift.dc, r: shift.dr }), layout);
        return {
          x: lerp(fromCell.x, toCell.x, zoomEase),
          y: lerp(fromCell.y, toCell.y, zoomEase),
        };
      };

      const from = mapPos(ghost.fromPos);
      let x = from.x;
      let y = from.y;
      if (ghost.toPos) {
        const to = mapPos(ghost.toPos);
        const eased = easeOutCubic(p);
        x = lerp(from.x, to.x, eased);
        y = lerp(from.y, to.y, eased);
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - easeOutCubic(p));
      const baseScale = 1 - 0.3 * p;
      if (ghost.kind === 'die') {
        this.drawDie(ctx, x, y, ghost.level, ghost.hp, ghostLayout, baseScale, false, IDLE_NEUTRAL);
      } else {
        const scale = enemyVisualScale(baseScale, ghost.elite);
        this.drawEnemyBody(
          ctx,
          x,
          y,
          ghost.enemyKind,
          ghost.attack,
          ghost.hp,
          ghost.maxHp,
          ghostLayout,
          scale,
          IDLE_NEUTRAL,
          NEUTRAL_GAZE,
          false,
          false,
        );
        if (ghost.elite) {
          this.drawEliteCrown(
            ctx,
            x,
            y - enemyCrownAnchor(ghost.enemyKind, ghostLayout, scale),
            ghostLayout.slot * scale,
          );
        }
      }
      ctx.restore();
    }
  }

  private drawShots(ctx: CanvasRenderingContext2D, now: number): void {
    this.shots = this.shots.filter((shot) => now - shot.start < shot.duration);
    if (this.reducedMotion || this.shots.length === 0) {
      return;
    }
    const impactRays: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const shot of this.shots) {
      const p = progressBetween(now, shot.start, shot.duration, false);
      const fade = 1 - easeOutCubic(p);
      const dx = shot.to.x - shot.from.x;
      const dy = shot.to.y - shot.from.y;
      if (Math.hypot(dx, dy) < 0.5) {
        continue;
      }
      ctx.save();
      ctx.lineCap = 'round';

      ctx.globalAlpha = 0.45 * fade;
      ctx.strokeStyle = COLORS.coral;
      ctx.lineWidth = shot.width * 1.35;
      ctx.beginPath();
      ctx.moveTo(shot.from.x, shot.from.y);
      ctx.lineTo(shot.to.x, shot.to.y);
      ctx.stroke();

      ctx.globalAlpha = 0.98 * fade;
      ctx.strokeStyle = COLORS.coralDark;
      ctx.lineWidth = Math.max(3, shot.width * 0.4);
      ctx.beginPath();
      ctx.moveTo(shot.from.x, shot.from.y);
      ctx.lineTo(shot.to.x, shot.to.y);
      ctx.stroke();

      ctx.globalAlpha = 0.98 * fade;
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(1.8, shot.width * 0.16);
      ctx.beginPath();
      ctx.moveTo(shot.from.x, shot.from.y);
      ctx.lineTo(shot.to.x, shot.to.y);
      ctx.stroke();

      const burstEase = easeOutCubic(p);
      const muzzleRadius = Math.max(4, shot.width * 0.32) * (0.8 + 0.4 * burstEase);
      ctx.globalAlpha = 0.9 * fade;
      ctx.fillStyle = COLORS.sunny;
      ctx.beginPath();
      ctx.arc(shot.from.x, shot.from.y, muzzleRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.98 * fade;
      ctx.fillStyle = COLORS.card;
      ctx.beginPath();
      ctx.arc(shot.from.x, shot.from.y, muzzleRadius * 0.45, 0, Math.PI * 2);
      ctx.fill();

      const impactRadius = Math.max(5, shot.width * (0.55 + 1.3 * burstEase));
      ctx.globalAlpha = 0.95 * fade;
      ctx.strokeStyle = COLORS.card;
      ctx.lineWidth = Math.max(2, shot.width * 0.14);
      ctx.beginPath();
      ctx.arc(shot.to.x, shot.to.y, impactRadius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = COLORS.coral;
      ctx.lineWidth = Math.max(1.8, shot.width * 0.12);
      const inner = Math.max(4, impactRadius * 0.55);
      for (const [ox, oy] of impactRays) {
        ctx.beginPath();
        ctx.moveTo(shot.to.x + ox * inner, shot.to.y + oy * inner);
        ctx.lineTo(
          shot.to.x + ox * (inner + shot.width * 0.45),
          shot.to.y + oy * (inner + shot.width * 0.45),
        );
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, now: number): void {
    this.particles = this.particles.filter((particle) => now - particle.start < particle.duration);
    if (this.reducedMotion) {
      return;
    }
    for (const particle of this.particles) {
      const elapsed = now - particle.start;
      if (elapsed < 0) {
        continue;
      }
      const p = progressBetween(now, particle.start, particle.duration, false);
      const x = particle.x + particle.vx * elapsed;
      const y = particle.y + particle.vy * elapsed + 0.00018 * elapsed * elapsed;
      const size = Math.max(1, particle.size * (1 - 0.35 * p));
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - easeOutCubic(p)) * (particle.alpha ?? 1);
      ctx.fillStyle = particle.color;
      if (particle.shape === 'puff') {
        ctx.beginPath();
        ctx.arc(x, y, size * (1 + 0.65 * p), 0, Math.PI * 2);
        ctx.fill();
      } else if (particle.shape === 'shard') {
        ctx.translate(x, y);
        ctx.rotate((particle.rotation ?? 0) + (particle.spin ?? 0) * elapsed);
        ctx.beginPath();
        ctx.moveTo(0, -size * 1.35);
        ctx.lineTo(size * 0.55, 0);
        ctx.lineTo(0, size * 1.35);
        ctx.lineTo(-size * 0.55, 0);
        ctx.closePath();
        ctx.fill();
      } else if (particle.shape === 'star') {
        const rotation = (particle.rotation ?? 0) + (particle.spin ?? 0) * elapsed;
        starPath(ctx, x, y, size * 1.5, size * 0.46, 4, rotation);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawFloaters(ctx: CanvasRenderingContext2D, now: number): void {
    this.floaters = this.floaters.filter((floater) => now - floater.start < floater.duration);
    if (this.reducedMotion) {
      return;
    }
    for (const floater of this.floaters) {
      const p = progressBetween(now, floater.start, floater.duration, false);
      const x = floater.x;
      const y = floater.y - 26 * easeOutCubic(p);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - easeOutCubic(p));
      ctx.font = `600 ${floater.size}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const textOffset = textInkOffset(ctx, floater.text);
      const textX = x + textOffset.dx;
      const textY = y + textOffset.dy;
      ctx.lineWidth = Math.max(4, floater.size * 0.22);
      ctx.strokeStyle = COLORS.card;
      ctx.lineJoin = 'round';
      ctx.strokeText(floater.text, textX, textY);
      ctx.fillStyle = floater.color;
      ctx.fillText(floater.text, textX, textY);
      ctx.restore();
    }
  }
}

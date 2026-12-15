import { addPos, getExpansionShift, isDeployCell, isSamePos, keyOf } from '../game/grid';
import { getEnemyIntents, type EnemyIntent } from '../game/selectors';
import { getEmptyDeployCells } from '../game/supply';
import type {
  EnemyKind,
  GameEvent,
  GameState,
  GridSize,
  Pos,
} from '../game/types';
import { COLORS, ENEMY_LOOKS, FONT } from './theme';
import { clamp01, easeOutBack, easeOutCubic, lerp, progressBetween } from './tween';

const EXPAND_ZOOM_MS = 360;
const EXPAND_POP_MS = 280;
const EXPAND_STAGGER_MS = 60;
export const ARENA_EXPAND_ANIM_MS = 840;

interface Layout {
  originX: number;
  originY: number;
  slot: number;
  gap: number;
}

export interface DragVisual {
  dieId: number;
  from: Pos;
  offsetX: number;
  offsetY: number;
  mergeTargets: Pos[];
  moveTargets: Pos[];
  attackTargets: Pos[];
}

interface PrevSnapshot {
  grid: GridSize;
  corePos: Pos;
  dice: Map<number, Pos>;
  enemies: Map<number, { pos: Pos; value: number; kind: EnemyKind }>;
}

type Ghost =
  | {
      kind: 'die';
      value: number;
      fromPos: Pos;
      toPos: Pos | null;
      grid: GridSize;
      start: number;
      duration: number;
    }
  | {
      kind: 'enemy';
      enemyKind: EnemyKind;
      value: number;
      fromPos: Pos;
      toPos: Pos | null;
      grid: GridSize;
      start: number;
      duration: number;
    };

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  start: number;
  duration: number;
  size: number;
  color: string;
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

function cellCenter(pos: Pos, layout: Layout): { x: number; y: number } {
  return {
    x: layout.originX + (pos.c + 0.5) * layout.slot,
    y: layout.originY + (pos.r + 0.5) * layout.slot,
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
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private pulseDice = new Set<number>();
  private animStart = 0;
  private expandedFrom: GridSize | null = null;
  private expansionStart = 0;
  private coreHitStart = 0;

  private drag: DragVisual | null = null;
  private reducedMotion = false;

  private intentState: GameState | null = null;
  private intents: EnemyIntent[] = [];
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('2D canvas context is not available');
    }
    this.ctx = context;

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
    this.prev = null;
    this.prevValues.clear();
    this.ghosts = [];
    this.particles = [];
    this.floaters = [];
    this.pulseDice.clear();
    this.expandedFrom = null;
    this.expansionStart = 0;
    this.coreHitStart = 0;
    this.animStart = 0;
    this.drag = null;
    this.intentState = null;
    this.intents = [];
  }

  setDrag(drag: DragVisual | null): void {
    this.drag = drag;
  }

  getSlotSize(state: GameState): number {
    return this.computeLayout(state.grid).slot;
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
    const topPad = Math.max(34, this.height * 0.075);
    const usableW = Math.max(1, this.width - pad * 2);
    const usableH = Math.max(1, this.height - pad - topPad);
    const slot = Math.min(usableW / grid.cols, usableH / grid.rows);
    const gap = Math.max(2.5, slot * 0.075);
    const originX = (this.width - grid.cols * slot) / 2;
    const originY = topPad + (usableH - grid.rows * slot) / 2;
    return { originX, originY, slot, gap };
  }

  sync(prev: GameState, next: GameState, events: GameEvent[], now: number): void {
    this.animStart = now;
    this.prevValues.clear();
    this.pulseDice.clear();
    this.ghosts = [];
    this.particles = [];
    this.floaters = [];
    this.expandedFrom =
      prev.grid.cols !== next.grid.cols || prev.grid.rows !== next.grid.rows
        ? { ...prev.grid }
        : null;
    this.expansionStart = now;

    const prevDice = new Map<number, Pos>();
    for (const die of prev.dice) {
      prevDice.set(die.id, { ...die.pos });
      this.prevValues.set(`die-${die.id}`, die.value);
    }
    const prevEnemies = new Map<number, { pos: Pos; value: number; kind: EnemyKind }>();
    for (const enemy of prev.enemies) {
      prevEnemies.set(enemy.id, { pos: { ...enemy.pos }, value: enemy.value, kind: enemy.kind });
      this.prevValues.set(`enemy-${enemy.id}`, enemy.value);
    }
    this.prev = {
      grid: { ...prev.grid },
      corePos: { ...prev.core.pos },
      dice: prevDice,
      enemies: prevEnemies,
    };

    const nextDiceIds = new Set(next.dice.map((die) => die.id));
    const nextEnemyIds = new Set(next.enemies.map((enemy) => enemy.id));
    const ghostDuration = this.reducedMotion ? 1 : 220;

    for (const die of prev.dice) {
      if (nextDiceIds.has(die.id)) {
        continue;
      }
      const merged = events.find(
        (event): event is Extract<GameEvent, { type: 'diceMerged' }> =>
          event.type === 'diceMerged' && event.sourceId === die.id,
      );
      this.ghosts.push({
        kind: 'die',
        value: die.value,
        fromPos: { ...die.pos },
        toPos: merged ? { ...merged.to } : null,
        grid: { ...prev.grid },
        start: now,
        duration: ghostDuration,
      });
    }
    for (const enemy of prev.enemies) {
      if (nextEnemyIds.has(enemy.id)) {
        continue;
      }
      const coreHit = events.find(
        (event): event is Extract<GameEvent, { type: 'coreDamaged' }> =>
          event.type === 'coreDamaged' && event.enemyId === enemy.id,
      );
      this.ghosts.push({
        kind: 'enemy',
        enemyKind: enemy.kind,
        value: enemy.value,
        fromPos: { ...enemy.pos },
        toPos: coreHit ? { ...prev.core.pos } : null,
        grid: { ...prev.grid },
        start: now,
        duration: ghostDuration,
      });
    }

    const layout = this.computeLayout(next.grid);
    for (const event of events) {
      switch (event.type) {
        case 'diceMerged':
          this.pulseDice.add(event.survivorId);
          this.spawnParticles(cellCenter(event.to, layout), layout.slot, 7, [
            COLORS.sunny,
            COLORS.sunny,
            COLORS.mint,
            COLORS.card,
          ], now);
          break;
        case 'battle': {
          const impactPos = event.attacker === 'die' ? event.enemyPos : event.diePos;
          this.spawnParticles(cellCenter(impactPos, layout), layout.slot, 9, [
            COLORS.coral,
            COLORS.coralDark,
            COLORS.card,
            COLORS.sunny,
          ], now);
          break;
        }
        case 'dieMoved':
          this.spawnParticles(cellCenter(event.from, layout), layout.slot, 5, [
            COLORS.cell,
            COLORS.mintSoft,
            COLORS.card,
          ], now);
          break;
        case 'coreDamaged': {
          this.coreHitStart = now;
          const center = cellCenter(next.core.pos, layout);
          this.floaters.push({
            text: `-${event.amount}`,
            x: center.x,
            y: center.y - layout.slot * 0.2,
            start: now,
            duration: 800,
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
        default:
          break;
      }
    }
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
        duration: 320 + Math.random() * 240,
        size: Math.max(2, slot * (0.045 + Math.random() * 0.04)),
        color: palette[i % palette.length] ?? COLORS.sunny,
      });
    }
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

    const layout = this.computeLayout(state.grid);
    const gridChanged = this.expandedFrom !== null;
    const oldLayout = gridChanged && this.expandedFrom ? this.computeLayout(this.expandedFrom) : layout;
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

    ctx.save();
    ctx.translate(shakeX, shakeY);

    const intents = this.getIntents(state);

    this.drawCells(ctx, state, layout, now);
    this.drawIntents(ctx, state, layout, intents, now);
    this.drawCore(ctx, state, layout, oldLayout, gridChanged, now, tokenLayout);
    this.drawDice(ctx, state, layout, oldLayout, gridChanged, now, tokenLayout);
    this.drawEnemies(ctx, state, layout, oldLayout, gridChanged, intents, now, tokenLayout);
    this.drawGhosts(ctx, state, layout, oldLayout, gridChanged, tokenLayout, now);
    this.drawParticles(ctx, now);
    this.drawFloaters(ctx, now);

    ctx.restore();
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

    if (highlighted) {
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

  private drawCells(ctx: CanvasRenderingContext2D, state: GameState, layout: Layout, now: number): void {
    const pending = state.pendingRoll !== null;
    const emptyCells = pending
      ? new Set(getEmptyDeployCells(state).map((pos) => keyOf(pos)))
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
            const deploy = isDeployCell(state.grid, state.core.pos, targetPos);
            const highlighted = emptyCells !== null && emptyCells.has(keyOf(targetPos));
            this.paintCell(ctx, x, y, size, deploy, highlighted, pulse);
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
          const deploy = isDeployCell(state.grid, state.core.pos, pos);
          const highlighted = emptyCells !== null && emptyCells.has(keyOf(pos));
          const box = tileBox(pos, layout);
          const isOld = c >= colMin && c <= colMax && r >= rowMin && r <= rowMax;
          if (isOld) {
            this.paintCell(ctx, box.x, box.y, box.size, deploy, highlighted, pulse);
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
            Math.min(1, p * 2),
          );
        }
      }
      return;
    }

    for (let r = 0; r < state.grid.rows; r += 1) {
      for (let c = 0; c < state.grid.cols; c += 1) {
        const pos = { c, r };
        const deploy = isDeployCell(state.grid, state.core.pos, pos);
        const highlighted = emptyCells !== null && emptyCells.has(keyOf(pos));
        const box = tileBox(pos, layout);
        this.paintCell(ctx, box.x, box.y, box.size, deploy, highlighted, pulse);
      }
    }
  }

  private drawIntents(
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
      let target: Pos | null = intent.nextStep;
      let color: string = COLORS.inkSoft;
      let alpha = 0.42;
      let widthFactor = 0.036;

      if (intent.actsNextAction) {
        if (intent.preview) {
          switch (intent.preview.kind) {
            case 'move':
              target = intent.preview.to;
              color = COLORS.ink;
              alpha = 0.86;
              widthFactor = 0.046;
              break;
            case 'battle':
              target = intent.preview.to;
              color = COLORS.coralDark;
              alpha = 0.96;
              widthFactor = 0.055;
              break;
            case 'core':
              target = state.core.pos;
              color = COLORS.coralDark;
              alpha = 0.96;
              widthFactor = 0.055;
              break;
            case 'wait':
              target = null;
              break;
          }
        } else {
          color = COLORS.ink;
          alpha = 0.86;
          widthFactor = 0.046;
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

      const breathe = intent.actsNextAction && !this.reducedMotion
        ? 0.9 + 0.1 * Math.sin(now / 150)
        : 1;
      const lineWidth = Math.max(2.2, layout.slot * widthFactor);
      const shaftHalf = lineWidth / 2;
      const head = layout.slot * 0.115;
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
      : progressBetween(now, this.animStart, duration, this.reducedMotion);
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
    const size = tokenLayout.slot * 0.68 * scale;
    const stroke = Math.max(2.2, tokenLayout.slot * 0.052);

    ctx.save();
    heartPath(ctx, center.x, center.y, size);
    ctx.fillStyle = COLORS.mint;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = stroke;
    ctx.lineJoin = 'round';
    ctx.stroke();

    const eyeR = Math.max(1.7, tokenLayout.slot * 0.034);
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(center.x - size * 0.16, center.y - size * 0.05, eyeR, 0, Math.PI * 2);
    ctx.arc(center.x + size * 0.16, center.y - size * 0.05, eyeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.8, tokenLayout.slot * 0.032);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(center.x, center.y + size * 0.07, size * 0.13, 0.16 * Math.PI, 0.84 * Math.PI);
    ctx.stroke();
    ctx.restore();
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
    const hoveredTarget = drag ? this.hoveredDragTarget(drag, layout) : null;
    const isHoveredTarget = (pos: Pos): boolean =>
      hoveredTarget !== null && isSamePos(hoveredTarget, pos);
    const sorted = [...state.dice].sort(
      (a, b) => Number(a.id === drag?.dieId) - Number(b.id === drag?.dieId),
    );

    for (const die of sorted) {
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
      } else if (this.prevValues.get(`die-${die.id}`) !== die.value) {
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

      this.drawDie(ctx, center.x + offsetX, center.y + offsetY, die.value, tokenLayout, scale, isDragged);

      if (drag && drag.mergeTargets.some((target) => isSamePos(target, die.pos))) {
        this.drawTargetOutline(ctx, center.x, center.y, layout, now, COLORS.sunny, isHoveredTarget(die.pos));
      }
    }

    if (drag) {
      for (const target of drag.moveTargets) {
        if (this.hasMergeTargetInDirection(drag, target)) {
          continue;
        }
        const center = cellCenter(target, layout);
        this.drawTargetOutline(ctx, center.x, center.y, layout, now, COLORS.sky, isHoveredTarget(target));
      }
      for (const target of drag.attackTargets) {
        if (this.hasMergeTargetInDirection(drag, target)) {
          continue;
        }
        const center = cellCenter(target, layout);
        this.drawTargetOutline(ctx, center.x, center.y, layout, now, COLORS.coralDark, isHoveredTarget(target));
      }
    }
  }

  private dragDirection(drag: DragVisual, layout: Layout): Pos | null {
    const magnitude = Math.hypot(drag.offsetX, drag.offsetY);
    const threshold = Math.max(14, layout.slot * 0.22);
    if (magnitude < threshold) {
      return null;
    }
    return Math.abs(drag.offsetX) >= Math.abs(drag.offsetY)
      ? { c: drag.offsetX > 0 ? 1 : -1, r: 0 }
      : { c: 0, r: drag.offsetY > 0 ? 1 : -1 };
  }

  private isInDragDirection(from: Pos, direction: Pos, target: Pos): boolean {
    if (direction.c !== 0) {
      return target.r === from.r && Math.sign(target.c - from.c) === direction.c;
    }
    return target.c === from.c && Math.sign(target.r - from.r) === direction.r;
  }

  private hasMergeTargetInDirection(drag: DragVisual, target: Pos): boolean {
    const direction: Pos = {
      c: Math.sign(target.c - drag.from.c),
      r: Math.sign(target.r - drag.from.r),
    };
    return drag.mergeTargets.some((mergeTarget) =>
      this.isInDragDirection(drag.from, direction, mergeTarget),
    );
  }

  private hoveredDragTarget(drag: DragVisual, layout: Layout): Pos | null {
    const direction = this.dragDirection(drag, layout);
    if (!direction) {
      return null;
    }
    const mergeTarget = drag.mergeTargets.find((target) =>
      this.isInDragDirection(drag.from, direction, target),
    );
    if (mergeTarget) {
      return mergeTarget;
    }
    const moveTarget = drag.moveTargets.find((target) =>
      this.isInDragDirection(drag.from, direction, target),
    );
    if (moveTarget) {
      return moveTarget;
    }
    const adjacent: Pos = { c: drag.from.c + direction.c, r: drag.from.r + direction.r };
    if (drag.attackTargets.some((target) => isSamePos(target, adjacent))) {
      return adjacent;
    }
    return null;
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

  private drawDie(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    value: number,
    layout: Layout,
    scale: number,
    lifted: boolean,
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

    roundedRectPath(ctx, cx - half, cy - half, base, base, radius);
    ctx.fillStyle = value <= 6 ? COLORS.dice : value <= 12 ? COLORS.diceTier2 : COLORS.diceTier3;
    ctx.fill();
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(2, layout.slot * 0.05);
    ctx.stroke();

    if (value <= 6) {
      const pips = PIP_LAYOUTS[value];
      if (pips) {
        const spread = base * 0.255;
        const pipRadius = Math.max(1.8, base * 0.075);
        ctx.fillStyle = COLORS.ink;
        for (const [px, py] of pips) {
          ctx.beginPath();
          ctx.arc(cx + px * spread, cy + py * spread, pipRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }

    const digits = String(value).length;
    const fontSize = base * (digits >= 3 ? 0.34 : digits === 2 ? 0.4 : 0.46);
    ctx.fillStyle = COLORS.ink;
    ctx.font = `600 ${fontSize}px ${FONT}`;
    fillInkCentered(ctx, String(value), cx, cy);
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
      const prev = this.prev?.enemies.get(enemy.id);
      const isNew = this.prev !== null && prev === undefined;
      let center: { x: number; y: number };
      if (prev) {
        center = this.entityCenter(prev.pos, enemy.pos, layout, oldLayout, gridChanged, now, 200);
      } else {
        center = cellCenter(enemy.pos, layout);
      }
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
      } else if (this.prevValues.get(`enemy-${enemy.id}`) !== enemy.value) {
        scale = pulseScale(now, this.animStart, 240, 0.12, this.reducedMotion);
      }

      this.drawEnemyBody(ctx, center.x, center.y, enemy.kind, enemy.value, tokenLayout, scale);
      const intent = intentById.get(enemy.id);
      const urgent = enemy.countdown === 1 || intent?.actsNextAction === true;
      this.drawCountdownChip(ctx, center.x, center.y, enemy.countdown, tokenLayout, now, urgent);
    }
  }

  private drawEnemyBody(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    kind: EnemyKind,
    value: number,
    layout: Layout,
    scale: number,
  ): void {
    const look = ENEMY_LOOKS[kind];
    const tile = layout.slot - layout.gap;
    const sizeFactor = kind === 'brute' ? 0.84 : kind === 'runner' ? 0.72 : 0.78;
    const baseSize = tile * sizeFactor * scale;
    const bodyCx = cx;
    const bodyCy = cy - tile * 0.035;
    const stroke = Math.max(2, layout.slot * 0.048);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = stroke;
    ctx.fillStyle = look.fill;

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
    } else {
      ctx.beginPath();
      ctx.arc(bodyCx, bodyCy, baseSize * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const eyeR = Math.max(1.5, baseSize * 0.1);
    const pupilR = Math.max(0.9, baseSize * 0.045);
    ctx.fillStyle = COLORS.white;
    ctx.beginPath();
    ctx.arc(bodyCx - baseSize * 0.16, bodyCy - baseSize * 0.05, eyeR, 0, Math.PI * 2);
    ctx.arc(bodyCx + baseSize * 0.16, bodyCy - baseSize * 0.05, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(bodyCx - baseSize * 0.16, bodyCy - baseSize * 0.03, pupilR, 0, Math.PI * 2);
    ctx.arc(bodyCx + baseSize * 0.16, bodyCy - baseSize * 0.03, pupilR, 0, Math.PI * 2);
    ctx.fill();

    const eyeY = bodyCy - baseSize * 0.05;
    const leftEyeX = bodyCx - baseSize * 0.16;
    const rightEyeX = bodyCx + baseSize * 0.16;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = Math.max(1.8, baseSize * 0.072);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(leftEyeX - eyeR * 0.95, eyeY - eyeR * 1.6);
    ctx.lineTo(leftEyeX + eyeR * 0.9, eyeY - eyeR * 0.95);
    ctx.moveTo(rightEyeX + eyeR * 0.95, eyeY - eyeR * 1.6);
    ctx.lineTo(rightEyeX - eyeR * 0.9, eyeY - eyeR * 0.95);
    ctx.stroke();

    const valueText = String(value);
    const badgeH = baseSize * 0.34;
    const iconH = badgeH * 0.68;
    const iconW = badgeH * 0.58;
    const badgeFont = Math.max(9, badgeH * 0.68);
    ctx.font = `600 ${badgeFont}px ${FONT}`;
    const textWidth = ctx.measureText(valueText).width;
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
    const bladeHalf = iconH * 0.16;
    const guardY = iconH * 0.13;
    const gripEndY = iconH * 0.4;
    const guardHalf = iconH * 0.24;
    ctx.save();
    ctx.translate(iconCx, iconCy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = COLORS.ink;
    ctx.strokeStyle = COLORS.ink;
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

    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const badgeText = textInkOffset(ctx, valueText);
    const badgeTextCx = badgeX + padX + iconW + iconGap + textWidth / 2;
    ctx.fillText(valueText, badgeTextCx + badgeText.dx, badgeY + badgeH / 2 + badgeText.dy);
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
  ): void {
    const radius = Math.max(7.5, layout.slot * 0.135);
    const pulse = urgent && !this.reducedMotion ? 1 + 0.09 * Math.sin(now / 170) : 1;
    const chipRadius = radius * pulse;
    const x = cx + layout.slot * 0.3;
    const y = cy - layout.slot * 0.3;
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
      const scale = 1 - 0.3 * p;
      if (ghost.kind === 'die') {
        this.drawDie(ctx, x, y, ghost.value, ghostLayout, scale, false);
      } else {
        this.drawEnemyBody(ctx, x, y, ghost.enemyKind, ghost.value, ghostLayout, scale);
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
      const p = progressBetween(now, particle.start, particle.duration, false);
      const x = particle.x + particle.vx * elapsed;
      const y = particle.y + particle.vy * elapsed + 0.00018 * elapsed * elapsed;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - easeOutCubic(p));
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, particle.size * (1 - 0.35 * p)), 0, Math.PI * 2);
      ctx.fill();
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

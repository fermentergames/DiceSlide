import { getTacticDef, type CatalystId } from '../game/tactics';
import type { GameEvent } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { getTriggerSourceMeta, getTriggerSummary } from './triggerMeta';

export interface CatalystStripItem {
  id: CatalystId;
  name: string;
  description: string;
  rarity: string;
  rarityLabel: string;
  categoryLabel: string;
  glyph: string;
  iconKey: BuffIconKey | null;
}

export function getCatalystStripItems(
  catalysts: readonly CatalystId[],
): CatalystStripItem[] {
  return catalysts.map((id) => {
    const def = getTacticDef(id);
    const meta = getTriggerSourceMeta({ kind: 'catalyst', id });
    return {
      id,
      name: def.name,
      description: def.description,
      rarity: def.rarity,
      rarityLabel: meta.rarityLabel ?? meta.rarity ?? '',
      categoryLabel: meta.categoryLabel,
      glyph: meta.glyph,
      iconKey: meta.iconKey,
    };
  });
}

export interface CatalystPulse {
  catalystId: CatalystId;
  delayMs: number;
  summary: string;
}

export function getCatalystPulsePlan(
  events: readonly GameEvent[],
  timings: readonly { eventIndex: number; startMs: number }[],
  immediate = false,
): CatalystPulse[] {
  const timingByIndex = new Map(timings.map((timing) => [timing.eventIndex, timing.startMs]));
  const pulses: CatalystPulse[] = [];
  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (!event || event.type !== 'tacticTriggered' || event.source.kind !== 'catalyst') {
      continue;
    }
    pulses.push({
      catalystId: event.source.id,
      delayMs: immediate || event.quiet ? 0 : timingByIndex.get(eventIndex) ?? 0,
      summary: getTriggerSummary(event),
    });
  }
  return pulses;
}

function createGlyph(item: CatalystStripItem, className: string): HTMLElement {
  const glyph = document.createElement('span');
  glyph.className = className;
  glyph.setAttribute('aria-hidden', 'true');
  if (item.iconKey) {
    glyph.append(createBuffIcon(item.iconKey));
  } else {
    glyph.textContent = item.glyph;
  }
  return glyph;
}

export class CatalystStrip {
  private readonly root: HTMLElement;
  private readonly container: HTMLElement;
  private readonly detail: HTMLDivElement;
  private readonly status: HTMLElement | null;
  private readonly chips = new Map<CatalystId, HTMLButtonElement>();
  private items = new Map<CatalystId, CatalystStripItem>();
  private pinnedId: CatalystId | null = null;
  private statusTimer: number | null = null;

  constructor(root: HTMLElement, statusElement: HTMLElement | null = null) {
    this.root = root;
    this.container = root.closest<HTMLElement>('.hud-catalysts') ?? root;
    this.status = statusElement;

    this.detail = document.createElement('div');
    this.detail.className = 'catalyst-detail';
    this.detail.hidden = true;
    this.container.append(this.detail);

    document.addEventListener('pointerdown', (event) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (this.root.contains(target) || this.detail.contains(target)) {
        return;
      }
      this.closeDetail();
    });
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.closeDetail();
      }
    });
  }

  update(catalysts: readonly CatalystId[]): void {
    const items = getCatalystStripItems(catalysts);
    this.items = new Map(items.map((item) => [item.id, item]));

    if (items.length === 0) {
      this.chips.clear();
      this.pinnedId = null;
      this.detail.hidden = true;
      const empty = document.createElement('span');
      empty.className = 'catalyst-empty';
      empty.textContent = 'None yet — clear a wave to draft one';
      this.root.replaceChildren(empty);
      return;
    }

    const activeIds = new Set(items.map((item) => item.id));
    for (const [id, chip] of this.chips) {
      if (!activeIds.has(id)) {
        chip.remove();
        this.chips.delete(id);
      }
    }
    if (this.pinnedId && !activeIds.has(this.pinnedId)) {
      this.closeDetail();
    } else if (!this.detail.hidden) {
      const detailId = this.detail.dataset.catalyst as CatalystId | undefined;
      if (!detailId || !activeIds.has(detailId)) {
        this.closeDetail();
      }
    }
    this.root.querySelector('.catalyst-empty')?.remove();

    const ordered: HTMLButtonElement[] = [];
    for (const item of items) {
      let chip = this.chips.get(item.id);
      if (!chip) {
        chip = this.createChip(item);
        this.chips.set(item.id, chip);
      }
      ordered.push(chip);
    }
    for (const chip of ordered) {
      this.root.append(chip);
    }
    if (!this.detail.hidden) {
      this.renderDetail();
    }
  }

  private createChip(item: CatalystStripItem): HTMLButtonElement {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `catalyst-chip rarity-${item.rarity}`;
    chip.dataset.catalyst = item.id;
    chip.setAttribute(
      'aria-label',
      `${item.name} (${item.rarityLabel} catalyst): ${item.description}`,
    );
    chip.setAttribute('aria-expanded', 'false');
    chip.title = item.name;

    const glyph = createGlyph(item, 'catalyst-chip-glyph');
    chip.append(glyph);

    chip.addEventListener('pointerenter', () => {
      if (!this.pinnedId) {
        this.showDetail(item.id);
      }
    });
    chip.addEventListener('pointerleave', () => {
      if (!this.pinnedId) {
        this.detail.hidden = true;
      }
    });
    chip.addEventListener('focus', () => {
      if (!this.pinnedId) {
        this.showDetail(item.id);
      }
    });
    chip.addEventListener('blur', () => {
      if (!this.pinnedId) {
        this.detail.hidden = true;
      }
    });
    chip.addEventListener('click', () => {
      if (this.pinnedId === item.id) {
        this.closeDetail();
      } else {
        this.pinnedId = item.id;
        this.showDetail(item.id);
      }
    });
    return chip;
  }

  private showDetail(id: CatalystId): void {
    if (!this.items.has(id)) {
      return;
    }
    this.detail.dataset.catalyst = id;
    this.renderDetail();
    this.detail.hidden = false;
    for (const [chipId, chip] of this.chips) {
      chip.setAttribute('aria-expanded', String(chipId === this.pinnedId));
    }
  }

  private renderDetail(): void {
    const id = this.detail.dataset.catalyst as CatalystId | undefined;
    const item = id ? this.items.get(id) : undefined;
    if (!item) {
      this.detail.replaceChildren();
      return;
    }
    const head = document.createElement('div');
    head.className = 'catalyst-detail-head';
    head.append(
      createGlyph(item, 'catalyst-detail-glyph'),
      (() => {
        const name = document.createElement('span');
        name.className = 'catalyst-detail-name';
        name.textContent = item.name;
        return name;
      })(),
    );
    const meta = document.createElement('span');
    meta.className = 'catalyst-detail-meta';
    meta.textContent = `${item.rarityLabel} ${item.categoryLabel}`;
    const description = document.createElement('span');
    description.className = 'catalyst-detail-desc';
    description.textContent = item.description;
    this.detail.replaceChildren(head, meta, description);
  }

  private closeDetail(): void {
    this.pinnedId = null;
    this.detail.hidden = true;
    for (const chip of this.chips.values()) {
      chip.setAttribute('aria-expanded', 'false');
    }
  }

  pulse(
    events: readonly GameEvent[],
    timings: readonly { eventIndex: number; startMs: number }[],
    immediate = false,
  ): void {
    const timingByIndex = new Map(timings.map((timing) => [timing.eventIndex, timing.startMs]));
    for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
      const event = events[eventIndex];
      if (!event || event.type !== 'tacticTriggered') {
        continue;
      }
      const delay = immediate || event.quiet ? 0 : timingByIndex.get(eventIndex) ?? 0;
      const summary = getTriggerSummary(event);
      if (event.source.kind === 'catalyst') {
        const catalystId = event.source.id;
        window.setTimeout(() => {
          const chip = this.chips.get(catalystId);
          if (chip) {
            this.pulseChip(chip);
          }
        }, delay);
      }
      if (!event.quiet) {
        window.setTimeout(() => this.showStatus(summary), delay);
      }
    }
  }

  private pulseChip(chip: HTMLButtonElement): void {
    if (!chip.isConnected) {
      return;
    }
    chip.classList.remove('is-triggered');
    void chip.offsetWidth;
    chip.classList.add('is-triggered');
    window.setTimeout(() => chip.classList.remove('is-triggered'), 950);
  }

  private showStatus(summary: string): void {
    const status = this.status;
    if (!status) {
      return;
    }
    status.textContent = summary;
    status.classList.add('is-visible');
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
    }
    this.statusTimer = window.setTimeout(() => {
      status.classList.remove('is-visible');
      this.statusTimer = null;
    }, 1750);
  }
}

import { getTacticDef, type CatalystId, type TempCatalystId } from '../game/tactics';
import type { GameEvent } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { buildTacticDescription } from './richText';
import { getTriggerSourceMeta, getTriggerSummary } from './triggerMeta';

export type ActiveCatalystId = CatalystId | TempCatalystId;

export interface CatalystStripItem {
  id: ActiveCatalystId;
  name: string;
  description: string;
  rarity: string;
  rarityLabel: string;
  categoryLabel: string;
  glyph: string;
  iconKey: BuffIconKey | null;
  temporary: boolean;
}

export function getCatalystStripItems(
  catalysts: readonly ActiveCatalystId[],
): CatalystStripItem[] {
  return catalysts.map((id) => {
    const def = getTacticDef(id);
    const temporary = def.category === 'tempCatalyst';
    const meta = getTriggerSourceMeta(
      temporary
        ? { kind: 'tempCatalyst', id: id as TempCatalystId }
        : { kind: 'catalyst', id: id as CatalystId },
    );
    return {
      id,
      name: def.name,
      description: def.description,
      rarity: def.rarity,
      rarityLabel: meta.rarityLabel ?? meta.rarity ?? '',
      categoryLabel: meta.categoryLabel,
      glyph: meta.glyph,
      iconKey: meta.iconKey,
      temporary,
    };
  });
}

export interface CatalystPulse {
  catalystId: ActiveCatalystId;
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
    if (
      !event ||
      event.type !== 'tacticTriggered' ||
      (event.source.kind !== 'catalyst' && event.source.kind !== 'tempCatalyst')
    ) {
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
  private readonly chips = new Map<ActiveCatalystId, HTMLButtonElement>();
  private items = new Map<ActiveCatalystId, CatalystStripItem>();
  private pinnedId: ActiveCatalystId | null = null;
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

  update(catalysts: readonly ActiveCatalystId[]): void {
    const items = getCatalystStripItems(catalysts);
    this.items = new Map(items.map((item) => [item.id, item]));

    if (items.length === 0) {
      this.chips.clear();
      this.pinnedId = null;
      this.detail.hidden = true;
      this.root.replaceChildren();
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
      const detailId = this.detail.dataset.catalyst as ActiveCatalystId | undefined;
      if (!detailId || !activeIds.has(detailId)) {
        this.closeDetail();
      }
    }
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
    chip.className = `catalyst-chip rarity-${item.rarity}${item.temporary ? ' is-temporary' : ''}`;
    chip.dataset.catalyst = item.id;
    const kindLabel = item.categoryLabel.toLowerCase();
    chip.setAttribute(
      'aria-label',
      `${item.name} (${item.rarityLabel} ${kindLabel}${item.temporary ? ' — expires at wave end' : ''}): ${item.description}`,
    );
    chip.setAttribute('aria-expanded', 'false');
    chip.title = item.temporary ? `${item.name} — expires at wave end` : item.name;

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

  private showDetail(id: ActiveCatalystId): void {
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
    const id = this.detail.dataset.catalyst as ActiveCatalystId | undefined;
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
    meta.textContent = `${item.rarityLabel} ${item.categoryLabel}${
      item.temporary ? ' · expires at wave end' : ''
    }`;
    const description = document.createElement('span');
    description.className = 'catalyst-detail-desc';
    description.append(buildTacticDescription(item.description));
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
      const suppressCallout = event.quiet || event.presentation === 'action';
      const delay = immediate || suppressCallout ? 0 : timingByIndex.get(eventIndex) ?? 0;
      const summary = getTriggerSummary(event);
      if (event.source.kind === 'catalyst' || event.source.kind === 'tempCatalyst') {
        const catalystId = event.source.id;
        window.setTimeout(() => {
          const chip = this.chips.get(catalystId);
          if (chip) {
            this.pulseChip(chip);
          }
        }, delay);
      }
      if (!suppressCallout) {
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

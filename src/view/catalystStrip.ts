import {
  getTacticDef,
  type CatalystId,
  type OneTimeTacticId,
  type TempCatalystId,
  type TacticCategory,
  type TacticId,
} from '../game/tactics';
import type { GameEvent } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { buildTacticDescription } from './richText';
import { getTriggerSourceMeta, getTriggerSummary } from './triggerMeta';

export type ActiveCatalystId = CatalystId | TempCatalystId;

interface BaseStripItem {
  key: string;
  id: TacticId;
  category: TacticCategory;
  name: string;
  description: string;
  rarity: string;
  rarityLabel: string;
  categoryLabel: string;
  glyph: string;
  iconKey: BuffIconKey | null;
  temporary: boolean;
}

export interface CatalystStripItem extends BaseStripItem {
  kind: 'catalyst';
  id: ActiveCatalystId;
  category: 'catalyst' | 'tempCatalyst';
  temporary: boolean;
}

export interface PickHistoryStripItem extends BaseStripItem {
  kind: 'pick';
  id: OneTimeTacticId;
  category: 'command' | 'field';
  temporary: false;
}

type StripItem = CatalystStripItem | PickHistoryStripItem;

function createBaseItem(id: TacticId): BaseStripItem {
  const def = getTacticDef(id);
  const meta = getTriggerSourceMeta({ kind: 'tactic', id });
  return {
    key: '',
    id,
    category: def.category,
    name: def.name,
    description: def.description,
    rarity: def.rarity,
    rarityLabel: meta.rarityLabel ?? meta.rarity ?? '',
    categoryLabel: meta.categoryLabel,
    glyph: meta.glyph,
    iconKey: meta.iconKey,
    temporary: def.category === 'tempCatalyst',
  };
}

export function getCatalystStripItems(
  catalysts: readonly ActiveCatalystId[],
): CatalystStripItem[] {
  return catalysts.map((id) => {
    const base = createBaseItem(id);
    return {
      ...base,
      key: `catalyst:${id}`,
      kind: 'catalyst',
      id,
      category: base.category === 'tempCatalyst' ? 'tempCatalyst' : 'catalyst',
      temporary: base.category === 'tempCatalyst',
    };
  });
}

export function getPickHistoryStripItems(
  picks: readonly OneTimeTacticId[],
): PickHistoryStripItem[] {
  return picks.map((id, index) => {
    const base = createBaseItem(id);
    return {
      ...base,
      key: `pick:${index}:${id}`,
      kind: 'pick',
      id,
      category: base.category === 'field' ? 'field' : 'command',
      temporary: false,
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

function createGlyph(item: StripItem, className: string): HTMLElement {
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
  private readonly chips = new Map<string, HTMLButtonElement>();
  private items = new Map<string, StripItem>();
  private pinnedKey: string | null = null;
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

  update(
    catalysts: readonly ActiveCatalystId[],
    pickHistory: readonly OneTimeTacticId[] = [],
  ): void {
    const items: StripItem[] = [
      ...getCatalystStripItems(catalysts),
      ...getPickHistoryStripItems(pickHistory),
    ];
    this.items = new Map(items.map((item) => [item.key, item]));

    if (items.length === 0) {
      this.chips.clear();
      this.pinnedKey = null;
      this.detail.hidden = true;
      this.root.replaceChildren();
      return;
    }

    const itemKeys = new Set(items.map((item) => item.key));
    for (const [key, chip] of this.chips) {
      if (!itemKeys.has(key)) {
        chip.remove();
        this.chips.delete(key);
      }
    }
    if (this.pinnedKey && !itemKeys.has(this.pinnedKey)) {
      this.closeDetail();
    } else if (!this.detail.hidden) {
      const detailKey = this.detail.dataset.entry;
      if (!detailKey || !itemKeys.has(detailKey)) {
        this.closeDetail();
      }
    }
    const ordered: HTMLButtonElement[] = [];
    for (const item of items) {
      let chip = this.chips.get(item.key);
      if (!chip) {
        chip = this.createChip(item);
        this.chips.set(item.key, chip);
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

  private createChip(item: StripItem): HTMLButtonElement {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.dataset.entry = item.key;
    if (item.kind === 'catalyst') {
      chip.className = `catalyst-chip rarity-${item.rarity}${item.temporary ? ' is-temporary' : ''}`;
      chip.dataset.catalyst = item.id;
      const kindLabel = item.categoryLabel.toLowerCase();
      chip.setAttribute(
        'aria-label',
        `${item.name} (${item.rarityLabel} ${kindLabel}${item.temporary ? ' — expires at wave end' : ''}): ${item.description}`,
      );
      chip.title = item.temporary ? `${item.name} — expires at wave end` : item.name;
    } else {
      chip.className = `pick-chip pick-${item.category}`;
      chip.dataset.pick = item.id;
      chip.setAttribute(
        'aria-label',
        `${item.name} (${item.rarityLabel} ${item.categoryLabel} pick): ${item.description}`,
      );
      chip.title = `${item.name} — ${item.categoryLabel} pick`;
    }
    chip.setAttribute('aria-expanded', 'false');

    const glyph = createGlyph(
      item,
      item.kind === 'pick' ? 'pick-chip-glyph' : 'catalyst-chip-glyph',
    );
    chip.append(glyph);

    chip.addEventListener('pointerenter', () => {
      if (!this.pinnedKey) {
        this.showDetail(item.key);
      }
    });
    chip.addEventListener('pointerleave', () => {
      if (!this.pinnedKey) {
        this.detail.hidden = true;
      }
    });
    chip.addEventListener('focus', () => {
      if (!this.pinnedKey) {
        this.showDetail(item.key);
      }
    });
    chip.addEventListener('blur', () => {
      if (!this.pinnedKey) {
        this.detail.hidden = true;
      }
    });
    chip.addEventListener('click', () => {
      if (this.pinnedKey === item.key) {
        this.closeDetail();
      } else {
        this.pinnedKey = item.key;
        this.showDetail(item.key);
      }
    });
    return chip;
  }

  private showDetail(key: string): void {
    if (!this.items.has(key)) {
      return;
    }
    this.detail.dataset.entry = key;
    this.renderDetail();
    this.detail.hidden = false;
    for (const [chipKey, chip] of this.chips) {
      chip.setAttribute('aria-expanded', String(chipKey === this.pinnedKey));
    }
  }

  private renderDetail(): void {
    const key = this.detail.dataset.entry;
    const item = key ? this.items.get(key) : undefined;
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
    const note =
      item.kind === 'pick'
        ? ' · one-time'
        : item.temporary
          ? ' · expires at wave end'
          : '';
    meta.textContent = `${item.rarityLabel} ${item.categoryLabel}${note}`;
    const description = document.createElement('span');
    description.className = 'catalyst-detail-desc';
    description.append(buildTacticDescription(item.description));
    this.detail.replaceChildren(head, meta, description);
  }

  private closeDetail(): void {
    this.pinnedKey = null;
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
          const chip = this.chips.get(`catalyst:${catalystId}`);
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

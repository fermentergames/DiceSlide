import {
  getTacticDef,
  TACTIC_TUNING,
  type CatalystId,
  type OneTimeTacticId,
  type TempCatalystId,
  type TacticCategory,
  type TacticId,
} from '../game/tactics';
import type { GameEvent, GameState } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { buildTacticDescription } from './richText';
import { getTriggerSourceMeta, getTriggerSummary } from './triggerMeta';
import { TRIGGER_STATUS_MS } from './triggerPresentation';

export type ActiveCatalystId = CatalystId | TempCatalystId;

export interface StripBadge {
  kind: 'progress' | 'check';
  label: string;
  value?: number;
  max?: number;
}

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
  badge?: StripBadge;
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

function createCatalystStripItem(
  id: ActiveCatalystId,
  badge?: StripBadge,
): CatalystStripItem {
  const base = createBaseItem(id);
  return {
    ...base,
    key: `catalyst:${id}`,
    kind: 'catalyst',
    id,
    category: base.category === 'tempCatalyst' ? 'tempCatalyst' : 'catalyst',
    temporary: base.category === 'tempCatalyst',
    ...(badge ? { badge } : {}),
  };
}

function createPickStripItem(id: OneTimeTacticId, index: number): PickHistoryStripItem {
  const base = createBaseItem(id);
  return {
    ...base,
    key: `pick:${index}:${id}`,
    kind: 'pick',
    id,
    category: base.category === 'field' ? 'field' : 'command',
    temporary: false,
  };
}

export function getCatalystStripItems(
  catalysts: readonly ActiveCatalystId[],
  badgeFor?: (id: ActiveCatalystId) => StripBadge | undefined,
): CatalystStripItem[] {
  return catalysts.map((id) => createCatalystStripItem(id, badgeFor?.(id)));
}

export function getPickHistoryStripItems(
  picks: readonly OneTimeTacticId[],
): PickHistoryStripItem[] {
  return picks.map((id, index) => createPickStripItem(id, index));
}

function progressBadge(count: number, interval: number): StripBadge {
  const value = ((count % interval) + interval) % interval;
  return { kind: 'progress', label: `${value}/${interval}`, value, max: interval };
}

function makeBadgeLookup(
  counters: GameState['catalystCounters'],
  waveFlags: GameState['catalystWaveFlags'],
): (id: ActiveCatalystId) => StripBadge | undefined {
  return (id) => {
    switch (id) {
      case 'leapfrogRhythm':
        return progressBadge(counters.leapfrogs, TACTIC_TUNING.leapfrogRhythmInterval);
      case 'tempering':
        return progressBadge(counters.merges, TACTIC_TUNING.temperingInterval);
      case 'renewal':
        return progressBadge(counters.heals, TACTIC_TUNING.renewalInterval);
      case 'airMail':
        return waveFlags.airMailUsed ? { kind: 'check', label: '✓' } : undefined;
      case 'coreBoost':
        return waveFlags.coreBoostUsed ? { kind: 'check', label: '✓' } : undefined;
      case 'cornerBastion':
        return waveFlags.cornerBastionUsed ? { kind: 'check', label: '✓' } : undefined;
      default:
        return undefined;
    }
  };
}

export interface StripItemsInput {
  catalysts: readonly ActiveCatalystId[];
  pickHistory: readonly OneTimeTacticId[];
  tacticHistory?: readonly TacticId[];
  catalystCounters?: GameState['catalystCounters'];
  catalystWaveFlags?: GameState['catalystWaveFlags'];
}

/** Chronological catalyst/command/field order; falls back to catalysts-then-picks for old saves. */
export function getStripItems(input: StripItemsInput): StripItem[] {
  const badgeFor =
    input.catalystCounters && input.catalystWaveFlags
      ? makeBadgeLookup(input.catalystCounters, input.catalystWaveFlags)
      : undefined;
  const history = input.tacticHistory;
  if (!history || history.length === 0) {
    return [
      ...getCatalystStripItems(input.catalysts, badgeFor),
      ...getPickHistoryStripItems(input.pickHistory),
    ];
  }
  const items: StripItem[] = [];
  const seenCatalysts = new Set<ActiveCatalystId>();
  let pickIndex = 0;
  for (const id of history) {
    const def = getTacticDef(id);
    if (def.category === 'catalyst' || def.category === 'tempCatalyst') {
      const activeId = id as ActiveCatalystId;
      if (!input.catalysts.includes(activeId) || seenCatalysts.has(activeId)) {
        continue;
      }
      seenCatalysts.add(activeId);
      items.push(
        createCatalystStripItem(
          activeId,
          def.category === 'catalyst' ? badgeFor?.(activeId) : undefined,
        ),
      );
    } else {
      items.push(createPickStripItem(id as OneTimeTacticId, pickIndex));
      pickIndex += 1;
    }
  }
  for (const id of input.catalysts) {
    if (!seenCatalysts.has(id)) {
      seenCatalysts.add(id);
      items.push(createCatalystStripItem(id, badgeFor?.(id)));
    }
  }
  return items;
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
  private readonly onPreviewChange: ((id: ActiveCatalystId | null) => void) | undefined;

  constructor(
    root: HTMLElement,
    statusElement: HTMLElement | null = null,
    onPreviewChange?: (id: ActiveCatalystId | null) => void,
  ) {
    this.root = root;
    this.container = root.closest<HTMLElement>('.hud-catalysts') ?? root;
    this.status = statusElement;
    this.onPreviewChange = onPreviewChange;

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
    options: {
      tacticHistory?: readonly TacticId[];
      catalystCounters?: GameState['catalystCounters'];
      catalystWaveFlags?: GameState['catalystWaveFlags'];
    } = {},
  ): void {
    const items: StripItem[] = getStripItems({
      catalysts,
      pickHistory,
      ...options,
    });
    this.items = new Map(items.map((item) => [item.key, item]));

    if (items.length === 0) {
      this.chips.clear();
      this.pinnedKey = null;
      this.detail.hidden = true;
      this.notifyPreview(null);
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
    if (item.badge) {
      const badge = document.createElement('span');
      badge.className = `catalyst-chip-badge catalyst-chip-badge-${item.badge.kind}`;
      badge.textContent = item.badge.label;
      badge.setAttribute('aria-hidden', 'true');
      chip.append(badge);
    }
    if (item.badge) {
      chip.setAttribute(
        'aria-label',
        `${chip.getAttribute('aria-label') ?? item.name} — ${item.badge.label}`,
      );
    }

    chip.addEventListener('pointerenter', () => {
      if (!this.pinnedKey) {
        this.showDetail(item.key);
      }
    });
    chip.addEventListener('pointerleave', () => {
      if (!this.pinnedKey) {
        this.detail.hidden = true;
        this.notifyPreview(null);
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
        this.notifyPreview(null);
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
    const item = this.items.get(key);
    if (!item) {
      return;
    }
    this.detail.dataset.entry = key;
    this.renderDetail();
    this.detail.hidden = false;
    this.notifyPreview(item.kind === 'catalyst' ? key : null);
    for (const [chipKey, chip] of this.chips) {
      chip.setAttribute('aria-expanded', String(chipKey === this.pinnedKey));
    }
  }

  private notifyPreview(key: string | null): void {
    const item = key ? this.items.get(key) : undefined;
    this.onPreviewChange?.(item?.kind === 'catalyst' ? item.id : null);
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
    this.notifyPreview(null);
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
    window.setTimeout(() => chip.classList.remove('is-triggered'), 1250);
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
    }, TRIGGER_STATUS_MS);
  }
}

import { getNextTurnPower } from '../game/tactics';
import type { PlayerDie } from '../game/types';

export type BuffIconKey =
  | 'powerNext'
  | 'powerNextTurn'
  | 'backstab'
  | 'block'
  | 'ward'
  | 'stagger'
  | 'leech'
  | 'jump'
  | 'stride'
  | 'diagonal'
  | 'pierce';

export interface DieBuffBadge {
  key: BuffIconKey;
  label: string;
}

/** Stroke-only 24x24 SVG path sets for the die buff overlay. */
export const BUFF_ICON_PATHS: Record<BuffIconKey, readonly string[]> = {
  powerNext: ['M14.5 3.5h6v6L9 21l-6-6 11.5-11.5Z', 'M5 19 19 5'],
  powerNextTurn: [
    'M13 4h5v5L8 19l-5-5L13 4Z',
    'M4 19l4-4',
    'M18.5 14.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z',
    'M18.5 15.9v2l1.3.8',
  ],
  backstab: ['M18.5 3.5 20.5 5.5 11 15l-2-2 9.5-9.5Z', 'M7 14l3 3', 'M4 20l4-4'],
  block: ['M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z'],
  ward: [
    'M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z',
    'M8.5 12l2.4 2.4 4.6-5',
  ],
  stagger: ['M7 4h10M7 20h10', 'M8 4c0 4 8 4 8 8s-8 4-8 8', 'M16 4c0 4-8 4-8 8s8 4 8 8'],
  leech: [
    'M12 3c3.2 4.2 5.5 7.1 5.5 10.3A5.5 5.5 0 0 1 6.5 13.3C6.5 10.1 8.8 7.2 12 3Z',
    'M12 10v5M9.5 12.5h5',
  ],
  jump: ['M5 19C5 11 9.5 6 17 6', 'M13.5 2.5 18 6l-4.2 4'],
  stride: ['M4 7l5 5-5 5', 'M11 7l5 5-5 5'],
  diagonal: ['M5 19 19 5', 'M11 5h8v8'],
  pierce: ['M4 12h13', 'M13 7l5 5-5 5', 'M5 8l3 4-3 4', 'M9 8l3 4-3 4'],
};

const SVG_NS = 'http://www.w3.org/2000/svg';

export function getDieBuffBadges(die: PlayerDie): DieBuffBadge[] {
  const badges: DieBuffBadge[] = [];
  const buffs = die.buffs;
  if (buffs.powerNext > 0) {
    badges.push({ key: 'powerNext', label: `+${buffs.powerNext}` });
  }
  const nextTurn = getNextTurnPower(die);
  if (nextTurn > 0) {
    badges.push({ key: 'powerNextTurn', label: `+${nextTurn}` });
  }
  if (buffs.backstabNext > 0) {
    badges.push({ key: 'backstab', label: `+${buffs.backstabNext}` });
  }
  if (buffs.blockNext > 0) {
    badges.push({ key: 'block', label: String(buffs.blockNext) });
  }
  if (buffs.wardNext > 0) {
    badges.push({ key: 'ward', label: `×${buffs.wardNext}` });
  }
  if (buffs.staggerNext > 0) {
    badges.push({ key: 'stagger', label: `+${buffs.staggerNext}` });
  }
  if (buffs.leechNext > 0) {
    badges.push({ key: 'leech', label: `+${buffs.leechNext}` });
  }
  if (buffs.jumpCharges > 0) {
    badges.push({ key: 'jump', label: `×${buffs.jumpCharges}` });
  }
  if (buffs.strideCharges > 0) {
    badges.push({ key: 'stride', label: `×${buffs.strideCharges}` });
  }
  if (buffs.diagonalCharges > 0) {
    badges.push({ key: 'diagonal', label: `×${buffs.diagonalCharges}` });
  }
  if (buffs.pierceCharges > 0) {
    badges.push({ key: 'pierce', label: `×${buffs.pierceCharges}` });
  }
  return badges;
}

function createIcon(key: BuffIconKey): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const pathData of BUFF_ICON_PATHS[key]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
  }
  return svg;
}

interface BadgeNode {
  root: HTMLDivElement;
  signature: string;
}

/** DOM overlay that renders inline SVG buff badges and stack counts over board dice. */
export class DieBuffOverlay {
  private readonly root: HTMLDivElement;
  private readonly nodes = new Map<number, BadgeNode>();
  private readonly seen = new Set<number>();

  constructor(container: HTMLElement) {
    const root = document.createElement('div');
    root.className = 'die-buff-overlay';
    root.setAttribute('aria-hidden', 'true');
    container.append(root);
    this.root = root;
  }

  clear(): void {
    this.nodes.clear();
    this.seen.clear();
    this.root.replaceChildren();
  }

  beginFrame(): void {
    this.seen.clear();
  }

  place(die: PlayerDie, centerX: number, centerY: number, dieSize: number): void {
    const badges = getDieBuffBadges(die);
    let node = this.nodes.get(die.id);
    if (badges.length === 0) {
      if (node) {
        node.root.hidden = true;
      }
      return;
    }
    if (!node) {
      const root = document.createElement('div');
      root.className = 'die-buff-cluster';
      root.dataset.dieId = String(die.id);
      node = { root, signature: '' };
      this.nodes.set(die.id, node);
      this.root.append(root);
    }
    this.seen.add(die.id);
    node.root.hidden = false;
    node.root.style.setProperty('--x', `${centerX.toFixed(2)}px`);
    node.root.style.setProperty('--y', `${centerY.toFixed(2)}px`);
    node.root.style.setProperty('--die-size', `${Math.max(18, dieSize).toFixed(2)}px`);
    const signature = badges.map((badge) => `${badge.key}:${badge.label}`).join('|');
    if (node.signature !== signature) {
      node.signature = signature;
      node.root.replaceChildren();
      for (const badge of badges) {
        const chip = document.createElement('span');
        chip.className = 'die-buff-badge';
        chip.dataset.key = badge.key;
        chip.append(createIcon(badge.key));
        const value = document.createElement('span');
        value.className = 'die-buff-value';
        value.textContent = badge.label;
        chip.append(value);
        node.root.append(chip);
      }
    }
  }

  endFrame(): void {
    for (const [dieId, node] of this.nodes) {
      if (!this.seen.has(dieId)) {
        node.root.hidden = true;
      }
    }
  }
}

import type { PlayerDie } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';

export interface DieBuffBadge {
  key: BuffIconKey;
  label: string;
}

/** Non-stat buffs shown under the die; power and defense live on the die face and tooltip. */
export function getDieBuffBadges(die: PlayerDie): DieBuffBadge[] {
  const badges: DieBuffBadge[] = [];
  const buffs = die.buffs;
  if (buffs.parryCharges > 0) {
    badges.push({ key: 'parry', label: `×${buffs.parryCharges}` });
  }
  if (buffs.stunNext > 0) {
    badges.push({ key: 'stun', label: String(buffs.stunNext) });
  }
  if (buffs.leechNext > 0) {
    badges.push({ key: 'leech', label: `+${buffs.leechNext}` });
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
  if (buffs.tridentCharges > 0) {
    badges.push({ key: 'pierce', label: `T×${buffs.tridentCharges}` });
  }
  if (buffs.spinSlashCharges > 0) {
    badges.push({ key: 'rampage', label: `S×${buffs.spinSlashCharges}` });
  }
  if (buffs.wildMergeCharges > 0) {
    badges.push({ key: 'wildMerge', label: `×${buffs.wildMergeCharges}` });
  }
  return badges;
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

  place(
    die: PlayerDie,
    centerX: number,
    centerY: number,
    dieSize: number,
  ): void {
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
    node.root.style.setProperty('--x', `${(centerX - dieSize * 0.3).toFixed(2)}px`);
    // Tag the top-left corner so bottom-edge stat pills and the die above stay clear.
    node.root.style.setProperty('--y', `${(centerY - dieSize * 0.42).toFixed(2)}px`);
    node.root.style.setProperty('--die-size', `${Math.max(18, dieSize).toFixed(2)}px`);
    const signature = badges.map((badge) => `${badge.key}:${badge.label}`).join('|');
    if (node.signature !== signature) {
      node.signature = signature;
      node.root.replaceChildren();
      for (const badge of badges) {
        const chip = document.createElement('span');
        chip.className = 'die-buff-badge';
        chip.dataset.key = badge.key;
        chip.append(createBuffIcon(badge.key));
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

import {
  getFormationArmorCharge,
  getFormationPowerCharge,
  getNextTurnPower,
  getTimedResist,
} from '../game/tactics';
import type { PlayerDie } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';

export interface DieBuffBadge {
  key: BuffIconKey;
  label: string;
}

export function getDieBuffBadges(die: PlayerDie, persistentPower = 0): DieBuffBadge[] {
  const badges: DieBuffBadge[] = [];
  const buffs = die.buffs;
  if (persistentPower > 0) {
    badges.push({ key: 'powerPersistent', label: `+${persistentPower}` });
  }
  const nextTurn = getNextTurnPower(die);
  const formationPower = getFormationPowerCharge(die);
  if (buffs.powerNext + formationPower > 0) {
    badges.push({ key: 'powerNext', label: `+${buffs.powerNext + formationPower}` });
  }
  if (nextTurn > 0) {
    badges.push({ key: 'powerNextTurn', label: `+${nextTurn}` });
  }
  if (buffs.rampageStreak > 0) {
    badges.push({ key: 'rampage', label: `+${buffs.rampageStreak}` });
  }
  if (buffs.backstabNext > 0) {
    badges.push({ key: 'backstab', label: `+${buffs.backstabNext}` });
  }
  const blockTotal = buffs.blockNext + buffs.shoulderGuardBlock;
  if (blockTotal > 0) {
    badges.push({ key: 'block', label: String(blockTotal) });
  }
  const armor = buffs.armor + getFormationArmorCharge(die);
  if (armor > 0) {
    badges.push({ key: 'armor', label: String(armor) });
  }
  if (buffs.deflectCharges > 0) {
    badges.push({ key: 'deflect', label: `×${buffs.deflectCharges}` });
  }
  const timedResist = getTimedResist(die);
  if (timedResist > 0) {
    badges.push({ key: 'resist', label: String(timedResist) });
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
    persistentPower = 0,
  ): void {
    const badges = getDieBuffBadges(die, persistentPower);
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
    node.root.style.setProperty('--y', `${(centerY + dieSize * 0.46).toFixed(2)}px`);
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

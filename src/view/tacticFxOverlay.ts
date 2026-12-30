import type { TacticTriggeredEvent } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { getTriggerSourceMeta } from './triggerMeta';

export interface TargetIconBadge {
  x: number;
  y: number;
  size: number;
  color: string;
  iconKey: BuffIconKey;
}

/** DOM overlay for crisp catalyst/ability icon callouts above the board canvas. */
export class TacticFxOverlay {
  private readonly root: HTMLDivElement;

  constructor(container: HTMLElement) {
    const root = document.createElement('div');
    root.className = 'tactic-fx-overlay';
    root.setAttribute('aria-hidden', 'true');
    container.append(root);
    this.root = root;
  }

  clear(): void {
    this.root.replaceChildren();
  }

  setPreviewBadges(badges: readonly TargetIconBadge[]): void {
    for (const badge of this.root.querySelectorAll('.tactic-preview-icon')) {
      badge.remove();
    }
    for (const badge of badges) {
      const node = document.createElement('span');
      node.className = 'tactic-effect-icon tactic-preview-icon';
      this.positionBadge(node, badge);
      node.append(createBuffIcon(badge.iconKey));
      this.root.append(node);
    }
  }

  showTargetIcons(badges: readonly TargetIconBadge[], durationMs: number): void {
    for (const badge of badges) {
      const node = document.createElement('span');
      node.className = 'tactic-effect-icon tactic-target-icon';
      this.positionBadge(node, badge);
      node.style.setProperty('--fx-duration', `${Math.max(1, durationMs)}ms`);
      node.append(createBuffIcon(badge.iconKey));
      node.addEventListener('animationend', () => node.remove(), { once: true });
      this.root.append(node);
      window.setTimeout(() => node.remove(), durationMs + 400);
    }
  }

  private positionBadge(node: HTMLElement, badge: TargetIconBadge): void {
    node.style.setProperty('--x', `${badge.x.toFixed(2)}px`);
    node.style.setProperty('--y', `${badge.y.toFixed(2)}px`);
    node.style.setProperty('--size', `${Math.max(16, badge.size).toFixed(2)}px`);
    node.style.setProperty('--color', badge.color);
  }

  show(
    event: TacticTriggeredEvent,
    x: number,
    y: number,
    slot: number,
    color: string,
    durationMs = 1700,
  ): void {
    const meta = getTriggerSourceMeta(event.source);
    const bubble = document.createElement('div');
    bubble.className = 'tactic-fx-bubble';
    bubble.style.setProperty('--x', `${x.toFixed(2)}px`);
    bubble.style.setProperty('--y', `${y.toFixed(2)}px`);
    bubble.style.setProperty('--size', `${Math.max(34, Math.min(64, slot * 0.86)).toFixed(2)}px`);
    bubble.style.setProperty('--color', color);
    bubble.style.setProperty('--fx-duration', `${Math.max(1, durationMs)}ms`);

    const icon = document.createElement('span');
    icon.className = 'tactic-fx-icon';
    if (meta.iconKey) {
      icon.append(createBuffIcon(meta.iconKey));
    } else {
      icon.textContent = meta.glyph;
    }

    const name = document.createElement('span');
    name.className = 'tactic-fx-name';
    name.textContent = meta.name;

    bubble.append(icon, name);
    bubble.addEventListener('animationend', () => bubble.remove(), { once: true });
    this.root.append(bubble);
    window.setTimeout(() => bubble.remove(), durationMs + 400);
  }
}

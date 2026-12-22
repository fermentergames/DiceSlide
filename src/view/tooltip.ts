import { ENEMY_STATS } from '../game/balance';
import { isClassicMode, usesAutomaticAbilities } from '../game/modes';
import {
  getDieAbilities,
  getDieBasePower,
  getDiePersistentPowerBonus,
  getTempCatalystDamageReduction,
  getTempCatalystLeechHeal,
  TACTIC_TUNING,
} from '../game/tactics';
import { CLASSIC_UNLOCKS, TIER_UNLOCKS } from '../game/upgrades';
import type { CoreState, Enemy, EnemyKind, GameState, PlayerDie } from '../game/types';

export interface TooltipStat {
  icon: string;
  text: string;
  label: string;
}

export interface TooltipNote {
  icon: string;
  text: string;
}

export interface TooltipContent {
  titleIcon: string;
  title: string;
  badge: string | null;
  stats: TooltipStat[];
  note: TooltipNote | null;
  chipsTitle: string | null;
  chips: string[];
}

interface EnemyTooltipInfo {
  icon: string;
  gimmickIcon: string;
  gimmick: string;
}

const ENEMY_TOOLTIP_INFO: Record<EnemyKind, EnemyTooltipInfo> = {
  grunt: { icon: '👾', gimmickIcon: '🏹', gimmick: 'Hunts weaker dice' },
  runner: { icon: '🏃', gimmickIcon: '🏁', gimmick: 'Rushes the Core' },
  brute: { icon: '💪', gimmickIcon: '🏹', gimmick: 'Hunts; heavy hitter' },
  dasher: { icon: '💨', gimmickIcon: '⏩', gimmick: 'Moves 2 cells straight' },
  striker: { icon: '🗡️', gimmickIcon: '↗', gimmick: 'Moves & attacks diagonally' },
  gunner: { icon: '🎯', gimmickIcon: '➡️', gimmick: 'Line shot' },
  launcher: { icon: '💣', gimmickIcon: '🚀', gimmick: 'Block the projectile' },
  torch: { icon: '🔥', gimmickIcon: '🔥', gimmick: 'Leaves fire' },
  toxic: { icon: '☠️', gimmickIcon: '☠️', gimmick: 'Poison cloud on death' },
  bombDropper: { icon: '🧨', gimmickIcon: '💥', gimmick: 'Drops a timed bomb on death' },
  flameThrower: { icon: '🔥', gimmickIcon: '🔥', gimmick: 'Lights its whole lane on fire' },
  trident: { icon: '🔱', gimmickIcon: '🔱', gimmick: 'Hits 3 cells ahead' },
  cross: { icon: '✚', gimmickIcon: '✚', gimmick: 'Hits all 4 adjacent cells' },
  mother: { icon: '🐣', gimmickIcon: '🥚', gimmick: 'Spawns Runners on death' },
  teleporter: { icon: '🌀', gimmickIcon: '📡', gimmick: 'Teleports above when hit' },
  rhino: { icon: '🦏', gimmickIcon: '🧱', gimmick: 'Charges nearest die/Core; stuns on impact' },
};

export function getEnemyIcon(kind: EnemyKind): string {
  return ENEMY_TOOLTIP_INFO[kind].icon;
}

export function buildEnemyTooltip(enemy: Enemy): TooltipContent {
  const info = ENEMY_TOOLTIP_INFO[enemy.kind];
  return {
    titleIcon: info.icon,
    title: ENEMY_STATS[enemy.kind].name,
    badge: enemy.elite ? '👑 Boss' : null,
    stats: [
      { icon: '⚔', text: String(enemy.attack), label: `Attack ${enemy.attack}` },
      {
        icon: '♥',
        text: `${enemy.hp}/${enemy.maxHp}`,
        label: `HP ${enemy.hp} of ${enemy.maxHp}`,
      },
      { icon: '⏱', text: String(enemy.speed), label: `Acts every ${enemy.speed} turns` },
    ],
    note: { icon: info.gimmickIcon, text: info.gimmick },
    chipsTitle: null,
    chips: [],
  };
}

export function buildDieTooltip(state: GameState, die: PlayerDie): TooltipContent {
  const abilities = getDieAbilities(state, die);
  const attackPower = getDieBasePower(state, die);
  const persistentPower = getDiePersistentPowerBonus(state, die);
  const fixedTier = usesAutomaticAbilities(state);
  const classic = isClassicMode(state);
  let chips: string[];
  if (fixedTier) {
    const unlocks = classic ? CLASSIC_UNLOCKS : TIER_UNLOCKS;
    chips = unlocks
      .filter((unlock) => Boolean(abilities[unlock.id]))
      .map((unlock) => `${unlock.icon} ${unlock.short}`);
  } else {
    const buffs = die.buffs;
    const waveReduction = getTempCatalystDamageReduction(state);
    const waveLeech = getTempCatalystLeechHeal(state);
    chips = [];
    if (persistentPower > 0) chips.push(`⚔ Base power +${persistentPower}`);
    if (waveReduction > 0) chips.push(`🛡 Wave guard -${waveReduction}`);
    if (waveLeech > 0) chips.push(`🩸 Wave leech ${waveLeech}`);
    if (buffs.powerNext > 0) chips.push(`⚔ Next attack +${buffs.powerNext}`);
    if (buffs.rampageStreak > 0) chips.push(`💥 Rampage +${buffs.rampageStreak}`);
    const nextTurn = buffs.powerNextTurn.reduce((sum, entry) => sum + entry.amount, 0);
    if (nextTurn > 0) chips.push(`⏳ Next-turn attack +${nextTurn}`);
    if (buffs.backstabNext > 0) chips.push(`🗡 Backstab +${buffs.backstabNext}`);
    if (buffs.blockNext > 0) chips.push(`🛡 Block ${buffs.blockNext}`);
    if (buffs.wardNext > 0) chips.push(`✨ Ward ×${buffs.wardNext}`);
    if (buffs.staggerNext > 0) chips.push(`💫 Stagger +${buffs.staggerNext}`);
    if (buffs.leechNext > 0) chips.push(`🩸 Leech ${buffs.leechNext}`);
    if (abilities.stride) {
      chips.push(
        buffs.strideCharges > 0
          ? `👟 Stride ${abilities.strideDistance} ×${buffs.strideCharges}`
          : `👟 Stride ${abilities.strideDistance}`,
      );
    }
    if (buffs.diagonalCharges > 0) {
      const gate =
        die.level < TACTIC_TUNING.diagonalMinLevel
          ? ` (needs Lv${TACTIC_TUNING.diagonalMinLevel})`
          : '';
      chips.push(`↗ Diagonal ×${buffs.diagonalCharges}${gate}`);
    }
    if (buffs.pierceCharges > 0) {
      const gate =
        die.level < TACTIC_TUNING.pierceMinLevel
          ? ` (needs Lv${TACTIC_TUNING.pierceMinLevel})`
          : '';
      chips.push(`➤ Pierce ×${buffs.pierceCharges}${gate}`);
    }
    if (buffs.wildMergeCharges > 0) {
      chips.push(`🔀 Wild merge ×${buffs.wildMergeCharges}`);
    }
  }
  return {
    titleIcon: '🎲',
    title: 'Die',
    badge: `Lv ${die.level}`,
    stats: [
      { icon: '⚔', text: String(attackPower), label: `Attack ${attackPower}` },
      { icon: '♥', text: `${die.hp}/${die.level}`, label: `HP ${die.hp} of ${die.level}` },
    ],
    note: null,
    chipsTitle: fixedTier
      ? '✨ Unlocks'
      : persistentPower > 0
        ? '✦ Power & buffs'
        : '✦ Temporary buffs',
    chips: chips.length > 0 ? chips : [fixedTier ? '🔒 None' : '— None'],
  };
}

export function buildCoreTooltip(core: CoreState): TooltipContent {
  return {
    titleIcon: '❤️',
    title: 'Core',
    badge: null,
    stats: [{ icon: '♥', text: `${core.hp}/${core.maxHp}`, label: `HP ${core.hp} of ${core.maxHp}` }],
    note: { icon: '🛡️', text: 'Protect me!' },
    chipsTitle: null,
    chips: [],
  };
}

export class Tooltip {
  private readonly element: HTMLDivElement;

  constructor() {
    const element = document.createElement('div');
    element.className = 'board-tooltip';
    element.setAttribute('role', 'tooltip');
    element.hidden = true;
    document.body.append(element);
    this.element = element;

    element.addEventListener('pointerdown', () => this.hide());
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (this.element.hidden) {
          return;
        }
        const target = event.target;
        if (target instanceof Node && this.element.contains(target)) {
          return;
        }
        this.hide();
      },
      true,
    );
    window.addEventListener('resize', () => this.hide(), { passive: true });
    window.addEventListener('scroll', () => this.hide(), true);
  }

  show(content: TooltipContent, anchor: { x: number; y: number }, cellSize: number): void {
    const element = this.element;
    element.replaceChildren();

    const title = document.createElement('div');
    title.className = 'tt-title';
    const titleIcon = document.createElement('span');
    titleIcon.className = 'tt-title-icon';
    titleIcon.textContent = content.titleIcon;
    const titleText = document.createElement('span');
    titleText.className = 'tt-title-text';
    titleText.textContent = content.title;
    title.append(titleIcon, titleText);
    if (content.badge) {
      const badge = document.createElement('span');
      badge.className = 'tt-badge';
      badge.textContent = content.badge;
      title.append(badge);
    }
    element.append(title);

    const stats = document.createElement('div');
    stats.className = 'tt-stats';
    for (const stat of content.stats) {
      const item = document.createElement('span');
      item.className = 'tt-stat';
      item.setAttribute('aria-label', stat.label);
      const icon = document.createElement('span');
      icon.className = 'tt-icon';
      icon.textContent = stat.icon;
      const value = document.createElement('span');
      value.textContent = stat.text;
      item.append(icon, value);
      stats.append(item);
    }
    element.append(stats);

    if (content.note) {
      const note = document.createElement('div');
      note.className = 'tt-note';
      const icon = document.createElement('span');
      icon.className = 'tt-icon';
      icon.textContent = content.note.icon;
      const text = document.createElement('span');
      text.textContent = content.note.text;
      note.append(icon, text);
      element.append(note);
    }

    if (content.chips.length > 0) {
      const unlocks = document.createElement('div');
      unlocks.className = 'tt-unlocks';
      if (content.chipsTitle) {
        const titleRow = document.createElement('div');
        titleRow.className = 'tt-unlocks-title';
        titleRow.textContent = content.chipsTitle;
        unlocks.append(titleRow);
      }
      const chips = document.createElement('div');
      chips.className = 'tt-chips';
      for (const chip of content.chips) {
        const chipEl = document.createElement('span');
        chipEl.className = 'tt-chip';
        chipEl.textContent = chip;
        chips.append(chipEl);
      }
      unlocks.append(chips);
      element.append(unlocks);
    }

    element.hidden = false;
    element.style.left = '0px';
    element.style.top = '0px';
    const rect = element.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    const half = cellSize / 2;
    let left = anchor.x - rect.width / 2;
    let top = anchor.y - half - rect.height - gap;
    if (top < margin) {
      top = anchor.y + half + gap;
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin));
    top = Math.max(margin, Math.min(top, window.innerHeight - rect.height - margin));
    element.style.left = `${Math.round(left)}px`;
    element.style.top = `${Math.round(top)}px`;
  }

  hide(): void {
    this.element.hidden = true;
    this.element.replaceChildren();
  }
}

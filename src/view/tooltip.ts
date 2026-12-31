import { ENEMY_STATS } from '../game/balance';
import { getDieDefenseSummary, getDiePowerSummary, type DieDefenseSummary } from '../game/combat';
import { isClassicMode, usesAutomaticAbilities } from '../game/modes';
import { getSpecialDef } from '../game/specials';
import {
  getDieAbilities,
  getDiePersistentPowerBonus,
  getFormationArmorCharge,
  getFormationPowerCharge,
  getTempCatalystResist,
  getTempCatalystLeechHeal,
  getTimedResist,
  getTimedResistTurnsLeft,
  TACTIC_TUNING,
} from '../game/tactics';
import { CLASSIC_UNLOCKS, TIER_UNLOCKS } from '../game/upgrades';
import type { CoreState, Enemy, EnemyKind, GameState, PlayerDie } from '../game/types';
import { createBuffIcon, type BuffIconKey } from './buffIcons';
import { renderBuffKeyword } from './richText';
import { ABILITY_ICON_KEY } from './triggerMeta';
import { createUiIcon, isUiIconKey, type UiIconKey } from './uiIcons';

export interface TooltipStat {
  icon: UiIconKey | BuffIconKey;
  text: string;
  label: string;
}

export interface TooltipChip {
  icon?: BuffIconKey;
  text: string;
}

export interface TooltipNote {
  text: string;
}

export interface TooltipContent {
  titleIcon: UiIconKey;
  title: string;
  badge: string | null;
  stats: TooltipStat[];
  note: TooltipNote | null;
  chipsTitle: string | null;
  chips: TooltipChip[];
}

interface EnemyTooltipInfo {
  gimmick: string;
}

const ENEMY_TOOLTIP_INFO: Record<EnemyKind, EnemyTooltipInfo> = {
  grunt: { gimmick: 'Hunts weaker or closer nearby dice' },
  runner: { gimmick: 'Rushes the Core; attacks closer nearby dice' },
  crawler: { gimmick: 'Slowly shuffles to the Core' },
  brute: { gimmick: 'Hunts closer nearby or weaker dice; heavy hitter' },
  dasher: { gimmick: 'Moves 2 cells straight' },
  striker: { gimmick: 'Moves & attacks diagonally' },
  gunner: { gimmick: 'Line shot' },
  launcher: { gimmick: 'Block the projectile' },
  torch: { gimmick: 'Leaves fire' },
  toxic: { gimmick: 'Poison cloud on death' },
  bombDropper: { gimmick: 'Drops a timed bomb on death' },
  flameThrower: { gimmick: 'Lights its whole lane on fire' },
  trident: { gimmick: 'Hits 3 cells ahead' },
  cross: { gimmick: 'Hits all 4 adjacent cells' },
  mother: { gimmick: 'Spawns Runners on death' },
  teleporter: { gimmick: 'Teleports above when hit' },
  rhino: { gimmick: 'Charges nearest die/Core; stuns on impact' },
};

export function buildEnemyTooltip(enemy: Enemy): TooltipContent {
  const info = ENEMY_TOOLTIP_INFO[enemy.kind];
  return {
    titleIcon: 'enemy',
    title: ENEMY_STATS[enemy.kind].name,
    badge: enemy.elite ? 'Boss' : null,
    stats: [
      { icon: 'attack', text: String(enemy.attack), label: `Attack ${enemy.attack}` },
      {
        icon: 'hp',
        text: `${enemy.hp}/${enemy.maxHp}`,
        label: `HP ${enemy.hp} of ${enemy.maxHp}`,
      },
      { icon: 'speed', text: String(enemy.speed), label: `Acts every ${enemy.speed} turns` },
    ],
    note: { text: info.gimmick },
    chipsTitle: null,
    chips: [],
  };
}

export interface EnemyKindTooltipOptions {
  count?: number;
  hp?: number;
  attack?: number;
  elite?: boolean;
}

export function buildEnemyKindTooltip(
  kind: EnemyKind,
  options: EnemyKindTooltipOptions = {},
): TooltipContent {
  const stats = ENEMY_STATS[kind];
  const info = ENEMY_TOOLTIP_INFO[kind];
  const count = Math.max(1, options.count ?? 1);
  const hp = options.hp ?? stats.hp;
  const attack = options.attack ?? stats.attack;
  return {
    titleIcon: 'enemy',
    title: count > 1 ? `${stats.name} ×${count}` : stats.name,
    badge: options.elite ? 'Boss' : null,
    stats: [
      { icon: 'attack', text: String(attack), label: `Attack ${attack}` },
      { icon: 'hp', text: String(hp), label: `HP ${hp}` },
      { icon: 'speed', text: String(stats.speed), label: `Acts every ${stats.speed} turns` },
    ],
    note: { text: info.gimmick },
    chipsTitle: null,
    chips: [],
  };
}

function buildDefenseStats(defense: DieDefenseSummary): TooltipStat[] {
  const stats: TooltipStat[] = [];
  if (defense.armor > 0) {
    stats.push({ icon: 'armor', text: String(defense.armor), label: `Armor ${defense.armor}` });
  }
  if (defense.deflect > 0) {
    stats.push({
      icon: 'deflect',
      text: `×${defense.deflect}`,
      label: `Deflect ${defense.deflect} ${defense.deflect === 1 ? 'charge' : 'charges'}`,
    });
  }
  if (defense.resist > 0) {
    stats.push({ icon: 'resist', text: String(defense.resist), label: `Resist ${defense.resist}` });
  }
  return stats;
}

function buildAttackStat(power: {
  base: number;
  bonus: number;
  effective: number;
}): TooltipStat {
  const label =
    power.bonus > 0
      ? `Attack ${power.effective} (base ${power.base} + ${power.bonus} bonus)`
      : `Attack ${power.effective}`;
  return { icon: 'attack', text: String(power.effective), label };
}

export function buildDieTooltip(state: GameState, die: PlayerDie): TooltipContent {
  const power = getDiePowerSummary(state, die);
  const defense = getDieDefenseSummary(state, die);
  const defenseStats = buildDefenseStats(defense);
  if (die.special !== undefined) {
    const special = getSpecialDef(die.special);
    return {
      titleIcon: 'die',
      title: special.name,
      badge: 'Specialist',
      stats: [
        buildAttackStat(power),
        { icon: 'hp', text: `${die.hp}/${die.level}`, label: `HP ${die.hp} of ${die.level}` },
        ...defenseStats,
      ],
      note: { text: special.description },
      chipsTitle: null,
      chips: [],
    };
  }
  const abilities = getDieAbilities(state, die);
  const persistentPower = getDiePersistentPowerBonus(state, die);
  const fixedTier = usesAutomaticAbilities(state);
  const classic = isClassicMode(state);
  let chips: TooltipChip[];
  if (fixedTier) {
    const unlocks = classic ? CLASSIC_UNLOCKS : TIER_UNLOCKS;
    chips = unlocks
      .filter((unlock) => Boolean(abilities[unlock.id]))
      .map((unlock) => ({ icon: ABILITY_ICON_KEY[unlock.id], text: unlock.short }));
  } else {
    const buffs = die.buffs;
    const waveResist = getTempCatalystResist(state);
    const waveLeech = getTempCatalystLeechHeal(state);
    const formationPower = getFormationPowerCharge(die);
    const formationArmor = getFormationArmorCharge(die);
    const timedResist = getTimedResist(die);
    const timedResistTurns = getTimedResistTurnsLeft(die, state.actionsTaken);
    chips = [];
    if (persistentPower > 0) {
      chips.push({ icon: 'powerPersistent', text: `Base power +${persistentPower}` });
    }
    if (power.clericAura > 0) {
      chips.push({ icon: 'powerPersistent', text: `Cleric aura +${power.clericAura}` });
    }
    if (waveResist > 0) chips.push({ icon: 'resist', text: `Resist ${waveResist} (wave)` });
    if (timedResist > 0) {
      const turns = `${timedResistTurns} ${timedResistTurns === 1 ? 'turn' : 'turns'}`;
      chips.push({ icon: 'resist', text: `Resist ${timedResist} (${turns})` });
    }
    if (defense.wardenResist > 0) {
      chips.push({ icon: 'resist', text: `Warden aura Resist ${defense.wardenResist}` });
    }
    if (defense.catalystResist > 0) {
      chips.push({ icon: 'resist', text: `Battle Focus Resist ${defense.catalystResist}` });
    }
    if (waveLeech > 0) chips.push({ icon: 'leech', text: `Wave leech ${waveLeech}` });
    if (buffs.powerNext > 0) {
      chips.push({ icon: 'powerNext', text: `Next attack +${buffs.powerNext}` });
    }
    if (formationPower > 0) {
      chips.push({ icon: 'powerNext', text: `Formation power +${formationPower}` });
    }
    if (buffs.rampageStreak > 0) {
      chips.push({ icon: 'rampage', text: `Rampage +${buffs.rampageStreak}` });
    }
    const nextTurn = buffs.powerNextTurn.reduce((sum, entry) => sum + entry.amount, 0);
    if (nextTurn > 0) {
      chips.push({ icon: 'powerNextTurn', text: `Next-turn attack +${nextTurn}` });
    }
    if (buffs.backstabNext > 0) {
      chips.push({ icon: 'backstab', text: `Backstab +${buffs.backstabNext}` });
    }
    if (buffs.armor > 0) chips.push({ icon: 'armor', text: `Armor ${buffs.armor}` });
    if (formationArmor > 0) {
      chips.push({ icon: 'armor', text: `Formation Armor ${formationArmor}` });
    }
    if (buffs.deflectCharges > 0) {
      chips.push({ icon: 'deflect', text: `Deflect ×${buffs.deflectCharges}` });
    }
    if (buffs.parryCharges > 0) {
      chips.push({ icon: 'parry', text: `Parry ×${buffs.parryCharges}` });
    }
    if (buffs.stunNext > 0) {
      chips.push({ icon: 'stun', text: `Stun ${buffs.stunNext} (next attack)` });
    }
    if (buffs.leechNext > 0) chips.push({ icon: 'leech', text: `Leech ${buffs.leechNext}` });
    if (abilities.stride) {
      chips.push({
        icon: 'stride',
        text:
          buffs.strideCharges > 0
            ? `Stride ${abilities.strideDistance} ×${buffs.strideCharges}`
            : `Stride ${abilities.strideDistance}`,
      });
    }
    if (buffs.diagonalCharges > 0) {
      const gate =
        die.level < TACTIC_TUNING.diagonalMinLevel
          ? ` (needs Lv${TACTIC_TUNING.diagonalMinLevel})`
          : '';
      chips.push({ icon: 'diagonal', text: `Diagonal ×${buffs.diagonalCharges}${gate}` });
    }
    if (buffs.pierceCharges > 0) {
      const gate =
        die.level < TACTIC_TUNING.pierceMinLevel
          ? ` (needs Lv${TACTIC_TUNING.pierceMinLevel})`
          : '';
      chips.push({ icon: 'pierce', text: `Pierce ×${buffs.pierceCharges}${gate}` });
    }
    if (buffs.tridentCharges > 0) {
      chips.push({ icon: 'pierce', text: `Trident ×${buffs.tridentCharges}` });
    }
    if (buffs.spinSlashCharges > 0) {
      chips.push({ icon: 'rampage', text: `Spin Slash ×${buffs.spinSlashCharges}` });
    }
    if (buffs.wildMergeCharges > 0) {
      chips.push({ icon: 'wildMerge', text: `Wild merge ×${buffs.wildMergeCharges}` });
    }
  }
  return {
    titleIcon: 'die',
    title: 'Die',
    badge: `Lv ${die.level}`,
    stats: [
      buildAttackStat(power),
      { icon: 'hp', text: `${die.hp}/${die.level}`, label: `HP ${die.hp} of ${die.level}` },
      ...defenseStats,
    ],
    note: null,
    chipsTitle: fixedTier
      ? 'Unlocks'
      : persistentPower > 0
        ? '✦ Power & buffs'
        : '✦ Temporary buffs',
    chips: chips.length > 0 ? chips : [{ text: fixedTier ? 'None' : '— None' }],
  };
}

export function buildCoreTooltip(core: CoreState): TooltipContent {
  const chips: TooltipChip[] =
    core.deflectCharges > 0
      ? [{ icon: 'deflect', text: `Deflect ×${core.deflectCharges}` }]
      : [];
  return {
    titleIcon: 'core',
    title: 'Core',
    badge: null,
    stats: [{ icon: 'hp', text: `${core.hp}/${core.maxHp}`, label: `HP ${core.hp} of ${core.maxHp}` }],
    note: { text: 'Protect me!' },
    chipsTitle: chips.length > 0 ? 'Defenses' : null,
    chips,
  };
}

export class Tooltip {
  private readonly element: HTMLDivElement;

  constructor(className?: string) {
    const element = document.createElement('div');
    element.className = className ? `board-tooltip ${className}` : 'board-tooltip';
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
    this.renderContent(content);
    const rect = this.element.getBoundingClientRect();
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
    this.element.style.left = `${Math.round(left)}px`;
    this.element.style.top = `${Math.round(top)}px`;
  }

  showForRect(
    content: TooltipContent,
    anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  ): void {
    this.renderContent(content);
    const rect = this.element.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    let left = anchor.left + (anchor.right - anchor.left) / 2 - rect.width / 2;
    let top = anchor.top - rect.height - gap;
    if (top < margin) {
      top = anchor.bottom + gap;
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - rect.width - margin));
    top = Math.max(margin, Math.min(top, window.innerHeight - rect.height - margin));
    this.element.style.left = `${Math.round(left)}px`;
    this.element.style.top = `${Math.round(top)}px`;
  }

  private renderContent(content: TooltipContent): void {
    const element = this.element;
    element.replaceChildren();

    const title = document.createElement('div');
    title.className = 'tt-title';
    const titleIcon = document.createElement('span');
    titleIcon.className = 'tt-title-icon';
    titleIcon.append(createUiIcon(content.titleIcon));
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
      item.dataset.key = stat.icon;
      item.setAttribute('aria-label', stat.label);
      const icon = document.createElement('span');
      icon.className = 'tt-icon';
      icon.append(isUiIconKey(stat.icon) ? createUiIcon(stat.icon) : createBuffIcon(stat.icon));
      const value = document.createElement('span');
      value.textContent = stat.text;
      item.append(icon, value);
      stats.append(item);
    }
    element.append(stats);

    if (content.note) {
      const note = document.createElement('div');
      note.className = 'tt-note';
      note.textContent = content.note.text;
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
        if (chip.icon) {
          chipEl.dataset.key = chip.icon;
          chipEl.append(renderBuffKeyword(chip.text, chip.icon));
        } else {
          chipEl.textContent = chip.text;
        }
        chips.append(chipEl);
      }
      unlocks.append(chips);
      element.append(unlocks);
    }

    element.hidden = false;
    element.style.left = '0px';
    element.style.top = '0px';
  }

  hide(): void {
    this.element.hidden = true;
    this.element.replaceChildren();
  }
}

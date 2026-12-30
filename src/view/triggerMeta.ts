import {
  getTacticDef,
  TACTIC_CATEGORY_LABELS,
  TACTIC_RARITY_LABELS,
  type TacticCategory,
  type TacticRarity,
} from '../game/tactics';
import type {
  AbilityId,
  TacticTriggerEffect,
  TacticTriggerEffectKind,
  TacticTriggeredEvent,
  TacticTriggerSource,
  TacticTriggerTarget,
} from '../game/types';
import { TIER_UNLOCKS } from '../game/upgrades';
import { TACTIC_BUFF_ICON, type BuffIconKey } from './buffIcons';
import { COLORS } from './theme';

export interface TriggerSourceMeta {
  name: string;
  glyph: string;
  iconKey: BuffIconKey | null;
  description: string;
  category: TacticCategory | 'ability';
  categoryLabel: string;
  rarity?: TacticRarity;
  rarityLabel?: string;
}

export const ABILITY_ICON_KEY: Record<AbilityId, BuffIconKey> = {
  jump: 'jump',
  diagonal: 'diagonal',
  pierce: 'pierce',
  resist: 'resist',
  stride: 'stride',
};

export const ABILITY_GLYPH: Record<AbilityId, string> = {
  jump: '⤴',
  diagonal: '↗',
  pierce: '➤',
  resist: '⛨',
  stride: '⇥',
};

export function getTriggerSourceMeta(source: TacticTriggerSource): TriggerSourceMeta {
  if (source.kind === 'ability') {
    const unlock = TIER_UNLOCKS.find((candidate) => candidate.id === source.id);
    return {
      name: unlock?.name ?? source.id,
      glyph: unlock?.icon ?? ABILITY_GLYPH[source.id],
      iconKey: ABILITY_ICON_KEY[source.id],
      description: unlock?.description ?? '',
      category: 'ability',
      categoryLabel: 'Ability',
    };
  }
  const def = getTacticDef(source.id);
  return {
    name: def.name,
    glyph: def.icon,
    iconKey: TACTIC_BUFF_ICON[def.id] ?? null,
    description: def.description,
    category: def.category,
    categoryLabel: TACTIC_CATEGORY_LABELS[def.category],
    rarity: def.rarity,
    rarityLabel: TACTIC_RARITY_LABELS[def.rarity],
  };
}

export function getTriggerSourceIconKey(source: TacticTriggerSource): BuffIconKey | null {
  return getTriggerSourceMeta(source).iconKey;
}

export const TRIGGER_EFFECT_COLORS: Record<TacticTriggerEffectKind, string> = {
  power: COLORS.coralDark,
  nextTurnPower: '#B45309',
  backstab: '#7C3AED',
  leech: '#DC2626',
  armor: COLORS.sky,
  deflect: COLORS.mint,
  parry: COLORS.fire,
  stride: COLORS.sky,
  heal: COLORS.mint,
  stun: COLORS.inkSoft,
  damage: COLORS.coralDark,
  coreMaxHp: COLORS.coralDark,
  promote: COLORS.lilacDark,
  rackFill: COLORS.mint,
  carePackage: COLORS.sunny,
  wildMerge: COLORS.lilacDark,
  reinforce: COLORS.mint,
  jump: COLORS.mint,
  diagonal: COLORS.lilacDark,
  pierce: COLORS.fire,
  resist: COLORS.skyDark,
  specialize: COLORS.lilacDark,
};

export function getTriggerEffectColor(kind: TacticTriggerEffectKind): string {
  return TRIGGER_EFFECT_COLORS[kind];
}

export const TRIGGER_EFFECT_ICON_KEYS: Record<TacticTriggerEffectKind, BuffIconKey | null> = {
  power: 'powerNext',
  nextTurnPower: 'powerNextTurn',
  backstab: 'backstab',
  leech: 'leech',
  armor: 'armor',
  deflect: 'deflect',
  parry: 'parry',
  stride: 'stride',
  heal: 'heal',
  stun: 'stun',
  damage: null,
  coreMaxHp: null,
  promote: 'levelUp',
  rackFill: 'extraAction',
  carePackage: 'carePackage',
  wildMerge: 'wildMerge',
  reinforce: 'levelUp',
  jump: 'jump',
  diagonal: 'diagonal',
  pierce: 'pierce',
  resist: 'resist',
  specialize: null,
};

export function getTriggerEffectIconKey(
  kind: TacticTriggerEffectKind,
): BuffIconKey | null {
  return TRIGGER_EFFECT_ICON_KEYS[kind];
}

export function getTriggerEffectPalette(kind: TacticTriggerEffectKind): readonly string[] {
  const color = getTriggerEffectColor(kind);
  return [color, COLORS.sunny, COLORS.card];
}

export function formatTriggerTargetLabel(
  effect: TacticTriggerEffect,
  target: TacticTriggerTarget,
): string | null {
  if (target.label) {
    return target.label;
  }
  if (effect.label) {
    return effect.label;
  }
  const amount = target.amount;
  switch (effect.kind) {
    case 'power':
      return amount !== undefined ? `+${amount} power` : 'Power';
    case 'nextTurnPower':
      return amount !== undefined ? `+${amount} next turn` : 'Next turn';
    case 'backstab':
      return amount !== undefined ? `+${amount} backstab` : 'Backstab';
    case 'leech':
      return amount !== undefined ? `Leech +${amount}` : 'Leech';
    case 'armor':
      return amount !== undefined ? `Armor ${amount}` : 'Armor';
    case 'deflect':
      return amount !== undefined ? `Deflect ×${amount}` : 'Deflect';
    case 'parry':
      return amount !== undefined ? `Parry ×${amount}` : 'Parry';
    case 'stride':
      return amount !== undefined ? `Stride ×${amount}` : 'Stride';
    case 'heal':
      return amount !== undefined
        ? target.kind === 'core'
          ? `+${amount} Core`
          : `+${amount} HP`
        : 'Heal';
    case 'stun':
      return amount !== undefined ? `Stun ${amount}` : 'Stun';
    case 'damage':
      return amount !== undefined ? `+${amount} dmg` : 'Damage';
    case 'coreMaxHp':
      return amount !== undefined ? `+${amount} max HP` : 'Max HP';
    case 'promote':
      return amount !== undefined ? `Lv ${amount}` : 'Level up';
    case 'rackFill':
      return amount !== undefined ? `Rack ${amount}` : 'Rack filled';
    case 'carePackage':
      return 'Care package';
    case 'wildMerge':
      return amount !== undefined ? `Wild merge ×${amount}` : 'Wild merge';
    case 'reinforce':
      return effect.label ?? 'Reinforcements';
    case 'jump':
      return 'Jump';
    case 'diagonal':
      return 'Diagonal';
    case 'pierce':
      return 'Pierce';
    case 'resist':
      return amount !== undefined ? `Resist ${amount}` : 'Resist';
    case 'specialize':
      return effect.label ?? 'Specialist';
    default:
      return null;
  }
}

export function getTriggerSummary(event: TacticTriggeredEvent): string {
  const meta = getTriggerSourceMeta(event.source);
  const labels: string[] = [];
  for (const effect of event.effects) {
    const first = effect.targets[0];
    const label = first ? formatTriggerTargetLabel(effect, first) : effect.label;
    if (!label) {
      continue;
    }
    const suffix = effect.targets.length > 1 ? ` ×${effect.targets.length}` : '';
    if (!labels.includes(`${label}${suffix}`)) {
      labels.push(`${label}${suffix}`);
    }
  }
  const sourceName = meta.name.toLowerCase();
  const uniqueLabels = labels.filter((label) => label.toLowerCase() !== sourceName);
  return uniqueLabels.length > 0 ? `${meta.name}: ${uniqueLabels.join(' · ')}` : meta.name;
}

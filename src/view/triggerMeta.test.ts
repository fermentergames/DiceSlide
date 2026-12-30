import { describe, expect, it } from 'vitest';
import { TACTIC_DEFS } from '../game/tactics';
import { BUFF_ICON_PATHS, TACTIC_BUFF_ICON } from './buffIcons';
import {
  ABILITY_ICON_KEY,
  formatTriggerTargetLabel,
  getTriggerEffectColor,
  getTriggerEffectIconKey,
  getTriggerSourceMeta,
  getTriggerSummary,
} from './triggerMeta';

describe('trigger metadata', () => {
  it('resolves every catalyst and tier ability to an icon or glyph', () => {
    for (const def of TACTIC_DEFS.filter((candidate) => candidate.category === 'catalyst')) {
      const meta = getTriggerSourceMeta({ kind: 'catalyst', id: def.id as never });
      expect(meta.name).toBe(def.name);
      expect(meta.categoryLabel).toBe('Catalyst');
      if (meta.iconKey) {
        expect(BUFF_ICON_PATHS[meta.iconKey].length).toBeGreaterThan(0);
      } else {
        expect(meta.glyph.length).toBeGreaterThan(0);
      }
    }
    for (const def of TACTIC_DEFS.filter((candidate) => candidate.category === 'tempCatalyst')) {
      const meta = getTriggerSourceMeta({ kind: 'tempCatalyst', id: def.id as never });
      expect(meta.name).toBe(def.name);
      expect(meta.categoryLabel).toBe('Temporary Catalyst');
      if (meta.iconKey) {
        expect(BUFF_ICON_PATHS[meta.iconKey].length).toBeGreaterThan(0);
      } else {
        expect(meta.glyph.length).toBeGreaterThan(0);
      }
    }
    for (const [id, iconKey] of Object.entries(ABILITY_ICON_KEY)) {
      expect(BUFF_ICON_PATHS[iconKey].length).toBeGreaterThan(0);
      const meta = getTriggerSourceMeta({
        kind: 'ability',
        id: id as keyof typeof ABILITY_ICON_KEY,
      });
      expect(meta.categoryLabel).toBe('Ability');
      expect(meta.glyph.length).toBeGreaterThan(0);
    }
    for (const iconKey of Object.values(TACTIC_BUFF_ICON)) {
      if (iconKey) {
        expect(BUFF_ICON_PATHS[iconKey].length).toBeGreaterThan(0);
      }
    }
  });

  it('formats target labels and effect colors', () => {
    expect(
      formatTriggerTargetLabel({ kind: 'nextTurnPower', targets: [] }, { kind: 'die', amount: 2 }),
    ).toBe('+2 next turn');
    expect(
      formatTriggerTargetLabel({ kind: 'stun', targets: [] }, { kind: 'enemy', amount: 2 }),
    ).toBe('Stun 2');
    expect(
      formatTriggerTargetLabel({ kind: 'jump', targets: [] }, { kind: 'tile', pos: { c: 0, r: 0 } }),
    ).toBe('Jump');
    expect(
      formatTriggerTargetLabel(
        { kind: 'stride', targets: [], label: 'Stride 3' },
        { kind: 'tile', pos: { c: 0, r: 0 } },
      ),
    ).toBe('Stride 3');
    expect(
      formatTriggerTargetLabel({ kind: 'armor', targets: [] }, { kind: 'die', amount: 4 }),
    ).toBe('Armor 4');
    expect(
      formatTriggerTargetLabel({ kind: 'deflect', targets: [] }, { kind: 'die', amount: 1 }),
    ).toBe('Deflect ×1');
    expect(
      formatTriggerTargetLabel({ kind: 'resist', targets: [] }, { kind: 'die', amount: 1 }),
    ).toBe('Resist 1');
    expect(
      formatTriggerTargetLabel({ kind: 'stun', targets: [] }, { kind: 'enemy', amount: 2 }),
    ).toBe('Stun 2');
    expect(getTriggerEffectColor('armor')).toBeTruthy();
    expect(getTriggerEffectColor('deflect')).toBeTruthy();
    expect(getTriggerEffectColor('resist')).toBeTruthy();
    expect(getTriggerEffectColor('power')).toBeTruthy();
    expect(getTriggerEffectColor('leech')).toBeTruthy();
    expect(getTriggerEffectColor('stun')).toBeTruthy();
  });

  it('maps buff-like effects to subtle target icons while damage stays text-only', () => {
    expect(getTriggerEffectIconKey('power')).toBe('powerNext');
    expect(getTriggerEffectIconKey('nextTurnPower')).toBe('powerNextTurn');
    expect(getTriggerEffectIconKey('armor')).toBe('armor');
    expect(getTriggerEffectIconKey('stun')).toBe('stun');
    expect(getTriggerEffectIconKey('specialize')).toBeNull();
    expect(getTriggerEffectIconKey('damage')).toBeNull();
  });

  it('summarizes a trigger with source name and effect labels', () => {
    const summary = getTriggerSummary({
      type: 'tacticTriggered',
      source: { kind: 'catalyst', id: 'placementGuard' },
      effects: [
        {
          kind: 'armor',
          targets: [{ kind: 'die', id: 1, pos: { c: 0, r: 0 }, amount: 2 }],
        },
      ],
    });
    expect(summary).toBe('Placement Guard: Armor 2');

    expect(
      getTriggerSummary({
        type: 'tacticTriggered',
        source: { kind: 'tempCatalyst', id: 'sanguineRite' },
        effects: [
          {
            kind: 'heal',
            targets: [{ kind: 'die', id: 1, pos: { c: 0, r: 0 }, amount: 2 }],
          },
        ],
      }),
    ).toBe('Sanguine Rite: +2 HP');
  });
});

import type { CommandId } from './tactics';
import type { GameState, PlayerDie, Pos, SpecialDieKind } from './types';

export interface SpecialAuraShape {
  halfW: number;
  halfH: number;
}

export interface SpecialDef {
  kind: SpecialDieKind;
  commandId: CommandId;
  name: string;
  icon: string;
  description: string;
  aura: SpecialAuraShape;
}

export const SPECIAL_TUNING = {
  /** 5x5 square (Chebyshev radius 2). */
  defaultAura: { halfW: 2, halfH: 2 },
  /** 5 wide x 3 tall. */
  timekeeperAura: { halfW: 2, halfH: 1 },
  clericPower: 2,
  wardenResist: 1,
  menderHeal: 1,
  forgemasterBonusLevels: 1,
  martyrDamage: 2,
  martyrStun: 1,
  beaconStrideCharges: 1,
  /** An enemy inside a Timekeeper aura skips its countdown decrement every other enemy phase. */
  timekeeperSlowPeriod: 2,
} as const;

const AURA_5X5: SpecialAuraShape = SPECIAL_TUNING.defaultAura;
const AURA_TIMEKEEPER: SpecialAuraShape = SPECIAL_TUNING.timekeeperAura;

export const SPECIAL_DEFS: readonly SpecialDef[] = [
  {
    kind: 'cleric',
    commandId: 'cleric',
    name: 'Cleric',
    icon: '✝',
    description: `Locks to 0 power. Friendly dice in the 5x5 around it get +${SPECIAL_TUNING.clericPower} power.`,
    aura: AURA_5X5,
  },
  {
    kind: 'warden',
    commandId: 'warden',
    name: 'Warden',
    icon: '🛡️',
    description: `Locks to 0 power. Friendly dice in the 5x5 around it have Resist ${SPECIAL_TUNING.wardenResist}.`,
    aura: AURA_5X5,
  },
  {
    kind: 'mender',
    commandId: 'mender',
    name: 'Mender',
    icon: '🩹',
    description: `Locks to 0 power. Friendly dice in the 5x5 around it heal ${SPECIAL_TUNING.menderHeal} HP at the start of each wave.`,
    aura: AURA_5X5,
  },
  {
    kind: 'forgemaster',
    commandId: 'forgemaster',
    name: 'Forgemaster',
    icon: '⚒️',
    description: `Locks to 0 power. A merge landing in the 5x5 around it raises the merged die by ${SPECIAL_TUNING.forgemasterBonusLevels} extra level.`,
    aura: AURA_5X5,
  },
  {
    kind: 'martyr',
    commandId: 'martyr',
    name: 'Martyr',
    icon: '💀',
    description: `Locks to 0 power. When it dies, enemies in the 5x5 around it take ${SPECIAL_TUNING.martyrDamage} damage and are stunned ${SPECIAL_TUNING.martyrStun} turn.`,
    aura: AURA_5X5,
  },
  {
    kind: 'beacon',
    commandId: 'beacon',
    name: 'Beacon',
    icon: '🚩',
    description: `Locks to 0 power. Friendly dice in the 5x5 around it gain ${SPECIAL_TUNING.beaconStrideCharges} Stride charge at the start of each wave.`,
    aura: AURA_5X5,
  },
  {
    kind: 'timekeeper',
    commandId: 'timekeeper',
    name: 'Timekeeper',
    icon: '⏳',
    description: `Locks to 0 power. Enemies in the 5x3 around it act 1 turn slower.`,
    aura: AURA_TIMEKEEPER,
  },
];

export const SPECIAL_KINDS: ReadonlySet<string> = new Set(SPECIAL_DEFS.map((def) => def.kind));

export const SPECIAL_BY_KIND: Record<SpecialDieKind, SpecialDef> = SPECIAL_DEFS.reduce(
  (map, def) => {
    map[def.kind] = def;
    return map;
  },
  {} as Record<SpecialDieKind, SpecialDef>,
);

export const SPECIAL_BY_COMMAND: Partial<Record<CommandId, SpecialDef>> = SPECIAL_DEFS.reduce(
  (map, def) => {
    map[def.commandId] = def;
    return map;
  },
  {} as Partial<Record<CommandId, SpecialDef>>,
);

export function getSpecialDef(kind: SpecialDieKind): SpecialDef {
  return SPECIAL_BY_KIND[kind];
}

export function isInSpecialAura(def: SpecialDef, center: Pos, target: Pos): boolean {
  return (
    Math.abs(target.c - center.c) <= def.aura.halfW &&
    Math.abs(target.r - center.r) <= def.aura.halfH
  );
}

/** True when any living die of `kind` projects its aura over `target`. */
export function hasSpecialAura(
  state: Pick<GameState, 'dice'>,
  kind: SpecialDieKind,
  target: Pos,
): boolean {
  const def = SPECIAL_BY_KIND[kind];
  return state.dice.some((die) => die.special === kind && isInSpecialAura(def, die.pos, target));
}

/** Grid cells covered by a specialist aura centered on `center`, clipped to the grid. */
export function getSpecialAuraCells(
  state: Pick<GameState, 'grid'>,
  kind: SpecialDieKind,
  center: Pos,
): Pos[] {
  const def = SPECIAL_BY_KIND[kind];
  const cells: Pos[] = [];
  for (let r = center.r - def.aura.halfH; r <= center.r + def.aura.halfH; r += 1) {
    for (let c = center.c - def.aura.halfW; c <= center.c + def.aura.halfW; c += 1) {
      if (c < 0 || c >= state.grid.cols || r < 0 || r >= state.grid.rows) {
        continue;
      }
      cells.push({ c, r });
    }
  }
  return cells;
}

/** The lowest-level non-special die (ties broken by lowest id), or null when none qualifies. */
export function findSpecialTarget(state: Pick<GameState, 'dice'>): PlayerDie | null {
  let best: PlayerDie | null = null;
  for (const die of state.dice) {
    if (die.special !== undefined) {
      continue;
    }
    if (best === null || die.level < best.level || (die.level === best.level && die.id < best.id)) {
      best = die;
    }
  }
  return best;
}

/** Strips all power/attack buffs from a die (specialists never carry them). */
export function clearPowerBuffs(die: PlayerDie): void {
  die.buffs.powerNext = 0;
  die.buffs.powerNextTurn = [];
  die.buffs.backstabNext = 0;
  die.buffs.rampageStreak = 0;
  die.buffs.battleSquarePower = 0;
  die.buffs.cornerMightPower = 0;
  die.buffs.centerPowerStacks = 0;
}

/** Transforms the lowest-level non-special die into the given specialist role. */
export function applySpecialCommand(state: GameState, def: SpecialDef): PlayerDie | null {
  const target = findSpecialTarget(state);
  if (!target) {
    return null;
  }
  target.special = def.kind;
  target.level = 1;
  target.hp = 1;
  clearPowerBuffs(target);
  return target;
}

import { BALANCE } from './balance';
import { TACTIC_DEFS, type TacticCategory } from './tactics';
import { SPECIAL_KINDS } from './specials';
import type { GameState } from './types';

export const RUN_STORAGE_KEY = 'diceslide.run';
/** Bump whenever the persisted GameState shape changes incompatibly. */
export const RUN_SAVE_VERSION = 2;

export interface RunStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface PersistedRun {
  version: number;
  state: GameState;
}

const MODES = new Set(['endless', 'classic', 'puzzle', 'lab']);
const PHASES = new Set(['playing', 'reward', 'victory', 'defeat']);
const ENEMY_KINDS = new Set([
  'grunt',
  'runner',
  'crawler',
  'brute',
  'dasher',
  'striker',
  'gunner',
  'launcher',
  'torch',
  'toxic',
  'bombDropper',
  'flameThrower',
  'trident',
  'cross',
  'mother',
  'teleporter',
  'rhino',
]);
const HAZARD_KINDS = new Set(['fire', 'poison', 'bomb']);
const HAZARD_OWNERS = new Set(['player', 'enemy']);
const TERRAIN_KINDS = new Set(['void', 'wall']);

const DIE_BUFF_NUMBER_KEYS = [
  'powerNext',
  'rampageStreak',
  'backstabNext',
  'armor',
  'deflectCharges',
  'parryCharges',
  'stunNext',
  'leechNext',
  'strideCharges',
  'diagonalCharges',
  'pierceCharges',
  'tridentCharges',
  'spinSlashCharges',
  'wildMergeCharges',
  'shieldWallArmor',
  'battleSquarePower',
  'cornerMightPower',
  'cornerBastionGranted',
  'centerPowerStacks',
  'centerArmorStacks',
  'shoulderGuardArmor',
] as const;

function tacticIdsFor(category: TacticCategory): ReadonlySet<string> {
  return new Set(TACTIC_DEFS.filter((def) => def.category === category).map((def) => def.id));
}

const TACTIC_IDS = new Set(TACTIC_DEFS.map((def) => def.id));
const CATALYST_IDS = tacticIdsFor('catalyst');
const TEMP_CATALYST_IDS = tacticIdsFor('tempCatalyst');
const COMMAND_IDS = tacticIdsFor('command');
const ONE_TIME_TACTIC_IDS = new Set([...tacticIdsFor('command'), ...tacticIdsFor('field')]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isMember(value: unknown, allowed: ReadonlySet<string>): value is string {
  return typeof value === 'string' && allowed.has(value);
}

function isPosition(value: unknown): boolean {
  return (
    isRecord(value) &&
    isInteger(value.c) &&
    isInteger(value.r) &&
    value.c >= 0 &&
    value.r >= 0
  );
}

function isVector(value: unknown): boolean {
  return isRecord(value) && isInteger(value.c) && isInteger(value.r);
}

function isPositionArray(value: unknown): boolean {
  return Array.isArray(value) && value.every(isPosition);
}

function isTacticIdArray(value: unknown, allowed: ReadonlySet<string>): boolean {
  return Array.isArray(value) && value.every((id) => isMember(id, allowed));
}

function isTimedAmount(value: unknown): boolean {
  return isRecord(value) && isNumber(value.amount) && isNumber(value.expiresOnTurn);
}

function isDieBuffs(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    DIE_BUFF_NUMBER_KEYS.every((key) => isNumber(value[key])) &&
    Array.isArray(value.powerNextTurn) &&
    value.powerNextTurn.every(isTimedAmount) &&
    Array.isArray(value.timedResist) &&
    value.timedResist.every(isTimedAmount)
  );
}

function isPlayerDie(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    isPosition(value.pos) &&
    isNumber(value.level) &&
    isNumber(value.hp) &&
    isDieBuffs(value.buffs) &&
    (value.special === undefined || isMember(value.special, SPECIAL_KINDS))
  );
}

function isEnemyIntent(value: unknown): boolean {
  if (value === null) {
    return true;
  }
  if (!isRecord(value)) {
    return false;
  }
  switch (value.kind) {
    case 'move':
      return isPositionArray(value.path);
    case 'diagonal':
      return isPosition(value.target);
    case 'shoot':
    case 'launch':
    case 'flame':
    case 'trident':
      return isVector(value.dir);
    case 'cross':
      return true;
    default:
      return false;
  }
}

function isEnemy(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (
    !isNumber(value.id) ||
    !isMember(value.kind, ENEMY_KINDS) ||
    !isPosition(value.pos) ||
    !isNumber(value.hp) ||
    !isNumber(value.maxHp) ||
    !isNumber(value.attack) ||
    !isNumber(value.speed) ||
    !isNumber(value.countdown) ||
    !isEnemyIntent(value.intent)
  ) {
    return false;
  }
  if (value.elite !== undefined && !isBoolean(value.elite)) {
    return false;
  }
  if (value.heading !== undefined && !isVector(value.heading)) {
    return false;
  }
  if (value.stunTurns !== undefined && !isNumber(value.stunTurns)) {
    return false;
  }
  if (value.stunFresh !== undefined && !isBoolean(value.stunFresh)) {
    return false;
  }
  return true;
}

function isProjectile(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    isPosition(value.pos) &&
    isVector(value.dir) &&
    isNumber(value.damage) &&
    isNumber(value.speed)
  );
}

function isHazard(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNumber(value.id) &&
    isMember(value.kind, HAZARD_KINDS) &&
    isPosition(value.pos) &&
    isNumber(value.turnsLeft) &&
    isNumber(value.damage) &&
    isNumber(value.createdAtAction) &&
    (value.owner === undefined || isMember(value.owner, HAZARD_OWNERS))
  );
}

function isCarePackage(value: unknown): boolean {
  return isRecord(value) && isNumber(value.id) && isPosition(value.pos);
}

function isPendingCarePackage(value: unknown): boolean {
  return (
    isRecord(value) &&
    isNumber(value.packageId) &&
    isPosition(value.pos) &&
    isNumber(value.dieId) &&
    isTacticIdArray(value.offers, COMMAND_IDS)
  );
}

function isTerrainTile(value: unknown): boolean {
  return isRecord(value) && isMember(value.kind, TERRAIN_KINDS) && isPosition(value.pos);
}

function isRackSlot(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.die === null || isNumber(value.die)) &&
    isNumber(value.fillTurns)
  );
}

function isGameState(value: unknown): value is GameState {
  if (!isRecord(value) || !isRecord(value.grid) || !isRecord(value.core)) {
    return false;
  }
  if (
    !isInteger(value.grid.cols) ||
    value.grid.cols <= 0 ||
    !isInteger(value.grid.rows) ||
    value.grid.rows <= 0 ||
    !isPosition(value.core.pos) ||
    !isNumber(value.core.hp) ||
    !isNumber(value.core.maxHp) ||
    !isNumber(value.core.deflectCharges)
  ) {
    return false;
  }
  if (
    !isNumber(value.seed) ||
    !isNumber(value.rngState) ||
    !isNumber(value.nextId) ||
    !isNumber(value.maxFieldDice) ||
    !isMember(value.mode, MODES) ||
    !isMember(value.phase, PHASES)
  ) {
    return false;
  }
  if (
    !Array.isArray(value.dice) ||
    !value.dice.every(isPlayerDie) ||
    !Array.isArray(value.enemies) ||
    !value.enemies.every(isEnemy) ||
    !Array.isArray(value.projectiles) ||
    !value.projectiles.every(isProjectile) ||
    !Array.isArray(value.hazards) ||
    !value.hazards.every(isHazard) ||
    !Array.isArray(value.carePackages) ||
    !value.carePackages.every(isCarePackage) ||
    !Array.isArray(value.terrain) ||
    !value.terrain.every(isTerrainTile) ||
    !Array.isArray(value.deploySpots) ||
    !value.deploySpots.every(isPosition) ||
    !Array.isArray(value.defeatedDiceCells) ||
    !value.defeatedDiceCells.every(isPosition)
  ) {
    return false;
  }
  if (
    value.pendingCarePackage !== null &&
    !isPendingCarePackage(value.pendingCarePackage)
  ) {
    return false;
  }
  if (
    !Array.isArray(value.rack) ||
    value.rack.length !== BALANCE.rackSlots ||
    !value.rack.every(isRackSlot)
  ) {
    return false;
  }
  if (
    !isTacticIdArray(value.catalysts, CATALYST_IDS) ||
    !isTacticIdArray(value.tempCatalysts, TEMP_CATALYST_IDS) ||
    !isTacticIdArray(value.pickHistory, ONE_TIME_TACTIC_IDS) ||
    !isTacticIdArray(value.tacticHistory, TACTIC_IDS)
  ) {
    return false;
  }
  if (
    !isRecord(value.catalystCounters) ||
    !isNumber(value.catalystCounters.leapfrogs) ||
    !isNumber(value.catalystCounters.merges) ||
    !isNumber(value.catalystCounters.heals) ||
    !isRecord(value.catalystWaveFlags) ||
    !isBoolean(value.catalystWaveFlags.airMailUsed) ||
    !isBoolean(value.catalystWaveFlags.coreBoostUsed) ||
    !isBoolean(value.catalystWaveFlags.cornerBastionUsed) ||
    !isBoolean(value.catalystWaveFlags.intoTheBreachUsed)
  ) {
    return false;
  }
  if (
    value.pendingTacticOffers !== null &&
    !isTacticIdArray(value.pendingTacticOffers, TACTIC_IDS)
  ) {
    return false;
  }
  if (
    !isNumber(value.actionsTaken) ||
    !isNumber(value.pendingWaveStunTurns) ||
    !isNumber(value.waveIndex) ||
    (value.spawnTurnsRemaining !== null && !isNumber(value.spawnTurnsRemaining)) ||
    !isBoolean(value.debugMode) ||
    !isBoolean(value.cantLose) ||
    !isBoolean(value.labMode) ||
    (value.puzzleId !== null && typeof value.puzzleId !== 'string') ||
    (value.puzzleTitle !== null && typeof value.puzzleTitle !== 'string') ||
    (value.puzzleDiceLost !== undefined && !isNumber(value.puzzleDiceLost))
  ) {
    return false;
  }
  if (value.phase === 'reward' && value.pendingTacticOffers === null) {
    return false;
  }
  if (value.pendingCarePackage !== null && value.phase !== 'playing') {
    return false;
  }
  return true;
}

function normalizeLoadedRunState(state: Record<string, unknown>): void {
  if (Array.isArray(state.dice)) {
    for (const die of state.dice) {
      if (!isRecord(die) || !isRecord(die.buffs)) {
        continue;
      }
      if (die.buffs.parryCharges === undefined) {
        die.buffs.parryCharges = 0;
      }
      if (die.buffs.tridentCharges === undefined) {
        die.buffs.tridentCharges = 0;
      }
      if (die.buffs.spinSlashCharges === undefined) {
        die.buffs.spinSlashCharges = 0;
      }
      if (die.buffs.cornerBastionGranted === undefined) {
        die.buffs.cornerBastionGranted = isNumber(die.buffs.cornerBastionArmor)
          ? die.buffs.cornerBastionArmor
          : 0;
      }
      delete die.buffs.cornerBastionArmor;
    }
  }
  if (
    isRecord(state.catalystWaveFlags) &&
    state.catalystWaveFlags.cornerBastionUsed === undefined
  ) {
    state.catalystWaveFlags.cornerBastionUsed = false;
  }
  if (
    isRecord(state.catalystWaveFlags) &&
    state.catalystWaveFlags.intoTheBreachUsed === undefined
  ) {
    state.catalystWaveFlags.intoTheBreachUsed = false;
  }
  if (isNumber(state.pendingWaveStunTurns) === false) {
    state.pendingWaveStunTurns = 0;
  }
  if (!Array.isArray(state.deploySpots)) {
    state.deploySpots = [];
  }
  if (!Array.isArray(state.defeatedDiceCells)) {
    state.defeatedDiceCells = [];
  }
  if (!Array.isArray(state.tacticHistory)) {
    state.tacticHistory = [
      ...(Array.isArray(state.catalysts) ? state.catalysts : []),
      ...(Array.isArray(state.tempCatalysts) ? state.tempCatalysts : []),
      ...(Array.isArray(state.pickHistory) ? state.pickHistory : []),
    ];
  }
}

export function saveRun(storage: RunStorage | null | undefined, state: GameState): boolean {
  if (!storage || state.phase === 'transition') {
    return false;
  }
  try {
    const payload: PersistedRun = { version: RUN_SAVE_VERSION, state };
    storage.setItem(RUN_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadRun(storage: RunStorage | null | undefined): GameState | null {
  if (!storage) {
    return null;
  }
  let raw: string | null;
  try {
    raw = storage.getItem(RUN_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      isRecord(parsed) &&
      parsed.version === RUN_SAVE_VERSION &&
      isRecord(parsed.state)
    ) {
      normalizeLoadedRunState(parsed.state);
      if (isGameState(parsed.state)) {
        return parsed.state;
      }
    }
  } catch {
    // Fall through to clear the unusable payload.
  }
  clearRun(storage);
  return null;
}

export function clearRun(storage: RunStorage | null | undefined): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(RUN_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private or embedded contexts.
  }
}

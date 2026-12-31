import type { TacticId } from '../game/tactics';
import { createSvgIcon } from './svgIcon';

export type BuffIconKey =
  | 'powerPersistent'
  | 'powerNext'
  | 'powerNextTurn'
  | 'rampage'
  | 'backstab'
  | 'armor'
  | 'deflect'
  | 'parry'
  | 'thorns'
  | 'resist'
  | 'stun'
  | 'leech'
  | 'stride'
  | 'diagonal'
  | 'pierce'
  | 'adjacent4'
  | 'adjacent8'
  | 'jump'
  | 'wildMerge'
  | 'extraAction'
  | 'heal'
  | 'carePackage'
  | 'levelUp'
  | 'fieldLimit';

/** Stroke-only 24x24 SVG path sets shared by the buff overlay and pick modal. */
export const BUFF_ICON_PATHS: Record<BuffIconKey, readonly string[]> = {
  powerPersistent: [
    'M14.5 3.5h6v6L9 21l-6-6 11.5-11.5Z',
    'M5 19 19 5',
    'M18.5 14.5v5M16 17h5',
  ],
  powerNext: ['M14.5 3.5h6v6L9 21l-6-6 11.5-11.5Z', 'M5 19 19 5'],
  powerNextTurn: [
    'M13 4h5v5L8 19l-5-5L13 4Z',
    'M4 19l4-4',
    'M18.5 14.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z',
    'M18.5 15.9v2l1.3.8',
  ],
  rampage: ['M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z'],
  backstab: ['M18.5 3.5 20.5 5.5 11 15l-2-2 9.5-9.5Z', 'M7 14l3 3', 'M4 20l4-4'],
  armor: ['M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z', 'M12 7v8', 'M8.5 10h7'],
  deflect: [
    'M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z',
    'M8.5 12l2.4 2.4 4.6-5',
  ],
  parry: [
    'M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z',
    'M8.5 13l4.8-3.5',
    'M11 8.5l2.8.8-.8 2.8',
  ],
  thorns: [
    'M12 3l2.3 5.7L20 4l-1.7 6.3L23 12l-4.7 1.7L20 20l-5.7-4.7L12 21l-2.3-5.7L4 20l1.7-6.3L1 12l4.7-1.7L4 4l5.7 4.7L12 3Z',
    'M12 8v8',
  ],
  resist: ['M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z', 'M8.5 12h7'],
  stun: ['M7 4h10M7 20h10', 'M8 4c0 4 8 4 8 8s-8 4-8 8', 'M16 4c0 4-8 4-8 8s8 4 8 8'],
  leech: [
    'M12 3c3.2 4.2 5.5 7.1 5.5 10.3A5.5 5.5 0 0 1 6.5 13.3C6.5 10.1 8.8 7.2 12 3Z',
    'M12 10v5M9.5 12.5h5',
  ],
  stride: ['M4 7l5 5-5 5', 'M11 7l5 5-5 5'],
  diagonal: ['M5 19 19 5', 'M11 5h8v8'],
  pierce: ['M4 12h13', 'M13 7l5 5-5 5', 'M5 8l3 4-3 4', 'M9 8l3 4-3 4'],
  adjacent4: [
    'M12 4v16',
    'M4 12h16',
    'M8.5 7.5 12 4l3.5 3.5',
    'M16.5 8.5 20 12l-3.5 3.5',
    'M8.5 16.5 12 20l3.5-3.5',
    'M7.5 8.5 4 12l3.5 3.5',
  ],
  adjacent8: [
    'M12 9V4',
    'M9 7l3-3 3 3',
    'M15 12h5',
    'M17 9l3 3-3 3',
    'M12 15v5',
    'M9 17l3 3 3-3',
    'M9 12H4',
    'M7 9l-3 3 3 3',
    'M14.5 9.5 18 6',
    'M14 6h4v4',
    'M14.5 14.5 18 18',
    'M18 14v4h-4',
    'M9.5 14.5 6 18',
    'M10 18H6v-4',
    'M9.5 9.5 6 6',
    'M10 6H6v4',
  ],
  jump: ['M5 19h14', 'M12 16V5', 'M7.5 9.5 12 5l4.5 4.5'],
  wildMerge: [
    'M4 6h6v12H4Z',
    'M14 6h6v12h-6Z',
    'M10 12h4',
    'M12.5 9.5 15 12l-2.5 2.5',
  ],
  extraAction: ['M13 2 4 14h7l-1 8 9-12h-7l1-8Z'],
  heal: [
    'M12 20s-7-4.2-7-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7 3.5C19 15.8 12 20 12 20Z',
    'M12 10v5M9.5 12.5h5',
  ],
  carePackage: ['M4 8l8-4 8 4v10l-8 4-8-4V8Z', 'M4 8l8 4 8-4', 'M12 12v10'],
  levelUp: ['M12 19V5', 'M6 11l6-6 6 6'],
  fieldLimit: [
    'M4 4h6v6H4Z',
    'M4 14h6v6H4Z',
    'M14 14h6v6h-6Z',
    'M17 4v6M14 7h6',
  ],
};

/** Card header icons for tactics whose primary effect is a recognizable buff type. */
export const TACTIC_BUFF_ICON: Record<TacticId, BuffIconKey> = {
  leapfrogMomentum: 'powerNext',
  leapfrogShockwave: 'powerNext',
  leapfrogVitality: 'heal',
  highGround: 'powerNext',
  highGuard: 'armor',
  formationDoctrine: 'powerPersistent',
  leapfrogMastery: 'stride',
  mergeMastery: 'powerNext',
  reaperDoctrine: 'powerNext',
  inspiringOrders: 'powerNext',
  reinforcements: 'levelUp',
  sixShooter: 'pierce',
  loneWolves: 'powerPersistent',
  packTactics: 'powerPersistent',
  scatteredSteps: 'diagonal',
  executionersChain: 'powerNext',
  bloodiedFury: 'powerNext',
  mergePulse: 'powerNextTurn',
  mergeBlast: 'rampage',
  rampage: 'rampage',
  counterweight: 'armor',
  soulHarvest: 'powerNext',
  deathThroes: 'powerNext',
  vengeance: 'powerNext',
  placementGuard: 'armor',
  opportunist: 'backstab',
  keenEdge: 'powerNext',
  corePlating: 'armor',
  heavyPips: 'powerPersistent',
  reinforcedPips: 'powerPersistent',
  titanPips: 'powerPersistent',
  lastStand: 'powerPersistent',
  woundedPips: 'powerPersistent',
  leapfrogStep: 'stride',
  leapfrogRelay: 'stride',
  waveRunner: 'stride',
  recoveryStride: 'stride',
  headStart: 'stun',
  killChain: 'stun',
  coreSurge: 'stun',
  coreStride: 'stride',
  cornerStride: 'stride',
  cornerCut: 'diagonal',
  sidestepGuard: 'armor',
  mergeDeflect: 'deflect',
  cornerPocket: 'powerNext',
  killersStride: 'stride',
  intimidatingKill: 'stun',
  coreSentinel: 'armor',
  brawler: 'powerNext',
  toeToToe: 'armor',
  pressForward: 'stride',
  intoTheBreach: 'stun',
  combatExperience: 'levelUp',
  waveMending: 'heal',
  supplyDrop: 'carePackage',
  leapfrogLine: 'pierce',
  mergeLine: 'pierce',
  deathBlast: 'rampage',
  formation: 'wildMerge',
  siegeTower: 'rampage',
  shieldWall: 'armor',
  battleSquare: 'powerNextTurn',
  encircle: 'rampage',
  cornerBastion: 'armor',
  cornerMight: 'powerNextTurn',
  strideBy: 'stride',
  salvage: 'extraAction',
  giantSlayer: 'powerNext',
  coreRetribution: 'rampage',
  patientEdge: 'powerNext',
  skyDive: 'stride',
  emberTrail: 'rampage',
  giantLeap: 'jump',
  airMail: 'carePackage',
  leapfrogRhythm: 'stride',
  coreBoost: 'levelUp',
  concussiveMerge: 'stun',
  tempering: 'armor',
  linkedPips: 'pierce',
  toppling: 'rampage',
  shoulderGuard: 'armor',
  centerpiece: 'powerNext',
  concussiveShock: 'stun',
  rollCall: 'levelUp',
  coreCannon: 'pierce',
  freshRoll: 'powerNext',
  drillSergeant: 'powerNext',
  leapfrogGambit: 'levelUp',
  leapfrogAttack: 'powerNext',
  mendingEdge: 'powerNext',
  cauterizingPulse: 'rampage',
  renewal: 'stun',
  overflow: 'armor',
  secondWind: 'powerNext',
  sanguinePact: 'powerNext',
  extendedPierce: 'pierce',
  platedEdge: 'armor',
  tridentStrike: 'pierce',
  spinSlash: 'rampage',
  outpost: 'fieldLimit',
  slipstream: 'stride',
  brutality: 'stun',
  battleFocus: 'resist',
  shatterplate: 'powerNext',
  thornplate: 'armor',
  barbedShell: 'thorns',
  spikedPlating: 'thorns',
  brambleBurst: 'thorns',
  doubleTrouble: 'wildMerge',
  warDrums: 'powerNextTurn',
  razorPlate: 'armor',
  warpath: 'powerPersistent',
  ironhide: 'resist',
  sanguineRite: 'leech',
  battleCry: 'powerNext',
  bulwark: 'armor',
  aegis: 'deflect',
  fieldMending: 'heal',
  staggeringBlow: 'stun',
  leechingStrike: 'leech',
  backstab: 'backstab',
  freshEdge: 'powerNext',
  sharpenedPips: 'powerNext',
  rally: 'powerNext',
  fieldPromotion: 'levelUp',
  windStep: 'stride',
  longReach: 'diagonal',
  piercingTips: 'pierce',
  holdTheLine: 'armor',
  lastPush: 'powerNext',
  cleanSlate: 'levelUp',
  dirtySlate: 'powerNext',
  airDrop: 'carePackage',
  wildMerge: 'wildMerge',
  corneredFury: 'powerNext',
  phalanx: 'armor',
  barbedParry: 'parry',
  cleric: 'powerPersistent',
  warden: 'resist',
  mender: 'heal',
  forgemaster: 'levelUp',
  martyr: 'rampage',
  beacon: 'stride',
  timekeeper: 'stun',
  rackSurge: 'extraAction',
  loadedDice: 'levelUp',
  coreDeflect: 'deflect',
  fieldRepair: 'heal',
  tacticalReserve: 'stun',
  rackTune: 'levelUp',
  fieldExpansion: 'fieldLimit',
};

export function createBuffIcon(key: BuffIconKey, className?: string): SVGSVGElement {
  return createSvgIcon(BUFF_ICON_PATHS[key], className);
}

export interface TacticTextSegment {
  text: string;
  icon?: BuffIconKey;
}

interface KeywordRule {
  icon: BuffIconKey;
  pattern: RegExp;
}

const KEYWORD_RULES: readonly KeywordRule[] = [
  { icon: 'adjacent4', pattern: /\b4-adjacent\b/gi },
  { icon: 'adjacent8', pattern: /\b8-adjacent\b/gi },
  { icon: 'wildMerge', pattern: /\bWild\s+Merge\b/gi },
  { icon: 'jump', pattern: /\bLeapfrogs?\b/gi },
  { icon: 'stride', pattern: /\b(?:\d+\s+)?Stride(?:\s+(?:\d+|charge|move))?\b/gi },
  { icon: 'diagonal', pattern: /\b(?:\d+\s+)?diagonal(?:-attack)?(?:\s+charge)?\b/gi },
  { icon: 'pierce', pattern: /\b(?:\d+\s+)?Pierce(?:\s+(?:\d+|charge))?\b/gi },
  { icon: 'deflect', pattern: /\b(?:\d+\s+)?Deflect(?:\s+(?:×\s*)?\d+)?\b/gi },
  { icon: 'parry', pattern: /\b(?:\d+\s+)?Parry(?:\s+charges?)?\b/gi },
  { icon: 'thorns', pattern: /\bThorns\b/gi },
  { icon: 'powerNext', pattern: /(?:[+-]\d+\s+)?\bpower\b(?:\s+[+-]\d+)?/gi },
  { icon: 'backstab', pattern: /(?:[+-]\d+\s+)?\bbackstab\b/gi },
  { icon: 'stun', pattern: /\bStun(?:\s+\d+)?\b/gi },
  { icon: 'leech', pattern: /(?:[+-]\d+\s+)?\bleech\b/gi },
  { icon: 'heal', pattern: /\bheal(?:s|ed|ing)?(?:\s+\d+\s+HP)?\b/gi },
  { icon: 'resist', pattern: /\b(?:\d+\s+)?Resist(?:\s+\d+)?\b/gi },
  { icon: 'armor', pattern: /\b(?:\d+\s+)?Armor(?:\s+\d+)?\b/gi },
];

interface KeywordMatch {
  index: number;
  length: number;
  text: string;
  icon: BuffIconKey;
}

export function tokenizeTacticDescription(description: string): TacticTextSegment[] {
  const segments: TacticTextSegment[] = [];
  let cursor = 0;
  while (cursor < description.length) {
    let best: KeywordMatch | null = null;
    for (const rule of KEYWORD_RULES) {
      rule.pattern.lastIndex = cursor;
      const match = rule.pattern.exec(description);
      if (!match || match[0].length === 0) {
        continue;
      }
      const candidate: KeywordMatch = {
        index: match.index,
        length: match[0].length,
        text: match[0],
        icon: rule.icon,
      };
      if (
        !best ||
        candidate.index < best.index ||
        (candidate.index === best.index && candidate.length > best.length)
      ) {
        best = candidate;
      }
    }
    if (!best) {
      break;
    }
    if (best.index > cursor) {
      segments.push({ text: description.slice(cursor, best.index) });
    }
    segments.push({ text: best.text, icon: best.icon });
    cursor = best.index + best.length;
  }
  if (cursor < description.length) {
    segments.push({ text: description.slice(cursor) });
  }
  return segments;
}

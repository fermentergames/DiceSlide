import type { TacticId } from '../game/tactics';

export type BuffIconKey =
  | 'powerPersistent'
  | 'powerNext'
  | 'powerNextTurn'
  | 'rampage'
  | 'backstab'
  | 'block'
  | 'ward'
  | 'stagger'
  | 'leech'
  | 'stride'
  | 'diagonal'
  | 'pierce'
  | 'jump'
  | 'armor'
  | 'wildMerge';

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
  block: ['M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z'],
  ward: [
    'M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z',
    'M8.5 12l2.4 2.4 4.6-5',
  ],
  stagger: ['M7 4h10M7 20h10', 'M8 4c0 4 8 4 8 8s-8 4-8 8', 'M16 4c0 4-8 4-8 8s8 4 8 8'],
  leech: [
    'M12 3c3.2 4.2 5.5 7.1 5.5 10.3A5.5 5.5 0 0 1 6.5 13.3C6.5 10.1 8.8 7.2 12 3Z',
    'M12 10v5M9.5 12.5h5',
  ],
  stride: ['M4 7l5 5-5 5', 'M11 7l5 5-5 5'],
  diagonal: ['M5 19 19 5', 'M11 5h8v8'],
  pierce: ['M4 12h13', 'M13 7l5 5-5 5', 'M5 8l3 4-3 4', 'M9 8l3 4-3 4'],
  jump: ['M5 19h14', 'M12 16V5', 'M7.5 9.5 12 5l4.5 4.5'],
  armor: ['M12 3l7 3v5c0 4.5-2.8 7.7-7 9-4.2-1.3-7-4.5-7-9V6l7-3Z', 'M12 7v8', 'M8.5 10h7'],
  wildMerge: [
    'M4 6h6v12H4Z',
    'M14 6h6v12h-6Z',
    'M10 12h4',
    'M12.5 9.5 15 12l-2.5 2.5',
  ],
};

/** Card header icons for tactics whose primary effect is a recognizable buff type. */
export const TACTIC_BUFF_ICON: Partial<Record<TacticId, BuffIconKey>> = {
  battleCry: 'powerNext',
  freshEdge: 'powerNext',
  sharpenedPips: 'powerNext',
  rally: 'powerNext',
  rampage: 'rampage',
  bulwark: 'block',
  placementGuard: 'block',
  aegis: 'ward',
  coreWard: 'ward',
  windStep: 'stride',
  leapfrogStep: 'stride',
  leapfrogRelay: 'stride',
  waveRunner: 'stride',
  recoveryStride: 'stride',
  coreStride: 'stride',
  cornerStride: 'stride',
  longReach: 'diagonal',
  cornerCut: 'diagonal',
  piercingTips: 'pierce',
  backstab: 'backstab',
  leechingStrike: 'leech',
  staggeringBlow: 'stagger',
  sidestepGuard: 'block',
  mergeWard: 'ward',
  cornerPocket: 'powerNext',
  killersStride: 'stride',
  intimidatingKill: 'stagger',
  coreSentinel: 'block',
  brawler: 'powerNext',
  toeToToe: 'block',
  pressForward: 'stride',
  holdTheLine: 'block',
  lastPush: 'powerNext',
  wildMerge: 'wildMerge',
  warpath: 'powerPersistent',
  ironhide: 'armor',
  sanguineRite: 'leech',
};

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createBuffIcon(key: BuffIconKey, className?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (className) {
    svg.setAttribute('class', className);
  }
  for (const pathData of BUFF_ICON_PATHS[key]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
  }
  return svg;
}

export interface TacticTextSegment {
  text: string;
  icon?: BuffIconKey;
}

const DESCRIPTION_ICON_TERMS: readonly {
  term: string;
  icon: BuffIconKey;
  exactCase?: string;
}[] = [
  { term: 'backstab', icon: 'backstab' },
  { term: 'diagonal', icon: 'diagonal' },
  { term: 'pierce', icon: 'pierce' },
  { term: 'stride', icon: 'stride' },
  { term: 'block', icon: 'block', exactCase: 'Block' },
  { term: 'power', icon: 'powerNext' },
  { term: 'ward', icon: 'ward' },
];

const DESCRIPTION_ICON_LOOKUP = new Map(
  DESCRIPTION_ICON_TERMS.map(({ term, icon, exactCase }) => [term, { icon, exactCase }]),
);

const DESCRIPTION_ICON_PATTERN = new RegExp(
  `\\b(${DESCRIPTION_ICON_TERMS.map(({ term }) => term)
    .sort((a, b) => b.length - a.length)
    .join('|')})\\b`,
  'gi',
);

export function tokenizeTacticDescription(description: string): TacticTextSegment[] {
  const segments: TacticTextSegment[] = [];
  let cursor = 0;
  DESCRIPTION_ICON_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DESCRIPTION_ICON_PATTERN.exec(description)) !== null) {
    const index = match.index;
    if (index > cursor) {
      segments.push({ text: description.slice(cursor, index) });
    }
    const word = match[0];
    const matched = DESCRIPTION_ICON_LOOKUP.get(word.toLowerCase());
    const icon =
      matched && (matched.exactCase === undefined || word === matched.exactCase)
        ? matched.icon
        : undefined;
    segments.push(icon ? { text: word, icon } : { text: word });
    cursor = index + word.length;
  }
  if (cursor < description.length) {
    segments.push({ text: description.slice(cursor) });
  }
  return segments;
}

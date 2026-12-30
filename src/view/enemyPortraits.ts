import type { EnemyKind } from '../game/types';
import { COLORS, ENEMY_LOOKS } from './theme';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  return node;
}

function bodyShape(
  tag: 'circle' | 'ellipse' | 'path' | 'rect',
  attrs: Record<string, string | number>,
  fill: string,
  stroke: string = COLORS.ink,
  strokeWidth = 2,
): SVGElement {
  return svgNode(tag, {
    ...attrs,
    fill,
    stroke,
    'stroke-width': strokeWidth,
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  });
}

function appendEyes(
  svg: SVGSVGElement,
  options: { cy?: number; spread?: number; r?: number; pupil?: number } = {},
): void {
  const cy = options.cy ?? 16.2;
  const spread = options.spread ?? 3.8;
  const r = options.r ?? 2.35;
  const pupil = options.pupil ?? 1.05;
  const eyes = svgNode('g', {});
  for (const cx of [16 - spread, 16 + spread]) {
    eyes.append(
      svgNode('circle', { cx, cy, r, fill: COLORS.white }),
      svgNode('circle', { cx: cx + 0.2, cy: cy + 0.25, r: pupil, fill: COLORS.ink }),
    );
  }
  svg.append(eyes);
}

function appendGrunt(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.grunt;
  svg.append(bodyShape('circle', { cx: 16, cy: 16.8, r: 9 }, look.fill));
  appendEyes(svg, { cy: 16.4 });
}

function appendRunner(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.runner;
  svg.append(bodyShape('ellipse', { cx: 16, cy: 16.8, rx: 7.3, ry: 10 }, look.fill));
  appendEyes(svg, { cy: 16.2, spread: 3.2, r: 2.1, pupil: 0.95 });
}

function appendCrawler(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.crawler;
  svg.append(
    bodyShape('ellipse', { cx: 16, cy: 19, rx: 9, ry: 6.2 }, look.fill),
    bodyShape('circle', { cx: 10.8, cy: 12.6, r: 2.4 }, look.dark, COLORS.ink, 1.8),
    bodyShape('circle', { cx: 21.2, cy: 12.6, r: 2.4 }, look.dark, COLORS.ink, 1.8),
  );
  appendEyes(svg, { cy: 19, spread: 3.1, r: 1.95, pupil: 0.85 });
}

function appendBrute(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.brute;
  svg.append(
    bodyShape('circle', { cx: 10.4, cy: 8.4, r: 2.7 }, look.fill),
    bodyShape('circle', { cx: 21.6, cy: 8.4, r: 2.7 }, look.fill),
    bodyShape('rect', { x: 7.2, y: 8.4, width: 17.6, height: 18.1, rx: 9 }, look.fill),
  );
  appendEyes(svg, { cy: 16.6 });
}

function appendDasher(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.dasher;
  svg.append(
    bodyShape('path', { d: 'M16 5.5Q25 16.5 16 27.5Q7 16.5 16 5.5Z' }, look.fill),
  );
  appendEyes(svg, { cy: 16.3, spread: 3.2, r: 2.1, pupil: 0.95 });
}

function appendStriker(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.striker;
  svg.append(
    bodyShape('path', { d: 'M16 5.8L27 16.5L16 27.2L5 16.5Z' }, look.fill),
  );
  appendEyes(svg, { cy: 16.3, spread: 3.4, r: 2.15, pupil: 0.98 });
}

function appendGunner(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.gunner;
  svg.append(
    bodyShape('rect', { x: 6.5, y: 8, width: 17.5, height: 17.5, rx: 8 }, look.fill),
    bodyShape('rect', { x: 21.2, y: 14.2, width: 8.3, height: 4.8, rx: 2.2 }, look.dark, COLORS.ink, 1.8),
  );
  appendEyes(svg, { cy: 16.5, spread: 3.6, r: 2.2, pupil: 1 });
}

function appendLauncher(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.launcher;
  svg.append(
    bodyShape('rect', { x: 6.5, y: 8.7, width: 18, height: 17, rx: 8 }, look.fill),
    bodyShape('circle', { cx: 22.7, cy: 12.4, r: 3.2 }, look.dark, COLORS.ink, 1.8),
  );
  appendEyes(svg, { cy: 18.2, spread: 3.6, r: 2.1, pupil: 0.95 });
}

function appendTorch(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.torch;
  svg.append(
    bodyShape('circle', { cx: 16, cy: 17.8, r: 8.7 }, look.fill),
    bodyShape('path', { d: 'M16 3.2Q20.2 8 16 11.4Q11.8 8 16 3.2Z' }, COLORS.fire, COLORS.ink, 1.5),
  );
  appendEyes(svg, { cy: 17.6, spread: 3.6, r: 2.2, pupil: 1 });
}

function appendToxic(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.toxic;
  svg.append(
    bodyShape('circle', { cx: 16, cy: 17.7, r: 8.8 }, look.fill),
    bodyShape('circle', { cx: 22.6, cy: 8.2, r: 2.2 }, COLORS.poison, COLORS.ink, 1.4),
    bodyShape('circle', { cx: 26.1, cy: 12.4, r: 1.6 }, COLORS.poison, COLORS.ink, 1.2),
  );
  appendEyes(svg, { cy: 17.5, spread: 3.6, r: 2.15, pupil: 0.98 });
}

function appendBombDropper(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.bombDropper;
  svg.append(
    bodyShape('path', { d: 'M19.6 11.1Q22.8 8.7 21.2 4.8', fill: 'none' }, 'none', COLORS.ink, 2),
    bodyShape('circle', { cx: 21.6, cy: 4.4, r: 1.8 }, COLORS.sunny, COLORS.ink, 1.2),
    bodyShape('circle', { cx: 16, cy: 18.2, r: 8.7 }, look.fill),
  );
  appendEyes(svg, { cy: 18, spread: 3.6, r: 2.15, pupil: 0.98 });
}

function appendFlameThrower(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.flameThrower;
  svg.append(
    bodyShape('path', { d: 'M15.2 3.3Q18.9 7.7 15.2 10.8Q11.5 7.7 15.2 3.3Z' }, COLORS.fire, COLORS.ink, 1.5),
    bodyShape('rect', { x: 6, y: 9, width: 18, height: 17, rx: 8 }, look.fill),
    bodyShape('rect', { x: 21, y: 15, width: 8.3, height: 4.7, rx: 2.2 }, look.dark, COLORS.ink, 1.8),
  );
  appendEyes(svg, { cy: 17.5, spread: 3.5, r: 2.15, pupil: 0.98 });
}

function appendTrident(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.trident;
  svg.append(
    bodyShape('circle', { cx: 16, cy: 16.8, r: 8.8 }, look.fill),
    bodyShape(
      'path',
      {
        d: 'M11.5 11.5V18M16 10.3V20.4M20.5 11.5V18M11.5 17.9Q16 22.1 20.5 17.9',
        fill: 'none',
      },
      'none',
      look.dark,
      2.1,
    ),
  );
  appendEyes(svg, { cy: 14.8, spread: 3.1, r: 1.9, pupil: 0.85 });
}

function appendCross(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.cross;
  svg.append(
    bodyShape('circle', { cx: 16, cy: 16.8, r: 8.8 }, look.fill),
    bodyShape('path', { d: 'M16 10V23.4M9.6 16.8H22.4', fill: 'none' }, 'none', look.dark, 2.4),
  );
  appendEyes(svg, { cy: 16.8, spread: 3.7, r: 2.2, pupil: 1 });
}

function appendMother(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.mother;
  svg.append(bodyShape('rect', { x: 7, y: 8.4, width: 18, height: 17.2, rx: 8 }, look.fill));
  for (const [cx, cy, r] of [
    [10.5, 21.4, 1.65],
    [21.7, 21, 1.75],
    [11.8, 11.6, 1.55],
    [21.1, 11.2, 1.65],
  ] as const) {
    svg.append(bodyShape('circle', { cx, cy, r }, COLORS.card, COLORS.ink, 1.2));
  }
  appendEyes(svg, { cy: 16.5, spread: 3.5, r: 2.15, pupil: 0.98 });
}

function appendTeleporter(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.teleporter;
  svg.append(
    bodyShape('circle', { cx: 16, cy: 16.8, r: 8.7 }, look.fill),
    bodyShape(
      'ellipse',
      { cx: 16, cy: 16.8, rx: 6.3, ry: 2.7, transform: 'rotate(36 16 16.8)' },
      'none',
      look.dark,
      1.9,
    ),
    bodyShape(
      'ellipse',
      { cx: 16, cy: 16.8, rx: 6.3, ry: 2.7, transform: 'rotate(-36 16 16.8)' },
      'none',
      look.dark,
      1.9,
    ),
  );
  appendEyes(svg, { cy: 16.5, spread: 3.3, r: 2.05, pupil: 0.94 });
}

function appendRhino(svg: SVGSVGElement): void {
  const look = ENEMY_LOOKS.rhino;
  svg.append(
    bodyShape('rect', { x: 4.5, y: 11.2, width: 21, height: 13.2, rx: 6 }, look.fill),
    bodyShape('path', { d: 'M23.4 13.2L29.2 7.4L26.7 14.3Z' }, COLORS.card, COLORS.ink, 1.8),
  );
  appendEyes(svg, { cy: 17.2, spread: 3.5, r: 2.15, pupil: 0.98 });
}

function appendEnemyFigure(svg: SVGSVGElement, kind: EnemyKind): void {
  switch (kind) {
    case 'grunt':
      appendGrunt(svg);
      break;
    case 'runner':
      appendRunner(svg);
      break;
    case 'crawler':
      appendCrawler(svg);
      break;
    case 'brute':
      appendBrute(svg);
      break;
    case 'dasher':
      appendDasher(svg);
      break;
    case 'striker':
      appendStriker(svg);
      break;
    case 'gunner':
      appendGunner(svg);
      break;
    case 'launcher':
      appendLauncher(svg);
      break;
    case 'torch':
      appendTorch(svg);
      break;
    case 'toxic':
      appendToxic(svg);
      break;
    case 'bombDropper':
      appendBombDropper(svg);
      break;
    case 'flameThrower':
      appendFlameThrower(svg);
      break;
    case 'trident':
      appendTrident(svg);
      break;
    case 'cross':
      appendCross(svg);
      break;
    case 'mother':
      appendMother(svg);
      break;
    case 'teleporter':
      appendTeleporter(svg);
      break;
    case 'rhino':
      appendRhino(svg);
      break;
  }
}

export function createEnemyPortrait(kind: EnemyKind, className?: string): SVGSVGElement {
  const svg = svgNode('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true', focusable: 'false' });
  if (className) {
    svg.setAttribute('class', className);
  }
  svg.dataset.kind = kind;
  appendEnemyFigure(svg, kind);
  return svg;
}

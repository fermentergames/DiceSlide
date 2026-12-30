import { createSvgIcon } from './svgIcon';

export type UiIconKey = 'attack' | 'hp' | 'speed' | 'die' | 'core' | 'enemy';

export const UI_ICON_PATHS: Record<UiIconKey, readonly string[]> = {
  attack: ['M18.5 3.5 20.5 5.5 11 15l-2-2 9.5-9.5Z', 'M7 14l3 3', 'M4 20l4-4'],
  hp: [
    'M12 20s-7-4.2-7-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7 3.5C19 15.8 12 20 12 20Z',
    'M12 10v5M9.5 12.5h5',
  ],
  speed: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 7v5l3 2'],
  die: [
    'M5 5h14v14H5Z',
    'M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01',
  ],
  core: ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z', 'M12 8v8M8 12h8'],
  enemy: [
    'M12 3a8 8 0 0 0-8 8c0 3 1.6 5.2 4 6.4V20h8v-2.6c2.4-1.2 4-3.4 4-6.4a8 8 0 0 0-8-8Z',
    'M9 11h.01M15 11h.01M9.5 15.5h5',
  ],
};

export function createUiIcon(key: UiIconKey, className?: string): SVGSVGElement {
  return createSvgIcon(UI_ICON_PATHS[key], className);
}

export function isUiIconKey(key: string): key is UiIconKey {
  return Object.prototype.hasOwnProperty.call(UI_ICON_PATHS, key);
}

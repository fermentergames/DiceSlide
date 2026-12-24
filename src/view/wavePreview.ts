import { ENEMY_STATS } from '../game/balance';
import type { EnemyPreviewEntry, NextWavePreview } from '../game/wavePreview';
import { createEnemyPortrait } from './enemyPortraits';
import { buildEnemyKindTooltip, type Tooltip } from './tooltip';

function createChip(entry: EnemyPreviewEntry, tooltip: Tooltip): HTMLLIElement {
  const stats = ENEMY_STATS[entry.kind];
  const tooltipContent = buildEnemyKindTooltip(entry.kind, {
    count: entry.count,
    hp: entry.hp,
    attack: entry.attack,
    elite: entry.elite,
  });
  const ariaLabel = `${tooltipContent.title}${entry.elite ? ' (boss)' : ''}: HP ${
    entry.hp
  }, attack ${entry.attack}, acts every ${stats.speed} turns. ${tooltipContent.note?.text ?? ''}`;

  const chip = document.createElement('li');
  chip.className = `wave-preview-chip${entry.elite ? ' is-elite' : ''}`;
  chip.dataset.kind = entry.kind;
  chip.tabIndex = 0;
  chip.setAttribute('aria-label', ariaLabel);
  chip.append(
    createEnemyPortrait(entry.kind, 'wave-preview-portrait'),
    Object.assign(document.createElement('span'), {
      className: 'wave-preview-count',
      textContent: `×${entry.count}`,
    }),
  );
  if (entry.elite) {
    const eliteStar = document.createElement('span');
    eliteStar.className = 'wave-preview-elite';
    eliteStar.setAttribute('aria-hidden', 'true');
    eliteStar.textContent = '★';
    chip.append(eliteStar);
  }

  let hovered = false;
  let focused = false;
  const show = (): void => {
    tooltip.showForRect(tooltipContent, chip.getBoundingClientRect());
  };
  const hideIfIdle = (): void => {
    if (!hovered && !focused) {
      tooltip.hide();
    }
  };
  chip.addEventListener('pointerenter', () => {
    hovered = true;
    show();
  });
  chip.addEventListener('pointerleave', () => {
    hovered = false;
    hideIfIdle();
  });
  chip.addEventListener('focus', () => {
    focused = true;
    show();
  });
  chip.addEventListener('blur', () => {
    focused = false;
    hideIfIdle();
  });
  return chip;
}

export function createWavePreviewElement(preview: NextWavePreview, tooltip: Tooltip): HTMLElement {
  const section = document.createElement('section');
  section.className = `wave-preview${preview.isBoss ? ' is-boss' : ''}`;
  section.setAttribute('aria-label', `Next wave: ${preview.label}`);

  const head = document.createElement('div');
  head.className = 'wave-preview-head';
  const title = document.createElement('h3');
  title.className = 'wave-preview-title';
  title.textContent = 'Next up:';
  const caption = document.createElement('span');
  caption.className = 'wave-preview-caption';
  caption.textContent = preview.label;
  head.append(title, caption);

  const list = document.createElement('ul');
  list.className = 'wave-preview-list';
  list.setAttribute('aria-label', `Enemies in ${preview.label}`);
  for (const entry of preview.enemies) {
    list.append(createChip(entry, tooltip));
  }

  section.append(head, list);
  return section;
}

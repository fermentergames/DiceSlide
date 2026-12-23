import { createBuffIcon, tokenizeTacticDescription, type BuffIconKey } from './buffIcons';

export function renderBuffKeyword(text: string, icon: BuffIconKey): HTMLSpanElement {
  const keyword = document.createElement('span');
  keyword.className = 'tactic-keyword';
  keyword.dataset.key = icon;
  keyword.append(createBuffIcon(icon, 'tactic-keyword-icon'), document.createTextNode(text));
  return keyword;
}

export function buildTacticDescription(description: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const segment of tokenizeTacticDescription(description)) {
    if (segment.icon) {
      fragment.append(renderBuffKeyword(segment.text, segment.icon));
    } else {
      fragment.append(document.createTextNode(segment.text));
    }
  }
  return fragment;
}

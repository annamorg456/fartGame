// ANIME2 (SPEC §46.2): the project style (`render.style`). One undo step; Standard is stored as absent, so a project
// that never chose a style keeps exactly the document it had (§46.0).
import type { StyleId } from '../../../style/registry.ts';
import type { Command } from '../../store.ts';

const LABELS: Readonly<Record<StyleId, string>> = { standard: 'Standard', anime: 'Anime' };

export const setRenderStyle: Command<{ style: StyleId }> = {
  type: 'render/setStyle',
  label: ({ style }) => `Render style: ${LABELS[style] ?? style}`,
  apply: (doc, { style }) => {
    if (style === 'standard') delete doc.render.style;
    else doc.render.style = style;
  },
};

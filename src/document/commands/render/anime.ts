// ANIME2 (SPEC §46.3, §46.4): the Anime settings (`render.anime`). A patch merges into the current settings (absent =
// the defaults) and the result is parsed by the settings schema; settings equal to the defaults are stored as absent.
// Slider drags coalesce per field (`coalesce`), so one drag is one undo step.
import { type AnimeSettingsPatch, applyAnimePatch, resolveAnimeSettings, storedAnimeSettings } from '../../../style/anime/settings.ts';
import type { Command } from '../../store.ts';
import { plain } from '../timeline/keys.ts';

export const setAnimeSettings: Command<{ patch: AnimeSettingsPatch; label?: string; coalesce?: string }> = {
  type: 'render/setAnime',
  label: ({ label }) => label ?? 'Change the Anime settings',
  coalesceKey: ({ coalesce }) => (coalesce ? `render-anime:${coalesce}` : undefined),
  apply: (doc, { patch }) => {
    const next = applyAnimePatch(resolveAnimeSettings(doc.render.anime), patch);
    const stored = storedAnimeSettings(next);
    if (stored) doc.render.anime = plain(stored);
    else delete doc.render.anime;
  },
};

// Project style actions (ANIME2, SPEC §46.2): Properties → Scene → Render style. Each is one command (one undo step);
// slider drags coalesce per field. Choosing a project style also shows it in the viewport (that part is editor state).
// ANIME3: the Outliner's Style row selects the Anime panel (`STYLE_SELECTION`, like the Lighting row); while the
// panel's Light group is open the viewport shows the key light gizmo (editor state, `keyGizmo`).
// ANIME4: per-object outline overrides (Properties → the Anime group of characters, props and blankets).
import { create } from 'zustand';
import { setAnimeSettings } from '../document/commands/render/anime.ts';
import { setRenderStyle } from '../document/commands/render/style.ts';
import { setStyleOverrides } from '../document/commands/styleOverrides.ts';
import type { Id } from '../document/types.ts';
import type { OutlineOverridePatch } from '../style/outline.ts';
import { docs } from '../document/store.ts';
import type { AnimeSettingsPatch } from '../style/anime/settings.ts';
import type { StyleId } from '../style/registry.ts';
import { projectStyleOf } from '../style/resolve.ts';
import { setViewStyle } from './viewStyle.ts';
import { editor } from './editorStore.ts';

/** Selection id of the Style row (Outliner) in the editor selection. Never a document entity id. */
export const STYLE_SELECTION = '@style';

/** Shows the Anime style panel in Properties. */
export function selectStyle(): void {
  editor.select([STYLE_SELECTION]);
}

/** Editor state: how many open Light groups ask for the key gizmo (never saved). */
export const useKeyGizmo = create<{ shown: number }>(() => ({ shown: 0 }));

/** An open Light group shows the gizmo until the returned function runs (the group folds or unmounts). */
export function showKeyGizmo(): () => void {
  useKeyGizmo.setState((s) => ({ shown: s.shown + 1 }));
  return () => useKeyGizmo.setState((s) => ({ shown: Math.max(0, s.shown - 1) }));
}

export function setProjectStyle(style: StyleId): void {
  if (projectStyleOf(docs.store.getState().doc.render) === style) return;
  docs.dispatch(setRenderStyle, { style });
  setViewStyle(style);
}

/** One anime settings change; `coalesce` names the dragged field so a drag is one undo step. */
export function setAnime(patch: AnimeSettingsPatch, label?: string, coalesce?: string): void {
  docs.dispatch(setAnimeSettings, { patch, ...(label ? { label } : {}), ...(coalesce ? { coalesce } : {}) });
}

/** ANIME4: one change to the outline override of characters, props or blankets (`null` = back to Auto). */
export function setOutlineOverride(ids: Id[], outline: OutlineOverridePatch | null, coalesce?: string): void {
  docs.dispatch(setStyleOverrides, { ids, outline, ...(coalesce ? { coalesce } : {}) });
}

// The viewport style (ANIME2, SPEC §46.2): editor state, never saved and never in Undo (§46.0). The toolbar's Style
// switch and its shortcut set it; a style switch is a heavy change (new materials, a different light setup), so it
// runs behind the viewport loading screen. A newly opened project (open, new, template, restore) starts in its
// project style. Solid always draws Standard (the profile resolves it, src/style/resolve.ts).
import { docs } from '../document/store.ts';
import { qualityActions, qualityStore } from '../quality/index.ts';
import { STYLES, type StyleId } from '../style/registry.ts';
import { projectStyleOf } from '../style/resolve.ts';
import { withSceneLoading } from '../viewport/loading/sceneLoading.ts';

/** The style chosen for the viewport (Solid still draws Standard). */
export function viewStyle(): StyleId {
  return qualityStore.getState().style;
}

/** Switches the viewport style behind the loading screen (nothing in the document changes). */
export function setViewStyle(style: StyleId): void {
  if (viewStyle() === style) return;
  void withSceneLoading(`${STYLES[style].label} style`, () => qualityActions.setStyle(style));
}

/** The shortcut: Standard ↔ Anime. */
export function toggleViewStyle(): void {
  setViewStyle(viewStyle() === 'anime' ? 'standard' : 'anime');
}

/** Opening a project (a load that clears the history) puts the viewport in the project's style. */
export function installViewStyle(): () => void {
  qualityActions.setStyle(projectStyleOf(docs.store.getState().doc.render));
  return docs.store.subscribe((state, prev) => {
    // A load-time amend (LGT1 upgrades, CLIP2 re-fixes) keeps the document's meta object: same project.
    if (state.origin !== 'load' || state.doc.meta === prev.doc.meta) return;
    qualityActions.setStyle(projectStyleOf(state.doc.render));
  });
}

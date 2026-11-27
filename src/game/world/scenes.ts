// Swapping the live scene (docs/GAME_PLAN.md §12.3): free roam, a cut scene and a session are each their own document
// built by the kit. Every one keeps the same room pieces (one slug) and character ids, so the viewport keeps them
// loaded; the lights of the current document carry over when the room and the preset match (no dark frame while the
// preset lights would be made again). Cut scenes and sessions play through the scene-camera view.
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { houseStream } from '../../viewport/room/houseStream.ts';
import type { SceneDoc } from '../../document/types.ts';
import { resetCollide } from './collide.ts';

export function loadScene(next: SceneDoc): void {
  const prev = docs.store.getState().doc;
  if (prev.room?.assetId === next.room?.assetId && prev.lighting.presetId === next.lighting.presetId && prev.lighting.presetLights) {
    for (const id of prev.order) {
      const e = prev.entities[id];
      if (e?.kind !== 'light') continue;
      next.entities[id] = e;
      if (!next.order.includes(id)) next.order.push(id);
    }
    next.lighting = { ...next.lighting, presetLights: true, lamps: { ...prev.lighting.lamps } };
  }
  playback.pause();
  docs.load(next);
  playback.seek(0);
  resetCollide();
  // Free roam goes everywhere: every room loads now (the studio streams the far rooms in later, one at a time).
  houseStream.releaseAll();
}

/** Plays the loaded document through its camera track from the start. */
export function playFilm(openingCameraId: string): void {
  editor.set({ sceneView: true, lookThrough: openingCameraId });
  playback.seek(0);
  playback.play();
}

/** Back to the game's own camera (free roam). */
export function stopFilm(): void {
  editor.set({ sceneView: false, lookThrough: null });
}

/** Looks through one camera and holds it (the session's POV), or back to the track (null). */
export function holdCamera(cameraId: string | null, trackCameraId: string): void {
  if (cameraId) editor.set({ sceneView: false, lookThrough: cameraId });
  else editor.set({ sceneView: true, lookThrough: trackCameraId });
}

/** The playhead has reached the end of the document's timeline. */
export function filmEnded(): boolean {
  const { time, playing } = playback.get();
  return !playing || time >= docs.store.getState().doc.timeline.duration - 0.05;
}

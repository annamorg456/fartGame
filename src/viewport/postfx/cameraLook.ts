// Which camera drives the look of the frame (SPEC §34.4, LGT2): exposure, white balance, bloom and grading come from
// the camera being looked through (the rig switches it at the camera track's cuts, so keyed exposure works across
// cuts). From the editor view, Final (and renders of the editor view) use the scene camera at the playhead; Preview
// and Solid stay neutral so editing is never dark. Values are the keyed ones at the playhead.
import { sceneCameraAt } from '../../app/cameraActions.ts';
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { CameraEntity } from '../../document/types.ts';

export function drivingCamera(fromEditorView: boolean): CameraEntity | null {
  const scene = sceneAtPlayhead();
  const id = editor.get().lookThrough ?? (fromEditorView ? sceneCameraAt(scene, playback.get().time) : null);
  const entity = id ? scene.entities[id] : undefined;
  return entity?.kind === 'camera' ? entity : null;
}

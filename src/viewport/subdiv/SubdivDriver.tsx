// SMOOTH1 (SPEC §5.9): picks every character's subdivision level each frame and runs its deform and stencil passes
// right before the scene renders (after posing, attachments and the camera rig; before the soft-particle prepass and
// the composer). Editor: on-screen size with hysteresis and geomorphing, the scene triangle budget and the
// per-character Detail override. Offline renders and viewport Final: fixed levels from the quality's Character detail.
// PERF4 (SPEC §45.4): the editor measures a character in drawing-buffer pixels (its height on screen; 0 when its
// posed-bone sphere is outside the view), its automatic rule stops at the profile's subdivMaxLevel (1 in Preview and
// Solid; Detail = High still shows level 2), characters whose inputs did not change skip their passes, smooth views
// draw compact indexes, and character meshes get bone bounds and culling in every pass. Renders keep renderLod, every
// pass every frame and culling off.
// PERF10 (SPEC §45.10): inside a render session the render policy wins over the dev `forced` level, and every shown
// character drawn below its requested level holds the render back (readiness check 'subdivision').
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import {
  type Camera, Frustum, Matrix4, type Object3D, OrthographicCamera, PerspectiveCamera, Sphere, Vector2, Vector3,
} from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { type SmoothPassOptions, smoothPassStats, SUBDIV_SOURCE_LAYER } from '../../character/subdiv/deformPass.ts';
import {
  applyBudget, type BudgetItem, editorLodPx, type Level, type LodChoice, renderLod, type RenderDetail, screenFraction, withOverride,
} from '../../character/subdiv/lod.ts';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { applyCharacterCulling } from '../culling/characterCulling.ts';
import { characterParts, characterSphere } from '../culling/characterBounds.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { gpuTimer } from '../perf/gpuTimer.ts';
import { subdivFrameStats } from './stats.ts';
import { measureSteps } from '../frames/measureSteps.ts';
import { activeRenderProfile } from '../../quality/index.ts';
import { registerReadiness } from '../../export/readiness.ts';
import { cellCulling } from '../room/cellCulling.ts';
import { setFoldDetail } from '../../character/materials/foldShader.ts';

const center = new Vector3();
const worldScale = new Vector3();
const bufferSize = new Vector2();
const sphere = new Sphere();
const frustum = new Frustum();
const viewProjection = new Matrix4();
const shownLevel = new Map<Id, Level>();
let forced: Level | null = null;

/** Dev/QA only: every character at one level (null = the normal rules). */
export function forceSubdivLevel(level: Level | null): void {
  forced = level;
}


/** Dev/QA only: level and drawn triangles of every character. */
export function subdivStats(): Array<{ id: Id; level: Level; triangles: number }> {
  return [...characterRuntimes.entries()].map(([id, runtime]) => ({ id, level: shownLevel.get(id) ?? 0, triangles: runtime.triangles }));
}

/** The fixed Character detail in effect (offline render or viewport Final), or null for the editor's distance rule. */
export function activeRenderDetail(): RenderDetail | null {
  // PERF1: the quality profile decides (render session: its preset's; Final: the export quality's; else null).
  return currentQualitySettings().characterDetail;
}

function shownInScene(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return object.parent !== null;
}

function fractionOnScreen(runtime: CharacterRuntime, camera: Camera): { fraction: number; distance: number } {
  const pelvis = runtime.boneWorld('pelvis');
  if (pelvis) pelvis.getWorldPosition(center);
  else runtime.root.getWorldPosition(center);
  const distance = center.distanceTo(camera.position);
  const scale = runtime.root.getWorldScale(worldScale).y || 1;
  const height = runtime.height * (scale / (runtime.root.scale.y || 1));
  if (camera instanceof PerspectiveCamera) return { fraction: screenFraction(height, distance, camera.fov, camera.zoom), distance };
  if (camera instanceof OrthographicCamera) return { fraction: (height * camera.zoom) / Math.max(1e-3, camera.top - camera.bottom), distance };
  return { fraction: 0, distance };
}

/** PERF4: false when the character's posed-bone sphere lies outside the camera's view (behind it included). */
function inView(runtime: CharacterRuntime): boolean {
  const { bones } = characterParts(runtime);
  if (bones.length === 0) return true;
  return frustum.intersectsSphere(characterSphere(bones, sphere));
}

interface Item extends BudgetItem {
  id: Id;
  runtime: CharacterRuntime;
  offScreen: boolean;
}

export function SubdivDriver() {
  const raycaster = useThree((s) => s.raycaster);
  useEffect(() => {
    // Smoothed characters draw their subdivided copies; picking still hits the skinned source on this layer.
    raycaster.layers.enable(SUBDIV_SOURCE_LAYER);
  }, [raycaster]);

  useEffect(() => registerReadiness({
    id: 'subdivision',
    state: () => {
      const { waiting, failed } = subdivFrameStats;
      if (failed > 0) return { fail: `the smooth surface of ${failed} character mesh${failed === 1 ? '' : 'es'} could not be built` };
      return waiting > 0 ? { wait: `smoothing ${waiting} character mesh${waiting === 1 ? '' : 'es'}` } : null;
    },
  }), []);

  useTimedFrame('SMOOTH1', ({ gl, camera }) => {
    // PERF6: the cloth sampler's measure steps draw nothing (the next normal frame runs the passes it needs).
    if (measureSteps.active) return;
    const profile = currentQualitySettings();
    // CLOTH3: garment fold detail by on-screen size (a shared uniform: no recompile).
    setFoldDetail(profile.foldDetail);
    const policy = profile.characterDetail;
    const session = activeRenderProfile() !== null;
    const doc = docs.store.getState().doc;
    const items: Item[] = [];
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const bufferHeight = gl.getDrawingBufferSize(bufferSize).y;
    for (const [id, runtime] of characterRuntimes.entries()) {
      // The passes read the bones' world matrices: make them final for this frame.
      runtime.root.updateWorldMatrix(true, true);
      const { fraction, distance } = fractionOnScreen(runtime, camera);
      const entity = doc.entities[id];
      const override = entity?.kind === 'character' ? entity.detail : undefined;
      let choice: LodChoice;
      let offScreen = false;
      if (forced !== null && !session) choice = { level: forced, morph: 1 };
      else if (policy) choice = renderLod(policy, fraction, override);
      else {
        // HOUSE3: a character in rooms the view does not draw (cell culling) is off screen too.
        offScreen = !inView(runtime) || cellCulling.characterCulledNow(id);
        const editor = editorLodPx(shownLevel.get(id) ?? 0, offScreen ? 0 : fraction * bufferHeight, profile.subdivMaxLevel);
        shownLevel.set(id, editor.level);
        // Detail = High asks for full detail at any distance; off screen nothing shows, so it waits too.
        choice = offScreen ? editor : withOverride(editor, override);
      }
      items.push({ id, runtime, choice: { ...choice }, distance, cost: runtime.detailCost, offScreen });
    }
    // B18: the adaptive ladder shrinks the budget (steps 3 and 4).
    if (!policy && forced === null) applyBudget(items, profile.subdivBudget);
    const passes: SmoothPassOptions = { skipUnchanged: profile.subdivSkipUnchanged, compact: profile.compactIndex };
    const previous = gl.getRenderTarget();
    smoothPassStats.reset();
    const stats = subdivFrameStats;
    stats.characters = items.length;
    stats.level1 = stats.level2 = stats.offScreen = stats.triangles = stats.waiting = stats.failed = 0;
    gpuTimer.push('SMOOTH1');
    for (const item of items) {
      item.runtime.setDetail(item.choice.level, item.choice.morph);
      if (item.choice.level > 0 && shownInScene(item.runtime.root)) {
        item.runtime.renderSmooth(gl, passes);
        const short = item.runtime.detailShortfall();
        stats.waiting += short.waiting;
        stats.failed += short.failed;
      }
      if (item.choice.level === 1) stats.level1++;
      if (item.choice.level === 2) stats.level2++;
      if (item.offScreen) stats.offScreen++;
      stats.triangles += item.runtime.triangles;
    }
    gpuTimer.pop();
    stats.ran = smoothPassStats.ran;
    stats.skipped = smoothPassStats.skipped;
    gl.setRenderTarget(previous);
    // PERF4: after the views exist for this frame and the bones are final.
    applyCharacterCulling(profile.characterCulling);
    for (const id of shownLevel.keys()) if (!characterRuntimes.get(id)) shownLevel.delete(id);
  }, 0.85);

  return null;
}

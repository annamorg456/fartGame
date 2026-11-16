// Prank props in the viewport each frame (SPEC §23, P4), after the characters are posed and placed (AttachmentSync)
// and before the emitters draw (0.5):
// - a seated whoopee cushion follows its furniture's under slot (4 cm lower when hidden) and plays its squash/deflate
//   morphs from scene time (derived and manual triggers, the pressed intervals), so scrubbing repeats them exactly;
// - held props follow their character's hand, the clothespin its nose;
// - a stink bomb shows its broken parts from its first trigger on;
// - active air freshener sprays publish their repulsors to the particle shaders (§22.5).
// A prop being dragged with the gizmo is left alone until it is dropped.
import { type Material, type Mesh, type Object3D } from 'three';
import { useAssets } from '../../app/assets.ts';
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { prankState } from '../../app/prankActions.ts';
import { docs } from '../../document/store.ts';
import type { PropEntity, SceneDoc } from '../../document/types.ts';
import { cushionMorphs, cushionWorld } from '../../interaction/pranks/cushion.ts';
import { eventWindow } from '../../particles/events.ts';
import { type Repulsor, sprayRepulsor } from '../../particles/repulsor.ts';
import { setRepulsors } from '../../particles/systems.ts';
import { gizmo, rootOf } from '../objects.ts';
import { heldFrame, nozzleDirection, nozzleFrame, scratchFrame } from './prankFrames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

const frame = scratchFrame();
const nozzle = scratchFrame();

/** Stink bomb parts by material name: the intact vial, and what shows once it broke. */
const BROKEN_MATERIALS = new Set(['shards', 'puddle']);
const INTACT_MATERIALS = new Set(['glass', 'liquid', 'cork']);

const meshCache = new WeakMap<Object3D, Mesh[]>();
function meshesOf(root: Object3D): Mesh[] {
  let list = meshCache.get(root);
  if (list && list.length > 0) return list;
  list = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) list?.push(o as Mesh);
  });
  meshCache.set(root, list);
  return list;
}

const materialName = (mesh: Mesh): string => (Array.isArray(mesh.material) ? (mesh.material[0] as Material | undefined)?.name : mesh.material.name) ?? '';

function setMorph(mesh: Mesh, name: string, value: number): void {
  const index = mesh.morphTargetDictionary?.[name];
  if (index !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = value;
}

function placeOnSeat(doc: SceneDoc, prop: PropEntity, group: Object3D): void {
  const seat = prop.prank?.seat;
  if (!seat) return;
  const furniture = doc.entities[seat.targetId];
  const target = rootOf(seat.targetId);
  if (furniture?.kind !== 'prop' || !target) return;
  const def = useAssets.getState().registry?.get(furniture.assetId)?.anchors?.find((a) => a.id === seat.anchor);
  if (!def) return;
  target.updateWorldMatrix(true, false);
  const { position, quaternion } = cushionWorld(target.matrixWorld, def, prop.prank?.hidden ?? false);
  group.position.copy(position);
  group.quaternion.copy(quaternion);
  group.updateMatrixWorld(true);
}

function placeHeld(prop: PropEntity, group: Object3D): void {
  const holder = prop.prank?.holder;
  if (!holder || !heldFrame(holder.characterId, holder.socket, frame)) return;
  group.position.set(...frame.position);
  group.quaternion.set(...frame.quaternion);
  group.updateMatrixWorld(true);
}

export function PrankSync() {
  useTimedFrame('pranks', () => {
    const doc = docs.store.getState().doc;
    const t = playback.get().time;
    const dragging = gizmo.hot ? new Set(editor.get().selection) : null;
    const state = prankState(doc);
    const repulsors: Repulsor[] = [];
    for (const id of doc.order) {
      const prop = doc.entities[id];
      if (prop?.kind !== 'prop' || !prop.prank) continue;
      const group = rootOf(id);
      if (!group) continue;
      const kind = prop.prank.kind;
      // P7: the gas mask and its hose end are placed by GasMaskView; §49.4 the leash handle by LeashView.
      if (!dragging?.has(id) && kind !== 'gasmask' && kind !== 'hoseend' && kind !== 'leash') {
        if (prop.prank.seat) placeOnSeat(doc, prop, group);
        else if (prop.prank.holder) placeHeld(prop, group);
      }
      const events = doc.timeline.tracks[id]?.events ?? [];
      if (kind === 'cushion') {
        const timeline = state.timelines.get(id) ?? { triggers: events.map((e) => e.t), pressed: [] };
        const m = cushionMorphs(timeline, t, prop.prank.hidden);
        for (const mesh of meshesOf(group)) {
          setMorph(mesh, 'squash', m.squash);
          setMorph(mesh, 'deflate', m.deflate);
        }
      } else if (kind === 'stinkbomb') {
        const broken = events.some((e) => e.t <= t);
        for (const mesh of meshesOf(group)) {
          const name = materialName(mesh);
          if (BROKEN_MATERIALS.has(name)) mesh.visible = broken;
          else if (INTACT_MATERIALS.has(name)) mesh.visible = !broken;
        }
      } else if (kind === 'freshener' && events.length > 0 && nozzleFrame(id, kind, nozzle)) {
        const direction = nozzleDirection(nozzle, kind);
        for (const e of events) {
          const [start, end] = eventWindow(e);
          if (t < start || t > end + 3) continue;
          const r = sprayRepulsor(nozzle.position, direction, t, e.t, e.duration ?? prop.prank.sprayDuration);
          if (r) repulsors.push(r);
        }
      }
    }
    repulsors.sort((a, b) => b.strength - a.strength);
    setRepulsors(repulsors);
  }, 0.2);
  return null;
}

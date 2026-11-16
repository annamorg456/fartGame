// Bed-action body adaptation in the live scene (SPEC §28.4, BL2): after a character in a bed action is posed and
// placed (AttachmentSync), its pelvis moves so the torso rests on the mattress (follow-up #44: by its trunk skin as
// posed now, bedRest.ts; the torso capsules are the fallback) and the head reaches the pillow area, the upper spine
// bends the head onto the pillow, and the feet are planted on the floor with the two-bone IK while the action stands or
// sits on the edge. Weights follow the action's windows (bedActions.ts). No React.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { supportOfBed } from '../../app/blanketActions.ts';
import { bedAdaptation } from '../../blanket/bedAdapt.ts';
import { bedRestPoints } from '../../blanket/bedRest.ts';
import { windowWeight } from '../../blanket/bedActions.ts';
import { bedStateAt } from '../../blanket/bedOverlay.ts';
import type { Capsule } from '../../character/proxy/capsules.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { applyTwoBone, rotateWorld } from '../../interaction/ik/twoBone.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { softBedSink } from '../soft/softSink.ts';

/** Ankle joint height over the sole when standing (rest skeletons: 0.07 m), times the body's height scale. */
const ANKLE = 0.07;
/** Feet within this of the floor are left alone; feet higher than PLANT_RANGE are lifted on purpose (steps, jumps). */
const TOLERANCE = 0.015;
const PLANT_RANGE = 0.07;

const inverse = new Matrix4();
const p = new Vector3();
const delta = new Vector3();

function toBedSpace(capsules: readonly Capsule[], m: Matrix4): Capsule[] {
  return capsules.map((c) => {
    const a = p.set(...c.a).applyMatrix4(m);
    const ax: [number, number, number] = [a.x, a.y, a.z];
    const b = p.set(...c.b).applyMatrix4(m);
    return { ...c, a: ax, b: [b.x, b.y, b.z] };
  });
}

/** Adapts one character's pose to its bed action at scene time t (no-op when it is in none). */
export function adaptBedPose(id: Id, scene: SceneDoc, t: number): void {
  const state = bedStateAt(scene, id, t);
  if (!state) return;
  const runtime = characterRuntimes.get(id);
  const bed = rootOf(state.entry.bedId);
  const rest = supportOfBed(state.entry.bedId, scene.entities);
  if (!runtime || !bed || !rest) return;
  // QR8 (§43.8): the torso sinks into a soft mattress by the body's weight.
  const character = scene.entities[id];
  const sink = softBedSink(scene, state.entry.bedId, character?.kind === 'character' ? character : undefined);
  const support = sink > 0 ? { ...rest, top: rest.top - sink } : rest;
  const { adapt } = state.entry.action;
  const weights = { pelvis: windowWeight(adapt.pelvis, state.local), pillow: windowWeight(adapt.pillow, state.local) };
  const feet = windowWeight(adapt.feet, state.local);
  if (weights.pelvis === 0 && weights.pillow === 0 && feet === 0) return;
  bed.updateWorldMatrix(true, false);
  runtime.root.updateMatrixWorld(true);

  if (weights.pelvis > 0 || weights.pillow > 0) {
    inverse.copy(bed.matrixWorld).invert();
    // Follow-up #44: the torso rests by its trunk skin as posed now (bedRest.ts); the capsules are the fallback.
    const result = bedAdaptation({
      capsules: toBedSpace(runtime.proxy.capsules(), inverse), rest: bedRestPoints(runtime.body, inverse), support, weights,
    });
    const pelvis = runtime.boneWorld('pelvis');
    if (pelvis?.parent && (result.lift !== 0 || result.shiftZ !== 0)) {
      // Bed-space move → world → the pelvis parent's space.
      delta.set(0, result.lift, result.shiftZ).transformDirection(bed.matrixWorld).multiplyScalar(Math.hypot(result.lift, result.shiftZ));
      pelvis.getWorldPosition(p).add(delta);
      pelvis.position.copy(pelvis.parent.worldToLocal(p));
      pelvis.updateMatrixWorld(true);
    }
    const chest = runtime.boneWorld('spine_03');
    const head = runtime.boneWorld('head');
    if (chest && head && Math.abs(result.headLift) > 1e-4) {
      const from = head.getWorldPosition(new Vector3()).sub(chest.getWorldPosition(p));
      const to = from.clone().add(new Vector3(0, 1, 0).transformDirection(bed.matrixWorld).multiplyScalar(result.headLift));
      rotateWorld(chest, new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()));
    }
  }

  if (feet > 0) {
    const floor = bed.getWorldPosition(p).y;
    const ankle = floor + ANKLE * runtime.root.scale.x;
    for (const side of ['l', 'r'] as const) {
      const thigh = runtime.boneWorld(`thigh_${side}`);
      const calf = runtime.boneWorld(`calf_${side}`);
      const foot = runtime.boneWorld(`foot_${side}`);
      if (!thigh || !calf || !foot) continue;
      const at = foot.getWorldPosition(new Vector3());
      const off = at.y - ankle;
      if (Math.abs(off) <= TOLERANCE || off > PLANT_RANGE) continue;
      applyTwoBone(thigh, calf, foot, [at.x, ankle, at.z], feet);
    }
  }
}

// Where a character's hips are on a bed, from the document alone (SPEC §38.2, BL3): the trapped-gas derivation needs it
// at every fart's time, so it cannot read the live pose (that only exists at the playhead). The estimate follows the
// attachment: the anchor's frame (family override applied), the placement offset, and per-family hips offsets of the
// authored lying clips; bed actions use their authored frames and lying windows. Pure: no three.js.
import type { CharacterEntity } from '../document/types.ts';
import type { BedAction } from './bedActions.ts';
import type { Hips } from './trappedGas.ts';

type Vec3 = [number, number, number];

/** What the estimate needs from a manifest anchor (bed-local). */
export interface HipsAnchor {
  id: string;
  type: string;
  position: Vec3;
  rotationYDeg: number;
  surfaceHeight: number;
  families?: Record<string, { position?: Vec3 | undefined; rotationYDeg?: number | undefined }> | undefined;
}

/**
 * Hips relative to the attach point per pose family, in the attach frame [left, up, forward] (the authored clips:
 * lying on the back the seat point is the mid back and the feet point forward; on the side it is the hip; face down it
 * is the chest and the feet point backward; kneeling the knees, the hips above and forward of them).
 */
const FAMILY_HIPS: Readonly<Record<string, Vec3>> = {
  'lay-back': [0, 0.1, 0.24],
  'lay-side': [0, 0.14, 0],
  'lay-front': [0, 0.1, -0.36],
  // BLQ3: the low search pose (cov_kneel_foot_search): the hips forward of the knees, 33 cm up.
  kneel: [0, 0.33, 0.28],
  sit: [0, 0.1, -0.05],
  'sit-cross-legged': [0, 0.1, 0],
  'sit-legs-dangling': [0, 0.1, -0.05],
  'crouch-inside': [0, 0.3, 0],
};

/** Bed actions: the lying pelvis in the get-in anchor frame (bed/lie_l_*.json: 2 cm toward the foot, 57 cm in). */
const BED_LIE_PELVIS: Vec3 = [0.02, 0.62, 0.57];

/** A point in a yawed frame: position + left·x + up·y + forward·z (left = (cos θ, 0, −sin θ), forward = (sin θ, 0, cos θ)). */
export function framePoint(position: Vec3, yawDeg: number, local: Vec3): Vec3 {
  const th = (yawDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  return [position[0] + local[0] * c + local[2] * s, position[1] + local[1], position[2] - local[0] * s + local[2] * c];
}

/** True while a bed action has its character lying in bed (after the lie-down of a get-in, before the rise of a get-out). */
export function lyingInAction(action: BedAction, local: number, during: boolean): boolean {
  if (action.kind === 'get_in') return !during || local >= action.adapt.pelvis[1];
  if (action.kind === 'cover') return true;
  return during && local < action.adapt.pelvis[2];
}

/**
 * Bed-space hips of a character evaluated at some time, or null when it is not on this bed. `bedState` is the bed
 * action it is in then (bedOverlay `bedStateAt`), if any.
 */
export function hipsEstimate(character: CharacterEntity, bedId: string, anchors: readonly HipsAnchor[],
  bedState?: { action: BedAction; local: number; during: boolean } | null): Hips | null {
  const a = character.attachment;
  if (!a || a.target.type !== 'object' || a.target.id !== bedId) return null;
  if (bedState && bedState.action.kind !== 'cover') {
    if (!lyingInAction(bedState.action, bedState.local, bedState.during)) return null;
    const anchor = anchors.find((x) => x.id === bedState.action.anchor);
    if (!anchor) return null;
    const pelvis: Vec3 = bedState.action.side === 'l' ? BED_LIE_PELVIS : [-BED_LIE_PELVIS[0], BED_LIE_PELVIS[1], BED_LIE_PELVIS[2]];
    // The clip's x is the character's left (toward the foot on the left side), its z is forward (into the bed).
    const [x, y, z] = framePoint(anchor.position, anchor.rotationYDeg, pelvis);
    return { x, y, z };
  }
  let position: Vec3;
  let yaw: number;
  if (a.anchor === 'auto') {
    if (!a.autoFrame) return null;
    position = a.autoFrame.position;
    const f = a.autoFrame.forward;
    yaw = (Math.atan2(f[0], f[2]) * 180) / Math.PI;
  } else {
    const anchor = anchors.find((x) => x.id === a.anchor);
    if (!anchor) return null;
    if (anchor.type === 'get_in_l' || anchor.type === 'get_in_r') return null;
    const family = anchor.families?.[a.pose];
    position = family?.position ?? anchor.position;
    yaw = family?.rotationYDeg ?? anchor.rotationYDeg;
  }
  // The placement offset and yaw (§33.2), then the family's hips offset in the turned frame.
  const point = framePoint(position, yaw, a.offset);
  const local = FAMILY_HIPS[a.pose] ?? [0, 0.1, 0];
  const [x, y, z] = framePoint(point, yaw + a.rotationDeg.yaw, local);
  return { x, y, z };
}

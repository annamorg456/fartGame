// The contact planes of an anchor (FLESH1, SPEC §39.2; CLIP2, SPEC §41), in the anchor's attach frame: the seat or
// mattress top, and the backrest behind a sitter. The soft tissue, the hair push and the hair chains read them
// (viewport/softTissue/contactSources.ts places them in the world).
// Film fix F08: a head box's lying anchor (`headInside`) has a backrest that is not a wall to lean on: it is the notch
// plane, where the contact solver puts the neck so the head passes through it into the box. As a contact plane it
// stood across the neck facing the feet and pushed every hair vertex of the head inside the box (within 18 cm, the hair
// plane fade) back out onto it: his short hair lay round his chin and his skull looked bald. Such an anchor gets no
// backrest plane; the box's own planes (its cushion and walls, contactSources.ts headBoxPlanes) hold the hair.
// Pure: no three.js.
import type { AnchorDef } from '../anchors.ts';

type Vec3 = [number, number, number];

export interface AnchorPlane {
  /** A point on the plane (attach frame). */
  point: Vec3;
  /** Its outward normal (attach frame). */
  normal: Vec3;
  /** Half-width of the pressed area (m). */
  extent: number;
  source: 'surface' | 'backrest';
}

/** The anchor's planes; `surfaceY` is its surface height in the attach frame (anchors.ts surfaceInFrame). */
export function anchorContactPlanes(def: Pick<AnchorDef, 'type' | 'backrest' | 'headInside'>, surfaceY: number): AnchorPlane[] {
  const out: AnchorPlane[] = [];
  const lying = def.type.startsWith('lie');
  if (def.type !== 'lean' && def.type !== 'stand_facing') out.push({ point: [0, surfaceY, 0], normal: [0, 1, 0], extent: lying ? 1.1 : 0.45, source: 'surface' });
  if (def.backrest && !def.headInside) out.push({ point: [0, 0.3, -def.backrest.offset], normal: [0, 0, 1], extent: 0.45, source: 'backrest' });
  return out;
}

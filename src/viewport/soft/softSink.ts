// How far an attached character sinks into soft furniture (SPEC §43.8, QR8): the support under its anchor (seat
// cushion, mattress, bean bag) × the prop's amount × the body's weight. The contact solver puts the seat that much
// lower (anchorWorld.ts contactOf), the Fit layer measures the sunk height (fitSupport.ts) and lets the back press into
// a back cushion, bed actions lower the mattress top (bedAdaptation.ts), and a head on a pillow sinks into it. No React.
import type { CharacterEntity, Id, PropEntity, SceneDoc } from '../../document/types.ts';
import type { AnchorDef } from '../../interaction/anchors.ts';
import { bodyMass, seatSink } from '../../rooms/soft/deform.ts';
import { KIND_SINK, softAmountOf, softProfileFor, type SoftProfile, supportAt } from '../../rooms/soft/regions.ts';

/** The soft profile and amount of a prop (null when it is rigid or switched off). */
export function softPropOf(doc: SceneDoc, id: Id | undefined): { prop: PropEntity; profile: SoftProfile; amount: number } | null {
  const prop = id ? doc.entities[id] : undefined;
  if (prop?.kind !== 'prop') return null;
  const profile = softProfileFor(prop.assetId);
  const amount = softAmountOf(prop);
  return profile && amount > 0 ? { prop, profile, amount } : null;
}

/** The sink of a character on a predefined anchor of a soft prop (m; 0 on rigid supports). */
export function softSinkFor(doc: SceneDoc, entity: CharacterEntity, def: AnchorDef | null): number {
  const target = entity.attachment?.target;
  if (!def || target?.type !== 'object') return 0;
  const soft = softPropOf(doc, target.id);
  if (!soft) return 0;
  const support = supportAt(soft.profile, [def.position[0] ?? 0, def.surfaceHeight, def.position[2] ?? 0]);
  return support ? seatSink(support.kind, support.softness, bodyMass(entity.body), soft.amount) : 0;
}

/** How far a seated character's back presses into the back cushion of the prop it sits on (m; 0 without one). */
export function softBackSink(doc: SceneDoc, entity: CharacterEntity): number {
  const target = entity.attachment?.target;
  const soft = target?.type === 'object' ? softPropOf(doc, target.id) : null;
  const back = soft?.profile.regions.find((r) => r.kind === 'backCushion');
  return soft && back ? seatSink('backCushion', back.softness, bodyMass(entity.body), soft.amount) : 0;
}

/** The mattress sink of a character in a bed action on bed `bedId` (m). */
export function softBedSink(doc: SceneDoc, bedId: Id, entity: CharacterEntity | undefined): number {
  const soft = softPropOf(doc, bedId);
  if (!soft || !entity) return 0;
  const mattress = soft.profile.regions.find((r) => r.kind === 'mattress');
  return mattress ? seatSink('mattress', mattress.softness, bodyMass(entity.body), soft.amount) : 0;
}

/** How far a head sinks into the pillows of prop `id` (m; 0 without soft pillows). */
export function softHeadSink(doc: SceneDoc, id: Id | undefined): number {
  const soft = softPropOf(doc, id);
  const pillow = soft?.profile.regions.find((r) => r.kind === 'pillow');
  return soft && pillow ? KIND_SINK.pillow * pillow.softness * soft.amount : 0;
}

/**
 * How deep any body may sink into a prop (m): its softest support at the heaviest body (CLIP1's scan treats overlaps
 * that deep as the piece's give, not clipping). 0 for rigid or switched-off pieces.
 */
export function softGive(prop: PropEntity): number {
  const profile = softProfileFor(prop.assetId);
  const amount = softAmountOf(prop);
  if (!profile || !(amount > 0)) return 0;
  let give = 0;
  for (const r of profile.regions) give = Math.max(give, seatSink(r.kind, r.softness, 1.9, amount));
  return give + 0.01;
}

/** True when the prop asset has soft parts (the Properties section shows). */
export const hasSoftParts = (assetId: string): boolean => softProfileFor(assetId) !== null;

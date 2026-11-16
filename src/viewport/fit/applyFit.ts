// The Fit layer in the live scene (SPEC §43.1, QR1): after an attached character is posed, placed and adapted to its
// bed action (AttachmentSync), its legs, back and arms adapt to what it sits on (seat height, depth, backrest,
// armrests; walls inside boxes), lying bodies fit the surface length (fitLying.ts) and riders straddle the character
// under them (fitRide.ts). Everything is derived from the clip pose, the document and the support at the frame, so it
// is deterministic; CLIP1's Contact fix runs after it. Off, scaled or overridden per character (Placement → Fit).
// Keyed timeline blocks on the base layer fade it out, upper-layer blocks and hand props leave the arms alone
// (follow-up #44: every block the character plays, derived ones included, and per arm: fitBlocks.ts; a lying loop in
// place on open floor keeps it: keepsLyingFit). No React.
import { bedStateAt } from '../../blanket/bedOverlay.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Sex } from '../../animation/clips/catalog.ts';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import type { AttachmentPose } from '../../interaction/attachment/model.ts';
import { sitHandTarget } from '../../interaction/fit/arms.ts';
import { backFit, NECK_COUNTER, SLOUCH_FLEX, SPINE_SHARES } from '../../interaction/fit/back.ts';
import { fitOf, type LegMode } from '../../interaction/fit/layer.ts';
import { type Support, toWorld, type Vec3 } from '../../interaction/fit/support.ts';
import { seatPointOf } from '../gizmo/attachmentSpace.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import type { Side } from '../../interaction/fit/legs.ts';
import { armJoints, dist, type FitContext, fitLegs, holdingHand, restingWeight, SIDES, smoothstep } from './fitContext.ts';
import { fadeUnder, type FitArm, idleCover, keepsLyingFit, measureClipArms, playedBlocksById } from './fitBlocks.ts';
import { useAssets } from '../../app/assets.ts';
import { loadClip } from '../../animation/clips/loader.ts';
import { levelLegs, lieFit, lyingTilt } from './fitLying.ts';
import { keepLimbsInside } from './fitInside.ts';
import { rideFit } from './fitRide.ts';
import { bendAboutLeft, ikChain, jointAt, leanPelvis, relaxHand, seatCapsules, seatSpaceOf } from './fitRig.ts';
import { isHollowTarget, supportFor } from './fitSupport.ts';
import { softBackSink, softSinkFor } from '../soft/softSink.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';
import { type FitArmStatus, fitState } from './fitStatus.ts';
import { transitionBlocks } from '../../animation/polish/transitions.ts';
import { docs } from '../../document/store.ts';
import { transitionsOf } from '../polish/transitionsOf.ts';
import { lifeBlocks } from '../life/lifePlan.ts';
import { performanceBlocksById } from '../fartPerformance/performancesOf.ts';

export { fitState };

const SIT: ReadonlySet<AttachmentPose> = new Set(['sit', 'sit-cross-legged', 'sit-legs-dangling']);
const LIE_POSTURE: Partial<Record<AttachmentPose, string>> = { 'lay-back': 'lie_back', 'lay-front': 'lie_front', 'lay-side': 'lie_side' };
const LIE: ReadonlySet<AttachmentPose> = new Set(Object.keys(LIE_POSTURE) as AttachmentPose[]);

/** A layer's blocks the character plays: as its view published them, else the stored, transition, life and fart ones. */
function layerBlocks(scene: SceneDoc, id: Id, layer: 'base' | 'upper'): readonly ClipBlock[] {
  const played = playedBlocksById.get(id);
  if (played) return played[layer] ?? [];
  const stored = scene.timeline.tracks[id]?.layers?.[layer] ?? [];
  // QR4: the life layer's base and upper fidgets count too.
  const life = lifeBlocks.get(id)?.[layer] ?? [];
  // QR6: and the fart performances' gestures (the arms let go of the armrests while the hands go to the hips).
  const perf = layer === 'upper' ? performanceBlocksById.get(id)?.upper ?? [] : [];
  return layer === 'base' ? [...stored, ...transitionBlocks(transitionsOf(docs.store.getState().doc, id)), ...life] : [...stored, ...life, ...perf];
}

/** 1 → 0 while a base block plays at t (ramps at its ends), but those `keeps` leaves to the Fit. */
function baseFade(scene: SceneDoc, id: Id, t: number, keeps?: (b: ClipBlock) => boolean): number {
  const all = layerBlocks(scene, id, 'base');
  const blocks = keeps ? all.filter((b) => !keeps(b)) : all;
  return blocks.length ? fadeUnder(blocks, t) : 1;
}

/** True for a clip of a lying posture (lie_back, lie_front, lie_side). */
function lyingClip(clipId: string): boolean {
  return useAssets.getState().registry?.get(clipId)?.clip?.posture?.startsWith('lie_') ?? false;
}

/** The base blocks a lying body on open floor (lieFit's: a head box, no meshes) keeps the Fit under (keepsLyingFit). */
function lyingKeeps(scene: SceneDoc, entity: CharacterEntity): ((b: ClipBlock) => boolean) | undefined {
  const attachment = entity.attachment;
  const posture = attachment ? LIE_POSTURE[attachment.pose] : undefined;
  if (!attachment || !posture) return undefined;
  if (attachment.target.type === 'object' && !anchorOf(scene, attachment)?.headInside) return undefined;
  const registry = useAssets.getState().registry;
  return (b) => keepsLyingFit(registry?.get(b.clipId)?.clip, posture);
}

/**
 * Per arm at t: `weights` 1 → 0 while an upper block whose played clip moves that arm plays (the clip performs that
 * hand: the Fit and the hand targets leave it alone), and `idle`, how much blocks moving only the other arm cover it
 * (idleCover). The arms of the upper clips are measured once they load (the view asks first; this covers any caller).
 */
export function upperArms(scene: SceneDoc, id: Id, t: number, runtime: CharacterRuntime, sex: Sex): { weights: Record<Side, number>; idle: Record<Side, number> } {
  const upper = layerBlocks(scene, id, 'upper');
  if (!upper.length) return { weights: { l: 1, r: 1 }, idle: { l: 0, r: 0 } };
  const played = (clipId: string): string => runtime.playedClipId(clipId);
  const registry = useAssets.getState().registry;
  if (registry) measureClipArms(sex, upper.map((b) => played(b.clipId)), (clipId) => loadClip(registry, clipId, sex), (clipId) => registry.get(clipId)?.clip?.activeArms);
  const arm = (side: Side): FitArm => ({ side, sex, played });
  return {
    weights: { l: fadeUnder(upper, t, arm('l')), r: fadeUnder(upper, t, arm('r')) },
    idle: { l: idleCover(upper, t, arm('l')), r: idleCover(upper, t, arm('r')) },
  };
}

/** Applies the Fit layer of one character at scene time t (no-op when it does not apply). */
export function applyFit(id: Id, scene: SceneDoc, t: number): void {
  fitState.arms.delete(id);
  if (fitState.bypass) return;
  const entity = scene.entities[id];
  if (entity?.kind !== 'character' || !entity.attachment) return;
  const settings = fitOf(entity);
  if (!settings.enabled || settings.amount <= 0) return;
  if (bedStateAt(scene, id, t)) return; // BL2 adapts bed actions itself
  const runtime = characterRuntimes.get(id);
  const group = rootOf(id);
  if (!runtime || !group || runtime.height <= 0) return;
  const family = entity.attachment.pose;
  // Follow-up #44: on an anchor tilted to prop the head the legs turn back level (fitLying.ts levelLegs), also under
  // lying base blocks (the under-the-covers clips); a block of another posture (stand_up) fades it.
  const tilt = LIE.has(family) ? lyingTilt(scene, entity.attachment) : 0;
  const level = tilt !== 0 ? settings.amount * baseFade(scene, id, t, (b) => lyingClip(b.clipId)) : 0;
  const weight = settings.amount * baseFade(scene, id, t, lyingKeeps(scene, entity));
  if (weight <= 1e-3 && level <= 1e-3) return;
  runtime.root.updateMatrixWorld(true);
  const space = seatSpaceOf(group, seatPointOf(entity));
  if (level > 1e-3) {
    levelLegs(runtime, space, tilt, level);
    runtime.root.updateMatrixWorld(true);
  }
  if (weight <= 1e-3) return;
  const arms = upperArms(scene, id, t, runtime, entity.source.sex);
  const ctx: FitContext = {
    id, entity, scene, runtime, settings, weight, t, space,
    armsWeight: Math.min(arms.weights.l, arms.weights.r), armWeights: arms.weights, armsIdle: arms.idle,
    s: runtime.height / 1.7,
  };
  // Follow-up #64: kneeling on a character (a rider on all fours) rides too: the knees straddle the base.
  if (entity.attachment.target.type === 'character' && (SIT.has(family) || family === 'kneel')) rideFit(ctx);
  else if (SIT.has(family) || family === 'crouch-inside' || family === 'kneel') seatedFit(ctx);
  else if (LIE.has(family)) lieFit(ctx);
  runtime.root.updateMatrixWorld(true);
}

/**
 * Slouch, then lean onto the backrest (or sit upright): the pelvis rolls its share about the hips (back.ts splitLean),
 * the spine bends the rest, the back presses into a soft back cushion by its sink.
 */
function fitBack(ctx: FitContext, support: Support): void {
  const { runtime, space, weight } = ctx;
  const flex = ctx.settings.slouch * SLOUCH_FLEX * weight;
  if (flex > 0) {
    bendAboutLeft(runtime, space, 'spine_02', flex * 0.5);
    bendAboutLeft(runtime, space, 'spine_03', flex * 0.5);
  }
  const pivot = jointAt(runtime, space, 'spine_01');
  const chest = jointAt(runtime, space, 'spine_03');
  const thighL = jointAt(runtime, space, 'thigh_l');
  const thighR = jointAt(runtime, space, 'thigh_r');
  if (!pivot || !chest) return;
  const hips: Vec3 | undefined = thighL && thighR ? [(thighL[0] + thighR[0]) / 2, (thighL[1] + thighR[1]) / 2, (thighL[2] + thighR[2]) / 2] : undefined;
  const chestRadius = seatCapsules(runtime, space).get('chest')?.r ?? 0.13 * ctx.s;
  const give = softBackSink(ctx.scene, ctx.entity);
  const fit = backFit({ pivot, chest, chestRadius, backrest: support.backrest, hips, give });
  if (Math.abs(fit.lean * weight) < 1e-4) return;
  if (hips) leanPelvis(runtime, space, hips, -fit.pelvis * weight);
  const bones = ['spine_01', 'spine_02', 'spine_03'] as const;
  bones.forEach((bone, i) => bendAboutLeft(runtime, space, bone, -fit.spine * weight * (SPINE_SHARES[i] ?? 0)));
  bendAboutLeft(runtime, space, 'neck_01', fit.lean * weight * NECK_COUNTER);
}

/** A clip hand on its thigh this close to its place on the surface (× scale) is kept; past the second, fully fitted. */
const THIGH_KEEP: readonly [number, number] = [0.015, 0.04];

/** True when another character sits on this one's lap (its hands then stay off the lap: the rider's thighs are there). */
function lapTaken(scene: SceneDoc, id: Id): boolean {
  return Object.values(scene.entities).some((e) => e.kind === 'character' && e.attachment?.target.type === 'character'
    && e.attachment.target.id === id && e.attachment.anchor === 'lap');
}

/** Hands onto the armrests, the lap, the knees or the seat (follow-up #44: each arm by its own upper-block fade). */
function fitSitArms(ctx: FitContext, support: Support, legs: LegMode): void {
  if (ctx.settings.arms === 'off') return;
  const holding = holdingHand(ctx.runtime, ctx.entity.pose);
  const chest = jointAt(ctx.runtime, ctx.space, 'spine_03');
  const caps = seatCapsules(ctx.runtime, ctx.space);
  // A rider on the lap: the hands go to the armrests or beside the hips, or keep the clip's arms.
  const lap = lapTaken(ctx.scene, ctx.id);
  const status: Partial<Record<Side, FitArmStatus>> = {};
  fitState.arms.set(ctx.id, status);
  for (const side of SIDES) {
    if (holding === side || !chest || ctx.armWeights[side] <= 1e-3) continue;
    const arm = armJoints(ctx, side);
    const hip = jointAt(ctx.runtime, ctx.space, `thigh_${side}`);
    const knee = jointAt(ctx.runtime, ctx.space, `calf_${side}`);
    if (!arm || !hip || !knee) continue;
    const target = sitHandTarget({
      side, arm, reach: arm.reach, hip, knee, thighRadius: caps.get(`thigh_${side}`)?.r ?? 0.077 * ctx.s,
      seatY: support.seatY, armrest: support.armrests.find((a) => a.side === side), legs, choice: ctx.settings.arms, scale: ctx.s,
      seatDepth: support.depth, lapTaken: lap,
    });
    if (!target) continue;
    // Follow-up #44: the clip's hand already on its thigh rests (Auto takes it whole) and keeps its place; within
    // THIGH_KEEP of the thigh's surface it stays exactly as the clip has it.
    const onThigh = target.kind === 'thigh';
    const resting = onThigh ? 1 : restingWeight(arm.wrist, chest, hip, ctx.s);
    const auto = ctx.settings.arms === 'auto' ? Math.max(resting, ctx.armsIdle?.[side] ?? 0) : 1;
    const keep = onThigh ? smoothstep(THIGH_KEEP[0] * ctx.s, THIGH_KEEP[1] * ctx.s, dist(arm.wrist, target.wrist)) : 1;
    const w = ctx.weight * ctx.armWeights[side] * auto * keep;
    status[side] = { kind: target.kind ?? 'sit', wrist: toWorld(ctx.space, target.wrist), weight: w };
    ikChain(ctx.runtime, ctx.space, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], target.wrist, target.pole, w);
    relaxHand(ctx.runtime, side, w * (ctx.armsIdle?.[side] ?? 0));
  }
}

const sunkSupport = (support: Support, sink: number): Support => (sink > 0 ? { ...support, seatY: support.seatY - sink } : support);

/** Sitting on furniture or the floor, crouching or kneeling inside a box. */
function seatedFit(ctx: FitContext): void {
  const attachment = ctx.entity.attachment;
  if (!attachment) return;
  const family = attachment.pose;
  const inside = family === 'crouch-inside' || isHollowTarget(ctx.scene, attachment);
  // QR8 (§43.8): the rays see the rest cushion; the body sank into it, so the seat is that much lower.
  const support = sunkSupport(supportFor(ctx.id, attachment, ctx.space, ctx.runtime.height, inside), softSinkFor(ctx.scene, ctx.entity, anchorOf(ctx.scene, attachment)));
  if (SIT.has(family)) {
    if (!inside) fitBack(ctx, support);
    const legs = fitLegs(ctx, support);
    if (legs) {
      fitState.resolved.set(ctx.id, legs);
      fitSitArms(ctx, support, legs);
    }
  }
  if (inside && support.walls) keepLimbsInside(ctx, support.walls);
}

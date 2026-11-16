// Follow-up #44: the template builder's body check (tools/prankBuilder.ts), like the fart rule: what a character's body
// is at a scene time (its base posture from the Base block there, a bed action's after-clip, the attach key or the pose
// clip; its pose family; whether it is shut in a hollow prop), so a reaction plays only what suits it (pool.ts
// reactionLayers: a lying or boxed body keeps its trunk and arms) and an upper or head block that does not suit the
// body is reported. Reads the manifest through `lookup`.
import type { ClipBlock, TimelineLayer } from '../src/animation/timeline/model.ts';
import { sampleStep } from '../src/animation/timeline/sample.ts';
import { poseFamily } from '../src/animation/fartPerformance/plan.ts';
import { attachmentAt, enclosureAt } from '../src/animation/reactions/enclosure.ts';
import { confinedBody, type ReactionBody } from '../src/animation/reactions/pool.ts';
import { bedActionOfClip } from '../src/blanket/bedActions.ts';
import type { CharacterEntity, SceneDoc } from '../src/document/types.ts';
import { lookup } from './templateBuilder.ts';

/** What a character's body is at scene time `t`, as the template has it so far. */
export function bodyAt(doc: SceneDoc, character: CharacterEntity, t: number): ReactionBody {
  const tracks = doc.timeline.tracks[character.id];
  // The latest Base block started by t: it plays (its clip), or it was a bed action (its after-clip).
  const base = [...(tracks?.layers?.base ?? [])].filter((b) => b.start <= t + 1e-6).sort((a, b) => a.start - b.start).pop();
  let attachment = attachmentAt(doc, character.id, t);
  let clipId = sampleStep(tracks?.attachKeys, t)?.clipId ?? character.pose.clipId;
  const action = base ? bedActionOfClip(base.clipId) : undefined;
  if (base && t < base.start + base.length) clipId = base.clipId;
  else if (action) clipId = action.after.clipId;
  // Out of bed: standing on the floor beside it.
  if (action && action.kind !== 'get_in') attachment = null;
  const posture = lookup(clipId)?.clip?.posture ?? null;
  return {
    posture, family: poseFamily({ attachment: attachment?.pose ?? null, posture, clipId }),
    enclosed: action ? null : enclosureAt(doc, character.id, t, lookup),
  };
}

/** A body in words, for the builder's messages. */
export function describeBody(b: ReactionBody): string {
  if (b.enclosed === 'head') return 'lying with the head in a box';
  if (b.enclosed === 'body' || b.family === 'box') return 'inside a box';
  return b.family?.startsWith('lie_') || b.posture?.startsWith('lie_') ? `lying (${b.family ?? b.posture})` : b.posture ?? 'unknown';
}

/**
 * Why an upper or head clip block does not suit the body it plays on (null: it does): a clip made for other postures,
 * or a standing-authored upper body on a lying or boxed body (its trunk dives into the floor, its hands into the box).
 */
export function blockMisfit(layer: TimelineLayer, block: Pick<ClipBlock, 'clipId'>, body: ReactionBody): string | null {
  if ((layer !== 'upper' && layer !== 'head') || !block.clipId.startsWith('clip.')) return null;
  const clip = lookup(block.clipId)?.clip;
  if (!clip) return null;
  const made = body.posture !== null && clip.posture === body.posture;
  if (layer === 'upper' && confinedBody(body) && !made) return `${block.clipId} moves a standing upper body; the body is ${describeBody(body)}`;
  if (body.posture && !clip.compatibleBases.includes(body.posture) && !made) return `${block.clipId} is not made for ${body.posture}`;
  return null;
}

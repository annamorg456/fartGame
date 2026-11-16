// Follow-up #44 (SPEC §48.8, runtime reach): the clips posing a character's arms this frame, for
// animation/reach/apply.ts. Upper clips pose the arms they override; base clips (timeline base blocks and the Pose-tab
// default clip) pose what the upper layer leaves. The shares follow linear envelopes: across an inertial step the pose
// decays from the outgoing clip to the incoming one over the blend, so the reach shares fade over it too (switched at
// the step, a contact correction appeared or vanished in one frame: 3–4.5 cm hand pops at every block start and end).
// Pure: PoseController hands in its frame's samples and layer state.
import type { ClipInfo } from '../../assets/manifest.ts';
import type { ArmSource } from '../reach/sources.ts';
import type { LayerSample } from '../timeline/crossfade.ts';

type Arms = Readonly<Record<'l' | 'r', boolean>>;

export interface ArmSourceFrame {
  /**
   * The timeline samples the reach follows (base and upper blocks; other layers are ignored): linear envelopes, an
   * inertial side ramping over its blend as its decay does.
   */
  samples: readonly LayerSample[];
  /** The samples the mixer played (inertial sides as steps), which `cover` reflects; absent: the same as `samples`. */
  mixed?: readonly LayerSample[] | undefined;
  /** How much of each arm the upper layer overrides in the mixer (LayeredMixer.cover). */
  cover: { readonly armL: number; readonly armR: number };
  /** A timeline clip: the clip id played for it (the character's variant) and its info (null: not loaded). */
  timelineClip: (clipId: string) => { played: string; info: ClipInfo | null } | undefined;
  /** The arms an upper clip overrides (its layer data). */
  arms: (clipId: string, info: ClipInfo | null) => Arms;
  /** The Pose-tab default clip: its info and clip time (its share is what the timeline's base blocks leave; null: none). */
  base: { clipId: string; info: ClipInfo | null; time: number } | null;
  /** The Pose-tab upper action the mixer plays: its info, weight and clip time (null: none). */
  upper: { clipId: string; info: ClipInfo | null; weight: number; time: number } | null;
}

/** No arm sources (a shared empty list: the frame's no-reach answer allocates nothing). */
export const NO_ARM_SOURCES: readonly ArmSource[] = Object.freeze([]);

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** How much of each arm a sample list's upper blocks override (normalized as the mixer weighs them). */
function upperCover(frame: ArmSourceFrame, samples: readonly LayerSample[]): { l: number; r: number } {
  let total = 0;
  for (const s of samples) if (s.layer === 'upper') total += s.weight;
  const out = { l: 0, r: 0 };
  for (const s of samples) {
    if (s.layer !== 'upper') continue;
    const entry = frame.timelineClip(s.clipId);
    if (!entry) continue;
    const arms = frame.arms(s.clipId, entry.info);
    const w = s.weight / Math.max(1, total);
    if (arms.l) out.l += w;
    if (arms.r) out.r += w;
  }
  return out;
}

/** The clips posing the arms this frame, with their contact tracks, clip times and share of each arm. */
export function armSources(frame: ArmSourceFrame): ArmSource[] {
  const out: ArmSource[] = [];
  let coverL = frame.cover.armL;
  let coverR = frame.cover.armR;
  if (frame.mixed && frame.mixed !== frame.samples) {
    // The mixer's cover with its stepped upper blocks swapped for the ramped ones.
    const ramped = upperCover(frame, frame.samples);
    const stepped = upperCover(frame, frame.mixed);
    coverL = clamp01(coverL + ramped.l - stepped.l);
    coverR = clamp01(coverR + ramped.r - stepped.r);
  }
  const free = { l: 1 - coverL, r: 1 - coverR };
  const totals = { base: 0, upper: 0 };
  for (const s of frame.samples) if (s.layer === 'base' || s.layer === 'upper') totals[s.layer] += s.weight;
  for (const s of frame.samples) {
    if (s.layer !== 'base' && s.layer !== 'upper') continue;
    const entry = frame.timelineClip(s.clipId);
    const handReach = entry?.info?.handReach;
    if (!entry || !handReach) continue;
    const w = s.weight / Math.max(1, totals[s.layer]);
    const arms = s.layer === 'upper' ? frame.arms(s.clipId, entry.info) : null;
    out.push({
      clipId: entry.played, handReach, time: s.localTime,
      arms: arms ? { l: arms.l ? w : 0, r: arms.r ? w : 0 } : { l: w * free.l, r: w * free.r },
    });
  }
  const base = frame.base;
  const share = 1 - Math.min(1, totals.base);
  if (base?.info?.handReach && share > 0) {
    out.push({ clipId: base.clipId, handReach: base.info.handReach, time: base.time, arms: { l: share * free.l, r: share * free.r } });
  }
  const upper = frame.upper;
  if (upper?.info?.handReach) {
    const w = clamp01(upper.weight) * (1 - Math.min(1, totals.upper));
    const arms = frame.arms(upper.clipId, upper.info);
    if (w > 0) out.push({ clipId: upper.clipId, handReach: upper.info.handReach, time: upper.time, arms: { l: arms.l ? w : 0, r: arms.r ? w : 0 } });
  }
  return out;
}

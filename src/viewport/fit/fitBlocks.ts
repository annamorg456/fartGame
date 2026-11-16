// Which timeline blocks fade the Fit layer (SPEC §43.1; QR3, QR4, QR6; follow-up #44). The character view publishes
// every block it plays (the stored rows plus the derived transitions, falls, talk gestures, mask and smell reactions,
// fart performances and life fidgets), so the Fit fades under all of them. An upper block fades only the arms the clip
// the character plays moves (its seeded variant: a mirrored one moves the other arm; the manifest's `activeArms`, as the
// layer mix plays it; else measured once per loaded clip: an arm whose upper arm, forearm or hand turns away from the
// clip's first frame), so the other hand keeps its lap or floor rest. The fades follow the blocks' own blends (never
// shorter than 0.25 s). No React.
import { type AnimationClip, Quaternion, type QuaternionKeyframeTrack } from 'three';
import { trackTarget } from '../../animation/layers/masks.ts';
import type { ClipBlock, TimelineLayer } from '../../animation/timeline/model.ts';
import type { Id } from '../../document/types.ts';
import type { Side } from '../../interaction/fit/legs.ts';
import { smoothstep } from './fitContext.ts';

export type PlayedBlocks = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** The blocks each character view plays (CharacterView keeps it current). */
export const playedBlocksById = new Map<Id, PlayedBlocks>();

/** An arm counts as moved past this turn of its upper arm, forearm or hand away from the first frame (degrees). */
export const ARM_MOVE_DEG = 10;
/** Shortest Fit fade at a block's ends (s). */
export const FADE_MIN = 0.25;

const ARM_BONE = /^(upperarm|lowerarm|hand)_([lr])$/;

/**
 * The arms a clip moves: each side whose upper arm, forearm or hand turns more than ARM_MOVE_DEG away from its first
 * key at any key. A clip that moves neither (a held pose) counts as both: it places both arms.
 */
export function armActivity(clip: Pick<AnimationClip, 'tracks'>, thresholdDeg = ARM_MOVE_DEG): Side[] {
  const moved = { l: false, r: false };
  const q0 = new Quaternion();
  const q = new Quaternion();
  const limit = (thresholdDeg * Math.PI) / 180;
  for (const track of clip.tracks) {
    const { bone, property } = trackTarget(track.name);
    const m = ARM_BONE.exec(bone);
    if (!m || property !== 'quaternion') continue;
    const side = m[2] as Side;
    if (moved[side]) continue;
    const v = (track as QuaternionKeyframeTrack).values;
    q0.fromArray(v, 0);
    for (let i = 4; i + 3 < v.length; i += 4) {
      if (q.fromArray(v, i).angleTo(q0) > limit) {
        moved[side] = true;
        break;
      }
    }
  }
  const out = (['l', 'r'] as const).filter((s) => moved[s]);
  return out.length ? out : ['l', 'r'];
}

/** The arms a clip moves; `listed`: from the manifest (the layer mix leaves the other arm to the base). */
interface ClipArms {
  arms: readonly Side[];
  listed: boolean;
}

const clipArms = new Map<string, ClipArms>();
const pending = new Set<string>();

/** The arms an upper clip moves for a sex, once measured (undefined = not yet: it counts as both). */
export function armsOfClip(sex: string, clipId: string): readonly Side[] | undefined {
  return clipArms.get(`${sex}|${clipId}`)?.arms;
}

/**
 * Measures the arms of the clips once they load (`load` resolves the shared, cached clip). `listed`: the arms the
 * manifest says a clip moves (cliplib's `activeArms`, which the layer mix plays by), taken instead when present (an
 * empty list counts as none, as in the layer mix). Pass the ids of the clips the character plays (its variants).
 */
export function measureClipArms(sex: string, clipIds: Iterable<string>, load: (clipId: string) => Promise<AnimationClip>,
  listed?: (clipId: string) => readonly Side[] | undefined): void {
  for (const clipId of clipIds) {
    const key = `${sex}|${clipId}`;
    if (clipArms.has(key) || pending.has(key)) continue;
    const arms = listed?.(clipId);
    if (arms?.length) {
      clipArms.set(key, { arms, listed: true });
      continue;
    }
    pending.add(key);
    load(clipId).then(
      (clip) => {
        clipArms.set(key, { arms: armActivity(clip), listed: false });
        pending.delete(key);
      },
      () => pending.delete(key),
    );
  }
}

/** One arm of a character: its side, its sex and the clip it plays for a block's clip id (default: that id). */
export interface FitArm {
  side: Side;
  sex: string;
  played?: (clipId: string) => string;
}

const armsOf = (arm: FitArm, clipId: string): ClipArms | undefined => clipArms.get(`${arm.sex}|${arm.played?.(clipId) ?? clipId}`);

/**
 * Follow-up #44: a base block that leaves a lying body on open floor (a head box, the room floor) to the Fit: a loop or
 * held pose in the body's own lying posture (the kicks of a man with his head in a head box). There the Fit neither
 * slides the body nor bends its legs; it only rests a boxed head on its cushion and lays the arms by the sides.
 */
export function keepsLyingFit(info: { posture?: string; kind?: string } | null | undefined, posture: string): boolean {
  return info?.posture === posture && (info.kind === 'loop' || info.kind === 'pose');
}

/** Cover (0–1) of one block at t: up over its blend in (at least FADE_MIN, ending when it is fully in), down over its blend out. */
export function blockCover(b: Pick<ClipBlock, 'start' | 'length' | 'blendIn' | 'blendOut'>, t: number): number {
  const blendIn = Math.max(0, b.blendIn);
  const blendOut = Math.max(0, b.blendOut);
  const inEnd = b.start + Math.min(blendIn, b.length);
  const inStart = inEnd - Math.max(FADE_MIN, blendIn);
  const outStart = b.start + b.length - Math.min(blendOut, b.length);
  const outEnd = outStart + Math.max(FADE_MIN, blendOut);
  if (t <= inStart || t >= outEnd) return 0;
  return Math.min(smoothstep(inStart, inEnd, t), 1 - smoothstep(outStart, outEnd, t));
}

/**
 * How much blocks that leave an arm idle cover t: their clip moves only the other arm but, measured (no manifest
 * `activeArms`), the layer mix still overrides both, so this arm shows a leftover of the clip's own base (a standing hang
 * over a seated or lying body), which the Fit owns whether it rests or not. An arm the manifest leaves idle stays the
 * base's own (the mix does not touch it), so it is not covered.
 */
export function idleCover(blocks: readonly ClipBlock[], t: number, arm: FitArm): number {
  let cover = 0;
  for (const b of blocks) {
    const entry = armsOf(arm, b.clipId);
    if (entry && !entry.listed && !entry.arms.includes(arm.side)) cover = Math.max(cover, blockCover(b, t));
  }
  return cover;
}

/** 1 → 0 while blocks cover t; an arm side skips upper blocks whose played clip does not move that arm. */
export function fadeUnder(blocks: readonly ClipBlock[], t: number, arm?: FitArm): number {
  let cover = 0;
  for (const b of blocks) {
    if (arm) {
      const arms = armsOf(arm, b.clipId)?.arms;
      if (arms && !arms.includes(arm.side)) continue;
    }
    cover = Math.max(cover, blockCover(b, t));
  }
  return 1 - cover;
}

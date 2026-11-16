// When the ragdoll shows (ANQ3, SPEC §44.6): spans read from the character's timeline blocks, and their blend weights
// as pure functions of the scene time (scrubbing and rendering match).
//   - fall: a Base block of a fallen pose (the S4 pool, clip.fallen_*) starts: the body falls from what it was doing
//     into a settled pose on whatever is below instead of the canned pose (kind 'collapse' for the derived S4 fall
//     blocks `fall:<event>`: the member falls off the stack from where it rides);
//   - faint: a block of a faint clip (clip.react_faint, upper or base) passes its faint point (the clip's `faint`
//     marker, else 35 % in): the body goes limp and settles on the couch, bed or floor.
// The ragdoll then holds (the fallen pose blocks keep it down) until the get-up: the next Base or Upper block that
// starts after it (or the S4 join that hops back on), which blends it out over that block's blend-in (keyed animation
// wins). Pure.
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';

export type RagdollKind = 'fall' | 'collapse' | 'faint';

export interface RagdollSpan {
  /** Stable id (the block's id): the bake cache key. */
  id: string;
  kind: RagdollKind;
  /** Scene time the ragdoll starts (its bake starts from the pose at this time). */
  start: number;
  /** Seconds it takes over from the clips. */
  blendIn: number;
  /** Scene time the get-up starts blending it out, or null (it stays down). */
  end: number | null;
  blendOut: number;
}

/** Takes over quickly: the bake starts from the very pose the clips show then. */
export const RAGDOLL_BLEND_IN = 0.12;
export const FAINT_BLEND_IN = 0.2;
/** Shortest get-up blend (s). */
export const MIN_BLEND_OUT = 0.35;
/** Share of a faint clip after which it goes limp when the clip has no `faint` marker. */
export const FAINT_SHARE = 0.35;

const FALLEN = /^clip\.fallen_/;
const FAINT = /^clip\.(react_)?faint/;

export const isFallenClipId = (clipId: string): boolean => FALLEN.test(clipId);
export const isFaintClipId = (clipId: string): boolean => FAINT.test(clipId);

/** Seconds into a clip where a faint goes limp (`faint` marker or a share of its length); null when unknown. */
export type FaintPoint = (clipId: string) => number | null;

const smooth = (u: number): number => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};

/**
 * The ragdoll spans of a character's layer blocks (the derived S4 fall blocks included), sorted by start. A span ends
 * at the first Base or Upper block that starts after it and is not itself a fall or faint (or at the end of a derived
 * fall block that blends out: the join hop).
 */
export function ragdollSpans(layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined, faintPoint: FaintPoint): RagdollSpan[] {
  const base = [...(layers?.base ?? [])];
  const upper = [...(layers?.upper ?? [])];
  const starts: Array<{ block: ClipBlock; kind: RagdollKind; at: number }> = [];
  for (const block of base) {
    if (isFallenClipId(block.clipId)) starts.push({ block, kind: block.id.startsWith('fall:') ? 'collapse' : 'fall', at: block.start });
  }
  for (const block of [...base, ...upper]) {
    if (!isFaintClipId(block.clipId)) continue;
    const speed = block.speed > 0 ? block.speed : 1;
    const into = faintPoint(block.clipId) ?? 0;
    starts.push({ block, kind: 'faint', at: block.start + Math.max(0, into - (block.offset ?? 0)) / speed });
  }
  starts.sort((a, b) => a.at - b.at || a.block.id.localeCompare(b.block.id));
  const others = [...base, ...upper].filter((b) => !isFallenClipId(b.clipId) && !isFaintClipId(b.clipId)).sort((a, b) => a.start - b.start);
  const spans: RagdollSpan[] = [];
  starts.forEach(({ block, kind, at }, i) => {
    // A later fall or faint replaces this one from its own start.
    const nextStart = starts[i + 1]?.at ?? Number.POSITIVE_INFINITY;
    const getUp = others.find((b) => b.start > at + 1e-6);
    let end: number | null = null;
    let blendOut = MIN_BLEND_OUT;
    if (getUp) {
      end = getUp.start;
      blendOut = Math.max(MIN_BLEND_OUT, getUp.blendIn);
    }
    if (kind === 'collapse' && block.blendOut > 0) {
      const out = block.start + block.length - block.blendOut;
      if (end === null || out < end) {
        end = out;
        blendOut = Math.max(MIN_BLEND_OUT, block.blendOut);
      }
    }
    if (nextStart < Number.POSITIVE_INFINITY && (end === null || nextStart < end)) {
      end = nextStart;
      blendOut = 0;
    }
    spans.push({ id: block.id, kind, start: at, blendIn: kind === 'faint' ? FAINT_BLEND_IN : RAGDOLL_BLEND_IN, end, blendOut });
  });
  return spans;
}

/** The span's weight at t: 0 before it, a smoothstep in, 1 while down, a smoothstep out from `end` (0 after). */
export function ragdollWeight(span: RagdollSpan, t: number): number {
  if (!(t >= span.start)) return 0;
  const inW = span.blendIn > 0 ? smooth((t - span.start) / span.blendIn) : 1;
  if (span.end === null || t < span.end) return inW;
  if (span.blendOut <= 0) return 0;
  return inW * (1 - smooth((t - span.end) / span.blendOut));
}

/** The span showing at t (the latest one that started and has not fully blended out) and its weight, or null. */
export function activeSpan(spans: readonly RagdollSpan[], t: number): { span: RagdollSpan; weight: number } | null {
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i]!;
    if (t < span.start) continue;
    const weight = ragdollWeight(span, t);
    return weight > 1e-4 ? { span, weight } : null;
  }
  return null;
}

/** Signature of the spans (cache invalidation). */
export const spansKey = (spans: readonly RagdollSpan[]): string =>
  spans.map((s) => `${s.id}:${s.kind}:${s.start.toFixed(4)}:${s.end?.toFixed(4) ?? '-'}:${s.blendOut.toFixed(3)}`).join('|');

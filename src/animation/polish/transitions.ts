// QR3 (SPEC §43.3): automatic transitions. When an attachment step key changes what a character does (stand → sit,
// sit → stand, lie down, get up, hop on or off, kneel, lean), the matching transition plays instead of a pop: a
// derived Base-layer block (never stored; "Convert to editable" stores it with `transition.key`) and a root blend
// between the free spot and the attached placement (AttachmentSync). Transitions live on the attached side of the
// key, where the placement is known: sitting down plays after the key (the clip's first frame stands in front of the
// seat), standing up plays before it and ends standing at the key. A stored one-shot Base block playing within 0.35 s
// of the key (the user's own sit-down, a reaction) or a converted transition keeps the derived block away; the root
// blend stays. Pure: a function of the attach keys, the stored Base blocks and the clip lengths.
import type { AttachmentPose } from '../../interaction/attachment/model.ts';
import type { AttachKeyValue, ClipBlock, Keyframe, TimelineLayer } from '../timeline/model.ts';

export type TransitionKind = 'sit-down' | 'stand-up' | 'lie-down' | 'get-up' | 'hop-on' | 'hop-off' | 'settle';

export const TRANSITION_LABELS: Readonly<Record<TransitionKind, string>> = {
  'sit-down': 'Sit down', 'stand-up': 'Stand up', 'lie-down': 'Lie down', 'get-up': 'Get up', 'hop-on': 'Hop on',
  'hop-off': 'Hop off', settle: 'Settle',
};

export const SIT_DOWN_CLIP = 'clip.sit_down';
export const STAND_UP_CLIP = 'clip.stand_up';

/** Where the root goes during a transition: toward the attached placement (after a key) or the free spot (before). */
export interface RootBlend {
  start: number;
  end: number;
  toward: 'attached' | 'free';
  /** Hop height (metres × body scale) at the middle of the blend; 0 = a glide. */
  hop: number;
}

export interface Transition {
  /** `tr:<key ms>`: also the derived block's id. */
  id: string;
  kind: TransitionKind;
  /** The attach key's time. */
  key: number;
  /** The derived Base block (null: kept away by a stored block, or a transition without a clip). */
  block: ClipBlock | null;
  root: RootBlend | null;
}

export interface TransitionInputs {
  keys: readonly Keyframe<AttachKeyValue>[] | undefined;
  /** Stored Base blocks. */
  base: readonly ClipBlock[] | undefined;
  /** Clip length in seconds (null = unknown: no block). */
  duration: (clipId: string) => number | null;
  /** The Pose-tab clip (before the first key's clip is known). */
  defaultClip: string;
}

type Stance = 'free' | 'sit' | 'lie' | 'stand-on' | 'low' | 'lean';

const SIT: ReadonlySet<AttachmentPose> = new Set(['sit', 'sit-cross-legged', 'sit-legs-dangling']);

export function stanceOf(value: AttachKeyValue | undefined | null): Stance {
  const pose = value?.attachment?.pose;
  if (!pose) return 'free';
  if (SIT.has(pose)) return 'sit';
  if (pose.startsWith('lay-')) return 'lie';
  if (pose === 'stand-on') return 'stand-on';
  if (pose === 'lean') return 'lean';
  return 'low'; // kneel, crouch-inside
}

/** A stored one-shot block that plays this close to a key is the user's own transition. */
const OWN_BLOCK = 0.35;
/** Lead-in of a derived clip block: it blends in from the previous pose onto the clip's first frame. */
const LEAD = 0.2;
const SETTLE = 0.6;

const sameTarget = (a: AttachKeyValue, b: AttachKeyValue): boolean => {
  const x = a.attachment;
  const y = b.attachment;
  if (!x || !y) return x === y;
  return JSON.stringify(x.target) === JSON.stringify(y.target) && x.anchor === y.anchor;
};

const round = (v: number): number => Math.round(v * 1e5) / 1e5;

function block(id: string, clipId: string, start: number, length: number, offset: number, blendIn: number, blendOut: number, loop = false): ClipBlock {
  return {
    id, clipId, start: round(Math.max(0, start)), length: round(Math.max(0.05, length - Math.max(0, -start))), speed: 1,
    offset: round(offset + Math.max(0, -start)), weight: 1, blendIn, blendOut, loop,
  };
}

/** The transition of one key change (prev → next at `k`), before suppression. `room` = seconds to the next key. */
function plan(prev: AttachKeyValue, next: AttachKeyValue, k: number, room: number, i: Pick<TransitionInputs, 'duration' | 'defaultClip'>): Omit<Transition, 'id' | 'key'> | null {
  const from = stanceOf(prev);
  const to = stanceOf(next);
  const id = `tr:${Math.round(k * 1000)}`;
  const prevClip = prev.clipId.startsWith('clip.') ? prev.clipId : i.defaultClip;
  // The previous clip holds over the Pose-tab switch at the key (it starts just before it), then blends out.
  const settle = (): ClipBlock => block(id, prevClip, k - 0.05, SETTLE + 0.05, k - 0.05, 0, SETTLE, true);
  const sitDown = i.duration(SIT_DOWN_CLIP);
  const standUp = i.duration(STAND_UP_CLIP);
  if (from === to && (from === 'free' || sameTarget(prev, next))) return null;
  if (from === 'free') {
    const after = Math.max(0.3, room);
    if (to === 'sit') {
      const len = sitDown === null ? null : Math.min(sitDown, after);
      return {
        kind: 'sit-down', block: len === null || next.clipId === SIT_DOWN_CLIP ? null : block(id, SIT_DOWN_CLIP, k - LEAD, LEAD + len, -LEAD, LEAD, 0.35),
        root: { start: k, end: k + Math.min(0.45, after), toward: 'attached', hop: 0 },
      };
    }
    if (to === 'lie') {
      const len = sitDown === null ? null : Math.min(sitDown * 0.75, after);
      return {
        kind: 'lie-down', block: len === null ? null : block(id, SIT_DOWN_CLIP, k - LEAD, LEAD + len, -LEAD, LEAD, Math.min(0.6, len)),
        root: { start: k, end: k + Math.min(1.1, after), toward: 'attached', hop: 0 },
      };
    }
    if (to === 'stand-on') return { kind: 'hop-on', block: null, root: { start: k, end: k + Math.min(0.45, after), toward: 'attached', hop: 0.15 } };
    return { kind: 'settle', block: settle(), root: { start: k, end: k + Math.min(0.5, after), toward: 'attached', hop: 0 } };
  }
  if (to === 'free') {
    const before = Math.max(0.3, room);
    if (from === 'sit' && standUp !== null) {
      const len = Math.min(standUp, before);
      return {
        kind: 'stand-up', block: block(id, STAND_UP_CLIP, k - len, len + 0.3, standUp - len, 0.3, 0.3),
        root: { start: k - Math.min(0.4, len), end: k, toward: 'free', hop: 0 },
      };
    }
    if (from === 'lie' && standUp !== null) {
      const len = Math.min(standUp + 0.6, before);
      // The lying pose blends onto the clip's seated first frame, then it stands up.
      return {
        kind: 'get-up', block: block(id, STAND_UP_CLIP, k - len, len + 0.3, standUp - len, Math.min(0.7, len / 2), 0.3),
        root: { start: k - Math.min(1, len), end: k, toward: 'free', hop: 0 },
      };
    }
    if (from === 'stand-on') return { kind: 'hop-off', block: null, root: { start: k - Math.min(0.45, before), end: k, toward: 'free', hop: 0.15 } };
    return { kind: 'settle', block: settle(), root: { start: k - Math.min(0.45, before), end: k, toward: 'free', hop: 0 } };
  }
  // Between two attachments: the pose settles (no root blend: only one placement is known at a time).
  if (from === 'stand-on' && to === 'sit' && sitDown !== null) {
    return { kind: 'sit-down', block: block(id, SIT_DOWN_CLIP, k - LEAD, LEAD + Math.min(sitDown, Math.max(0.3, room)), -LEAD, LEAD, 0.35), root: null };
  }
  return { kind: 'settle', block: settle(), root: null };
}

/** True when a stored Base block keeps the derived block of the key at `k` away (loops such as walks never do). */
function ownedByStored(base: readonly ClipBlock[], k: number): boolean {
  return base.some((b) => (b.transition && Math.abs(b.transition.key - k) < 1e-3) || (!b.loop && b.start <= k + OWN_BLOCK && b.start + b.length >= k - OWN_BLOCK));
}

/** Every transition of a character's attach keys, sorted by key time. */
export function deriveTransitions(inputs: TransitionInputs): Transition[] {
  const keys = inputs.keys ?? [];
  const base = inputs.base ?? [];
  const out: Transition[] = [];
  for (let n = 1; n < keys.length; n++) {
    const prev = keys[n - 1]!;
    const next = keys[n]!;
    const k = next.t;
    const after = (keys[n + 1]?.t ?? Infinity) - k;
    const before = k - prev.t;
    const to = stanceOf(next.value);
    const p = plan(prev.value, next.value, k, to === 'free' ? before : after, inputs);
    if (!p) continue;
    const blockKept = p.block && !ownedByStored(base, k) ? p.block : null;
    out.push({ id: `tr:${Math.round(k * 1000)}`, key: k, kind: p.kind, block: blockKept, root: p.root });
  }
  return out;
}

/** The derived blocks of the transitions (for the Base layer). */
export const transitionBlocks = (list: readonly Transition[]): ClipBlock[] => list.flatMap((t) => (t.block ? [t.block] : []));

/** The root blend running at `t` (the first one), with its progress 0–1 (smoothstep), or null. */
export function rootBlendAt(list: readonly Transition[], t: number): { transition: Transition; u: number; lift: number } | null {
  for (const tr of list) {
    const r = tr.root;
    if (!r || t < r.start || t > r.end || r.end - r.start < 1e-4) continue;
    const x = (t - r.start) / (r.end - r.start);
    const u = x * x * (3 - 2 * x);
    return { transition: tr, u, lift: r.hop * 4 * x * (1 - x) };
  }
  return null;
}

type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** Layer blocks with the derived transition blocks added to Base (the same object when there are none). */
export function withTransitionBlocks(layers: Layers | null | undefined, list: readonly Transition[]): Layers | null | undefined {
  const derived = transitionBlocks(list);
  if (derived.length === 0) return layers;
  const base = [...(layers?.base ?? []), ...derived].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return { ...(layers ?? {}), base };
}

/** The stored copy of a derived transition block ("Convert to editable"): a fresh id, the key it was made for. */
export function editableTransition(tr: Transition, id: string): ClipBlock | null {
  if (!tr.block) return null;
  return { ...tr.block, id, transition: { key: tr.key } };
}

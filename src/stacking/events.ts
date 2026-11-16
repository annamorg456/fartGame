// Stack events on the timeline (SPEC §29.7, S3): join / leave markers on a character's Stack row. Pure:
//   - the state at t (on the stack, off it, or mid-hop) from the sorted events;
//   - the evaluated-scene overlay (off the stack: no attachment, standing at the event's spot, playing its clip);
//   - the hop (0.4–0.6 s parabola from the spot to the seat while the pose blends in, or back);
//   - the sway impulses of a stack (joins land, leaves push off, farts of its members);
//   - stack neighbours (fart reactions go to them first, §23.5) and the "build up over time" plan.
// S4: a `fall` (a member's part of a collapse, collapse.ts) is on the stack until its detach time (tipping from the
// collapse start), blends to its landing spot like a leave hop (fallPlacement: it drops instead of hopping), then
// lies at the spot; its fallen pose comes from a derived Base clip block, so the pose clip is left unchanged.
import type { KeyTransform, StackEvent } from '../animation/timeline/model.ts';
import type { Entity, Id, SceneDoc } from '../document/types.ts';
import type { AttachGraph } from '../interaction/attachment/model.ts';
import { fallPlacement } from './collapse.ts';
import { characterBelow } from './solver.ts';
import type { ImpulseKind } from './sway.ts';

type Vec3 = [number, number, number];

export const HOP_RANGE = [0.4, 0.6] as const;
export const DEFAULT_HOP = 0.5;
export const HOP_HEIGHT_RANGE = [0, 1] as const;
export const DEFAULT_HOP_HEIGHT = 0.35;
/** What a character does while it waits next to the stack. */
export const DEFAULT_OFF_CLIP = 'clip.idle_breathing';
export const DEFAULT_BUILD_INTERVAL = 1;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
export const clampHop = (d: number): number => clamp(d, HOP_RANGE[0], HOP_RANGE[1]);
export const clampHopHeight = (h: number): number => clamp(h, HOP_HEIGHT_RANGE[0], HOP_HEIGHT_RANGE[1]);

export interface StackState {
  /** Resting on its attachment (also during either hop). */
  on: boolean;
  hop: { kind: StackEvent['kind']; s: number; event: StackEvent } | null;
  /** The event whose spot and clip apply while off (null when on). */
  off: StackEvent | null;
}

/** The stack state at t from events sorted by time (null without events: always on). */
export function stackStateAt(events: readonly StackEvent[] | undefined, t: number): StackState | null {
  if (!events?.length) return null;
  let last: StackEvent | undefined;
  for (const e of events) {
    if (e.t <= t + 1e-9) last = e;
    else break;
  }
  if (!last) {
    const first = events[0]!;
    return first.kind !== 'join' ? { on: true, hop: null, off: null } : { on: false, hop: null, off: first };
  }
  const s = (t - last.t) / clampHop(last.duration);
  if (last.kind === 'join') return { on: true, hop: s < 1 ? { kind: 'join', s, event: last } : null, off: null };
  return s < 1 ? { on: true, hop: { kind: last.kind, s, event: last }, off: null } : { on: false, hop: null, off: last };
}

/** 0 = off the stack … 1 = on it; during a hop the share of the way to the seat. */
export function onWeight(state: StackState | null): number {
  if (!state) return 1;
  if (!state.on) return 0;
  if (!state.hop) return 1;
  return state.hop.kind === 'join' ? hopBlend(state.hop.s) : 1 - hopBlend(state.hop.s);
}

const smooth = (u: number): number => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};

/** How far along from the spot to the seat at hop progress s (0–1). */
export const hopBlend = (s: number): number => smooth(s);

/** The hop's height above the straight path at progress s: a parabola peaking at `height` halfway. */
export const hopLift = (s: number, height: number): number => {
  const x = clamp(s, 0, 1);
  return 4 * clampHopHeight(height) * x * (1 - x);
};

/**
 * Hop placement: the share of the seat (`u`, 0 = at the spot, 1 = on the seat), of the seat's rotation (`rot`) and
 * the lift (m) at hop progress s. A join goes spot → seat, a leave seat → spot, a fall drops from the seat (S4).
 */
export function hopPlacement(kind: StackEvent['kind'], s: number, height: number): { u: number; rot: number; lift: number } {
  if (kind === 'fall') return fallPlacement(s, height);
  const b = hopBlend(s);
  const u = kind === 'join' ? b : 1 - b;
  return { u, rot: u, lift: hopLift(s, height) };
}

/**
 * The evaluated scene's stack-event overlay (called by evaluateDoc): a character off its stack at t has no attachment,
 * stands at the event's spot and plays its clip. Returns the same map when nothing changes.
 */
export function applyStackEvents(source: Pick<SceneDoc, 'timeline'>, evaluated: Readonly<Record<Id, Entity>>, t: number): Readonly<Record<Id, Entity>> {
  let out: Record<Id, Entity> | null = null;
  for (const [id, tracks] of Object.entries(source.timeline.tracks)) {
    if (!tracks.stackEvents?.length) continue;
    const e = evaluated[id];
    if (e?.kind !== 'character' || !e.attachment) continue;
    const state = stackStateAt(tracks.stackEvents, t);
    if (!state || state.on || !state.off) continue;
    const next = structuredClone(e);
    next.attachment = null;
    next.transform = structuredClone(state.off.spot);
    if (state.off.kind !== 'fall' && state.off.clipId.startsWith('clip.')) next.pose.clipId = state.off.clipId;
    out ??= { ...evaluated };
    out[id] = next;
  }
  return out ?? evaluated;
}

/**
 * Sway impulse sources of a stack's members: joins at their landing, leaves and falls at their push-off, the members'
 * farts, and each collapse once at its start (S4).
 */
export function stackImpulseEvents(doc: Pick<SceneDoc, 'timeline'>, members: readonly Id[]): Array<{ t: number; kind: ImpulseKind; strength?: number; key: string }> {
  const out: Array<{ t: number; kind: ImpulseKind; strength?: number; key: string }> = [];
  const collapses = new Set<string>();
  for (const id of members) {
    const tracks = doc.timeline.tracks[id];
    for (const e of tracks?.stackEvents ?? []) {
      out.push({ t: e.kind === 'join' ? e.t + clampHop(e.duration) : e.t, kind: e.kind === 'fall' ? 'leave' : e.kind, key: e.id });
      if (e.collapse && e.collapse.mode === 'tip' && !collapses.has(e.collapse.id)) {
        collapses.add(e.collapse.id);
        out.push({ t: e.collapse.t, kind: 'collapse', key: e.collapse.id });
      }
    }
    for (const e of tracks?.events ?? []) {
      if (e.kind === 'fart') out.push({ t: e.t, kind: 'fart', strength: e.sizeScale, key: e.id });
    }
  }
  return out;
}

/** The characters directly below and directly on `id` (its stack neighbours, §23.5 / §29.7). */
export function stackNeighbours(graph: AttachGraph, id: Id): Set<Id> {
  const out = new Set<Id>();
  const below = characterBelow(graph, id);
  if (below) out.add(below);
  for (const other of Object.keys(graph.entities)) {
    if (other !== id && characterBelow(graph, other) === id) out.add(other);
  }
  return out;
}

/**
 * L2 (§23.5): how many stack levels each other member of `id`'s stack is away from it (1 = directly below or on it,
 * 2 = one character between them, …). Characters not on its stack are absent.
 */
export function stackDistances(graph: AttachGraph, id: Id): Map<Id, number> {
  const below = new Map<Id, Id>();
  for (const other of Object.keys(graph.entities)) {
    const b = characterBelow(graph, other);
    if (b) below.set(other, b);
  }
  const out = new Map<Id, number>();
  let frontier: Id[] = [id];
  const seen = new Set<Id>([id]);
  for (let level = 1; frontier.length > 0 && level < 64; level++) {
    const next: Id[] = [];
    for (const cur of frontier) {
      const linked = [below.get(cur), ...[...below].filter(([, b]) => b === cur).map(([o]) => o)];
      for (const n of linked) {
        if (!n || seen.has(n)) continue;
        seen.add(n);
        out.set(n, level);
        next.push(n);
      }
    }
    frontier = next;
  }
  return out;
}

/** A free spot of a ring around `center` (floor), facing it; `index` of `count` spread over an arc around `angle`. */
export function ringSpot(center: Vec3, radius: number, angle: number, index: number, count: number): KeyTransform {
  const spread = count > 1 ? Math.min(2.8, 0.7 * (count - 1)) : 0;
  const a = angle + (count > 1 ? (index / (count - 1) - 0.5) * spread : 0);
  const x = center[0] + Math.sin(a) * radius;
  const z = center[2] + Math.cos(a) * radius;
  // Face the stack: the character's forward is +Z, so yaw = atan2(dx, dz) toward the center.
  const yaw = (Math.atan2(center[0] - x, center[2] - z) * 180) / Math.PI;
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  return { position: [r(x), 0, r(z)], rotationDeg: [0, r(yaw), 0], scale: [1, 1, 1] };
}

export interface BuildUpMember {
  id: Id;
  level: number;
  spot: KeyTransform;
}

/**
 * "Build up over time": one join per member (base first when it hops onto furniture, then by level), `interval`
 * seconds apart from `start`. Members keep any existing events after the plan; earlier ones are replaced.
 */
export function buildUpEvents(members: readonly BuildUpMember[], o: {
  start: number; interval: number; newId: () => Id; clipId?: string; duration?: number; height?: number;
}): Array<{ id: Id; event: StackEvent }> {
  const sorted = [...members].sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
  const r = (v: number): number => Math.round(v * 1e6) / 1e6;
  return sorted.map((m, i) => ({
    id: m.id,
    event: {
      id: o.newId(), t: r(Math.max(0, o.start + i * Math.max(0, o.interval))), kind: 'join',
      duration: clampHop(o.duration ?? DEFAULT_HOP), height: clampHopHeight(o.height ?? DEFAULT_HOP_HEIGHT),
      spot: structuredClone(m.spot), clipId: o.clipId ?? DEFAULT_OFF_CLIP,
    },
  }));
}

/** Events sorted by time (id breaks ties), as stored. */
export function sortStackEvents(events: readonly StackEvent[]): StackEvent[] {
  return [...events].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

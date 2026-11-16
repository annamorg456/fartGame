// Contact scan (SPEC §41, CLIP1): the penetrations of one sampled frame — character–character, character–self,
// character–prop/room (meshes, measured by the caller), character–floor/wall (planes) — and the merge of the sampled
// frames into spans (who, which part, into what, from when to when, how deep) for the Contacts list, the timeline marks
// and the solver. Pure: the caller poses the scene and measures the meshes.
import type { ContactProxy, CorrectionKind, ContactRegion, Vec3 } from './proxies.ts';
import { partLabel, SELF_PAIRS } from './proxies.ts';
import { type Penetration, type Segment, segmentVsPlane, segmentVsSegment } from './shapes.ts';
import { CONTACT_TOLERANCE, softSplit } from './softContact.ts';

export type ObstacleKind = 'character' | 'self' | 'object' | 'room' | 'floor' | 'wall';

export interface ObstacleRef {
  kind: ObstacleKind;
  /** Entity id (characters, objects), null for the floor, walls and the room. */
  id: string | null;
  name: string;
  /** The other body's proxy (character and self contacts). */
  proxyId?: string;
  part?: string;
  /** The other body part's correction (character and self contacts): the lighter part moves (solve.ts). */
  correction?: CorrectionKind;
  soft: boolean;
  /** A soft piece's give (m): the overlap it takes before a hit counts (QR8; the hit's depth is already net of it). */
  give?: number;
}

export interface Hit extends Penetration {
  characterId: string;
  proxyId: string;
  /** The proxy's axis (world) this frame. */
  axis: { a: Vec3; b: Vec3 };
  /** "right hand", "left knee" … */
  part: string;
  region: ContactRegion;
  soft: boolean;
  correction: CorrectionKind;
  other: ObstacleRef;
  /** The flesh takes it (FLESH1 dent): nothing moves. */
  absorbed: boolean;
  /**
   * Share of the fix this side takes when both sides would move the same way: 1 against objects, 0.5 between two
   * scanned bodies (and within one body), 1 for the body resting on top and 0 for the one under it.
   */
  share: number;
}

export interface BodyInput {
  id: string;
  name: string;
  proxies: readonly ContactProxy[];
  /** Height factor (tolerances and soft limits scale with it). */
  scale: number;
  /** Scanned (selected or all); bodies out of scope are only obstacles. */
  inScope: boolean;
  /** The object or character this one is attached to (its surface is pressable). */
  attachedTo: string | null;
}

export interface MeshObstacle {
  id: string | null;
  kind: 'object' | 'room';
  name: string;
  test: (proxy: Segment) => Penetration | null;
  /** QR8 (§43.8): how far bodies may sink into this soft piece (cushions, mattress, bean bag); overlaps that deep are its give, not clipping. */
  give?: number;
}

export interface PlaneObstacle {
  kind: 'floor' | 'wall';
  name: string;
  point: Vec3;
  normal: Vec3;
  extent?: number;
}

export interface FrameInput {
  bodies: readonly BodyInput[];
  planes: readonly PlaneObstacle[];
  meshes: readonly MeshObstacle[];
  /** True when `upper` rests on `lower` (directly or through characters stacked in between). */
  stackedOn: (upper: string, lower: string) => boolean;
}

/** Bodies whose pelvises are further apart than this are not tested against each other (m). */
export const NEAR = 2.5;

const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];

function center(body: BodyInput): Vec3 | null {
  const p = body.proxies.find((x) => x.id === 'pelvis');
  return p ? [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2] : null;
}

function hitOf(body: BodyInput, proxy: ContactProxy, pen: Penetration, other: ObstacleRef, pressable: boolean, share: number): Hit {
  return {
    ...pen, characterId: body.id, proxyId: proxy.id, axis: { a: proxy.a, b: proxy.b }, part: partLabel(proxy, pen.along), region: proxy.region, soft: proxy.soft,
    correction: proxy.correction, other, absorbed: softSplit(proxy.soft, other.soft, pen.depth, pressable, body.scale).absorbed, share,
  };
}

/** Every penetration deeper than the resting tolerance in one frame, the deepest per (body part, obstacle part). */
export function frameHits(input: FrameInput): Hit[] {
  const best = new Map<string, Hit>();
  const push = (hit: Hit): void => {
    const key = `${hit.characterId}|${hit.proxyId}|${hit.other.kind}:${hit.other.id ?? hit.other.name}:${hit.other.proxyId ?? ''}`;
    const old = best.get(key);
    if (!old || old.depth < hit.depth) best.set(key, hit);
  };
  const bodies = input.bodies;
  for (const body of bodies) {
    if (!body.inScope) continue;
    const tol = CONTACT_TOLERANCE * body.scale;
    const byId = new Map(body.proxies.map((p) => [p.id, p]));
    for (const proxy of body.proxies) {
      for (const plane of input.planes) {
        const pen = segmentVsPlane(proxy, plane.point, plane.normal, plane.extent);
        if (pen && pen.depth > tol) push(hitOf(body, proxy, pen, { kind: plane.kind, id: null, name: plane.name, soft: false }, plane.kind === 'floor', 1));
      }
      for (const mesh of input.meshes) {
        const pen = mesh.test(proxy);
        const give = mesh.give ?? 0;
        if (pen && pen.depth - give > tol) {
          const pressable = (mesh.id !== null && mesh.id === body.attachedTo) || give > 0;
          const hit = give > 0 ? { ...pen, depth: pen.depth - give } : pen;
          push(hitOf(body, proxy, hit, { kind: mesh.kind, id: mesh.id, name: mesh.name, soft: give > 0, ...(give > 0 ? { give } : {}) }, pressable, 1));
        }
      }
    }
    for (const [ida, idb] of SELF_PAIRS) {
      const pa = byId.get(ida);
      const pb = byId.get(idb);
      if (!pa || !pb) continue;
      const pen = segmentVsSegment(pa, pb);
      if (!pen || pen.depth <= tol) continue;
      const back = segmentVsSegment(pb, pa);
      push(hitOf(body, pa, pen, { kind: 'self', id: body.id, name: body.name, proxyId: pb.id, part: partLabel(pb, back?.along ?? 0.5), correction: pb.correction, soft: pb.soft }, true, 0.5));
      if (back) push(hitOf(body, pb, back, { kind: 'self', id: body.id, name: body.name, proxyId: pa.id, part: partLabel(pa, pen.along), correction: pa.correction, soft: pa.soft }, true, 0.5));
    }
  }
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (!a || !b || (!a.inScope && !b.inScope)) continue;
      const ca = center(a);
      const cb = center(b);
      if (ca && cb && Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]) > NEAR) continue;
      const aOnB = input.stackedOn(a.id, b.id);
      const bOnA = input.stackedOn(b.id, a.id);
      const both = a.inScope && b.inScope;
      const shareA = aOnB ? 1 : bOnA ? 0 : both ? 0.5 : 1;
      const shareB = bOnA ? 1 : aOnB ? 0 : both ? 0.5 : 1;
      const tol = CONTACT_TOLERANCE * Math.min(a.scale, b.scale);
      for (const pa of a.proxies) {
        for (const pb of b.proxies) {
          const pen = segmentVsSegment(pa, pb);
          if (!pen || pen.depth <= tol) continue;
          const back = segmentVsSegment(pb, pa) ?? { ...pen, normal: neg(pen.normal) };
          if (a.inScope) push(hitOf(a, pa, pen, { kind: 'character', id: b.id, name: b.name, proxyId: pb.id, part: partLabel(pb, back.along), correction: pb.correction, soft: pb.soft }, true, shareA));
          if (b.inScope) push(hitOf(b, pb, back, { kind: 'character', id: a.id, name: a.name, proxyId: pa.id, part: partLabel(pa, pen.along), correction: pa.correction, soft: pa.soft }, true, shareB));
        }
      }
    }
  }
  return [...best.values()];
}

export interface ContactSpan {
  key: string;
  characterId: string;
  proxyId: string;
  part: string;
  other: ObstacleRef;
  start: number;
  end: number;
  /** Deepest overlap (m) and when. */
  depth: number;
  peak: number;
  /** Every frame of it is taken by the flesh (FLESH1): nothing needs fixing. */
  soft: boolean;
}

/** Merges the sampled frames (in time order, `dt` apart) into spans; a gap of more than 1.5 samples splits a span. */
export function mergeSpans(frames: ReadonlyArray<{ t: number; hits: readonly Hit[] }>, dt: number): ContactSpan[] {
  const open = new Map<string, ContactSpan>();
  const done: ContactSpan[] = [];
  for (const frame of frames) {
    for (const hit of frame.hits) {
      const key = `${hit.characterId}|${hit.proxyId}|${hit.other.kind}:${hit.other.id ?? hit.other.name}:${hit.other.proxyId ?? ''}`;
      const span = open.get(key);
      if (span && frame.t - span.end <= dt * 1.5 + 1e-6) {
        span.end = frame.t;
        span.soft = span.soft && hit.absorbed;
        if (hit.depth > span.depth) {
          span.depth = hit.depth;
          span.peak = frame.t;
          span.part = hit.part;
          span.other = hit.other;
        }
        continue;
      }
      if (span) done.push(span);
      open.set(key, {
        key, characterId: hit.characterId, proxyId: hit.proxyId, part: hit.part, other: hit.other,
        start: frame.t, end: frame.t, depth: hit.depth, peak: frame.t, soft: hit.absorbed,
      });
    }
  }
  done.push(...open.values());
  return done.sort((x, y) => x.start - y.start || x.characterId.localeCompare(y.characterId) || x.key.localeCompare(y.key));
}

/** "0:02.1" */
export function formatClock(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/** "0:02.1–0:02.8 · Mateo's right hand into Couch · 4 cm" */
export function describeSpan(span: ContactSpan, characterName: string): string {
  const other = span.other.kind === 'self'
    ? `their own ${span.other.part ?? 'body'}`
    : span.other.kind === 'character' ? `${span.other.name}'s ${span.other.part ?? 'body'}`
      : span.other.kind === 'floor' ? 'the floor' : span.other.kind === 'wall' ? 'the wall' : span.other.kind === 'room' ? `the room (${span.other.name})` : span.other.name;
  const time = span.end - span.start < 1e-3 ? formatClock(span.start) : `${formatClock(span.start)}–${formatClock(span.end)}`;
  return `${time} · ${characterName}'s ${span.part} into ${other} · ${Math.max(1, Math.round(span.depth * 100))} cm`;
}

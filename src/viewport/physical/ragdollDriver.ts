// Ragdoll-lite in the live scene (ANQ3, SPEC §44.6), called by AttachmentSync right after a character is placed (and
// before anything stacked on it resolves). A character's spans come from its timeline blocks (blend.ts: fallen-pose
// blocks, the derived S4 fall blocks, faint clips). For the span at the playhead the bake is looked up or made:
//   - its start: the character posed (clips only) at the span's start and one 30 Hz frame before (the velocity), with
//     its root where it was then: a free character at its keyed transform, a seated one where it sits, an S4 member
//     riding the tipping stack (its resolved attachment with the tip at that time);
//   - what is below: a height field of straight-down rays (S4's landing surfaces: floor, couch, bed, tables) over the
//     area it can reach;
//   - the bake itself (ragdoll.ts, a few milliseconds) cached in memory by a key of everything it depends on in the
//     document (the body, the placement of this character, its stack and the props).
// Then the frame at the playhead is put on the bones by the span's weight. Pure in time: scrubbing and rendering show
// the same frames. No React.
import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { ceilingHeight } from '../../app/stackCatalog.ts';
import { activeSpan, FAINT_SHARE, ragdollSpans, type RagdollSpan, spansKey } from '../../animation/physical/blend.ts';
import { bakeRagdoll, type RagdollBake, sampleBake, POINT_COUNT, type SupportField } from '../../animation/physical/ragdoll.ts';
import { clampPhysicality } from '../../animation/physical/responses.ts';
import type { RagdollStart } from '../../animation/physical/rig.ts';
import { evaluateDoc } from '../../animation/timeline/evaluate.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { withFallBlocks } from '../../stacking/collapse.ts';
import { characterBelow } from '../../stacking/solver.ts';
import { landingSurfaceQuery } from '../floorSnap/landingSurface.ts';
import { resolvedRoot } from '../gizmo/attachmentSpace.ts';
import { rootOf } from '../objects.ts';
import { applyStackMotion, stackMotionFrame } from '../stackMotion.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

const DEG = Math.PI / 180;
const FRAME = 1 / 30;
/** Reach of the support field around the start (m) and its finest cell (m); at most MAX_CELLS cells a side. */
const REACH = 1.4;
const MIN_CELL = 0.05;
const MAX_CELLS = 64;
const MAX_BAKES = 48;

interface BakeEntry {
  key: string;
  start: RagdollStart;
  bake: RagdollBake;
}

const bakes = new Map<string, BakeEntry>();
let spanCache: { raw: SceneDoc | null; registry: unknown; spans: Map<Id, RagdollSpan[]>; keys: Map<Id, string> } = {
  raw: null, registry: null, spans: new Map(), keys: new Map(),
};

/** Dev/QA: off = no physical layer at all (responses and ragdoll), the canned clips as before ANQ3 (review A/B). */
export const physicalState = { bypass: false };

/** Dev/QA: the last bakes (id, span, settle time, ms). */
export const ragdollStats: Array<{ id: Id; span: string; settledAt: number; ms: number }> = [];

function caches(raw: SceneDoc): typeof spanCache {
  const registry = useAssets.getState().registry;
  if (spanCache.raw !== raw || spanCache.registry !== registry) spanCache = { raw, registry, spans: new Map(), keys: new Map() };
  return spanCache;
}

/** Seconds into a faint clip where it goes limp: its `faint` marker, else a share of its length. */
function faintPoint(clipId: string): number | null {
  const clip = useAssets.getState().registry?.get(clipId)?.clip;
  if (!clip) return null;
  return clip.markers.find((m) => m.name === 'faint')?.time ?? clip.duration * FAINT_SHARE;
}

function spansOf(raw: SceneDoc, id: Id): RagdollSpan[] {
  const c = caches(raw);
  let spans = c.spans.get(id);
  if (!spans) {
    const tracks = raw.timeline.tracks[id];
    spans = ragdollSpans(withFallBlocks(tracks?.layers, tracks?.stackEvents), faintPoint);
    c.spans.set(id, spans);
  }
  return spans;
}

/** What a bake of this character depends on in the document (cached per document). */
function contextKey(raw: SceneDoc, id: Id, spans: readonly RagdollSpan[]): string {
  const c = caches(raw);
  let key = c.keys.get(id);
  if (key === undefined) {
    const parts: unknown[] = [spansKey(spans)];
    for (const eid of raw.order) {
      const e = raw.entities[eid];
      if (!e) continue;
      if (e.kind === 'prop') parts.push([eid, e.assetId, e.transform, e.visible]);
      else if (e.kind === 'character') parts.push([eid, e.transform, e.attachment, eid === id ? e.body : e.body.height, e.pose.clipId]);
    }
    parts.push(raw.timeline.tracks[id]?.transformKeys ?? null, raw.timeline.tracks[id]?.attachKeys ?? null);
    key = JSON.stringify(parts);
    c.keys.set(id, key);
  }
  return key;
}

const temp = new Object3D();
const euler = new Euler();
const saved = { p: new Vector3(), q: new Quaternion(), s: new Vector3() };

/** Puts a stack member's root group where it rode the tipping stack at `at` (its resolved attachment, sway, tip, hop). */
function placeRiding(raw: SceneDoc, entity: CharacterEntity, group: Object3D, at: number): void {
  const root = resolvedRoot(entity);
  if (!root) return;
  root.decompose(temp.position, temp.quaternion, temp.scale);
  applyStackMotion(stackMotionFrame(raw, evaluateDoc(raw, at), at), entity, temp);
  group.position.copy(temp.position);
  group.quaternion.copy(temp.quaternion);
  group.scale.set(1, 1, 1);
  group.updateMatrixWorld(true);
}

/** Puts the character's root group where it was at scene time `at` for a span (seated: where it is now). */
function placeAt(raw: SceneDoc, id: Id, span: RagdollSpan, group: Object3D, at: number): void {
  const entity = raw.entities[id];
  if (entity?.kind !== 'character') return;
  if (span.kind === 'collapse' && entity.attachment) {
    placeRiding(raw, entity, group, at);
  } else if (!entity.attachment) {
    const shown = evaluateDoc(raw, at).entities[id];
    if (shown?.kind !== 'character' || shown.attachment) return;
    const [x, y, z] = shown.transform.position;
    const [rx, ry, rz] = shown.transform.rotationDeg;
    group.position.set(x, y, z);
    group.quaternion.setFromEuler(euler.set(rx * DEG, ry * DEG, rz * DEG, 'XYZ'));
    group.updateMatrixWorld(true);
  }
}

/** The members below `id` that fall in the same collapse (top first): they still ride at its start. */
function fallingBelow(raw: SceneDoc, id: Id, span: RagdollSpan): Id[] {
  const out: Id[] = [];
  const collapse = raw.timeline.tracks[id]?.stackEvents?.find((e) => `fall:${e.id}` === span.id)?.collapse?.id;
  if (!collapse) return out;
  let below = characterBelow(raw, id);
  for (let i = 0; i < 16 && below; i++) {
    if (!raw.timeline.tracks[below]?.stackEvents?.some((e) => e.kind === 'fall' && e.collapse?.id === collapse)) break;
    out.push(below);
    below = characterBelow(raw, below);
  }
  return out;
}

/**
 * Runs `fn` with the falling members below posed and placed as they rode at `at` (bottom up, each on the one below),
 * then puts them back: an upper member's start must not ride a body that already fell.
 */
function withChainAt<T>(raw: SceneDoc, chain: readonly Id[], at: number, fn: () => T): T {
  if (chain.length === 0) return fn();
  const id = chain[chain.length - 1]!;
  const rest = chain.slice(0, -1);
  const entity = raw.entities[id];
  const runtime = characterRuntimes.get(id);
  const group = rootOf(id);
  if (entity?.kind !== 'character' || !runtime || !group) return withChainAt(raw, rest, at, fn);
  const p = group.position.clone();
  const q = group.quaternion.clone();
  const s = group.scale.clone();
  try {
    placeRiding(raw, entity, group, at);
    return runtime.posedAt(at, () => withChainAt(raw, rest, at, fn));
  } finally {
    group.position.copy(p);
    group.quaternion.copy(q);
    group.scale.copy(s);
    group.updateMatrixWorld(true);
  }
}

/** The support height field around the start points (and an S4 fall's landing spot). */
function supportAround(points: Float32Array, spot: readonly number[] | null): SupportField {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const grow = (x: number, z: number): void => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  };
  grow(points[0]! - REACH, points[2]! - REACH);
  grow(points[0]! + REACH, points[2]! + REACH);
  for (let i = 0; i < POINT_COUNT; i++) grow(points[i * 3]!, points[i * 3 + 2]!);
  if (spot) {
    grow(spot[0]! - 0.9, spot[2]! - 0.9);
    grow(spot[0]! + 0.9, spot[2]! + 0.9);
  }
  const extent = Math.max(maxX - minX, maxZ - minZ);
  const cell = Math.max(MIN_CELL, extent / (MAX_CELLS - 1));
  const nx = Math.min(MAX_CELLS, Math.ceil((maxX - minX) / cell) + 1);
  const nz = Math.min(MAX_CELLS, Math.ceil((maxZ - minZ) / cell) + 1);
  const query = landingSurfaceQuery((ceilingHeight() ?? 2.7) - 0.08);
  const heights = new Float32Array(nx * nz);
  let floor = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const hit = query(minX + ix * cell, minZ + iz * cell);
      const h = hit ? hit.y : Number.POSITIVE_INFINITY;
      heights[iz * nx + ix] = h;
      if (hit?.kind === 'floor') floor = Math.min(floor, h);
    }
  }
  return { x0: minX, z0: minZ, cell, nx, nz, heights, outside: floor, floor };
}

const hashId = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

function bakeFor(raw: SceneDoc, id: Id, span: RagdollSpan, spans: readonly RagdollSpan[], group: Object3D, runtime: CharacterRuntime): BakeEntry | null {
  const slot = `${id}|${span.id}`;
  // The start pose depends on the clips: wait for loads in flight (a half-loaded pose must not be baked and kept).
  const loads = runtime.clipLoads;
  const key = `${contextKey(raw, id, spans)}|${loads.finished}`;
  const hit = bakes.get(slot);
  if (hit?.key === key) return hit;
  if (loads.pending > 0) return hit ?? null;
  const began = performance.now();
  saved.p.copy(group.position);
  saved.q.copy(group.quaternion);
  saved.s.copy(group.scale);
  let start: RagdollStart;
  let previous: Float32Array;
  const chain = span.kind === 'collapse' ? fallingBelow(raw, id, span) : [];
  try {
    previous = withChainAt(raw, chain, span.start - FRAME, () => {
      placeAt(raw, id, span, group, span.start - FRAME);
      return runtime.ragdollStartAt(span.start - FRAME).points;
    });
    start = withChainAt(raw, chain, span.start, () => {
      placeAt(raw, id, span, group, span.start);
      return runtime.ragdollStartAt(span.start);
    });
  } finally {
    group.position.copy(saved.p);
    group.quaternion.copy(saved.q);
    group.scale.copy(saved.s);
    group.updateMatrixWorld(true);
  }
  const fall = span.kind === 'collapse'
    ? raw.timeline.tracks[id]?.stackEvents?.find((e) => `fall:${e.id}` === span.id) ?? null
    : null;
  const support = supportAround(start.points, fall ? fall.spot.position : null);
  const bake = bakeRagdoll({ start: start.points, previous, support, seed: hashId(slot) });
  const entry = { key, start, bake };
  bakes.delete(slot);
  bakes.set(slot, entry);
  while (bakes.size > MAX_BAKES) bakes.delete(bakes.keys().next().value as string);
  ragdollStats.unshift({ id, span: span.id, settledAt: bake.settledAt, ms: performance.now() - began });
  ragdollStats.length = Math.min(ragdollStats.length, 16);
  return entry;
}

const points = new Float32Array(POINT_COUNT * 3);

/**
 * The ragdoll of character `id` at scene time t (`scene` = the document at the playhead), on its placed skeleton;
 * no-op outside its spans or with Physicality 0.
 */
export function applyRagdollFor(id: Id, raw: SceneDoc, scene: SceneDoc, t: number): void {
  const shown = scene.entities[id];
  if (physicalState.bypass || shown?.kind !== 'character' || clampPhysicality(shown.physicality) <= 0) return;
  const spans = spansOf(raw, id);
  if (spans.length === 0) return;
  const active = activeSpan(spans, t);
  if (!active) return;
  const runtime = characterRuntimes.get(id);
  const group = rootOf(id);
  if (!runtime || !group) return;
  const entry = bakeFor(raw, id, active.span, spans, group, runtime);
  if (!entry) return;
  sampleBake(entry.bake, t - active.span.start, points);
  runtime.applyRagdoll(entry.start, points, active.weight);
}

/** Dev/QA: what the driver sees for a character at t (spans, the active one, clip loads, the cached bake). */
export function ragdollDebug(id: Id, raw: SceneDoc, t: number): Record<string, unknown> {
  const spans = spansOf(raw, id);
  const active = activeSpan(spans, t);
  const runtime = characterRuntimes.get(id);
  const bake = active ? bakes.get(`${id}|${active.span.id}`) : undefined;
  return {
    spans, active: active ? { id: active.span.id, weight: active.weight } : null, loads: runtime?.clipLoads ?? null,
    bake: bake ? { settledAt: bake.bake.settledAt, start: Array.from(bake.start.points.slice(0, 6)) } : null, bypass: physicalState.bypass,
  };
}

/** Drops every bake (QA: re-bake from scratch). */
export function clearRagdollBakes(): void {
  bakes.clear();
}

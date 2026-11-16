// Automatic foley in the app (SPEC §43.10, QR10): the inputs of `extractFoley` read from the document and the clip
// library, cached per document version and registry: each character's footfalls (QR2's foot plan), attachment changes
// (sitting, lying, standing on, getting off: what the target prop is from its tags), shifts while seated (base blocks
// starting on a seat), big moves (cloth), bed actions and blanket changes (blanket rustle) and stack landings; the
// floor under each foot (the room's floor material per room of a house, rugs by their footprint). The live mix and
// the render play the result as transient clips (`mixClips`).
import type { AudioClip, ClipBlock, Keyframe } from '../animation/timeline/model.ts';
import { sampleStep } from '../animation/timeline/sample.ts';
import { evaluateEntity } from '../animation/timeline/evaluate.ts';
import { placeAt, type PlaceLookup, type Vec3 } from '../animation/reactions/places.ts';
import type { AssetRegistry } from '../assets/registry.ts';
import {
  type CharacterFoley, extractFoley, type FoleyEvent, foleyClipId, foleyClips, footfalls, type SeatChange, type SeatKind,
} from '../audio/foley/extract.ts';
import { resolveFoley } from '../audio/foley/settings.ts';
import { floorSurfaceOf, type RugArea, type SurfaceMap } from '../audio/foley/surfaces.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Entity, SceneDoc } from '../document/types.ts';
import type { Attachment, AttachmentPose } from '../interaction/attachment/model.ts';
import { cellAt, roomCells, SINGLE_CELL_ID } from '../rooms/cells.ts';
import { surfacesForCell } from '../rooms/surfaces.ts';
import { predefinedFrame } from '../viewport/anchors/anchorWorld.ts';
import { feetOf } from '../viewport/feet/feetPlan.ts';
import { characterRuntimes } from '../viewport/views/characterRuntimes.ts';
import { useAssets } from './assets.ts';
import { currentLibrary } from '../audio/bases/library.ts';
import type { RecordingLibrary } from '../audio/bases/catalog.ts';

export interface FoleyState {
  events: FoleyEvent[];
  clips: AudioClip[];
  /** Derived clip id → its event. */
  byClip: Map<string, FoleyEvent>;
}

const EMPTY: FoleyState = { events: [], clips: [], byClip: new Map() };
const DEG = Math.PI / 180;

/** What a character rests on, from the target's kind and the prop's tags. */
export function seatKindOf(raw: SceneDoc, attachment: Attachment | null | undefined, registry: AssetRegistry | null): SeatKind {
  const target = attachment?.target;
  if (!target) return 'floor';
  if (target.type === 'floor') return 'floor';
  if (target.type === 'character') return 'character';
  const prop = raw.entities[target.id];
  const tags = prop?.kind === 'prop' ? registry?.get(prop.assetId)?.tags ?? [] : [];
  const has = (t: string): boolean => tags.includes(t);
  if (has('bed')) return 'bed';
  if (has('couch') || has('sofa')) return 'couch';
  if (has('bean bag')) return 'beanbag';
  if (has('box') && has('hollow')) return has('crate') || has('wood') ? 'crate' : 'box';
  if (has('chair') || has('stool') || has('seat') || has('bench') || has('toilet')) return 'chair';
  return 'other';
}

const actionOf = (pose: AttachmentPose): SeatChange['action'] =>
  pose.startsWith('lay-') ? 'lie' : pose === 'stand-on' ? 'stand-on' : pose === 'lean' ? 'shift' : 'sit';

const sameRest = (a: Attachment | null | undefined, b: Attachment | null | undefined): boolean => {
  if (!a || !b) return !a && !b;
  const ta = a.target.type === 'floor' ? 'floor' : `${a.target.type}:${a.target.id}`;
  const tb = b.target.type === 'floor' ? 'floor' : `${b.target.type}:${b.target.id}`;
  return ta === tb && a.pose === b.pose && a.anchor === b.anchor;
};

function positionOf(raw: SceneDoc, e: Entity, t: number): Vec3 {
  const shown = evaluateEntity(e, raw.timeline.tracks[e.id], t);
  return [...shown.transform.position];
}

function surfaceMap(raw: SceneDoc, registry: AssetRegistry | null): SurfaceMap {
  const room = raw.room;
  const info = room ? registry?.get(room.assetId)?.room : undefined;
  const cells = info ? roomCells(info) : [];
  const fallback = floorSurfaceOf(room?.surfaces.floor.materialId ?? 'texture.floor_oak');
  const floorAt = (x: number, z: number) => {
    if (!room || cells.length <= 1) return fallback;
    const cell = cellAt(cells, x, z);
    const id = cell && cell.id !== SINGLE_CELL_ID ? cell.id : null;
    return floorSurfaceOf(surfacesForCell(room, id).floor.materialId);
  };
  const rugs: RugArea[] = [];
  for (const e of Object.values(raw.entities)) {
    if (e.kind !== 'prop') continue;
    const asset = registry?.get(e.assetId);
    if (!asset?.tags.includes('rug') || !asset.dimensions) continue;
    const { position, rotationDeg, scale } = evaluateEntity(e, raw.timeline.tracks[e.id], 0).transform;
    rugs.push({ x: position[0], z: position[2], halfW: (asset.dimensions[0] * scale[0]) / 2, halfD: (asset.dimensions[2] * scale[2]) / 2, yaw: rotationDeg[1] * DEG });
  }
  return { floorAt, rugs };
}

const startsSeated = (raw: SceneDoc, c: CharacterEntity, t: number): Attachment | null => {
  const keyed = sampleStep(raw.timeline.tracks[c.id]?.attachKeys, t);
  return keyed ? keyed.attachment : c.attachment;
};

function characterFoley(raw: SceneDoc, c: CharacterEntity, registry: AssetRegistry | null, look: PlaceLookup): CharacterFoley {
  const tracks = raw.timeline.tracks[c.id];
  const runtime = characterRuntimes.get(c.id);
  const scale = runtime && runtime.height > 0 ? runtime.height / 1.7 : 1;
  const hips = (t: number): Vec3 => placeAt(raw, c.id, t, look)?.hips ?? positionOf(raw, c, t);
  const shod = c.outfit.items.some((i) => registry?.get(i.assetId)?.slot?.category === 'footwear');
  const feet = c.source.type === 'builtin' ? feetOf(raw, c.id, scale) : null;
  const seats: SeatChange[] = [];
  const moves: CharacterFoley['moves'][number][] = [];
  const blanket: CharacterFoley['blanket'][number][] = [];
  const landings: CharacterFoley['landings'][number][] = [];

  // Attachment changes (step keys): getting off the old seat, settling on the new one.
  const keys = [...(tracks?.attachKeys ?? [])].sort((a, b) => a.t - b.t) as Keyframe<{ attachment: Attachment | null }>[];
  let prev: Attachment | null = c.attachment;
  keys.forEach((k, i) => {
    const next = k.value.attachment;
    if (i === 0 && k.t < 0.05) {
      prev = next;
      return;
    }
    if (sameRest(prev, next)) return;
    const was = seatKindOf(raw, prev, registry);
    if (prev && prev.target.type === 'object') seats.push({ t: k.t, action: 'leave', seat: was, position: hips(Math.max(0, k.t - 0.05)) });
    if (next) {
      const land = k.t + 0.12;
      seats.push({ t: land, action: actionOf(next.pose), seat: seatKindOf(raw, next, registry), position: hips(land) });
    }
    moves.push({ t: k.t, size: 0.8, position: hips(k.t) });
    prev = next;
  });

  // Base blocks: a new block is a big move; on a seat it is a shift; bed actions rustle the blanket.
  for (const b of (tracks?.layers?.base ?? []) as ClipBlock[]) {
    if (b.start < 0.05) continue;
    const at = hips(b.start);
    if (b.linked) {
      blanket.push({ t: b.start, length: Math.min(1.6, b.length), size: 0.8, position: at });
      continue;
    }
    moves.push({ t: b.start, size: 0.5, position: at });
    const seated = startsSeated(raw, c, b.start);
    if (seated?.target.type === 'object' && seated.pose !== 'stand-on') {
      seats.push({ t: b.start + 0.15, action: 'shift', seat: seatKindOf(raw, seated, registry), position: at });
    }
  }

  // Stack hops and falls land with a thud.
  for (const s of tracks?.stackEvents ?? []) {
    const t = s.t + s.duration;
    const spot: Vec3 = [...s.spot.position];
    if (s.kind === 'fall') {
      landings.push({ t, size: 1, position: spot });
      moves.push({ t: s.t, size: 1, position: spot });
    } else if (s.kind === 'leave') landings.push({ t, size: 0.5, position: spot });
    else landings.push({ t, size: 0.3, position: hips(t) });
  }

  return {
    id: c.id, seed: 0, scale, shod,
    footfalls: feet?.feet ? footfalls(feet.plan, 0, feet.path) : [],
    seats, moves, blanket, landings,
  };
}

/** Blanket changes (any keyed blanket param that moves): a rustle over the change, heard at the bed. */
function blanketChanges(raw: SceneDoc): CharacterFoley[] {
  const out: CharacterFoley[] = [];
  for (const e of Object.values(raw.entities)) {
    if (e.kind !== 'blanket') continue;
    const params = raw.timeline.tracks[e.id]?.params ?? {};
    const bed = e.parentId ? raw.entities[e.parentId] : undefined;
    const at: Vec3 = bed ? positionOf(raw, bed, 0) : [...e.transform.position];
    const rustles: CharacterFoley['blanket'][number][] = [];
    for (const list of Object.values(params)) {
      const keys = [...list].sort((a, b) => a.t - b.t);
      for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1]!;
        const b = keys[i]!;
        if (Math.abs(b.value - a.value) < 0.05) continue;
        rustles.push({ t: a.t, length: b.t - a.t, size: Math.min(1, 0.4 + Math.abs(b.value - a.value)), position: at });
      }
    }
    if (rustles.length) out.push({ id: e.id, seed: 0, scale: 1, shod: false, footfalls: [], seats: [], moves: [], blanket: rustles, landings: [] });
  }
  return out;
}

let cache: { doc: SceneDoc; registry: AssetRegistry | null; heights: string; library: RecordingLibrary | null; state: FoleyState } | null = null;

const heightsKey = (raw: SceneDoc): string =>
  raw.order.filter((id) => raw.entities[id]?.kind === 'character').map((id) => (characterRuntimes.get(id)?.height ?? 0).toFixed(3)).join(',');

/** The derived foley of a document (events and their transient clips), cached per document, registry and body sizes. */
export function foleyState(raw: SceneDoc = docs.store.getState().doc): FoleyState {
  const registry = useAssets.getState().registry;
  const settings = resolveFoley(raw.foley);
  if (!settings.enabled || !registry) return EMPTY;
  const heights = heightsKey(raw);
  // Follow-up #38: the recorded library (steps, bed creaks, rustles) replaces procedural sounds once it has loaded.
  const library = currentLibrary();
  if (cache && cache.doc === raw && cache.registry === registry && cache.heights === heights && cache.library === library) return cache.state;
  const look: PlaceLookup = { frameOf: (a) => a.autoFrame ?? predefinedFrame(raw, a), postureOf: () => null };
  const characters: CharacterFoley[] = [];
  for (const id of raw.order) {
    const e = raw.entities[id];
    if (e?.kind === 'character') characters.push(characterFoley(raw, e, registry, look));
  }
  characters.push(...blanketChanges(raw));
  const events = extractFoley({ characters, surfaces: surfaceMap(raw, registry), end: raw.timeline.duration });
  const clips = foleyClips(events, settings, library);
  const byClip = new Map<string, FoleyEvent>();
  for (const e of events) byClip.set(foleyClipId(e.id), e);
  const state = { events, clips, byClip };
  cache = { doc: raw, registry, heights, library, state };
  return state;
}

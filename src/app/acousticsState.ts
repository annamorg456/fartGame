// Room acoustics in the app (SPEC §43.10, QR10): the acoustics of the loaded room (each room of a house) from its size,
// floor and wall finishes, the soft furniture in it and the people; the reverb impulse responses the mixer convolves
// with (cached by key); and how each clip of the mix sounds (`clipSpaces`): where it comes from (a fart or prank
// event's character or prop, a voice line's speaker, a foley event), whether that is inside a hollow box or under a
// blanket (muffled), which room it rings in and, in renders, its pan and distance from the rendering camera.
// Audio row clips the user placed (music, effects) stay dry. Pure inputs only, so the live mix and the render agree.
import { Quaternion, Vector3 } from 'three';
import type { AudioClip } from '../animation/timeline/model.ts';
import { evaluateEntity } from '../animation/timeline/evaluate.ts';
import { placeAt, type PlaceLookup, type Vec3 } from '../animation/reactions/places.ts';
import {
  type Acoustics, acousticsKey, type Enclosure, furnitureAbsorption, impulseResponse, type ItemSpace, itemSpace, type Listener,
  listenerPlacement, roomAcoustics, wallKindOf,
} from '../audio/acoustics.ts';
import { resolveFoley } from '../audio/foley/settings.ts';
import { floorSurfaceOf } from '../audio/foley/surfaces.ts';
import type { Reverbs } from '../audio/mixer.ts';
import { type CameraLike, resolveCameraPose, type TargetResolver } from '../cameras/constraints.ts';
import { docs } from '../document/store.ts';
import type { CameraEntity, Id, SceneDoc } from '../document/types.ts';
import { containerOf, fartBoxOf } from '../interaction/attachment/containerGas.ts';
import { cellAt, rectDepth, rectWidth, roomCells, SINGLE_CELL_ID } from '../rooms/cells.ts';
import { surfacesForCell, WALL_SIDES, wallFinishFor } from '../rooms/surfaces.ts';
import { predefinedFrame } from '../viewport/anchors/anchorWorld.ts';
import { useAssets } from './assets.ts';
import { sceneCameraAt } from './cameraActions.ts';
import { coverGas } from './coverState.ts';
import { foleyState } from './foleyState.ts';
import { speakerOfClip } from './voiceState.ts';

/** The room key of a place outside every room (no room loaded): a neutral small room. */
const OPEN_ROOM = 'studio';
const STUDIO: Acoustics = roomAcoustics({ width: 5, depth: 5, height: 3, floor: 'wood', walls: ['paint'], furniture: 4, people: 1 });

export interface RoomAcoustics {
  rooms: Map<string, Acoustics>;
  /** The room key of a world point. */
  roomAt: (p: Vec3) => string;
}

let roomCache: { room: unknown; entities: unknown; registry: unknown; value: RoomAcoustics } | null = null;

/** The acoustics of every room of the document (one for a single room), cached per room, entities and registry. */
export function roomAcousticsOf(raw: SceneDoc = docs.store.getState().doc): RoomAcoustics {
  const registry = useAssets.getState().registry;
  if (roomCache && roomCache.room === raw.room && roomCache.entities === raw.entities && roomCache.registry === registry) return roomCache.value;
  const info = raw.room ? registry?.get(raw.room.assetId)?.room : undefined;
  const rooms = new Map<string, Acoustics>();
  let value: RoomAcoustics;
  if (!raw.room || !info) {
    rooms.set(OPEN_ROOM, STUDIO);
    value = { rooms, roomAt: () => OPEN_ROOM };
  } else {
    const room = raw.room;
    const cells = roomCells(info);
    const cellOf = (x: number, z: number): string => (cells.length > 1 ? cellAt(cells, x, z, 0.3)?.id ?? cells[0]!.id : cells[0]?.id ?? SINGLE_CELL_ID);
    const furniture = new Map<string, number>();
    const people = new Map<string, number>();
    for (const e of Object.values(raw.entities)) {
      const [x, , z] = e.transform.position;
      const key = cellOf(x, z);
      if (e.kind === 'character') people.set(key, (people.get(key) ?? 0) + 1);
      if (e.kind !== 'prop') continue;
      const asset = registry?.get(e.assetId);
      if (asset) furniture.set(key, (furniture.get(key) ?? 0) + furnitureAbsorption(asset.tags, asset.dimensions));
    }
    for (const cell of cells) {
      const surfaces = surfacesForCell(room, cell.id === SINGLE_CELL_ID ? null : cell.id);
      rooms.set(cell.id, roomAcoustics({
        width: rectWidth(cell.rect), depth: rectDepth(cell.rect), height: cell.height,
        floor: floorSurfaceOf(surfaces.floor.materialId),
        walls: WALL_SIDES.map((side) => wallKindOf(wallFinishFor(surfaces.walls, side).wallpaperId)),
        furniture: furniture.get(cell.id) ?? 0, people: people.get(cell.id) ?? 0,
      }));
    }
    value = { rooms, roomAt: (p) => cellOf(p[0], p[2]) };
  }
  roomCache = { room: raw.room, entities: raw.entities, registry, value };
  return value;
}

const irCache = new Map<string, [Float32Array, Float32Array]>();

/** The impulse responses of the current document's rooms (the mixer asks by room key). */
export const roomReverbs: Reverbs = {
  ir(room, sampleRate) {
    const a = roomAcousticsOf().rooms.get(room);
    if (!a) return null;
    const key = `${acousticsKey(a, 1)}@${sampleRate}`;
    let ir = irCache.get(key);
    if (!ir) {
      ir = impulseResponse(a, 1, sampleRate);
      irCache.set(key, ir);
      while (irCache.size > 8) irCache.delete(irCache.keys().next().value as string);
    }
    return ir;
  },
};

interface ClipOrigin {
  position: Vec3;
  enclosure: Enclosure;
}

/** Where each placed clip of the mix comes from (clips the user put on the Audio row have none). */
function clipOrigins(raw: SceneDoc, clips: readonly AudioClip[]): Map<string, ClipOrigin> {
  const registry = useAssets.getState().registry;
  const asset = (id: string) => registry?.get(id);
  const look: PlaceLookup = { frameOf: (a) => a.autoFrame ?? predefinedFrame(raw, a), postureOf: () => null };
  const at = (id: Id, t: number, part: 'hips' | 'nose'): Vec3 | null => {
    const e = raw.entities[id];
    if (!e) return null;
    if (e.kind === 'character') return placeAt(raw, id, t, look)?.[part] ?? [...e.transform.position];
    return [...evaluateEntity(e, raw.timeline.tracks[id], t).transform.position];
  };
  const inBox = (id: Id, t: number): boolean => raw.entities[id]?.kind === 'character' && !!containerOf(raw, id, t, asset);
  const events = new Map<Id, { owner: Id; t: number; into?: Id }>();
  const speakers = new Map<Id, Id>();
  for (const [owner, tracks] of Object.entries(raw.timeline.tracks)) {
    for (const e of tracks.events ?? []) events.set(e.id, { owner, t: e.t, into: e.into });
    for (const v of tracks.voice ?? []) speakers.set(v.id, owner);
  }
  const foley = foleyState(raw).byClip;
  const cover = coverGas(raw);
  const out = new Map<string, ClipOrigin>();
  for (const clip of clips) {
    const f = foley.get(clip.id);
    if (f) {
      out.set(clip.id, { position: f.position, enclosure: inBox(f.entityId, f.t) ? 'box' : 'open' });
      continue;
    }
    // Follow-up #38: automatic voices sound at their speaker's nose like voice lines.
    const speaker = speakers.get(clip.id) ?? speakerOfClip(clip.id);
    if (speaker) {
      const p = at(speaker, clip.start, 'nose');
      if (p) out.set(clip.id, { position: p, enclosure: inBox(speaker, clip.start) ? 'box' : 'open' });
      continue;
    }
    const event = clip.linkedEventId ? events.get(clip.linkedEventId) : undefined;
    if (event && clip.linkedEventId) {
      const p = at(event.owner, event.t, 'hips');
      if (!p) continue;
      const boxed = raw.entities[event.owner]?.kind === 'character' && !!fartBoxOf(raw, event.owner, event, asset);
      const enclosure: Enclosure = cover.trapped.has(clip.linkedEventId) ? 'blanket' : boxed ? 'box' : 'open';
      out.set(clip.id, { position: p, enclosure });
      continue;
    }
    // P4: derived cushion triggers (`derived:<cushion>~<character>~…`) sound at the cushion.
    if (clip.id.startsWith('derived:') && clip.id.includes('~')) {
      const cushion = clip.id.slice('derived:'.length).split('~')[0] ?? '';
      const p = at(cushion, clip.start, 'hips');
      if (p) out.set(clip.id, { position: p, enclosure: 'open' });
    }
  }
  return out;
}

/** The rendering camera at a scene time (the camera track, or one camera), resolved from the document. */
export type ListenerAt = (t: number) => Listener | null;

function docResolver(raw: SceneDoc, t: number): TargetResolver {
  const look: PlaceLookup = { frameOf: (a) => a.autoFrame ?? predefinedFrame(raw, a), postureOf: () => null };
  return {
    point(targetId, _bone, out) {
      const e = raw.entities[targetId];
      if (!e) return null;
      if (e.kind === 'character') {
        const nose = placeAt(raw, targetId, t, look)?.nose;
        if (nose) return out.set(nose[0], nose[1], nose[2]);
      }
      const p = evaluateEntity(e, raw.timeline.tracks[targetId], t).transform.position;
      return out.set(p[0], p[1] + (e.kind === 'prop' ? 0.4 : 0), p[2]);
    },
    yawDeg(targetId) {
      const e = raw.entities[targetId];
      return e ? evaluateEntity(e, raw.timeline.tracks[targetId], t).transform.rotationDeg[1] : 0;
    },
  };
}

/** The listener of a render: `camera` = 'track' (the camera track) or a camera id; null = no camera (no placement). */
export function renderListener(raw: SceneDoc, camera: 'track' | Id | null): ListenerAt | null {
  if (!camera) return null;
  return (t) => {
    const id = camera === 'track' ? sceneCameraAt(raw, t) : camera;
    const e = id ? raw.entities[id] : undefined;
    if (e?.kind !== 'camera') return null;
    const shown = evaluateEntity(e, raw.timeline.tracks[e.id], t) as CameraEntity;
    const pose = resolveCameraPose(shown as CameraLike, t, docResolver(raw, t), { position: new Vector3(), quaternion: new Quaternion() });
    const q = pose.quaternion;
    return { position: [pose.position.x, pose.position.y, pose.position.z], quaternion: [q.x, q.y, q.z, q.w] };
  };
}

/**
 * How each clip sounds (room reverb, muffling, and with a listener its pan and distance). Clips without an origin
 * are left dry. Acoustics off: no reverb or muffling (the listener placement still applies in renders).
 */
export function clipSpaces(raw: SceneDoc, clips: readonly AudioClip[], listener: ListenerAt | null = null): Map<string, ItemSpace> {
  const settings = resolveFoley(raw.foley);
  const out = new Map<string, ItemSpace>();
  if (!settings.acoustics && !listener) return out;
  const acoustics = roomAcousticsOf(raw);
  const byId = new Map(clips.map((c) => [c.id, c]));
  for (const [id, origin] of clipOrigins(raw, clips)) {
    const clip = byId.get(id);
    if (!clip) continue;
    const l = listener?.(clip.start) ?? null;
    out.set(id, itemSpace({
      enclosure: settings.acoustics ? origin.enclosure : 'open',
      placement: l ? listenerPlacement(origin.position, l) : null,
      reverb: settings.reverb,
      room: settings.acoustics ? acoustics.roomAt(origin.position) : undefined,
    }));
  }
  return out;
}

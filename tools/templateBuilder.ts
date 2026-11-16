// Template builder for tools/templates.ts (B13, SPEC §10): a scene document assembled from the manifest (room layouts,
// anchors) and the character presets, with ids seeded from the template slug so a rerun gives the same files.
// LGT2 (SPEC §36): templates that use a video lighting rig get their preset lights as entities (so the rig can dim them).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Euler, Matrix4, Vector3 } from 'three';
import type { AssetEntry } from '../src/assets/manifest.ts';
import { garmentCatalog } from '../src/character/outfit/catalog.ts';
import { normalizeOutfit } from '../src/character/outfit/rules.ts';
import { type CharacterPreset, characterFromPreset, hashString, parsePreset } from '../src/character/presets/preset.ts';
import { createCamera, createEmptyDocument, createProp } from '../src/document/factory.ts';
import type {
  CameraEntity, CharacterEntity, ExpressionId, HandPropChoice, Id, LightEntity, PropEntity, RoomSurfaces, SceneDoc, Vec3,
} from '../src/document/types.ts';
import type { AnchorDef } from '../src/interaction/anchors.ts';
import { snapAttachment } from '../src/interaction/snap.ts';
import { createRoomProps, roomInstanceFromAsset } from '../src/rooms/layout.ts';
import { applyRigPlan } from '../src/document/commands/rig.ts';
import { parsePreset as parseLightingPreset } from '../src/rooms/lighting/preset.ts';
import { applyPlan, planPresetLights } from '../src/rooms/lighting/presetsToEntities.ts';
import { buildRig } from '../src/rooms/lighting/rigs/build.ts';
import type { RigType } from '../src/rooms/lighting/rigs/model.ts';

export const root = resolve(import.meta.dirname, '..');
export const CREATED = '2026-10-23T00:00:00.000Z';

const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'manifest.json'), 'utf8')) as { assets: AssetEntry[] };
const assets = new Map(manifest.assets.map((a) => [a.id, a]));
export const lookup = (id: string): AssetEntry | undefined => assets.get(id);
const catalog = garmentCatalog({ get: lookup });

// Follow-up #32: the template cast (tools/cast, the 26 earlier presets) plus the library presets (src/data/characters).
const presets = new Map<string, CharacterPreset>();
for (const presetDir of [join(root, 'tools', 'cast'), join(root, 'src', 'data', 'characters')]) {
  for (const file of readdirSync(presetDir).filter((f) => f.endsWith('.json'))) {
    const preset = parsePreset(JSON.parse(readFileSync(join(presetDir, file), 'utf8')));
    presets.set(preset.id, preset);
  }
}

const DEG = 180 / Math.PI;
export const round = (v: number, d = 3): number => {
  const x = Math.round(v * 10 ** d) / 10 ** d;
  return Object.is(x, -0) ? 0 : x;
};

/** Camera rotation (XYZ Euler, degrees) that looks from `eye` at `target` (the camera looks down its -Z). */
export function lookRotation(eye: Vec3, target: Vec3): Vec3 {
  const m = new Matrix4().lookAt(new Vector3(...eye), new Vector3(...target), new Vector3(0, 1, 0));
  const e = new Euler().setFromRotationMatrix(m, 'XYZ');
  return [round(e.x * DEG, 2), round(e.y * DEG, 2), round(e.z * DEG, 2)];
}

/** Yaw (degrees) that turns a character at `from` (facing +Z at 0) toward `to`. */
export function yawToward(from: Vec3, to: Vec3): number {
  return round(Math.atan2(to[0] - from[0], to[2] - from[2]) * DEG, 1);
}

interface CharacterOptions {
  name?: string;
  position?: Vec3;
  /** Degrees, or a point to face. */
  face?: number | Vec3;
  clipId?: string;
  offset: number;
  handProp?: HandPropChoice;
  outfit?: string[];
  expression?: { id: ExpressionId; amount: number };
}

export class TemplateBuilder {
  readonly doc: SceneDoc;
  private n = 0;
  private readonly furniture = new Map<string, PropEntity>();

  constructor(readonly slug: string, name: string, roomId: string, lighting: Partial<SceneDoc['lighting']>) {
    this.doc = createEmptyDocument(name, CREATED);
    const room = lookup(roomId);
    if (!room) throw new Error(`${roomId} is not in the manifest`);
    const { props, missing } = createRoomProps(room, lookup, () => this.id());
    if (missing.length > 0) throw new Error(`${slug}: room pieces missing: ${missing.map((m) => m.assetId).join(', ')}`);
    this.doc.room = roomInstanceFromAsset(room);
    for (const prop of props) this.add(prop);
    for (const prop of props) if (!this.furniture.has(prop.name)) this.furniture.set(prop.name, prop);
    // LGT1: the app instantiates the preset's light entities when the template loads (it has the preset files).
    this.doc.lighting = { ...this.doc.lighting, presetLights: false, ...lighting };
  }

  /** Deterministic 12-char id (the app gives fresh ids when the template is loaded). */
  id(): Id {
    const hex = hashString(`${this.slug}#${this.n++}`) + hashString(`${this.slug}@${this.n}`);
    return BigInt(`0x${hex}`).toString(36).padStart(12, '0').slice(-12);
  }

  protected add(entity: SceneDoc['entities'][Id]): void {
    this.doc.entities[entity.id] = entity;
    this.doc.order.push(entity.id);
  }

  piece(name: string): PropEntity {
    const prop = this.furniture.get(name);
    if (!prop) throw new Error(`${this.slug}: no room piece named "${name}"`);
    return prop;
  }

  character(presetId: string, o: CharacterOptions): CharacterEntity {
    const preset = presets.get(presetId);
    if (!preset) throw new Error(`Unknown preset ${presetId}`);
    const position = o.position ?? [0, 0, 0];
    const entity = characterFromPreset(preset, this.id(), o.name ?? preset.name, position, o.offset);
    if (o.face !== undefined) entity.transform.rotationDeg = [0, typeof o.face === 'number' ? o.face : yawToward(position, o.face), 0];
    if (o.clipId) entity.pose.clipId = o.clipId;
    if (o.handProp) entity.pose.handProp = o.handProp;
    if (o.expression) entity.head.expression = { ...o.expression };
    if (o.outfit) entity.outfit = normalizeOutfit({ items: o.outfit.map((assetId) => ({ assetId })) }, catalog);
    for (const item of entity.outfit.items) {
      const rule = catalog(item.assetId);
      if (!rule) throw new Error(`${this.slug}: unknown garment ${item.assetId}`);
      if (rule.sexes && !rule.sexes.includes(preset.sex)) throw new Error(`${this.slug}: ${item.assetId} does not fit a ${preset.sex} body`);
    }
    this.add(entity);
    return entity;
  }

  /** Puts a character on a furniture anchor with a clip from the anchor's list (like a snap, SPEC §8.2). */
  seat(character: CharacterEntity, pieceName: string, anchorId: string, clipId: string): void {
    const piece = this.piece(pieceName);
    const anchor = (lookup(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === anchorId);
    if (!anchor) throw new Error(`${this.slug}: ${pieceName} has no anchor ${anchorId}`);
    if (!anchor.poses.includes(clipId)) throw new Error(`${this.slug}: ${clipId} is not allowed on ${pieceName}#${anchorId}`);
    const clip = lookup(clipId);
    if (!clip) throw new Error(`Unknown clip ${clipId}`);
    character.attachment = snapAttachment({ type: 'furniture', id: piece.id }, anchor, { id: clipId, family: clip.clip?.family });
    character.pose.clipId = clipId;
    // The free-standing fallback (used after a detach): half a metre in front of the anchor.
    const yaw = (piece.transform.rotationDeg[1] * Math.PI) / 180;
    const [lx, , lz] = anchor.position;
    const fz = lz + 0.5;
    const p = piece.transform.position;
    character.transform.position = [round(p[0] + lx * Math.cos(yaw) + fz * Math.sin(yaw)), 0, round(p[2] - lx * Math.sin(yaw) + fz * Math.cos(yaw))];
  }

  lookAt(character: CharacterEntity, target: CharacterEntity | Vec3): void {
    character.pose.lookAt = Array.isArray(target)
      ? { mode: 'point', point: target, targetId: null }
      : { mode: 'character', point: null, targetId: target.id };
  }

  prop(assetId: string, name: string, position: Vec3, yawDeg = 0): PropEntity {
    if (!lookup(assetId)) throw new Error(`Unknown prop ${assetId}`);
    const prop = createProp(this.id(), assetId, name, position);
    prop.transform.rotationDeg = [0, yawDeg, 0];
    this.add(prop);
    // ANQ3: an added seat can be used like a room piece (seat, sitDown, seatCushion) by its name.
    if (!this.furniture.has(name)) this.furniture.set(name, prop);
    return prop;
  }

  /** LGT1: the preset's sun/window/key and the lamps' practical lights as entities (what the app does on load). */
  presetLights(): void {
    if (this.doc.lighting.presetLights || !this.doc.room) return;
    const room = lookup(this.doc.room.assetId);
    const file = room?.files[`lighting.${this.doc.lighting.presetId ?? 'day'}`];
    if (!room?.room || !file) throw new Error(`${this.slug}: no lighting preset file`);
    const preset = parseLightingPreset(JSON.parse(readFileSync(join(root, 'public', 'assets', file), 'utf8')));
    const plan = planPresetLights({
      entities: this.doc.entities, order: this.doc.order, preset, room: room.room, lampOf: (id) => lookup(id)?.light,
      newId: () => this.id(), lampsOn: this.doc.lighting.lamps, missingOnly: true,
    });
    applyPlan(this.doc, plan);
    this.doc.lighting.presetLights = true;
    this.doc.lighting.lamps = {};
  }

  /** LGT2: a video lighting rig around `subject` (world), shot from `eye`; TV glow uses the room's TV. */
  rig(type: RigType, subject: Vec3, eye: Vec3): void {
    this.presetLights();
    const tv = this.furniture.get('TV');
    const tvSize = tv ? lookup(tv.assetId)?.dimensions : undefined;
    const ceiling = this.doc.room ? lookup(this.doc.room.assetId)?.room?.size.height ?? 2.6 : 2.6;
    const lights = this.doc.order.map((id) => this.doc.entities[id]).filter((e): e is LightEntity => e?.kind === 'light');
    const rigId = this.id();
    const plan = buildRig(type, {
      rigId, newId: () => this.id(), subject, characterId: null, characterYawDeg: 0,
      toCamera: [eye[0] - subject[0], 0, eye[2] - subject[2]], cameraPosition: eye, ceiling, floorY: 0,
      tv: tv && tvSize ? { position: [...tv.transform.position], yawDeg: tv.transform.rotationDeg[1], size: [...tvSize] } : null,
      lights,
    });
    if (plan.error) throw new Error(`${this.slug}: ${plan.error}`);
    applyRigPlan(this.doc, rigId, plan);
  }

  /** SCN1: the room's floor and wall finishes (walls may carry per-wall overrides: an accent wall). */
  surfaces(surfaces: RoomSurfaces): void {
    if (!this.doc.room) throw new Error(`${this.slug}: no room`);
    for (const id of [surfaces.floor.materialId, surfaces.walls.wallpaperId, ...Object.values(surfaces.walls.overrides ?? {}).map((o) => o.wallpaperId)]) {
      if (id && lookup(id)?.type !== 'texture') throw new Error(`${this.slug}: unknown surface texture ${id}`);
    }
    this.doc.room.surfaces = structuredClone(surfaces);
  }

  camera(name: string, eye: Vec3, target: Vec3, focalLengthMm: number): CameraEntity {
    const camera = createCamera(this.id(), name, eye, lookRotation(eye, target));
    camera.focalLengthMm = focalLengthMm;
    camera.dof.focus = { type: 'distance', distance: round(new Vector3(...eye).distanceTo(new Vector3(...target)), 2) };
    this.add(camera);
    this.doc.activeCameraId ??= camera.id;
    return camera;
  }
}

export interface Definition {
  slug: string;
  name: string;
  description: string;
  build: (slug: string, name: string) => TemplateBuilder;
}

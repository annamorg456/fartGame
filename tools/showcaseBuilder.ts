// Template builder for tools/showcaseTemplates.ts (T3, SPEC §36): the T1 prank builder plus what the attachment and
// lighting templates need: a character attached inside a prop (an ATT2 auto frame from the prop's `hollow` metadata,
// as "Sit inside" stores it), param keys (light on/off, camera exposure), glowing fart events and room-piece removal.
// Everything is an ordinary document item, so the templates stay editable.
import type { Easing, SceneEvent } from '../src/animation/timeline/model.ts';
import type { CameraEntity, CharacterEntity, Id, LightEntity, PropEntity, Vec3 } from '../src/document/types.ts';
import { type AttachmentPose, createAttachment, FAMILY_DEFAULT_CLIP } from '../src/interaction/attachment/model.ts';
import { GLOW_RANGE } from '../src/particles/palettes.ts';
import { type FartOptions, PrankBuilder } from './prankBuilder.ts';
import { lookup, round, yawToward } from './templateBuilder.ts';

const DEG = Math.PI / 180;

/** A world direction in a prop's local frame (yaw only: props stand upright). */
function toLocalDir(prop: PropEntity, dir: Vec3): Vec3 {
  const yaw = prop.transform.rotationDeg[1] * DEG;
  const x = dir[0] * Math.cos(yaw) - dir[2] * Math.sin(yaw);
  const z = dir[0] * Math.sin(yaw) + dir[2] * Math.cos(yaw);
  const len = Math.hypot(x, z) || 1;
  return [round(x / len, 4), 0, round(z / len, 4)];
}

export class ShowcaseBuilder extends PrankBuilder {
  /**
   * Attaches a character inside a hollow prop (ATT2 Sit inside): the auto frame is the inner floor under the prop's
   * origin (`hollow.innerFloorHeight`, local space, scaled with the prop at resolve time), facing the world point
   * `face`. `pose` defaults to what the auto rule picks for the box sizes here (crouch-inside); the clip to the
   * family's default.
   */
  attachInside(character: CharacterEntity, prop: PropEntity, face: Vec3, pose: AttachmentPose = 'crouch-inside', clipId?: string): void {
    const hollow = lookup(prop.assetId)?.hollow;
    if (!hollow) throw new Error(`${this.slug}: ${prop.assetId} is not hollow`);
    const p = prop.transform.position;
    const forward = toLocalDir(prop, [face[0] - p[0], 0, face[2] - p[2]]);
    const clip = clipId ?? FAMILY_DEFAULT_CLIP[pose];
    if (!lookup(clip)) throw new Error(`Unknown clip ${clip}`);
    const attachment = createAttachment({ type: 'object', id: prop.id }, pose, { position: [0, hollow.innerFloorHeight, 0], normal: [0, 1, 0], forward });
    attachment.clipId = clip;
    character.attachment = attachment;
    character.pose.clipId = clip;
    // The free-standing fallback (after a detach): beside the prop, facing the same way.
    const yaw = yawToward(p, face);
    const reach = Math.max(...(lookup(prop.assetId)?.dimensions ?? [0.5, 0, 0.5])) * prop.transform.scale[0] * 0.5 + 0.35;
    character.transform.position = [round(p[0] + Math.sin(yaw * DEG) * reach), 0, round(p[2] + Math.cos(yaw * DEG) * reach)];
    character.transform.rotationDeg = [0, yaw, 0];
  }

  /** A free-standing character turns on the spot from `fromYaw` to `toYaw` (degrees) over [start, end]. */
  turn(character: CharacterEntity, start: number, end: number, fromYaw: number, toYaw: number): void {
    const tracks = (this.doc.timeline.tracks[character.id] ??= {});
    const keys = (tracks.transformKeys ??= []);
    const position: Vec3 = [round(character.transform.position[0]), 0, round(character.transform.position[2])];
    const key = (t: number, yaw: number, easing: Easing) =>
      keys.push({ t: round(t, 4), value: { position: [...position], rotationDeg: [0, round(yaw, 1), 0], scale: [1, 1, 1] }, easing });
    if (!keys.some((k) => k.t === 0)) key(0, fromYaw, 'linear');
    key(start, fromYaw, 'smooth');
    key(end, toYaw, 'linear');
    keys.sort((a, b) => a.t - b.t);
  }

  /** Removes a room piece from the scene (the room layout's books on a table that now carries something else). */
  removePiece(name: string): void {
    const piece = this.piece(name);
    delete this.doc.entities[piece.id];
    this.doc.order = this.doc.order.filter((id) => id !== piece.id);
  }

  /** Keys on a param row (`light.on`, `camera.exposure`, …): [time, value] pairs, sorted. */
  keys(id: Id, paramId: string, keys: ReadonlyArray<readonly [number, number]>, easing: Easing = 'linear'): void {
    const tracks = (this.doc.timeline.tracks[id] ??= {});
    const params = (tracks.params ??= {});
    const list = (params[paramId] ??= []);
    for (const [t, value] of keys) list.push({ t: round(t, 4), value, easing });
    list.sort((a, b) => a.t - b.t);
  }

  /** The light entities (preset, practical and rig lights) in document order. */
  lights(): LightEntity[] {
    return this.doc.order.map((id) => this.doc.entities[id]).filter((e): e is LightEntity => e?.kind === 'light');
  }

  /** The practical light of a lamp prop (after presetLights()). */
  practicalOf(prop: PropEntity): LightEntity {
    const light = this.lights().find((l) => l.practical?.propId === prop.id);
    if (!light) throw new Error(`${this.slug}: ${prop.name} has no practical light`);
    return light;
  }

  /** Switches lights off at `off` and back on at `on` (step keys on `light.on`; on before and after). */
  lightsOut(lights: readonly LightEntity[], off: number, on: number): void {
    for (const light of lights) {
      light.on = true;
      this.keys(light.id, 'light.on', [[0, 1], [off, 0], [on, 1]]);
    }
  }

  /** Camera exposure keys (EV relative to the preset): the eyes adjusting to the dark and back. */
  exposure(camera: CameraEntity, keys: ReadonlyArray<readonly [number, number]>): void {
    this.keys(camera.id, 'camera.exposure', keys);
  }

  /** A camera's look (LGT2 §34.4): bloom 0–1 and the default grading. */
  bloom(camera: CameraEntity, bloom: number): void {
    camera.look = { bloom, contrast: 0, saturation: 0, warmth: 0 };
  }

  /** A fart marker that glows (T3: self-lit, so it blooms in the dark). */
  glowFart(character: CharacterEntity, t: number, glow: number, o: FartOptions = {}): SceneEvent {
    const event = this.fart(character, t, o);
    const stored = this.doc.timeline.tracks[character.id]?.events?.find((e) => e.id === event.id);
    if (!stored) throw new Error(`${this.slug}: fart event missing`);
    stored.glow = Math.min(GLOW_RANGE[1], Math.max(GLOW_RANGE[0], glow));
    return stored;
  }
}

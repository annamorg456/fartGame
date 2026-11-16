// Template builder for tools/houseTemplates.ts (HOUSE4, SPEC §47.6, §47.11): the T3 showcase builder plus what the
// house templates need: walks along a path of waypoints (corners turned on the way, a run is the walk loop played
// faster), a camera path through the rooms (transform keys from eye and target points) and the room (`cellId`) of every
// prop a template adds, so the house streams and culls them like its own furniture. Everything is an ordinary document
// item, so the templates stay editable. Follow-up #45: manual blanket releases and sitting on a stack anchor, as the
// stack and test builders have them.
import type { Easing, KeyTransform, SceneEvent } from '../src/animation/timeline/model.ts';
import type { ReleaseSide } from '../src/blanket/release.ts';
import { addEvents } from '../src/document/commands/timeline/events.ts';
import type { BlanketEntity, CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../src/document/types.ts';
import { type AttachmentPose, createAttachment } from '../src/interaction/attachment/model.ts';
import { cellIdAt, roomCells } from '../src/rooms/cells.ts';
import { ShowcaseBuilder } from './showcaseBuilder.ts';
import { STACK_CATALOG } from './stackBuilder.ts';
import { lookRotation, lookup, round, yawToward } from './templateBuilder.ts';

/** Walking pace (m/s) of `clip.walk_in_place` at speed 1, and the pace a run plays it at. */
export const WALK_SPEED = 1.15;
export const RUN = { speed: 2.6, clipSpeed: 1.9 } as const;
/** Half the time a walker takes to turn a corner (the corner is cut by pace × this on each side). */
const TURN_HALF = 0.18;

export interface WalkOptions {
  /** Metres per second along the path. */
  speed?: number;
  /** Playback speed of the walk loop (a run plays it faster). */
  clipSpeed?: number;
  clipId?: string;
  /** Yaw (degrees) to turn to on the spot after the last waypoint (within 0.35 s). */
  faceAfter?: number;
}

export interface CameraKey {
  t: number;
  eye: Vec3;
  target: Vec3;
  easing?: Easing;
}

export class HouseBuilder extends ShowcaseBuilder {
  constructor(slug: string, name: string, lighting: Partial<SceneDoc['lighting']>, duration: number) {
    super(slug, name, 'room.house', lighting, duration);
  }

  private transformKeys(id: string): NonNullable<SceneDoc['timeline']['tracks'][string]['transformKeys']> {
    const tracks = (this.doc.timeline.tracks[id] ??= {});
    return (tracks.transformKeys ??= []);
  }

  private key(character: CharacterEntity, t: number, position: Vec3, yaw: number, easing: Easing = 'linear'): void {
    const keys = this.transformKeys(character.id);
    const value: KeyTransform = { position: [round(position[0]), 0, round(position[2])], rotationDeg: [0, round(yaw, 1), 0], scale: [1, 1, 1] };
    const at = round(t, 4);
    const same = keys.findIndex((k) => k.t === at);
    if (same >= 0) keys.splice(same, 1);
    keys.push({ t: at, value, easing });
    keys.sort((a, b) => a.t - b.t);
  }

  /**
   * A free-standing walk through `points` (floor positions) from `start`, at `speed` m/s, facing the way it goes and
   * turning at each corner on the way (the corner cut by a few centimetres). The walk loop plays on Base for the whole
   * way. A first walk places the character at the first point (a key at 0); a later one carries on from where the
   * character stands. Returns the time the last point is reached.
   */
  walkPath(character: CharacterEntity, points: readonly Vec3[], start: number, o: WalkOptions = {}): number {
    if (points.length < 2) throw new Error(`${this.slug}: a walk needs two points`);
    const speed = o.speed ?? WALK_SPEED;
    const yaws = points.slice(1).map((p, i) => yawToward(points[i]!, p));
    const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[2] - points[i]![2]));
    const first = this.transformKeys(character.id).length === 0;
    if (first) {
      character.attachment = null;
      character.transform.position = [points[0]![0], 0, points[0]![2]];
      character.transform.rotationDeg = [0, yaws[0]!, 0];
      this.key(character, 0, points[0]!, yaws[0]!);
    }
    this.key(character, start, points[0]!, yaws[0]!);
    let t = start;
    for (let i = 0; i < lengths.length; i++) {
      const length = lengths[i]!;
      const duration = length / speed;
      const end = t + duration;
      const next = lengths[i + 1];
      if (next !== undefined) {
        // Turn the corner: leave this segment a little before the point, join the next a little after it.
        const h = Math.min(TURN_HALF, 0.3 * duration, (0.3 * next) / speed);
        const p = points[i + 1]!;
        const back = this.along(points[i]!, p, length - speed * h);
        const ahead = this.along(p, points[i + 2]!, speed * h);
        this.key(character, end - h, back, yaws[i]!);
        this.key(character, end + h, ahead, yaws[i + 1]!);
      } else {
        this.key(character, end, points[i + 1]!, yaws[i]!);
      }
      t = end;
    }
    if (o.faceAfter !== undefined) this.key(character, t + 0.35, points[points.length - 1]!, o.faceAfter, 'smooth');
    this.block(character, 'base', o.clipId ?? 'clip.walk_in_place', start, t - start, { loop: true, speed: o.clipSpeed ?? 1, blendIn: 0.2, blendOut: 0.25 });
    return round(t, 4);
  }

  /** A standing character holds its place until `t` (a key with its current position and the given yaw). */
  hold(character: CharacterEntity, t: number, at: Vec3, yaw: number): void {
    if (this.transformKeys(character.id).length === 0) this.key(character, 0, at, yaw);
    this.key(character, t, at, yaw);
  }

  private along(from: Vec3, to: Vec3, distance: number): Vec3 {
    const length = Math.hypot(to[0] - from[0], to[2] - from[2]) || 1;
    const u = Math.min(1, Math.max(0, distance / length));
    return [from[0] + (to[0] - from[0]) * u, 0, from[2] + (to[2] - from[2]) * u];
  }

  /**
   * A camera path: one transform key per point (eye position, looking at `target`), the camera itself at the first.
   * Positions follow the timeline's camera Catmull-Rom through the keys, so a path through doorways needs a key in
   * front of, in and behind each doorway.
   */
  cameraPath(camera: CameraEntity, keys: readonly CameraKey[]): void {
    const list = this.transformKeys(camera.id);
    for (const k of keys) {
      list.push({ t: round(k.t, 4), value: { position: [...k.eye], rotationDeg: lookRotation(k.eye, k.target), scale: [1, 1, 1] }, easing: k.easing ?? 'linear' });
    }
    list.sort((a, b) => a.t - b.t);
    const first = keys[0];
    if (first) {
      camera.transform.position = [...first.eye];
      camera.transform.rotationDeg = lookRotation(first.eye, first.target);
    }
  }

  /** P4: how long a continuous fart (the trail) emits, on the stored event (the commands store a clean copy). */
  emitFor(character: CharacterEntity, event: SceneEvent, seconds: number): void {
    const stored = this.doc.timeline.tracks[character.id]?.events?.find((e) => e.id === event.id);
    if (!stored) throw new Error(`${this.slug}: event ${event.id} missing`);
    stored.duration = seconds;
  }

  /** BL3: a manual release of the trapped gas on the blanket's Events row (as StackBuilder.release). */
  release(blanket: BlanketEntity, t: number, side: ReleaseSide): SceneEvent {
    const event: SceneEvent = { id: this.id(), t, kind: 'release', presetId: `release:${side}`, palette: 'green', sizeScale: 1, seed: this.seed() };
    addEvents.apply(this.doc as Parameters<typeof addEvents.apply>[0], { entries: [{ id: blanket.id, event }] });
    return event;
  }

  /** Sits `upper` on a stack anchor of `lower` (as TestBuilder.sitOn; §49.6: the 'back' of a man on all fours). */
  sitOn(upper: CharacterEntity, lower: CharacterEntity, anchor: string, yawDeg = 0, pose: AttachmentPose = 'sit'): void {
    const clipId = STACK_CATALOG.clip(pose, upper.source.sex);
    if (!clipId) throw new Error(`${this.slug}: no ${pose} clip`);
    const attachment = createAttachment({ type: 'character', id: lower.id }, pose, undefined, anchor);
    attachment.rotationDeg = { yaw: yawDeg, pitch: 0, roll: 0 };
    upper.attachment = { ...attachment, clipId };
    upper.pose.clipId = clipId;
  }

  /** Every prop the template added gets the room it stands in (HOUSE1 §47.2: streaming order and culling). */
  assignCells(): void {
    const room = this.doc.room ? lookup(this.doc.room.assetId)?.room : undefined;
    if (!room) return;
    const cells = roomCells(room);
    for (const id of this.doc.order) {
      const e = this.doc.entities[id];
      if (e?.kind !== 'prop' || e.cellId) continue;
      const cellId = cellIdAt(cells, e.transform.position);
      if (cellId) e.cellId = cellId;
    }
  }
}

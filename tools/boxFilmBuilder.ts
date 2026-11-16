// The box film's builder (follow-ups #35, #37, #41, #44), with no side effects: the BoxFilm class the box film
// (tools/boxFilmTemplate.ts) and its 10-second variants (tools/boxVariantTemplates.ts) build with, and its helpers as
// free functions over any prank builder, so the party film (follow-up #45, tools/partyFilm/) can use the same
// strolls, seat keys and box farts without importing a template file (boxFilmTemplate.ts pushes to PRANK_DEFINITIONS
// when it loads, and the push order numbers the prank files). The functions draw ids and seeds in the order the
// BoxFilm methods always did, so the box templates stay byte-identical.
import type { AudioClip, Easing, KeyTransform, SceneEvent } from '../src/animation/timeline/model.ts';
import { createSynthClip } from '../src/audio/clips.ts';
import { followShape } from '../src/audio/eventSound.ts';
import { synthSource } from '../src/audio/presets.ts';
import { addEvents } from '../src/document/commands/timeline/events.ts';
import type { CharacterEntity, PaletteId, PropEntity, SceneDoc, Vec3 } from '../src/document/types.ts';
import { createAttachment, FAMILY_DEFAULT_CLIP } from '../src/interaction/attachment/model.ts';
import { createFartEvent } from '../src/particles/events.ts';
import { eventShape, type FartShape } from '../src/particles/shape.ts';
import type { PrankBuilder } from './prankBuilder.ts';
import { lookup, round, yawToward } from './templateBuilder.ts';
import { TestBuilder } from './testTemplates.ts';
import { fartFeel, realFartClip } from './realFart.ts';

/** Follow-up #41: the head boxes (0.42 × 0.46 m, lid 0.42 m): the hole sits 8 cm toward the neck notch (−X). */
export const HEAD_BOX = { holeX: -0.08, lid: 0.42, face: 0.27 } as const;
/** The turns before and after a stroll (s), stepped (strollWith). */
export const TURN_IN = 0.35;
export const TURN_OUT = 0.4;

export interface Fart {
  who: 'sophia' | 'rose';
  t: number;
  presetId: string;
  palette: PaletteId;
  sound: string;
  shape: FartShape;
  deadly?: boolean;
  /**
   * Follow-up #44: no aftermath gesture (`performance.aftermath` 'none'): her last fart of a turn, so the seated waft
   * or crossed arms do not run on into her standing up (hips twisted 55-65° at the end of the stand-up).
   */
  noAftermath?: boolean;
}

export const pose = (position: Vec3, yaw: number): KeyTransform => ({ position: [round(position[0]), 0, round(position[2])], rotationDeg: [0, round(yaw, 1), 0], scale: [1, 1, 1] });

/** A free transform key (position on the floor, yaw) as a builder writes it. */
export type KeyFn = (c: CharacterEntity, t: number, position: Vec3, yaw: number, easing?: Easing) => void;

/**
 * Holds `yawBefore` until just before `start`, turns and walks from `from` to `to` (facing the way), then turns to
 * `yawAfter`. Follow-up #44: she keeps stepping through both turns (the walk covers them), so her feet turn with her
 * instead of staying planted while the body spins round on them (knees twisted 25-48°, ankles rolled 47°).
 */
export function strollWith(b: PrankBuilder, key: KeyFn, c: CharacterEntity, from: Vec3, to: Vec3, start: number, end: number, yawBefore: number, yawAfter: number): void {
  const yaw = yawToward(from, to);
  key(c, start - TURN_IN, from, yawBefore, 'smooth');
  key(c, start, from, yaw, 'smooth');
  key(c, end, to, yaw);
  key(c, end + TURN_OUT, to, yawAfter, 'smooth');
  b.block(c, 'base', 'clip.walk_in_place', start - TURN_IN, end + TURN_OUT + 0.1 - (start - TURN_IN), { loop: true, blendIn: 0.2, blendOut: 0.3 });
}

/**
 * An attach step key: from `t` the character sits on `seat` (an object's anchor, the sit family's default clip unless
 * `sitClip`), or stands free at `free` with `freeClip` (the sit and stand transitions are derived).
 */
export function seatKeyOn(doc: SceneDoc, c: CharacterEntity, t: number, seat: { id: string; anchor: string } | null, free: KeyTransform,
  clips: { sit?: string; free?: string } = {}): void {
  const keys = ((doc.timeline.tracks[c.id] ??= {}).attachKeys ??= []);
  const clipId = seat ? clips.sit ?? FAMILY_DEFAULT_CLIP.sit : clips.free ?? 'clip.idle_breathing';
  const attachment = seat ? { ...createAttachment({ type: 'object', id: seat.id }, 'sit', undefined, seat.anchor), clipId } : null;
  keys.push({ t, value: { attachment, clipId, transform: free }, easing: 'linear' });
  keys.sort((a, b) => a.t - b.t);
}

/** A fart into a box (`into`), shaped, with its linked sound following the shape (as the Fart controls place it). */
export function boxFartOn(b: PrankBuilder, c: CharacterEntity, f: Omit<Fart, 'who'>, boxId: string): SceneEvent {
  const seed = b.seed();
  const event = createFartEvent(b.id(), f.t, { presetId: f.presetId, palette: f.palette, sizeScale: f.shape.size ?? 1, seed, linger: true });
  // The gas spreads through the low box (a big cloud is heavy by default and would lie flat on the floor of the box)
  // and is dense enough to read through the glass.
  event.shape = { rise: f.deadly ? 0.45 : 0.6, density: 1.8, ...f.shape };
  event.into = boxId;
  if (f.noAftermath) event.performance = { aftermath: 'none' };
  let audio: AudioClip = b.realFarts
    ? realFartClip(b.id(), f.t, event.id, seed, fartFeel(f.presetId, f.sound, f.shape.duration), b.realFarts === 'varied')
    : { ...createSynthClip(b.id(), 'fart.short', f.t, 0, event.id), source: synthSource(f.sound, seed), soundId: f.sound };
  if (!b.realFarts) audio = followShape(audio, eventShape(event)) ?? audio;
  addEvents.apply(b.doc as Parameters<typeof addEvents.apply>[0], { entries: [{ id: c.id, event, audio }] });
  return event;
}

export class BoxFilm extends TestBuilder {
  /** A free transform key (position on the floor, yaw). */
  key(c: CharacterEntity, t: number, position: Vec3, yaw: number, easing: Easing = 'linear'): void {
    const keys = ((this.doc.timeline.tracks[c.id] ??= {}).transformKeys ??= []);
    keys.push({ t: round(t, 4), value: pose(position, yaw), easing });
    keys.sort((a, b) => a.t - b.t);
  }

  /** See strollWith. */
  stroll(c: CharacterEntity, from: Vec3, to: Vec3, start: number, end: number, yawBefore: number, yawAfter: number): void {
    strollWith(this, (ch, t, p, y, e) => this.key(ch, t, p, y, e), c, from, to, start, end, yawBefore, yawAfter);
  }

  /** An attach step key: from `t` she sits on the box's hole (`boxId`), or stands free at `free` (the sit and stand transitions are derived). */
  seatKey(c: CharacterEntity, t: number, boxId: string | null, free: KeyTransform): void {
    seatKeyOn(this.doc, c, t, boxId ? { id: boxId, anchor: 'sit_hole' } : null, free);
  }

  /**
   * Follow-up #44: the bedroom's rug moves back toward the bed so that the man lying beside a box at `box` (yaw 0: his
   * right side toward −Z) is off it (his right arm lay on its 1.2 cm edge and sank through it): its front edge 0.42 m
   * behind the box's centre line.
   */
  clearRug(box: Vec3): void {
    const rug = Object.values(this.doc.entities).find((e): e is PropEntity => e.kind === 'prop' && e.name === 'Rug');
    if (!rug) return;
    const depth = (lookup(rug.assetId)?.dimensions ?? [0, 0, 0])[2] ?? 0;
    const front = rug.transform.position[2] + depth / 2;
    const wanted = box[2] - 0.42;
    if (front > wanted) rug.transform.position = [rug.transform.position[0], rug.transform.position[1], round(rug.transform.position[2] - (front - wanted))];
  }

  /** See boxFartOn. */
  boxFart(c: CharacterEntity, f: Omit<Fart, 'who'>, boxId: string): SceneEvent {
    return boxFartOn(this, c, f, boxId);
  }
}

// Prank template builder for tools/prankTemplates.ts (T1, SPEC §32): the B13 template builder plus the timeline. Every
// piece goes through the app's own pure helpers and command bodies (fart events with their linked sounds, reaction
// blocks, bed actions, cushion triggers, camera moves), so a template is exactly what the editor would have made by
// hand and stays editable. Seeds come from the template slug, so a rerun gives the same files.
// Follow-up #44: like the fart rule, the builder checks bodies (tools/prankGuard.ts): a reaction plays only what suits
// the character's body at its time (a lying or boxed body: the head-only cough, else only the expression, reported),
// and an upper or head block that does not suit the body is reported.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { AudioClip, ClipBlock, Easing, KeyTransform, Keyframe, SceneEvent, TimelineLayer } from '../src/animation/timeline/model.ts';
import { reaction, type ReactionId, reactionBlocks, faceClipId, reactionFit, reactionLayers } from '../src/animation/reactions/pool.ts';
import { currentLibrary, setCurrentLibrary } from '../src/audio/bases/library.ts';
import type { RecordingLibrary } from '../src/audio/bases/catalog.ts';
import { createSynthClip } from '../src/audio/clips.ts';
import { followShape } from '../src/audio/eventSound.ts';
import { soundForParticlePreset, synthSource } from '../src/audio/presets.ts';
import { bedActionBlock, type BedEnding, type BedSide, findBedAction } from '../src/blanket/bedActions.ts';
import { type CameraMoveKind, MOVES, planMove } from '../src/cameras/moves.ts';
import { normalizeTrack } from '../src/cameras/cuts.ts';
import { sanitizeRemap } from '../src/cameras/timeRemap.ts';
import { placeBedAction } from '../src/document/commands/bedAction.ts';
import { applyCameraMove } from '../src/document/commands/cameraMoves.ts';
import { addEvents, addReactionBlocks } from '../src/document/commands/timeline/events.ts';
import { createBlanket, createEmitter } from '../src/document/factory.ts';
import type {
  BlanketEntity, CameraEntity, CharacterEntity, EmitterEntity, ExpressionId, Id, PaletteId, PrankKind, PropEntity, SceneDoc, Vec3,
} from '../src/document/types.ts';
import { cushionWorldMatrix } from '../src/interaction/pranks/cushion.ts';
import { prankEvent, prankSound } from '../src/interaction/pranks/derivedEvents.ts';
import { defaultPrank, prankDef } from '../src/interaction/pranks/model.ts';
import type { AnchorDef } from '../src/interaction/anchors.ts';
import { snapAttachment } from '../src/interaction/snap.ts';
import { createFartEvent } from '../src/particles/events.ts';
import { eventShape } from '../src/particles/shape.ts';
import { blockMisfit, bodyAt, describeBody } from './prankGuard.ts';
import { lookup, round, TemplateBuilder, yawToward } from './templateBuilder.ts';
import { kitData } from './kitData.ts';
import { fartFeel, realFartClip } from './realFart.ts';

// SND2: recording bases resolve against the shipped library (as in the app once it has loaded). The game fork: a
// library the page has already loaded (the game's merged fart and voice library) is kept.
const library = JSON.parse(kitData().assetText('sounds/farts/library.json')) as RecordingLibrary;
if (!currentLibrary()) setCurrentLibrary(library);

const DEG = Math.PI / 180;
/** Seated eye level above the floor on the couch, and the face height of someone lying on the pillows. */
export const SEATED_FACE_Y = 1.1;

type Doc = Parameters<typeof addEvents.apply>[0];

/** Follow-up #44: whole-body moves of a body lying on its back (PrankBuilder.lyingMove) and their Base clips. */
export type LyingMove = 'bicycle' | 'squirm';
const LYING_MOVES: Record<LyingMove, string> = { bicycle: 'clip.lie_bicycle', squirm: 'clip.lie_squirm' };

const clipLength = (clipId: string): number => {
  const clip = lookup(clipId)?.clip;
  if (!clip) throw new Error(`Unknown clip ${clipId}`);
  return clip.duration;
};

export interface BlockOptions {
  speed?: number;
  offset?: number;
  loop?: boolean;
  weight?: number;
  blendIn?: number;
  blendOut?: number;
  linked?: ClipBlock['linked'];
}

export interface FartOptions {
  presetId?: string;
  palette?: PaletteId;
  size?: number;
  /** A sound preset (default: the particle preset's), or null for no sound. */
  sound?: string | null;
  volume?: number;
  linger?: boolean;
}

export interface Shot {
  camera: CameraEntity;
  at: number;
  transition?: 'cut' | 'crossfade' | 'whip' | 'zoom';
  length?: number;
}

export class PrankBuilder extends TemplateBuilder {
  /** Follow-up #47: every fart's sound is the one realistic recording (tools/realFart.ts), not the preset's pick. */
  /** The realistic fart recording (true), or one of several natural ones per fart ('varied', the full films). */
  realFarts: boolean | 'varied' = false;

  private seedN = 0;

  constructor(slug: string, name: string, roomId: string, lighting: Partial<SceneDoc['lighting']>, duration: number) {
    super(slug, name, roomId, lighting);
    this.doc.timeline.duration = duration;
    this.doc.timeline.fps = 30;
    this.doc.timeline.loop = false;
    // Vertical video by default (R1 picks 1080×1920 for 9:16 cameras).
    this.doc.render = { ...this.doc.render, width: 1080, height: 1920 };
  }

  private get draft(): Doc {
    return this.doc as Doc;
  }

  /** A deterministic seed (0 … 999 999). */
  seed(): number {
    return Number.parseInt(this.id().slice(-6), 36) % 1_000_000 + this.seedN++;
  }

  private tracks(id: Id): NonNullable<SceneDoc['timeline']['tracks'][Id]> {
    return (this.doc.timeline.tracks[id] ??= {});
  }

  // --- Characters -----------------------------------------------------------------------------------------------

  /** A clip block on a layer row. Length defaults to the clip's (at its speed). */
  block(character: CharacterEntity, layer: TimelineLayer, clipId: string, start: number, length?: number, o: BlockOptions = {}): ClipBlock {
    const speed = o.speed ?? 1;
    const len = length ?? (layer === 'face' ? 2 : clipLength(clipId) / speed);
    const block: ClipBlock = {
      id: this.id(), clipId, start: round(start, 4), length: round(len, 4), speed, offset: o.offset ?? 0, weight: o.weight ?? 1,
      blendIn: o.blendIn ?? 0.25, blendOut: o.blendOut ?? 0.3, loop: o.loop ?? false,
    };
    if (o.linked) block.linked = { ...o.linked };
    const misfit = layer === 'upper' || layer === 'head'
      ? blockMisfit(layer, block, bodyAt(this.doc, character, block.start + Math.min(0.5, block.length / 2))) : null;
    if (misfit) console.warn(`${this.slug}: ${character.name} at ${block.start} s: ${misfit}`);
    const tracks = this.tracks(character.id);
    tracks.layers ??= {};
    const list = (tracks.layers[layer] ??= []);
    list.push(block);
    list.sort((a, b) => a.start - b.start);
    return block;
  }

  /** An expression on the Face row (weight = amount). */
  expression(character: CharacterEntity, id: ExpressionId, start: number, length: number, amount = 1): ClipBlock {
    return this.block(character, 'face', faceClipId(id), start, length, { weight: amount, loop: true, blendIn: 0.2, blendOut: 0.4 });
  }

  /**
   * A reaction of the P2 pool at `t` (its clip blocks plus its expression), as "Add reaction…" makes it. Follow-up #44:
   * on the rows that suit the body then (a lying or boxed body: the head-only cough, else only the expression,
   * reported); a reaction made for another upright posture is reported and plays as asked.
   */
  reaction(character: CharacterEntity, id: ReactionId, t: number): number {
    const def = reaction(id);
    if (!def) throw new Error(`Unknown reaction ${id}`);
    const body = bodyAt(this.doc, character, t);
    const fit = reactionFit(def, body);
    if (fit === 'face' || fit === null) {
      console.warn(`${this.slug}: ${character.name} at ${t} s is ${describeBody(body)}: ${id} ${fit === 'face' ? 'plays only its expression' : 'is made for other poses'}`);
    }
    const layers = reactionLayers(def, body) ?? def.layers;
    const { entries, end } = reactionBlocks(def, t, { clipDuration: clipLength(def.clipId), timelineDuration: this.doc.timeline.duration, newId: () => this.id(), layers });
    addReactionBlocks.apply(this.draft, { entries: entries.map((e) => ({ id: character.id, layer: e.layer, block: e.block })) });
    return end;
  }

  /**
   * Follow-up #44: a lying body's own whole-body move on the Base row over [start, start + length], for a character
   * lying on its back (the head may be in a box): 'bicycle' pedals the legs in the air, 'squirm' wriggles the body as
   * if to get away (the head held within about 0.4 cm). Both are lie_back loops whose upper body is lie_back's, so the
   * lying Fit stays on (a boxed head keeps its cushion lift) and the feet never press into a mattress.
   */
  lyingMove(character: CharacterEntity, move: LyingMove, start: number, length: number): ClipBlock {
    const body = bodyAt(this.doc, character, start);
    if (body.posture !== 'lie_back') throw new Error(`${this.slug}: ${character.name} ${move}s lying on the back, not ${describeBody(body)}`);
    return this.block(character, 'base', LYING_MOVES[move], start, length, { loop: true, blendIn: 0.35, blendOut: 0.45 });
  }

  /** Follow-up #44: the legs kick (pedal in the air) over [start, start + length]: lyingMove 'bicycle'. */
  legKicks(character: CharacterEntity, start: number, length: number): ClipBlock {
    return this.lyingMove(character, 'bicycle', start, length);
  }

  private transformKey(character: CharacterEntity, t: number, position: Vec3, yawDeg: number, easing: Easing = 'linear'): void {
    const tracks = this.tracks(character.id);
    const keys = (tracks.transformKeys ??= []);
    const value: KeyTransform = { position: [round(position[0]), 0, round(position[2])], rotationDeg: [0, round(yawDeg, 1), 0], scale: [1, 1, 1] };
    keys.push({ t: round(t, 4), value, easing });
    keys.sort((a, b) => a.t - b.t);
  }

  /**
   * A free-standing walk from `from` to `to` over [start, end] (transform keys and the walk loop on Base), facing the
   * way it goes, then a turn to `faceAfter` (degrees) within 0.35 s. The character stands free (attach key at 0).
   */
  walk(character: CharacterEntity, from: Vec3, to: Vec3, start: number, end: number, faceAfter?: number, clipId = 'clip.walk_in_place'): void {
    const yaw = yawToward(from, to);
    character.attachment = null;
    character.transform.position = [...from];
    character.transform.rotationDeg = [0, yaw, 0];
    this.transformKey(character, 0, from, yaw);
    if (start > 0) this.transformKey(character, start, from, yaw);
    this.transformKey(character, end, to, yaw);
    if (faceAfter !== undefined) this.transformKey(character, end + 0.35, to, faceAfter, 'smooth');
    this.block(character, 'base', clipId, start, end - start, { loop: true, blendIn: 0.2, blendOut: 0.25 });
  }

  /** Attach step key: from `t` on the character rests on `pieceName#anchorId` (or stands free with null). */
  attachKey(character: CharacterEntity, t: number, seat: { pieceName: string; anchorId: string; clipId: string } | null, standClip = 'clip.stand_neutral'): void {
    const keys = (this.tracks(character.id).attachKeys ??= []);
    const transform = { position: [...character.transform.position] as Vec3, rotationDeg: [...character.transform.rotationDeg] as Vec3, scale: [1, 1, 1] as Vec3 };
    if (!seat) {
      keys.push({ t, value: { attachment: null, clipId: standClip, transform }, easing: 'linear' });
    } else {
      const piece = this.piece(seat.pieceName);
      const anchor = (lookup(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === seat.anchorId);
      if (!anchor) throw new Error(`${this.slug}: ${seat.pieceName} has no anchor ${seat.anchorId}`);
      const attachment = snapAttachment({ type: 'furniture', id: piece.id }, anchor, { id: seat.clipId, family: lookup(seat.clipId)?.clip?.family });
      keys.push({ t, value: { attachment, clipId: seat.clipId, transform }, easing: 'linear' });
    }
    keys.sort((a, b) => a.t - b.t);
  }

  /** Sits down at `t` on a seat (attach key + the sit-down clip on Base, then the seated loop). */
  sitDown(character: CharacterEntity, t: number, pieceName: string, anchorId: string, seatedClip = 'clip.sit_couch'): void {
    this.attachKey(character, t, { pieceName, anchorId, clipId: seatedClip });
    this.block(character, 'base', 'clip.sit_down', t, undefined, { blendIn: 0.15, blendOut: 0.35 });
  }

  /** A fart marker with its linked sound (as T / the Fart button with "link sounds" on). Returns the event. */
  fart(character: CharacterEntity, t: number, o: FartOptions = {}): SceneEvent {
    const seed = this.seed();
    const event = createFartEvent(this.id(), t, { presetId: o.presetId ?? 'fart-puff', palette: o.palette ?? 'green', sizeScale: o.size ?? 1, seed, linger: o.linger ?? true });
    const soundId = o.sound === undefined ? soundForParticlePreset(event.presetId) : o.sound;
    let audio: AudioClip | undefined = soundId
      ? this.realFarts ? realFartClip(this.id(), t, event.id, seed, fartFeel(event.presetId, soundId), this.realFarts === 'varied')
        : { ...createSynthClip(this.id(), 'fart.short', t, 0, event.id), source: synthSource(soundId, seed), soundId }
      : undefined;
    if (audio && event.sizeScale !== 1 && !this.realFarts) audio = followShape(audio, eventShape(event)) ?? audio;
    if (audio && o.volume !== undefined) audio.volume = o.volume;
    addEvents.apply(this.draft, { entries: [{ id: character.id, event, ...(audio ? { audio } : {}) }] });
    return event;
  }

  /** A sound on the Audio row (not linked to an event). */
  sound(presetId: string, t: number, volume = 1): void {
    const clip = createSynthClip(this.id(), presetId, t, this.seed());
    clip.volume = volume;
    this.doc.timeline.audio.push(clip);
    this.doc.timeline.audio.sort((a, b) => a.start - b.start);
  }

  // --- Prank props ----------------------------------------------------------------------------------------------

  private prankProp(kind: PrankKind, name: string): PropEntity {
    const def = prankDef(kind);
    const prop = this.prop(def.assetId, name, [0, 0, 0]);
    prop.prank = defaultPrank(kind, this.seed());
    return prop;
  }

  /** A whoopee cushion in a sit anchor's under slot (auto trigger on), at the seat's world place. */
  seatCushion(pieceName: string, anchorId: string, o: { hidden?: boolean; size?: number; palette?: PaletteId; presetId?: string } = {}): PropEntity {
    const cushion = this.prankProp('cushion', 'Whoopee cushion');
    const piece = this.piece(pieceName);
    const anchor = (lookup(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === anchorId);
    if (!anchor) throw new Error(`${this.slug}: ${pieceName} has no anchor ${anchorId}`);
    const prank = cushion.prank!;
    prank.hidden = o.hidden ?? false;
    if (o.size) prank.sizeScale = o.size;
    if (o.palette) prank.palette = o.palette;
    if (o.presetId) prank.presetId = o.presetId;
    prank.seat = { targetId: piece.id, anchor: anchorId };
    cushion.parentId = piece.id;
    const m = cushionWorldMatrix(matrixOf(piece), anchor, prank.hidden, cushion.transform.scale);
    cushion.transform = transformOf(m, cushion.transform.scale);
    return cushion;
  }

  /** A whoopee cushion lying free at a world point (yaw in degrees); fired by `trigger`. */
  freeCushion(position: Vec3, yawDeg: number, o: { size?: number; palette?: PaletteId; presetId?: string } = {}): PropEntity {
    const cushion = this.prankProp('cushion', 'Whoopee cushion');
    const prank = cushion.prank!;
    prank.autoTrigger = false;
    if (o.size) prank.sizeScale = o.size;
    if (o.palette) prank.palette = o.palette;
    if (o.presetId) prank.presetId = o.presetId;
    cushion.transform.position = [...position];
    cushion.transform.rotationDeg = [0, yawDeg, 0];
    return cushion;
  }

  /** A held prank prop (spray can, air freshener) in a character's right hand. */
  held(kind: 'spraycan' | 'freshener', character: CharacterEntity, name?: string): PropEntity {
    const prop = this.prankProp(kind, name ?? prankDef(kind).label);
    prop.prank!.holder = { characterId: character.id, socket: prankDef(kind).holdSocket ?? 'hand_r' };
    prop.parentId = character.id;
    return prop;
  }

  /** A manual trigger on a prank prop's Events row at `t` with its linked sound ("Fire at playhead"). */
  trigger(prop: PropEntity, t: number, o: { duration?: number; volume?: number } = {}): SceneEvent {
    const prank = prop.prank;
    if (!prank) throw new Error(`${prop.name} is not a prank prop`);
    const seed = this.seed();
    const event = prankEvent(this.id(), t, o.duration !== undefined ? { ...prank, sprayDuration: o.duration } : prank, seed);
    const audio = prankSound(this.id(), t, o.duration !== undefined ? { ...prank, sprayDuration: o.duration } : prank, seed);
    if (audio && o.volume !== undefined) audio.volume = o.volume;
    addEvents.apply(this.draft, { entries: [{ id: prop.id, event, ...(audio ? { audio } : {}) }] });
    return event;
  }

  // --- Beds -----------------------------------------------------------------------------------------------------

  blanket(pieceName: string, cover: number): BlanketEntity {
    const bed = this.piece(pieceName);
    const blanket = createBlanket(this.id(), bed.id, 'Blanket', this.seed());
    blanket.cover = cover;
    this.add(blanket);
    return blanket;
  }

  /** A bed action block (get in / get out / jump out) linked to the blanket, as the right-click menu places it. */
  bedAction(character: CharacterEntity, blanket: BlanketEntity, kind: 'get_in' | 'get_out' | 'jump_out', side: BedSide, start: number, ending: BedEnding = 'back'): ClipBlock {
    const block = bedActionBlock(findBedAction(kind, side, ending), blanket.id, start, this.id());
    placeBedAction.apply(this.draft, { characterId: character.id, block });
    return block;
  }

  // --- Cameras, cuts, time remap, effects -----------------------------------------------------------------------

  /** A vertical (9:16) camera. */
  shotCamera(name: string, eye: Vec3, target: Vec3, focalLengthMm: number): CameraEntity {
    const camera = this.camera(name, eye, target, focalLengthMm);
    camera.aspect = '9:16';
    return camera;
  }

  /** The camera track: each shot from its `at` to the next one's. */
  cuts(shots: readonly Shot[]): void {
    const d = this.doc.timeline.duration;
    const track = shots.map((s, i) => ({
      id: this.id(), cameraId: s.camera.id, start: s.at, end: shots[i + 1]?.at ?? d,
      transitionIn: i === 0 ? 'cut' as const : s.transition ?? 'cut', transitionDuration: i === 0 ? 0 : s.length ?? (s.transition === 'whip' ? 0.3 : s.transition === 'zoom' ? 0.25 : s.transition === 'crossfade' ? 0.5 : 0),
    }));
    this.doc.timeline.cameraTrack = normalizeTrack(track, d);
  }

  /** A camera move preset (C2) from the camera's own transform at `start`. */
  move(camera: CameraEntity, kind: CameraMoveKind, start: number, o: { duration?: number; intensity?: number; direction?: 1 | -1; impact?: boolean } = {}): void {
    const spec = MOVES[kind];
    const result = planMove({
      kind, start, duration: o.duration ?? spec.duration, intensity: o.intensity ?? spec.intensity, direction: o.direction ?? 1,
      easing: spec.easing, ease: 1,
      camera: { position: [...camera.transform.position], rotationDeg: [...camera.transform.rotationDeg], aimDeg: [...camera.transform.rotationDeg], focalLengthMm: camera.focalLengthMm, rollDeg: camera.rollDeg },
      impact: kind === 'crashZoom' && o.impact !== false ? { id: this.id(), seed: this.seed() } : null,
    });
    if ('error' in result) throw new Error(`${this.slug}: ${kind}: ${result.error}`);
    applyCameraMove.apply(this.draft, { id: camera.id, plan: result, label: spec.label });
  }

  slowmo(start: number, end: number, speed: number): void {
    this.doc.timeline.timeRemap = sanitizeRemap([...this.doc.timeline.timeRemap, { id: this.id(), type: 'slowmo', start, end, speed }], this.doc.timeline.duration);
  }

  freeze(at: number, hold: number, crashZoom = true): void {
    this.doc.timeline.timeRemap = sanitizeRemap([...this.doc.timeline.timeRemap, { id: this.id(), type: 'freeze', at, hold, crashZoom }], this.doc.timeline.duration);
  }

  /** A room fog emitter (P1 preset) that starts at `start`. */
  roomFog(position: Vec3, start: number, palette: PaletteId = 'green'): EmitterEntity {
    const fog = createEmitter(this.id(), 'room-fog', 'Room fog', { position, palette, seed: this.seed(), start });
    this.add(fog);
    return fog;
  }
}

function matrixOf(prop: PropEntity): Matrix4 {
  const [rx, ry, rz] = prop.transform.rotationDeg;
  return new Matrix4().compose(new Vector3(...prop.transform.position), new Quaternion().setFromEuler(new Euler(rx * DEG, ry * DEG, rz * DEG)),
    new Vector3(...prop.transform.scale));
}

function transformOf(m: Matrix4, scale: Vec3): PropEntity['transform'] {
  const p = new Vector3();
  const q = new Quaternion();
  m.decompose(p, q, new Vector3());
  const e = new Euler().setFromQuaternion(q, 'XYZ');
  return { position: [round(p.x, 4), round(p.y, 4), round(p.z, 4)], rotationDeg: [round(e.x / DEG, 2), round(e.y / DEG, 2), round(e.z / DEG, 2)], scale: [...scale] };
}

export type { Keyframe };

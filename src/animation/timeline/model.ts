// Timeline v2 data model (SPEC §26.1, §35, B14): plain JSON stored in `SceneDoc.timeline`. Keys and blocks are in
// seconds (scene time), so switching the output fps never moves them; the UI shows them snapped to frames. C3 fills
// the camera track and the time remap (scene seconds too: `duration` is the scene length, the output is longer by
// the slow-mo and freeze holds); P3 fills the audio row.
import type { FileEdits } from '../../audio/effects.ts';
import type { SoundChoice } from '../../audio/groups.ts';
import type { SynthSource } from '../../audio/presets.ts';
import type { TalkSettings } from '../../audio/voice.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import type { ContactFixLayer } from '../../interaction/contacts/layer.ts';
import type { FartShape, ParamOverrides } from '../../particles/shape.ts';
import type { PerfBody } from '../fartPerformance/body.ts';
import type { StoredPerformance } from '../fartPerformance/styles.ts';
import type { StoredSmellReactions } from '../reactions/settings.ts';
import type { SmellBody } from '../reactions/sniff.ts';

type Id = string;
type Vec3 = [number, number, number];

export interface KeyTransform {
  position: Vec3;
  rotationDeg: Vec3;
  scale: Vec3;
}

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'smooth';

export const EASINGS: readonly Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'smooth'];
export const EASING_LABELS: Readonly<Record<Easing, string>> = {
  linear: 'Linear', easeIn: 'Ease in', easeOut: 'Ease out', easeInOut: 'Ease in-out', smooth: 'Smooth',
};
/** New keys use "smooth" (SPEC §25.5: the default cubic in-out). */
export const DEFAULT_EASING: Easing = 'smooth';

/** One key. The easing shapes the segment leaving it; `ease` (0–1, default 1) blends linear and eased. */
export interface Keyframe<T> {
  t: number;
  value: T;
  easing: Easing;
  ease?: number;
}

/** A clip block on a character layer row (SPEC §26.1, §30). Times in seconds; speed 0.25–2; weight 0–1. */
export interface ClipBlock {
  id: Id;
  clipId: string;
  start: number;
  length: number;
  speed: number;
  /** Seconds into the clip at the block start. */
  offset: number;
  weight: number;
  blendIn: number;
  blendOut: number;
  /** On: the clip wraps inside the block. Off: it plays once and holds its last frame. */
  loop: boolean;
  /** Bed actions (§28.4, BL2). */
  /** BL2: a bed action's blanket; BL3: an under-the-covers clip's blanket and the side of the bed it lies on. */
  linked?: { blanketId: Id; side?: 'l' | 'r' };
  /** L2 (§30.5): made by the Chaos helper with this seed (a new Chaos or Reroll over its time replaces it). */
  chaos?: { seed: number };
  /** QR3 (§43.3): how its blends switch: 'inertial', 'linear', or absent / 'auto' = the character's Motion polish setting. */
  blendMode?: 'auto' | 'inertial' | 'linear';
  /** QR3: converted from a derived transition (the attach key time it was made for); keeps the derived one away. */
  transition?: { key: number };
  /**
   * QR6 (§43.6): part of a fart performance (the event it performs). The body block (`fartperf.<style>` on the
   * Additive row) carries the whole plan in `body`; the runtime poses it, not the mixer. A stored one (converted to
   * editable) keeps the derived performance of its event away.
   */
  fartPerf?: { eventId: Id; body?: PerfBody };
  /**
   * QR7 (§43.7): part of a smell reaction to the fart event `eventId`. A body block (`smell.<kind>` on the Additive
   * row) carries its plan in `body` (the FartRig poses it); `smell.green|tears|cross|lines|hold` are markers the skin,
   * eyes and gaze read. A stored one (converted) keeps the derived reaction of its event away for that character.
   */
  smell?: { eventId: Id; body?: SmellBody };
}

/** HAIR1 (SPEC §42): 'hair' holds templated hair moves (`hairmove.<id>`), not mixer clips. */
export type TimelineLayer = 'base' | 'upper' | 'head' | 'face' | 'additive' | 'hair';
export const TIMELINE_LAYERS: readonly TimelineLayer[] = ['base', 'upper', 'head', 'face', 'additive', 'hair'];
export const TIMELINE_LAYER_LABELS: Readonly<Record<TimelineLayer, string>> = {
  base: 'Base', upper: 'Upper', head: 'Head', face: 'Face', additive: 'Additive', hair: 'Hair',
};
/** Layers whose blocks are not animation clips (no mixer, no clip loads). */
export const NON_CLIP_LAYERS: readonly TimelineLayer[] = ['face', 'hair'];

/**
 * The value of an attachment step key (SPEC §35): what the character rests on from that time on, the clip its pose
 * family plays, and where it stands while detached.
 */
export interface AttachKeyValue {
  attachment: Attachment | null;
  clipId: string;
  transform: KeyTransform;
}

/** Palettes of fart events (the particle palettes, §22.1; P4 adds the air freshener's 'fresh'). */
export type EventPalette = 'green' | 'brown' | 'mix' | 'fresh';

/**
 * A timed event on a character's (or emitter's) Events row (SPEC §22.2, P2). Fart events emit a transient particle
 * effect from a bone (default `pelvis`, 12 cm behind and 5 cm down in the character's space); they are not Outliner
 * entities. `bone`/`offset` absent = the pelvis default.
 */
export interface SceneEvent {
  id: Id;
  /** Scene time, seconds. */
  t: number;
  /** BL3: 'release' = a manual release of a blanket's trapped gas (on the blanket's Events row). */
  kind: 'fart' | 'emit' | 'prop-trigger' | 'release';
  presetId: string;
  palette: EventPalette;
  /** Scales sizes, spread and speed (0.25–4). P6: the shape's Size (stored here, not in `shape`). */
  sizeScale: number;
  seed: number;
  bone?: string;
  offset?: Vec3;
  /** Sound placed with the event (§24, P3). */
  linkedAudioId?: Id;
  /** P4: seconds a continuous effect emits (spray can, air freshener triggers); absent = the preset's own. */
  duration?: number;
  /** SND1 (§24.2): one sound or a group to pick from (absent = the particle preset's sound, P3). */
  sound?: SoundChoice;
  /** HAIR1 (§42): false = this fart does not blow nearby hair (absent = it does). */
  hairGust?: boolean;
  /**
   * Follow-up #35 (§37.3): the hollow prop (prank box) this fart goes into through one of its holes: the cloud stays in
   * the box as if it came from inside, and the people in the box smell it. Absent = only a farter inside fills a box.
   */
  into?: Id;
  /**
   * Follow-up #64: in a box (`into`), the seconds its gas takes to spread (two thirds of the way) through the box: a slow
   * bloom from the hips that fills it bit by bit. Absent = the prank boxes' quick fill (FILL_TIME, 0.6 s).
   */
  fillTime?: number;
  /**
   * P5 (§22.3): the lingering wisp after the cloud (seconds it keeps coming, opacity factor 0–2). New fart events get
   * it on; absent = off (older documents render as before).
   */
  linger?: { enabled: boolean; duration: number; strength: number };
  /** P6 (§22.6): the fart's shape relative to its preset (absent = neutral; the size is `sizeScale`). */
  shape?: FartShape;
  /** P6: Advanced per-marker preset param overrides (applied before the shape). */
  overrides?: ParamOverrides;
  /**
   * T3 (§36): self-lit strength (0–8, an HDR multiplier on the palette, independent of the room light): around 3 and
   * above the cloud crosses the bloom threshold and glows in the dark. Absent = lit by the room's particle tint.
   */
  glow?: number;
  /**
   * QR6 (§43.6): the fart's body language (absent = on, Auto style, amount 1, take 0, Auto aftermath; only values that
   * differ from these are stored).
   */
  performance?: StoredPerformance;
  /**
   * QR7 (§43.7): exposure reactions of the other characters (derived from where the cloud goes); absent = none. Set by
   * "Add reactions to nearby characters": its seed (Reroll), strength and comic extras.
   */
  reactions?: StoredSmellReactions;
}

export interface EntityTracks {
  transformKeys?: Keyframe<KeyTransform>[];
  /** Keyable params by registry id (params.ts): camera focal/focus/fStop/roll/shake, placement offsets. */
  params?: Record<string, Keyframe<number>[]>;
  /** Character layer rows (§30): blocks per layer. */
  layers?: Partial<Record<TimelineLayer, ClipBlock[]>>;
  /** Attachment changes over time (§35): step keys, no interpolation. */
  attachKeys?: Keyframe<AttachKeyValue>[];
  /** Events row (§22.2, P2): fart markers, sorted by time. */
  events?: SceneEvent[];
  /** CLIP1 (§41): the Contact fix layer written by Fix clipping (characters only). */
  contactFix?: ContactFixLayer;
  /** S3 (§29.7): join / leave events on the Stack row, sorted by time (characters only). */
  stackEvents?: StackEvent[];
  /** V1 (§31): voice lines on the Voice row (characters only), sorted by start; every one has `talk`. */
  voice?: AudioClip[];
  /** T2 (§31.6): empty voice slots on the Voice row (characters only), sorted by start: dropped audio fills one. */
  voiceSlots?: VoiceSlot[];
}

/**
 * T2 (SPEC §31.6): an empty voice slot a template ships ("your line here"): where a voice line belongs and how it
 * should talk. Dropping audio on it (or "Fill…" in the Voice section) adds the line at the slot's start with the
 * slot's talk settings and removes the slot. It plays nothing on its own.
 */
export interface VoiceSlot {
  id: Id;
  /** Scene time, seconds. */
  start: number;
  /** Seconds the line is meant to last (drawn on the row; the dropped file keeps its own length). */
  length: number;
  /** What to say ("Squished: get off me!"), shown on the slot. */
  label?: string;
  /** Talk settings the filled line starts with (absent = the defaults). */
  talk?: TalkSettings;
}

/**
 * S3 (SPEC §29.7): a stack join or leave on a character's Stack row. While the character is on the stack it rests on
 * its document attachment; while it is off it stands at `spot` playing `clipId`. A join hops from the spot to the seat
 * over `duration` (0.4–0.6 s, a parabola `height` m high) while the pose blends in; a leave hops back.
 */
export interface StackEvent {
  id: Id;
  /** Scene time, seconds (the hop starts here). */
  t: number;
  /** S4: `fall` = this member's part of a stack collapse (it detaches at `t` and lands at `spot` in `clipId`). */
  kind: 'join' | 'leave' | 'fall';
  duration: number;
  height: number;
  /** Where it stands while off the stack (root on the floor); a fall's landing spot. */
  spot: KeyTransform;
  /** The clip it plays while off the stack; a fall's fallen pose. */
  clipId: string;
  /** S4 (§29.7): the collapse a fall belongs to (fall events only; the same on every fall of one collapse). */
  collapse?: StackCollapse;
}

/** S4: a stack collapse shared by its falls (stacking/collapse.ts `CollapseInfo`). */
export interface StackCollapse {
  id: Id;
  /** Scene time the tower starts tipping. */
  t: number;
  /** World yaw of the fall, degrees. */
  direction: number;
  /** Seconds of the ease-in tip (0 when sliding off). */
  tip: number;
  /** Tip angle at the end of the tip, degrees. */
  angle: number;
  mode: 'tip' | 'slide';
  seed: number;
}

export interface CameraCut {
  id: Id;
  cameraId: Id;
  start: number;
  end: number;
  transitionIn: 'cut' | 'crossfade' | 'whip' | 'zoom';
  transitionDuration: number;
}

export type TimeRemapRange =
  | { id: Id; type: 'slowmo'; start: number; end: number; speed: number }
  | { id: Id; type: 'freeze'; at: number; hold: number; crashZoom?: boolean };

/** Where a clip's samples come from (SPEC §24): the procedural synth, or an imported file (`SceneDoc.imports`). */
export type AudioSource = SynthSource | FileSource;

/** An imported file (SND1: plus the editor's edits, baked into the buffer the clip plays). */
export interface FileSource {
  type: 'file';
  assetId: string;
  edits?: FileEdits;
}

/**
 * A clip on the global Audio row (SPEC §24, P3). `start` is where the (trimmed) sound begins on the timeline;
 * `trimIn`/`trimOut` are seconds cut from the start and the end of the source; fades are seconds inside the trimmed
 * clip; `volume` is a linear gain (0–2). Event-linked clips are created with their event and move with it.
 */
export interface AudioClip {
  id: Id;
  source: AudioSource;
  start: number;
  trimIn: number;
  trimOut: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  timeBase: 'scene' | 'output';
  linkedEventId?: Id;
  /** SND1: the sound reference the clip was made from (a preset, my sound or file id; a group's pick), for labels. */
  soundId?: string;
  /**
   * P6 (§22.6): a linked clip that follows its fart's shape: the sound and volume it was shaped from, and a key of
   * what the shape made (an edit of the sound or volume breaks the match, and the clip stops following).
   */
  shapeFollow?: { base: AudioSource; volume: number; key: string };
  /** V1 (§31.3): a voice line's mouth mapping and liveliness (voice lines only; they always use scene time). */
  talk?: TalkSettings;
}

export type Fps = 24 | 30 | 60;
export const FPS_OPTIONS: readonly Fps[] = [24, 30, 60];
/**
 * Timeline length (s). Follow-up #53: up to 15 minutes (the 12-minute sleepover); follow-up #45: 10 minutes (180 s after
 * follow-up #35, 60 s before), for long films (SPEC §49.1).
 */
export const DURATION_RANGE = [1, 900] as const;

export interface TimelineDoc {
  /** Seconds, within DURATION_RANGE (1–900). */
  duration: number;
  /** Output frame rate; keys are stored in seconds and shown snapped to frames. */
  fps: Fps;
  loop: boolean;
  /** Playback/render range in seconds (absent = the whole duration). */
  inOut?: [number, number];
  /** Camera track (C3): contiguous blocks over [0, duration], scene seconds. */
  cameraTrack: CameraCut[];
  /** Time remap (C3, §26.2): slow-mo ranges and freezes, scene seconds; the output is longer than `duration`. */
  timeRemap: TimeRemapRange[];
  tracks: Record<Id, EntityTracks>;
  audio: AudioClip[];
  /** C3: scene-time audio plays at the remapped rate (pitched down in slow-mo). Absent = on. */
  pitchFollowsSlowmo?: boolean;
}

export function emptyTimeline(): TimelineDoc {
  return { duration: 5, fps: 30, loop: true, cameraTrack: [], timeRemap: [], tracks: {}, audio: [] };
}

/** Frame index of a time (nearest frame). */
export const frameOf = (t: number, fps: number): number => Math.round(t * fps);

/** A time snapped to the nearest frame of `fps`, rounded to 1e-6 s for clean files. */
export function snapToFrame(t: number, fps: number): number {
  const s = Math.round(t * fps) / fps;
  return Math.round(s * 1e6) / 1e6;
}

/** Two key times are the same key when closer than half a frame. */
export const sameKeyTime = (a: number, b: number, fps: number): boolean => Math.abs(a - b) < 0.5 / fps;

/** The playback range: in/out when set (clamped to the duration), else [0, duration]. */
export function playRange(timeline: Pick<TimelineDoc, 'duration' | 'inOut'>): [number, number] {
  const d = timeline.duration;
  if (!timeline.inOut) return [0, d];
  const a = Math.min(Math.max(0, timeline.inOut[0]), d);
  const b = Math.min(Math.max(a, timeline.inOut[1]), d);
  return b - a < 1e-3 ? [0, d] : [a, b];
}

/** "1.25 s · f37" style label. */
export function formatTime(t: number, fps: number): string {
  return `${t.toFixed(2)} s · f${frameOf(t, fps)}`;
}

/** True when the track holds nothing. */
export function isEmptyTracks(tracks: EntityTracks | undefined): boolean {
  if (!tracks) return true;
  if (tracks.transformKeys?.length) return false;
  if (tracks.attachKeys?.length) return false;
  if (tracks.events?.length) return false;
  if (tracks.stackEvents?.length) return false;
  if (tracks.voice?.length) return false;
  if (tracks.voiceSlots?.length) return false;
  if (tracks.contactFix) return false;
  if (tracks.params && Object.values(tracks.params).some((k) => k.length > 0)) return false;
  if (tracks.layers && Object.values(tracks.layers).some((b) => (b?.length ?? 0) > 0)) return false;
  return true;
}

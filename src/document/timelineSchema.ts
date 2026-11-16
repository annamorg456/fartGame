// zod schema of the timeline (SPEC §26.1, B14). Files saved before B14 only have duration/fps/loop: every new field
// defaults to empty, so they load unchanged (no schema version bump). Keys are sorted by time on load.
import { z } from 'zod';
import { DURATION_RANGE, EASINGS, emptyTimeline, TIMELINE_LAYERS, type TimelineDoc } from '../animation/timeline/model.ts';
import { reconcileAudioLinks } from '../audio/clips.ts';
import { cleanTalk } from '../audio/voice.ts';
import { normalizeTrack } from '../cameras/cuts.ts';
import { sanitizeRemap } from '../cameras/timeRemap.ts';
import { AFTERMATHS, FART_STYLES, POSE_FAMILIES } from '../animation/fartPerformance/styles.ts';
import { SMELL_EXTRAS } from '../animation/reactions/settings.ts';
import { SMELL_BODY_KINDS } from '../animation/reactions/sniff.ts';
import { PALETTE_IDS } from '../particles/params.ts';
import { storedShape } from '../particles/shape.ts';
import { fartShapeSchema, paramOverridesSchema } from './shapeSchema.ts';
import { audioSourceSchema, soundChoiceSchema } from './soundSchema.ts';

const finite = z.number().finite();
const vec3 = z.tuple([finite, finite, finite]);
const time = z.number().min(0).max(3600);

function keys<T extends z.ZodType>(value: T) {
  return z
    .array(z.object({ t: time, value, easing: z.enum(EASINGS), ease: z.number().min(0).max(1).optional() }))
    .transform((list) => [...list].sort((a, b) => a.t - b.t));
}

// QR6 (§43.6): the plan a fart performance's body block carries (times relative to the block).
const phase = z.number().min(0).max(60);
const perfBody = z.object({
  style: z.enum(FART_STYLES),
  family: z.enum(POSE_FAMILIES),
  side: z.enum(['l', 'r']),
  legBack: z.boolean().optional(),
  scale: z.number().min(0).max(2),
  phases: z.tuple([phase, phase, phase, phase, phase]),
  curve: z.enum(['burst', 'steady', 'buildUp', 'fadeOut', 'sputter']),
  pulses: z.array(z.tuple([phase, phase, z.number().min(0).max(2)])).max(64).optional(),
  after: z.enum(AFTERMATHS).optional(),
  target: z.string().min(1).optional(),
  seed: z.number().int().min(0),
});

// QR7 (§43.7): the plan a smell reaction's body block carries.
const smellBody = z.object({
  kind: z.enum(SMELL_BODY_KINDS),
  family: z.enum(POSE_FAMILIES),
  scale: z.number().min(0).max(2),
  length: z.number().min(0).max(60),
  target: z.string().min(1).optional(),
  seed: z.number().int().min(0),
});

const clipBlock = z.object({
  id: z.string().min(1),
  // Face rows hold expressions (`face.<expression>`, P2); the other rows hold clips. QR6: `fartperf.<style>` (Additive).
  // QR7: `smell.<kind>` (Additive: smell bodies and extras markers); HAIR1 `hairmove.<id>` (Hair).
  clipId: z.string().regex(/^(clip|face|fartperf|smell|hairmove)\./),
  start: time,
  length: z.number().positive().max(3600),
  speed: z.number().min(0.25).max(2),
  offset: z.number().min(-3600).max(3600),
  weight: z.number().min(0).max(1),
  blendIn: z.number().min(0).max(60),
  blendOut: z.number().min(0).max(60),
  loop: z.boolean(),
  linked: z.object({ blanketId: z.string().min(1), side: z.enum(['l', 'r']).optional() }).optional(),
  chaos: z.object({ seed: z.number().int().min(0) }).optional(),
  // QR3 (§43.3): the block's blend mode and the attach key of a converted transition (optional, no schema bump).
  blendMode: z.enum(['auto', 'inertial', 'linear']).optional(),
  transition: z.object({ key: time }).optional(),
  fartPerf: z.object({ eventId: z.string().min(1), body: perfBody.optional() }).optional(),
  smell: z.object({ eventId: z.string().min(1), body: smellBody.optional() }).optional(),
});

const sceneEvent = z.object({
  id: z.string().min(1),
  t: time,
  kind: z.enum(['fart', 'emit', 'prop-trigger', 'release']),
  presetId: z.string().min(1),
  palette: z.enum(PALETTE_IDS),
  sizeScale: z.number().min(0.25).max(4),
  seed: z.number().int().min(0),
  bone: z.string().min(1).optional(),
  offset: vec3.optional(),
  linkedAudioId: z.string().min(1).optional(),
  duration: z.number().min(0.05).max(60).optional(),
  sound: soundChoiceSchema.optional(),
  hairGust: z.boolean().optional(),
  into: z.string().min(1).optional(),
  fillTime: z.number().min(0.1).max(120).optional(),
  linger: z.object({ enabled: z.boolean(), duration: z.number().min(0.5).max(20), strength: z.number().min(0).max(2) }).optional(),
  glow: z.number().min(0).max(8).optional(),
  // QR6 (§43.6): the body language (only values that differ from the defaults).
  performance: z.object({
    enabled: z.boolean().optional(), style: z.enum(['auto', ...FART_STYLES]).optional(), amount: z.number().min(0).max(2).optional(),
    take: z.number().int().min(0).max(1_000_000).optional(), aftermath: z.enum(['auto', 'none', ...AFTERMATHS]).optional(),
  }).optional(),
  // QR7 (§43.7): exposure reactions of the others (seed; only non-default values otherwise).
  reactions: z.object({
    seed: z.number().int().min(0), enabled: z.boolean().optional(), strength: z.number().min(0).max(2).optional(),
    extras: z.array(z.enum(SMELL_EXTRAS)).max(SMELL_EXTRAS.length).optional(),
  }).optional(),
  // P6 (§22.6): the shape (the size stays in sizeScale) and Advanced overrides; neutral or empty ones are dropped.
  shape: fartShapeSchema.optional(),
  overrides: paramOverridesSchema.optional(),
}).transform((e) => {
  const { shape, overrides, ...rest } = e;
  const size = shape?.size;
  const stored = storedShape(shape);
  return {
    ...rest, ...(size !== undefined ? { sizeScale: Math.min(4, Math.max(0.25, size)) } : {}),
    ...(stored ? { shape: stored } : {}), ...(overrides && Object.keys(overrides).length ? { overrides } : {}),
  };
});

// CLIP1 (SPEC §41): the Contact fix layer (keys of pelvis moves and bone rotation offsets, plus unsolved contacts).
const contactFixKey = z.object({ t: time, root: vec3.optional(), bones: z.record(z.string(), vec3).optional() });
const contactFix = z.object({
  enabled: z.boolean(),
  strength: z.number().min(0).max(1),
  range: z.tuple([time, time]),
  keys: z.array(contactFixKey).max(20000).transform((list) => [...list].sort((a, b) => a.t - b.t)),
  unresolved: z.array(z.object({ start: time, end: time, text: z.string().max(300), reason: z.string().max(300) })).max(200),
});

const layers = z.object(Object.fromEntries(TIMELINE_LAYERS.map((l) => [l, z.array(clipBlock).optional()])) as
  Record<(typeof TIMELINE_LAYERS)[number], z.ZodOptional<z.ZodArray<typeof clipBlock>>>);

// P3 audio clips (SPEC §24). The B14 placeholder shape (`assetId`, `length`, `gain`; never written by the app) loads as
// a file clip.
// SND1: synth chains and file edits (soundSchema.ts).
const audioSource = audioSourceSchema;
const legacyClip = (raw: unknown): unknown => {
  if (!raw || typeof raw !== 'object' || 'source' in raw) return raw;
  const old = raw as { id?: unknown; assetId?: unknown; start?: unknown; gain?: unknown; timeBase?: unknown };
  return {
    id: old.id, source: { type: 'file', assetId: old.assetId }, start: old.start, trimIn: 0, trimOut: 0,
    volume: typeof old.gain === 'number' ? Math.min(2, old.gain) : 1, fadeIn: 0, fadeOut: 0, timeBase: old.timeBase,
  };
};
// V1 (§31.3): a voice line's mouth mapping (values clamped on load).
const talk = z.object({
  gateDb: finite.optional(), attackMs: finite.optional(), releaseMs: finite.optional(), sensitivity: finite.optional(),
  maxOpen: finite.optional(), nods: finite.optional(), gesture: z.boolean().optional(),
}).transform((t) => cleanTalk(t));
const audioClip = z.preprocess(legacyClip, z.object({
  id: z.string().min(1),
  source: audioSource,
  start: time,
  trimIn: z.number().min(0).max(3600),
  trimOut: z.number().min(0).max(3600),
  volume: z.number().min(0).max(2),
  fadeIn: z.number().min(0).max(3600),
  fadeOut: z.number().min(0).max(3600),
  timeBase: z.enum(['scene', 'output']),
  linkedEventId: z.string().min(1).optional(),
  soundId: z.string().min(1).optional(),
  shapeFollow: z.object({ base: audioSource, volume: z.number().min(0).max(2), key: z.string() }).optional(),
  talk: talk.optional(),
}));
// V1: voice lines always carry their talk settings and follow scene time.
const voiceLines = z.array(audioClip).transform((list) => list
  .map((c) => ({ ...c, timeBase: 'scene' as const, talk: c.talk ?? cleanTalk(undefined) }))
  .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)));

export function timelineSchema<A extends z.ZodType>(attachment: A) {
  const transform = z.object({ position: vec3, rotationDeg: vec3, scale: vec3 });
  const entityTracks = z.object({
    transformKeys: keys(transform).optional(),
    params: z.record(z.string(), keys(finite)).optional(),
    layers: layers.optional(),
    attachKeys: keys(z.object({ attachment: attachment.nullable(), clipId: z.string(), transform })).optional(),
    events: z.array(sceneEvent).transform((list) => [...list].sort((a, b) => a.t - b.t)).optional(),
    contactFix: contactFix.optional(),
    stackEvents: z.array(z.object({
      id: z.string().min(1), t: time, kind: z.enum(['join', 'leave', 'fall']), duration: z.number().min(0.4).max(0.6),
      height: z.number().min(0).max(1), spot: transform, clipId: z.string(),
      collapse: z.object({
        id: z.string().min(1), t: time, direction: z.number(), tip: z.number().min(0).max(2), angle: z.number().min(0).max(60),
        mode: z.enum(['tip', 'slide']), seed: z.number(),
      }).optional(),
    })).transform((list) => [...list].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id))).optional(),
    voice: voiceLines.optional(),
    // T2 (§31.6): empty voice slots a template ships.
    voiceSlots: z.array(z.object({
      id: z.string().min(1), start: time, length: z.number().min(0.1).max(60), label: z.string().max(120).optional(), talk: talk.optional(),
    })).transform((list) => [...list].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))).optional(),
  });
  const defaults = emptyTimeline();
  return z.object({
    duration: z.number().min(DURATION_RANGE[0]).max(DURATION_RANGE[1]),
    fps: z.union([z.literal(24), z.literal(30), z.literal(60)]),
    loop: z.boolean(),
    inOut: z.tuple([time, time]).optional(),
    cameraTrack: z.array(z.object({
      id: z.string().min(1), cameraId: z.string().min(1), start: time, end: time,
      transitionIn: z.enum(['cut', 'crossfade', 'whip', 'zoom']), transitionDuration: z.number().min(0).max(10),
    })).default(() => [...defaults.cameraTrack]),
    timeRemap: z.array(z.discriminatedUnion('type', [
      z.object({ id: z.string().min(1), type: z.literal('slowmo'), start: time, end: time, speed: z.number().min(0.25).max(0.75) }),
      z.object({ id: z.string().min(1), type: z.literal('freeze'), at: time, hold: z.number().min(0).max(60), crashZoom: z.boolean().optional() }),
    ])).default(() => [...defaults.timeRemap]),
    tracks: z.record(z.string(), entityTracks).default(() => ({})),
    audio: z.array(audioClip).default(() => [...defaults.audio]),
    pitchFollowsSlowmo: z.boolean().optional(),
  }).transform((tl) => ({
    ...tl,
    cameraTrack: normalizeTrack(tl.cameraTrack, tl.duration),
    timeRemap: sanitizeRemap(tl.timeRemap, tl.duration),
  }));
}

/** Drops tracks of entities that are gone (and camera cuts of missing cameras, and audio clips of deleted events). */
export function dropStaleTracks(timeline: TimelineDoc, exists: (id: string) => boolean): void {
  for (const id of Object.keys(timeline.tracks)) if (!exists(id)) delete timeline.tracks[id];
  if (timeline.cameraTrack.some((cut) => !exists(cut.cameraId))) {
    timeline.cameraTrack = normalizeTrack(timeline.cameraTrack.filter((cut) => exists(cut.cameraId)), timeline.duration);
  }
  reconcileAudioLinks(timeline);
}

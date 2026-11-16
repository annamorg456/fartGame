// Fart events (SPEC §22.2, §22.4, P2): timed markers on a character's Events row. Each event plays a transient emitter
// built from its preset (palette, size scale, seed), starting at the event time, from a bone of the character (default
// the pelvis, 12 cm behind and 5 cm down in the character's space). Events are not Outliner entities. Pure: the
// viewport and the offline renderer use the same specs and windows.
import type { SceneEvent } from '../animation/timeline/model.ts';
import type { EmitterSpec, PaletteId, Vec3 } from './params.ts';
import { DEFAULT_PRESET_ID, isParticlePresetId, particlePreset, PELVIS_BONE, PELVIS_OFFSET, presetValues } from './presets.ts';
import { cloudThinsAt, DEFAULT_LINGER, sanitizeLinger, WISP_PRESET_ID } from './presets/lingeringWisp.ts';
import { activeWindow } from './schedule.ts';
import { eventShape, type FartShape, isNeutralShape, type ParamOverrides, ROOM_FLOOR_Y, sanitizeOverrides, shapedAmount, shapeParams, type ShapedEmission, storedShape } from './shape.ts';

export const SIZE_SCALE_RANGE = [0.25, 4] as const;

/** Bones an event can come from (the Events inspector's list). */
export const EVENT_BONES: ReadonlyArray<{ bone: string; label: string; offset: Vec3 }> = [
  { bone: PELVIS_BONE, label: 'Hips', offset: [...PELVIS_OFFSET] },
  { bone: 'spine_03', label: 'Chest', offset: [0, 0.05, 0.12] },
  { bone: 'head', label: 'Head (mouth)', offset: [0, 0.03, 0.1] },
  { bone: 'hand_r', label: 'Right hand', offset: [0, 0, 0] },
  { bone: 'hand_l', label: 'Left hand', offset: [0, 0, 0] },
];

/** Presets offered for character events (room fog is placed as an effect, not fired from a character). */
export function eventPresetIds(): string[] {
  return ['fart-puff', 'big-cloud', 'silent-deadly', 'trail', 'stink-lines', WISP_PRESET_ID];
}

const clampScale = (v: number): number => Math.min(SIZE_SCALE_RANGE[1], Math.max(SIZE_SCALE_RANGE[0], Number.isFinite(v) ? v : 1));

/** A new fart event (pelvis default attachment). P5: the lingering wisp is on unless `linger` is false. */
export function createFartEvent(id: string, t: number, o: {
  presetId?: string; palette?: PaletteId; sizeScale?: number; seed: number; linger?: boolean; shape?: FartShape; overrides?: ParamOverrides;
}): SceneEvent {
  const presetId = o.presetId && isParticlePresetId(o.presetId) ? o.presetId : DEFAULT_PRESET_ID;
  const event: SceneEvent = {
    id, t: Math.max(0, t), kind: 'fart', presetId, palette: o.palette ?? 'green',
    sizeScale: clampScale(o.shape?.size ?? o.sizeScale ?? 1), seed: Math.max(0, Math.floor(o.seed)),
    linger: { ...DEFAULT_LINGER, enabled: o.linger ?? DEFAULT_LINGER.enabled },
  };
  // P6: the Fart controls' shape and Advanced overrides.
  const shape = storedShape(o.shape);
  if (shape) event.shape = shape;
  const overrides = sanitizeOverrides(o.overrides);
  if (Object.keys(overrides).length) event.overrides = overrides;
  return event;
}

/** The bone and offset an event comes from. */
export function eventAttach(event: SceneEvent): { bone: string; offset: Vec3 } {
  if (!event.bone) return { bone: PELVIS_BONE, offset: [...PELVIS_OFFSET] };
  const known = EVENT_BONES.find((b) => b.bone === event.bone);
  return { bone: event.bone, offset: event.offset ? [...event.offset] : known ? [...known.offset] : [0, 0, 0] };
}

/** P6: an event's shaped emission (its preset, P4 spray duration, Advanced overrides and shape; §22.6). */
export function eventShaped(
  event: Pick<SceneEvent, 'presetId' | 'palette' | 'duration' | 'sizeScale' | 'shape' | 'overrides'>, opts: { capVolume?: boolean } = {},
): ShapedEmission {
  const { params, mode } = presetValues(event.presetId, event.palette);
  // P4: spray triggers carry their own duration (continuous emission while the event is active).
  const timed = event.duration !== undefined && mode.type === 'continuous' ? { ...mode, duration: Math.max(0.05, event.duration) } : mode;
  return shapeParams({ params, mode: timed }, event.overrides, eventShape(event), opts);
}

/**
 * The engine's view of an event: its shaped preset params and mode (P6), starting at the event time. QR12: open-air
 * clouds are volume-capped; `capVolume: false` for a cloud held in a box, under a blanket or drawn into a hose.
 */
export function eventSpec(event: SceneEvent, opts: { capVolume?: boolean } = {}): EmitterSpec {
  const shaped = eventShaped(event, opts);
  const spec: EmitterSpec = { params: shaped.params, mode: shaped.mode, start: event.t, seed: event.seed, sizeScale: clampScale(shaped.sizeScale) };
  if (shaped.colors) spec.colors = shaped.colors;
  if (shaped.intensity !== undefined) spec.intensity = shaped.intensity;
  // P6: shaped farts stay above the room floor (neutral ones render exactly as before).
  if (!isNeutralShape(event.shape) || event.overrides) spec.floor = ROOM_FLOOR_Y;
  return spec;
}

/** P6: the effective amount of gas of an event (size × strength × duration…; BL3 trapped amount, release size). */
export function eventAmount(event: SceneEvent): number {
  return shapedAmount(eventShaped(event));
}

/** The wisp's seed (its own stream, so changing it never changes the cloud). */
/** Follow-up #65: seconds after a slow-fill box fart its wisp starts (the stream rising off her as the bloom leaves). */
export const FILL_WISP_DELAY = 0.5;

const wispSeed = (seed: number): number => (Math.imul(seed ^ 0x5bd1e995, 0x2c1b3c6d) >>> 0) % 1_000_000_007;

/**
 * P5 (§22.3): the lingering wisp after an event's cloud, or null (off, absent on older events, a wisp preset itself,
 * or not a fart). It starts as the cloud thins out and comes from the same bone; strength scales its opacity and,
 * a little, its thickness (bigger farts give a slightly thicker thread).
 */
export function eventWispSpec(event: SceneEvent): EmitterSpec | null {
  if (event.kind !== 'fart' || !event.linger?.enabled || event.presetId === WISP_PRESET_ID) return null;
  const linger = sanitizeLinger(event.linger);
  if (linger.strength <= 0) return null;
  const { params, mode } = presetValues(WISP_PRESET_ID, event.palette);
  params.opacity = Math.min(1, params.opacity * linger.strength);
  const cloud = eventSpec(event);
  // Follow-up #65: a fart that fills a box slowly (`fillTime`, the walk-in closet) lingers there for most of a minute,
  // so its wisp (the stream of stink rising off her) starts right after it instead of when that cloud thins out.
  const start = event.fillTime !== undefined ? event.t + FILL_WISP_DELAY : cloudThinsAt(cloud);
  const spec: EmitterSpec = {
    params, mode: mode.type === 'continuous' ? { ...mode, duration: linger.duration } : mode, start, seed: wispSeed(event.seed),
    sizeScale: clampScale(event.sizeScale) ** 0.35 * (0.75 + 0.25 * Math.min(2, linger.strength)),
  };
  // P6: custom colors carry over to the wisp (follow-up #42: and the Intensity).
  if (cloud.colors) spec.colors = cloud.colors;
  if (cloud.intensity !== undefined) spec.intensity = cloud.intensity;
  return spec;
}

/** [first spawn, last particle death] of an event, in scene seconds. */
export function eventWindow(event: SceneEvent): [number, number] {
  const spec = eventSpec(event);
  return activeWindow(spec.params, spec.mode, spec.start);
}

/** Events that draw something at scene time t. */
export function activeEvents(events: readonly SceneEvent[] | undefined, t: number): SceneEvent[] {
  if (!events) return [];
  return events.filter((e) => {
    const [a, b] = eventWindow(e);
    return t >= a && t <= b;
  });
}

/** Short marker label: "Fart puff · green". */
export function eventLabel(event: SceneEvent): string {
  return `${particlePreset(event.presetId).label} · ${event.palette}`;
}

/** Sorted copy (events are stored in time order). */
export function sortEvents(events: readonly SceneEvent[]): SceneEvent[] {
  return [...events].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

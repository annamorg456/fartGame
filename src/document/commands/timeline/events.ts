// Events row commands (SPEC §22.2, §26.1, P2): add, change (preset, palette, size, seed, bone), move and delete fart
// markers on a character's Events row. Times snap to the output frame rate and stay inside the duration; every edit is
// one undo step. Reaction batches (§23.5) add their clip blocks with `addReactionBlocks` in one step too. P3: an event
// can come with a linked sound (`audio`, on the Audio row); moving the event moves it, deleting the event deletes it.
import type { Draft } from 'immer';
import { type PerformanceSettings, performanceOf, storedPerformance } from '../../../animation/fartPerformance/styles.ts';
import { type SmellReactionSettings, smellReactionsOf, storedSmellReactions } from '../../../animation/reactions/settings.ts';
import { type AudioClip, type AudioSource, type ClipBlock, type SceneEvent, snapToFrame, TIMELINE_LAYERS, type TimelineLayer } from '../../../animation/timeline/model.ts';
import { GLOW_RANGE } from '../../../particles/palettes.ts';
import { type NumericParamKey, PALETTE_IDS } from '../../../particles/params.ts';
import { type FartShape, type ParamOverrides, sanitizeOverrides, sanitizeShape, storedShape } from '../../../particles/shape.ts';
import { isParticlePresetId } from '../../../particles/presets.ts';
import { sanitizeLinger } from '../../../particles/presets/lingeringWisp.ts';
import type { SoundBundle } from '../../../audio/groups.ts';
import type { Command } from '../../store.ts';
import { mergeSoundBundle } from '../sounds.ts';
import type { Id, SceneDoc } from '../../types.ts';
import { dropLinkedAudio, followEventShape, insertClips, shiftLinkedAudio, updateClipSource } from './audio.ts';
import { cleanBlock } from './blocks.ts';
import { plain, pruneTracks, tracksOf } from './keys.ts';

export interface EventRef {
  id: Id;
  eventId: Id;
}

export type EventPatch = Partial<Pick<SceneEvent, 't' | 'presetId' | 'palette' | 'sizeScale' | 'seed' | 'bone' | 'offset' | 'duration' | 'hairGust' | 'glow' | 'into'>> & {
  /** P5: merged into each event's own linger settings (absent on an event = off). */
  linger?: Partial<NonNullable<SceneEvent['linger']>>;
  /**
   * P6 (§22.6): merged into each event's shape (a key set to undefined goes back to the preset's; `size` goes to
   * `sizeScale`); null = the whole shape back to neutral (Reset).
   */
  shape?: Partial<FartShape> | null;
  /** P6: Advanced overrides merged per event (a key set to undefined = reset to the preset); null = clear them all. */
  overrides?: Partial<Record<NumericParamKey, number | undefined>> | null;
  /** QR6 (§43.6): merged into each event's performance settings; null = the defaults (on, Auto, amount 1). */
  performance?: Partial<PerformanceSettings> | null;
  /** QR7 (§43.7): merged into each event's reaction settings (a missing seed keeps the event's); null = none. */
  reactions?: Partial<SmellReactionSettings> | null;
};

/** P6: a patch changes what the linked sound follows. */
const shapesSound = (patch: EventPatch): boolean => patch.shape !== undefined || patch.sizeScale !== undefined;

function mergeShape(base: SceneEvent, patch: EventPatch['shape']): { shape: FartShape | undefined; size: number } {
  if (patch === null) return { shape: undefined, size: 1 };
  const merged: Partial<FartShape> = { ...base.shape, size: base.sizeScale };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) delete merged[key as keyof FartShape];
    else (merged as Record<string, unknown>)[key] = value;
  }
  const clean = sanitizeShape(merged);
  return { shape: storedShape(clean), size: clean.size ?? 1 };
}

function mergeOverrides(base: SceneEvent, patch: EventPatch['overrides']): ParamOverrides | undefined {
  if (patch === null) return undefined;
  const merged: Record<string, number | undefined> = { ...base.overrides };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  const clean = sanitizeOverrides(merged);
  return Object.keys(clean).length ? clean : undefined;
}

const PALETTES = PALETTE_IDS;

const clamp = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  v === undefined || !Number.isFinite(v) ? fallback : Math.min(hi, Math.max(lo, v));

/** A clean event from a patch over a base (pure). `duration`: the timeline's. */
export function cleanEvent(base: SceneEvent, patch: EventPatch, fps: number, duration: number): SceneEvent {
  const next: SceneEvent = {
    ...base,
    t: snapToFrame(clamp(patch.t, 0, duration, base.t), fps),
    presetId: patch.presetId && isParticlePresetId(patch.presetId) ? patch.presetId : base.presetId,
    palette: patch.palette && (PALETTES as readonly string[]).includes(patch.palette) ? patch.palette : base.palette,
    sizeScale: clamp(patch.sizeScale, 0.25, 4, base.sizeScale),
    seed: Math.floor(clamp(patch.seed, 0, 2 ** 31 - 1, base.seed)),
  };
  if ('bone' in patch) {
    if (patch.bone) next.bone = patch.bone;
    else delete next.bone;
  }
  if ('offset' in patch) {
    if (patch.offset && patch.offset.every(Number.isFinite)) next.offset = [...patch.offset];
    else delete next.offset;
  }
  if (!next.bone) delete next.offset;
  if ('duration' in patch) {
    if (patch.duration !== undefined && Number.isFinite(patch.duration)) next.duration = clamp(patch.duration, 0.05, 60, 1);
    else delete next.duration;
  }
  // HAIR1: only "off" is stored (absent = the fart blows nearby hair).
  if ('hairGust' in patch) {
    if (patch.hairGust === false) next.hairGust = false;
    else delete next.hairGust;
  }
  // Follow-up #35: the box the fart goes into (absent = none).
  if ('into' in patch) {
    if (patch.into) next.into = patch.into;
    else delete next.into;
  }
  // T3: only a positive glow is stored (absent = lit by the room).
  if ('glow' in patch) {
    const glow = clamp(patch.glow, GLOW_RANGE[0], GLOW_RANGE[1], 0);
    if (glow > 0) next.glow = glow;
    else delete next.glow;
  }
  if (patch.linger) next.linger = sanitizeLinger({ enabled: false, ...base.linger, ...patch.linger });
  if ('shape' in patch) {
    const { shape, size } = mergeShape(next, patch.shape);
    next.sizeScale = clamp(size, 0.25, 4, next.sizeScale);
    if (shape) next.shape = shape;
    else delete next.shape;
  } else if (next.shape) {
    const shape = storedShape(next.shape);
    if (shape) next.shape = shape;
    else delete next.shape;
  }
  if ('overrides' in patch) {
    const overrides = mergeOverrides(next, patch.overrides);
    if (overrides) next.overrides = overrides;
    else delete next.overrides;
  }
  // QR6: the performance merges per event (null = back to the defaults); only non-default values are stored.
  if ('performance' in patch) {
    const merged = patch.performance === null ? undefined : storedPerformance({ ...performanceOf(next), ...patch.performance });
    if (merged) next.performance = merged;
    else delete next.performance;
  }
  // QR7: the exposure reactions merge per event (null = none).
  if ('reactions' in patch) {
    if (patch.reactions === null) delete next.reactions;
    else {
      const current = smellReactionsOf(next);
      const seed = patch.reactions?.seed ?? current?.seed ?? next.seed;
      next.reactions = storedSmellReactions({ ...(current ?? {}), ...patch.reactions, seed });
    }
  }
  return next;
}

function eventList(doc: Draft<SceneDoc>, id: Id, create: boolean): SceneEvent[] | null {
  if (!doc.entities[id]) return null;
  if (!create) return doc.timeline.tracks[id]?.events ?? null;
  const tracks = tracksOf(doc, id);
  return (tracks.events ??= []);
}

const sortList = (list: SceneEvent[]): void => {
  list.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
};

/** SND1: `bundle` = the my sounds, groups and files the events' sounds use (copied into the project). */
export const addEvents: Command<{ entries: Array<{ id: Id; event: SceneEvent; audio?: AudioClip }>; label?: string; bundle?: SoundBundle }> = {
  type: 'timeline/add-events',
  label: ({ label, entries }) => label ?? (entries.length > 1 ? 'Add events' : 'Add event'),
  apply: (doc, { entries, bundle }) => {
    mergeSoundBundle(doc, bundle);
    for (const { id, event, audio } of entries) {
      const kind = doc.entities[id]?.kind;
      // BL3: blankets take manual release events.
      if (kind !== 'character' && kind !== 'emitter' && kind !== 'prop' && kind !== 'blanket') continue;
      const list = eventList(doc, id, true);
      if (!list || list.some((e) => e.id === event.id)) continue;
      const clean = cleanEvent(plain(event), {}, doc.timeline.fps, doc.timeline.duration);
      delete clean.linkedAudioId;
      list.push(clean);
      sortList(list);
      if (audio) insertClips(doc, [{ ...plain(audio), linkedEventId: event.id }]);
    }
  },
};

function findEvent(doc: Draft<SceneDoc>, ref: EventRef): { list: SceneEvent[]; index: number } | null {
  const list = eventList(doc, ref.id, false);
  const index = list?.findIndex((e) => e.id === ref.eventId) ?? -1;
  return list && index >= 0 ? { list, index } : null;
}

/** SND1: `sounds` = new sounds for the events' linked clips (a group's new pick after a new seed), same step. */
/**
 * SND1: `sounds` = new sounds for the events' linked clips (a group's new pick after a new seed), same step. P6:
 * `perEvent` = patches for single events after `patch` ("Vary" rerolls each marker differently); linked sounds follow
 * shape changes (§22.6) unless the user edited them.
 */
export const updateEvents: Command<{ refs: EventRef[]; patch: EventPatch; coalesce?: string; label?: string;
  sounds?: Array<{ eventId: Id; source: AudioSource; soundId?: string }>; perEvent?: Record<Id, EventPatch> }> = {
  type: 'timeline/update-events',
  label: ({ label }) => label ?? 'Change event',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { refs, patch, sounds, perEvent }) => {
    const resound = new Map((sounds ?? []).map((s) => [s.eventId, s]));
    for (const ref of refs) {
      const found = findEvent(doc, ref);
      const event = found?.list[found.index];
      if (!found || !event) continue;
      const own = perEvent?.[ref.eventId];
      let next = cleanEvent(plain(event), patch, doc.timeline.fps, doc.timeline.duration);
      if (own) next = cleanEvent(next, own, doc.timeline.fps, doc.timeline.duration);
      found.list[found.index] = next;
      sortList(found.list);
      shiftLinkedAudio(doc, next, next.t - event.t);
      const s = resound.get(next.id);
      if (s) {
        resound.delete(next.id);
        followEventShape(doc, next, s.source, s.soundId);
      } else if (shapesSound(patch) || (own && shapesSound(own))) followEventShape(doc, next);
    }
    for (const s of resound.values()) {
      const clip = doc.timeline.audio.find((c) => c.linkedEventId === s.eventId);
      if (clip) updateClipSource(doc, clip.id, s.source, s.soundId);
    }
  },
};

/** Moves events by `delta` seconds (snapped to frames, inside the duration). */
export const moveEvents: Command<{ refs: EventRef[]; delta: number }> = {
  type: 'timeline/move-events',
  label: ({ refs }) => (refs.length > 1 ? 'Move events' : 'Move event'),
  apply: (doc, { refs, delta }) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    for (const ref of refs) {
      const found = findEvent(doc, ref);
      const event = found?.list[found.index];
      if (!found || !event) continue;
      const before = event.t;
      const next = cleanEvent(plain(event), { t: event.t + delta }, doc.timeline.fps, doc.timeline.duration);
      found.list[found.index] = next;
      sortList(found.list);
      shiftLinkedAudio(doc, next, next.t - before);
    }
  },
};

export const deleteEvents: Command<{ refs: EventRef[] }> = {
  type: 'timeline/delete-events',
  label: ({ refs }) => (refs.length > 1 ? 'Delete events' : 'Delete event'),
  apply: (doc, { refs }) => {
    const gone = new Set<Id>();
    for (const ref of refs) {
      const found = findEvent(doc, ref);
      if (found) {
        found.list.splice(found.index, 1);
        gone.add(ref.eventId);
      }
      pruneTracks(doc, ref.id);
    }
    dropLinkedAudio(doc, gone);
  },
};

export interface ReactionBlockEntry {
  id: Id;
  layer: TimelineLayer;
  block: ClipBlock;
}

/**
 * Adds a batch of reaction blocks (SPEC §23.5) and removes the blocks of an earlier batch (`replace`: a reroll swaps
 * the previous result for a new one in one undo step).
 */
export const addReactionBlocks: Command<{ entries: ReactionBlockEntry[]; replace?: Array<{ id: Id; blockId: Id }>; label?: string }> = {
  type: 'timeline/add-reactions',
  label: ({ label }) => label ?? 'Add reactions',
  apply: (doc, { entries, replace }) => {
    for (const ref of replace ?? []) {
      const layers = doc.timeline.tracks[ref.id]?.layers;
      if (!layers) continue;
      for (const layer of TIMELINE_LAYERS) {
        const list = layers[layer];
        const index = list?.findIndex((b) => b.id === ref.blockId) ?? -1;
        if (list && index >= 0) list.splice(index, 1);
      }
      pruneTracks(doc, ref.id);
    }
    for (const { id, layer, block } of entries) {
      if (doc.entities[id]?.kind !== 'character' || !TIMELINE_LAYERS.includes(layer)) continue;
      const tracks = tracksOf(doc, id);
      tracks.layers ??= {};
      const list = (tracks.layers[layer] ??= []);
      if (list.some((b) => b.id === block.id)) continue;
      list.push(cleanBlock(plain(block), {}, doc.timeline.fps));
      list.sort((a, b) => a.start - b.start);
    }
  },
};

// Derived cushion triggers (SPEC §23.2, §33.1, P4): a pure function of the document. A cushion fires when a character
// whose attachment resolves onto the anchor whose under slot holds it becomes seated: the `seated` marker of the base
// clip playing then (`blockStart + (marker − offset) / speed` for a sit-down block; the join time for a character that
// attaches straight into a static sit pose). A character seated from t = 0 never fires it: the cushion is simply
// squashed. The runtime and the render both use `deriveEvents`; the Events row shows them as ghost markers.
import type { AudioClip, ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';
import { lookupGroup, pickFromGroup, refSource, type SoundLookup } from '../../audio/groups.ts';
import type { CharacterEntity, Id, PropEntity, SceneDoc } from '../../document/types.ts';
import type { CushionTimeline } from './cushion.ts';
import type { PrankSettings } from './model.ts';
import { deriveTransitions, transitionBlocks } from '../../animation/polish/transitions.ts';
import { polishOf } from '../../animation/polish/settings.ts';

/** What the derivation needs to know about a clip (from the manifest, §30.3). */
export interface ClipMarkers {
  duration: number;
  /** Seconds into the clip where the pelvis has settled, if the clip has a `seated` marker. */
  seated?: number | undefined;
  loop: boolean;
}

export type ClipLookup = (clipId: string) => ClipMarkers | undefined;

/** A derived trigger: the cushion `cushionId` fires at `t` because `characterId` sat down on it. */
export interface DerivedEvent {
  /** `<cushion>~<character>~<attachment interval>`: stable while that sitting session exists. */
  id: string;
  cushionId: Id;
  characterId: Id;
  t: number;
  seed: number;
}

const EPS = 1e-6;

type Cushion = PropEntity & { prank: PrankSettings & { seat: NonNullable<PrankSettings['seat']> } };

/** Cushions that sit in an under slot. */
export function seatedCushions(doc: SceneDoc): Cushion[] {
  const out: Cushion[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind === 'prop' && e.prank?.kind === 'cushion' && e.prank.seat && doc.entities[e.prank.seat.targetId]) out.push(e as Cushion);
  }
  return out;
}

interface AttachInterval {
  from: number;
  to: number;
  targetId: Id | null;
  anchor: string | null;
  clipId: string;
}

/** The character's attachment over time: step keys (the first key's value before it), else the static attachment. */
export function attachIntervals(doc: SceneDoc, character: CharacterEntity): AttachInterval[] {
  const keys = doc.timeline.tracks[character.id]?.attachKeys ?? [];
  const toInterval = (from: number, to: number, attachment: CharacterEntity['attachment'], clipId: string): AttachInterval => ({
    from, to,
    targetId: attachment?.target.type === 'object' ? attachment.target.id : null,
    anchor: attachment && attachment.anchor !== 'auto' ? attachment.anchor : null,
    clipId: clipId.startsWith('clip.') ? clipId : character.pose.clipId,
  });
  if (keys.length === 0) return [toInterval(0, Infinity, character.attachment, character.pose.clipId)];
  return keys.map((k, i) => toInterval(i === 0 ? 0 : k.t, keys[i + 1]?.t ?? Infinity, k.value.attachment, k.value.clipId));
}

/** Clip-local seconds of a block at scene time t (looping blocks wrap, one-shots hold their last frame). */
function blockLocal(block: ClipBlock, info: ClipMarkers, t: number): number {
  const local = block.offset + (t - block.start) * block.speed;
  if (block.loop && info.duration > 0) return ((local % info.duration) + info.duration) % info.duration;
  return Math.min(local, info.duration);
}

/** The base block playing at t (the latest-starting one when blocks overlap). */
function baseBlockAt(blocks: readonly ClipBlock[], t: number): ClipBlock | null {
  let best: ClipBlock | null = null;
  for (const b of blocks) {
    if (t + EPS < b.start || t >= b.start + b.length - EPS) continue;
    if (!best || b.start >= best.start) best = b;
  }
  return best;
}

/** True when the base pose at t has passed its `seated` marker. */
function seatedAt(character: CharacterEntity, blocks: readonly ClipBlock[], defaultClip: string, clips: ClipLookup, t: number): boolean {
  const block = baseBlockAt(blocks, t);
  if (block) {
    const info = clips(block.clipId);
    return info?.seated !== undefined && blockLocal(block, info, t) >= info.seated - EPS;
  }
  const info = clips(defaultClip);
  if (info?.seated === undefined) return false;
  let local = character.pose.offset + t * character.pose.speed;
  local = info.loop && info.duration > 0 ? local % info.duration : Math.min(local, info.duration);
  return local >= info.seated - EPS;
}

/** Times inside [from, to) where the base pose may become seated: the start, block starts and marker times. */
function candidateTimes(character: CharacterEntity, blocks: readonly ClipBlock[], defaultClip: string, clips: ClipLookup, from: number, to: number): number[] {
  const out = [from];
  for (const b of blocks) {
    out.push(b.start);
    const info = clips(b.clipId);
    if (info?.seated === undefined || b.speed <= 0) continue;
    const m = info.seated;
    const first = m >= b.offset - EPS ? m - b.offset : b.loop ? info.duration - b.offset + m : NaN;
    if (Number.isFinite(first)) out.push(b.start + first / b.speed);
  }
  const info = clips(defaultClip);
  if (info?.seated !== undefined && character.pose.speed > 0) out.push((info.seated - character.pose.offset) / character.pose.speed);
  return out.filter((t) => t >= from - EPS && t < to - EPS).map((t) => Math.max(from, t)).sort((a, b) => a - b);
}

/** The first moment in [from, to) the character is seated, or null. */
export function firstSeated(character: CharacterEntity, doc: SceneDoc, clips: ClipLookup, interval: AttachInterval): number | null {
  const tracks = doc.timeline.tracks[character.id];
  const stored = tracks?.layers?.base ?? [];
  // QR3: a derived sit-down transition after the attach key seats the character at its own `seated` marker.
  const derived = polishOf(character).transitions && (tracks?.attachKeys?.length ?? 0) > 1
    ? transitionBlocks(deriveTransitions({ keys: tracks?.attachKeys, base: stored, duration: (id) => clips(id)?.duration ?? null, defaultClip: character.pose.clipId }))
    : [];
  const blocks = derived.length > 0 ? [...stored, ...derived] : stored;
  for (const t of candidateTimes(character, blocks, interval.clipId, clips, interval.from, interval.to)) {
    if (seatedAt(character, blocks, interval.clipId, clips, t)) return Math.round(t * 1e6) / 1e6;
  }
  return null;
}

const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Every cushion's triggers (manual events and derived ones) and pressed intervals, plus the derived events. */
export function cushionTimelines(doc: SceneDoc, clips: ClipLookup): { derived: DerivedEvent[]; timelines: Map<Id, CushionTimeline> } {
  const derived: DerivedEvent[] = [];
  const timelines = new Map<Id, CushionTimeline>();
  const cushions = seatedCushions(doc);
  const characters = doc.order.map((id) => doc.entities[id]).filter((e): e is CharacterEntity => e?.kind === 'character');
  const end = doc.timeline.duration;
  for (const cushion of cushions) {
    const manual = (doc.timeline.tracks[cushion.id]?.events ?? []).filter((e) => e.kind === 'prop-trigger').map((e) => e.t);
    const timeline: CushionTimeline = { triggers: [...manual], pressed: [] };
    const { targetId, anchor } = cushion.prank.seat;
    for (const character of characters) {
      attachIntervals(doc, character).forEach((interval, index) => {
        if (interval.targetId !== targetId || interval.anchor !== anchor || interval.from >= end) return;
        const seated = firstSeated(character, doc, clips, interval);
        if (seated === null) return;
        timeline.pressed.push([seated, interval.to]);
        if (seated < EPS || !cushion.prank.autoTrigger) return;
        // A manual trigger during this sitting session takes over its timing (no double fart).
        if (manual.some((t) => t >= interval.from - EPS && t < interval.to)) return;
        const id = `${cushion.id}~${character.id}~${index}`;
        derived.push({ id, cushionId: cushion.id, characterId: character.id, t: seated, seed: (cushion.prank.seed + hashString(id)) % 2147483647 });
        timeline.triggers.push(seated);
      });
    }
    timeline.triggers.sort((a, b) => a - b);
    timeline.pressed.sort((a, b) => a[0] - b[0]);
    timelines.set(cushion.id, timeline);
  }
  derived.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
  return { derived, timelines };
}

/** The derived cushion events of a document (SPEC §23.2 `deriveEvents(doc)`). */
export function deriveEvents(doc: SceneDoc, clips: ClipLookup): DerivedEvent[] {
  return cushionTimelines(doc, clips).derived;
}

/** A prank trigger as a scene event (the prop's effect settings at time t). */
export function prankEvent(id: string, t: number, prank: PrankSettings, seed = prank.seed): SceneEvent {
  const event: SceneEvent = {
    id, t, kind: 'prop-trigger', presetId: prank.presetId, palette: prank.palette, sizeScale: prank.sizeScale, seed,
  };
  if (prank.kind === 'spraycan' || prank.kind === 'freshener') event.duration = prank.sprayDuration;
  if (prank.soundGroup) event.sound = { kind: 'group', id: prank.soundGroup };
  return event;
}

/** The sound reference a prank trigger plays (SND1: a pick from its group by seed, else its sound), or null. */
export function prankSoundRef(prank: PrankSettings, seed: number, lib: SoundLookup = {}, avoid?: string): string | null {
  const group = prank.soundGroup ? lookupGroup(prank.soundGroup, lib) : undefined;
  return (group && pickFromGroup(group, seed, avoid)) ?? prank.sound;
}

/**
 * The sound of a prank trigger as an audio clip at its time (derived events get a transient clip, never stored).
 * SND1: `lib` resolves groups and my sounds (the project's copies); `avoid` = the previous pick on the same prop.
 */
export function prankSound(id: string, t: number, prank: PrankSettings, seed: number, lib: SoundLookup = {}, avoid?: string): AudioClip | null {
  const ref = prankSoundRef(prank, seed, lib, avoid);
  if (!ref) return null;
  const source = refSource(ref, seed, lib);
  if (!source) return null;
  if (source.type === 'synth' && (prank.kind === 'spraycan' || prank.kind === 'freshener')) {
    source.params = { ...source.params, length: Math.min(4, prank.sprayDuration) };
  }
  return { id, source, start: t, trimIn: 0, trimOut: 0, volume: 1, fadeIn: 0, fadeOut: 0, timeBase: 'scene', soundId: ref };
}

/** The sound lookup of a document (its copies of my sounds, groups and imported files). */
export const docSoundLookup = (doc: Pick<SceneDoc, 'sounds' | 'soundGroups' | 'imports'>): SoundLookup =>
  ({ sounds: doc.sounds, groups: doc.soundGroups, imports: doc.imports });

/**
 * Transient audio clips of the derived events (the live mix and the export add them to the Audio row's clips). SND1:
 * a cushion with a group never plays the same sound twice in a row.
 */
export function derivedAudioClips(doc: SceneDoc, derived: readonly DerivedEvent[]): AudioClip[] {
  const out: AudioClip[] = [];
  const lib = docSoundLookup(doc);
  const last = new Map<string, string>();
  for (const d of derived) {
    const cushion = doc.entities[d.cushionId];
    if (cushion?.kind !== 'prop' || !cushion.prank) continue;
    const clip = prankSound(`derived:${d.id}`, d.t, cushion.prank, d.seed, lib, last.get(d.cushionId));
    if (clip) {
      out.push(clip);
      if (clip.soundId) last.set(d.cushionId, clip.soundId);
    }
  }
  return out;
}

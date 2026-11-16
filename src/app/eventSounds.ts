// Event sounds (SPEC §24.2, SND1): which sound a fart marker gets. A marker's Sound is one sound or a group; a group
// picks by the marker's seed (weighted, deterministic) and never repeats the previous marker's sound on the same
// character. New markers use the character's "Fart sounds" override, else the Fart controls' default. The linked clip
// stores the resolved sound, so replay and the exported video play the same thing.
import type { AudioClip, AudioSource, SceneEvent } from '../animation/timeline/model.ts';
import { createSynthClip } from '../audio/clips.ts';
import { refSource, resolveChoice, type SoundChoice, type SoundLookup } from '../audio/groups.ts';
import { soundForParticlePreset, synthSource } from '../audio/presets.ts';
import type { EventRef } from '../document/commands/timeline/events.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { useSoundSettings } from './audioSettings.ts';

export interface ResolvedSound {
  source: AudioSource;
  soundId: string;
}

const doc = (): SceneDoc => docs.store.getState().doc;

/** The choice a new fart on a character uses: its override, else the Fart controls' default (undefined = preset sound). */
export function fartChoiceFor(characterId: Id | undefined, d: SceneDoc = doc()): SoundChoice | undefined {
  const e = characterId ? d.entities[characterId] : undefined;
  if (e?.kind === 'character' && e.fartSound) return e.fartSound;
  return useSoundSettings.getState().fartSound ?? undefined;
}

/** The resolved sound of an event for a choice (a group picks by the event's seed, skipping `avoid`). */
export function resolveEventSound(event: Pick<SceneEvent, 'presetId' | 'seed'>, choice: SoundChoice | undefined, lib: SoundLookup, avoid?: string): ResolvedSound {
  const fallback = soundForParticlePreset(event.presetId);
  const ref = resolveChoice(choice, { seed: event.seed, fallback, avoid, lib });
  return { source: refSource(ref, event.seed, lib) ?? synthSource(fallback, event.seed), soundId: ref };
}

/** The sound of the latest event on an entity before `t` (its linked clip's resolved sound), skipping `exclude`. */
export function previousSoundOn(d: SceneDoc, entityId: Id, t: number, exclude?: Id): string | undefined {
  const events = (d.timeline.tracks[entityId]?.events ?? []).filter((e) => e.id !== exclude && e.t <= t && e.linkedAudioId);
  const last = events[events.length - 1];
  return last ? d.timeline.audio.find((c) => c.id === last.linkedAudioId)?.soundId : undefined;
}

/** A linked clip of a resolved sound for a new event at `t`. */
export function eventClip(id: Id, eventId: Id, t: number, resolved: ResolvedSound): AudioClip {
  const clip = createSynthClip(id, 'fart.short', t, 0, eventId);
  return { ...clip, source: resolved.source, soundId: resolved.soundId };
}

/**
 * New linked sounds for events whose seed (or choice) changed: every event with a choice is resolved again, in time
 * order per entity so "no repeat in a row" follows the new picks.
 */
export function resoundEvents(d: SceneDoc, refs: readonly EventRef[], lib: SoundLookup, patch: { seed?: number; choice?: SoundChoice | null }):
  Array<{ ref: EventRef; eventId: Id; resolved: ResolvedSound }> {
  const out: Array<{ ref: EventRef; eventId: Id; resolved: ResolvedSound }> = [];
  for (const ref of refs) {
    const event = d.timeline.tracks[ref.id]?.events?.find((e) => e.id === ref.eventId);
    if (!event?.linkedAudioId) continue;
    const choice = patch.choice === undefined ? event.sound : patch.choice ?? undefined;
    if (!choice && patch.choice === undefined) continue;
    const seed = patch.seed ?? event.seed;
    const resolved = resolveEventSound({ presetId: event.presetId, seed }, choice, lib, previousSoundOn(d, ref.id, event.t, event.id));
    out.push({ ref, eventId: event.id, resolved });
  }
  return out;
}

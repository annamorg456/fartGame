// Voice rows in the mix (SPEC §31.2, V1): every character's voice lines join the Audio row in the live mix and the
// render (`mixClips`). Pure.
import type { AudioClip, TimelineDoc } from '../animation/timeline/model.ts';
import type { SceneDoc } from '../document/types.ts';

/** Every voice line of the document's characters (the live mix and the render play them with the Audio row). */
export function voiceClips(d: Pick<SceneDoc, 'entities'> & { timeline: Pick<TimelineDoc, 'tracks'> }): AudioClip[] {
  const out: AudioClip[] = [];
  for (const [id, tracks] of Object.entries(d.timeline.tracks)) {
    if (!tracks.voice?.length || d.entities[id]?.kind !== 'character') continue;
    out.push(...tracks.voice);
  }
  return out;
}

/** Identity of the voice lines' sound (a change reschedules the live mix). */
export function voiceKey(d: Parameters<typeof voiceClips>[0]): string {
  return voiceClips(d).map((c) => `${c.id}@${c.start}:${c.trimIn}:${c.trimOut}:${c.volume}:${c.fadeIn}:${c.fadeOut}`).join('|');
}

// Mouths for recorded voice sounds (follow-up #38): a character's automatic voices (voiceState) and the library voice
// sounds placed on its Voice row move the mouth like a voice line (SPEC §31), from the recording's own loudness, as
// far as the kind opens it (a laugh wide, a giggle a little; sniffs, hums and sleep breathing keep it shut). Lines
// appear once their recording has loaded (it loads for the mix anyway).
import { useEffect, useMemo, useState } from 'react';
import type { AudioClip } from '../animation/timeline/model.ts';
import { type TalkLine, talkLine } from '../animation/talk.ts';
import type { PcmSource } from '../audio/bases/recorded.ts';
import { rmsEnvelope } from '../audio/envelope.ts';
import { cleanTalk } from '../audio/voice.ts';
import { synthDuration } from '../audio/presets.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { docs } from '../document/store.ts';
import { useDoc } from './editorStore.ts';
import { fartRecordings } from './audioActions.ts';
import { kindOfCategory, mouthOpenFor, voiceState } from './voiceState.ts';

/** The recording a library voice clip plays and how far it opens the mouth (null: not a mouth-moving voice). */
function voiceRecording(clip: AudioClip): { id: string; open: number } | null {
  const s = clip.source;
  if (s.type !== 'synth' || s.base?.kind !== 'recording' || !s.base.recordingId || !s.base.category) return null;
  const kind = kindOfCategory(s.base.category);
  const open = kind ? mouthOpenFor(kind) : 0;
  return open > 0 ? { id: s.base.recordingId, open } : null;
}

const envelopes = new Map<string, Float32Array>();

/** Talk lines of library voice clips whose recordings are loaded. Pure apart from the envelope cache. */
export function libraryTalkLines(clips: readonly AudioClip[], pcmOf: (id: string) => PcmSource | undefined): TalkLine[] {
  const out: TalkLine[] = [];
  for (const clip of clips) {
    const rec = voiceRecording(clip);
    const pcm = rec ? pcmOf(rec.id) : undefined;
    if (!rec || !pcm) continue;
    let env = envelopes.get(rec.id);
    if (!env) {
      env = rmsEnvelope([pcm.samples], pcm.sampleRate);
      envelopes.set(rec.id, env);
    }
    const length = clip.source.type === 'synth' ? synthDuration(clip.source) - clip.trimIn - clip.trimOut : 0;
    if (length <= 0) continue;
    out.push(talkLine({ ...clip, talk: cleanTalk({ maxOpen: rec.open, nods: 0.25, gateDb: -50 }) }, env, length));
  }
  return out;
}

/** A character's recorded voice clips: its automatic voices and the library sounds on its Voice row. */
function voiceClipsOf(doc: SceneDoc, id: Id): AudioClip[] {
  const own = voiceState(doc).voices.filter((v) => v.cue.characterId === id).map((v) => v.clip);
  const placed = (doc.timeline.tracks[id]?.voice ?? []).filter((c) => c.source.type === 'synth');
  return [...own, ...placed];
}

/** PERF8: what the mouth depends on, as a string (the view re-renders only when it changes). */
const clipsKey = (clips: readonly AudioClip[]): string =>
  clips.map((c) => `${c.id}@${c.start}:${c.trimIn}:${c.trimOut}:${c.fadeIn}:${c.fadeOut}:${c.source.type === 'synth' && c.source.base?.kind === 'recording' ? c.source.base.recordingId : ''}`).join('|');

/** A character's recorded voice sounds as talk lines (its automatic voices and the library sounds on its Voice row). */
export function useLibraryTalkLines(id: Id): TalkLine[] {
  const key = useDoc((s) => clipsKey(voiceClipsOf(s.doc, id)));
  const [loaded, setLoaded] = useState(0);
  const clips = useMemo(() => voiceClipsOf(docs.store.getState().doc, id), [key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = useMemo(() => clips.map(voiceRecording).filter((r): r is { id: string; open: number } => !!r).map((r) => r.id), [clips]);
  useEffect(() => {
    if (!ids.length || fartRecordings.ready(ids)) return;
    let live = true;
    void fartRecordings.ensure(ids).then(() => live && setLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [ids]);
  return useMemo(() => libraryTalkLines(clips, (r) => fartRecordings.recording(r)), [clips, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Small timeline writes for free roam (the kit's builder methods, without a builder): clip blocks on a layer, an
// expression on the face row, a library voice (sniff, mmm, cough) on the voice row. Into a draft inside an edit.
import type { Draft } from 'immer';
import type { AudioClip, ClipBlock, TimelineLayer } from '../../animation/timeline/model.ts';
import { faceClipId } from '../../animation/reactions/pool.ts';
import { libraryPresetId, type VoiceKind, voiceCategory } from '../../audio/library/catalog.ts';
import { synthSource } from '../../audio/presets.ts';
import { addVoiceLines } from '../../document/commands/timeline/voice.ts';
import { createId } from '../../document/factory.ts';
import type { ExpressionId, SceneDoc } from '../../document/types.ts';

const r4 = (v: number): number => Math.round(v * 10000) / 10000;

export function addBlock(d: Draft<SceneDoc>, id: string, layer: TimelineLayer, clipId: string, start: number, length: number,
  o: { weight?: number; loop?: boolean; blendIn?: number; blendOut?: number; speed?: number } = {}): void {
  const block: ClipBlock = {
    id: createId(), clipId, start: r4(Math.max(0, start)), length: r4(length), speed: o.speed ?? 1, offset: 0, weight: o.weight ?? 1,
    blendIn: o.blendIn ?? 0.25, blendOut: o.blendOut ?? 0.3, loop: o.loop ?? false,
  };
  const tracks = (d.timeline.tracks[id] ??= {});
  tracks.layers ??= {};
  (tracks.layers[layer] ??= []).push(block);
}

export function addExpression(d: Draft<SceneDoc>, id: string, expr: ExpressionId, start: number, length: number, amount = 0.8): void {
  addBlock(d, id, 'face', faceClipId(expr), start, length, { weight: amount, loop: true, blendIn: 0.2, blendOut: 0.4 });
}

export function addVoice(d: Draft<SceneDoc>, id: string, kind: VoiceKind, t: number, volume = 0.8): void {
  const c = d.entities[id];
  if (c?.kind !== 'character') return;
  const category = voiceCategory(kind, c.source.sex);
  if (!category) return;
  const presetId = libraryPresetId(category);
  const clip: AudioClip = {
    id: createId(), source: synthSource(presetId, Math.floor(Math.random() * 1e6)), start: r4(Math.max(0, t)), trimIn: 0, trimOut: 0,
    volume, fadeIn: 0, fadeOut: 0.04, timeBase: 'scene', soundId: presetId,
  };
  addVoiceLines.apply(d, { entityId: id, clips: [clip] });
}

/**
 * Drops what free roam wrote that ended before `t` (Infinity: everything): clip blocks, fart events (a cloud lingers
 * about 8 s), voice lines and sounds. Free roam's timeline loops, so nothing may be left to play again.
 */
export function pruneBefore(d: Draft<SceneDoc>, t: number): void {
  for (const track of Object.values(d.timeline.tracks)) {
    for (const list of Object.values(track.layers ?? {})) {
      if (!list) continue;
      for (let i = list.length - 1; i >= 0; i--) if (list[i]!.start + list[i]!.length < t) list.splice(i, 1);
    }
    if (track.events?.length) track.events = track.events.filter((e) => e.t + 10 >= t);
    if (track.voice?.length) track.voice = track.voice.filter((v) => v.start + 6 >= t);
  }
  if (d.timeline.audio.length) d.timeline.audio = d.timeline.audio.filter((c) => c.start + 8 >= t);
}

// QR4 (SPEC §43.4): what the life layers read from the document for one character. From its layer blocks (stored and
// derived: falls, transitions, talk gestures, mask reactions; before the fidgets) and its attach keys: the posture
// over time, the busy spans (keyed motion and reactions: the idle life ducks, fidgets keep away), the thinking and
// embarrassed spans (gaze aversion), and the fidget schedule (derived blocks). The speaker spans come from the other
// characters' voice lines. Used by the character view (fidget blocks, the runtime's plan) and the Fit layer (fades
// under base and upper fidgets). Follow-up #44: fidgets go only where the place allows them (place.ts: an armrest for
// the armrest lean, no face or head fidget with the head in a box), and "gesture while talking" keeps off lying and
// boxed bodies (noTalkGestureSpans). Follow-up #45 (§49.3): no fidgets while a keyed hand prop is in the hand. No React.
import { useAssets } from '../../app/assets.ts';
import { seedFromId } from '../../character/head/blink.ts';
import { lifePosture, type LifePlan, type SpeakerSpan } from '../../animation/life/rig.ts';
import {
  busySpans, crossArmsVariant, type FidgetDef, fidgetBlock, type LayerBlocks, type PostureSpan, type ScheduledFidget, scheduleFidgets, type Span,
} from '../../animation/life/pool.ts';
import { lifeOf, type LifeSettings } from '../../animation/life/settings.ts';
import type { AudioClip, ClipBlock } from '../../animation/timeline/model.ts';
import { HAND_PROP_PARAM, handPropIndex } from '../../animation/timeline/rows/propRows.ts';
import { withTalkGestures } from '../../animation/talk.ts';
import { clipLength } from '../../audio/clips.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { enclosureAt, fidgetPlaceAt } from './place.ts';

export interface CharacterLife {
  settings: LifeSettings;
  plan: LifePlan;
  fidgets: ScheduledFidget[];
}

const STEP = 0.25;

type Info = { kind: string; posture: string } | null;

function infoOf(clipId: string): Info {
  const clip = useAssets.getState().registry?.get(clipId)?.clip;
  return clip ? { kind: clip.kind, posture: clip.posture } : null;
}

function hasClip(clipId: string): boolean {
  return !!useAssets.getState().registry?.get(clipId)?.clip;
}

/** The base clip at t: the strongest base block covering t, else the attach key's clip, else the Pose tab's. */
function baseClipAt(entity: CharacterEntity, raw: SceneDoc, base: readonly ClipBlock[], t: number): { clipId: string; block: boolean } {
  let best: ClipBlock | null = null;
  for (const b of base) if (t >= b.start && t < b.start + b.length && b.weight > (best?.weight ?? 0)) best = b;
  if (best) return { clipId: best.clipId, block: true };
  const keys = raw.timeline.tracks[entity.id]?.attachKeys;
  let clipId = entity.pose.clipId;
  if (keys?.length) {
    clipId = keys[0]!.value.clipId;
    for (const k of keys) if (k.t <= t) clipId = k.value.clipId;
  }
  return { clipId, block: false };
}

/** The box crouch: posture 'kneel', but the body is folded inside a hollow prop. */
const CROUCH_INSIDE = 'clip.crouch_inside';

/**
 * Follow-up #44: where "gesture while talking" does not play (talk.ts `blocked` spans): over a lying base or the box
 * crouch (its clip is a standing arm-waving loop), or with the head or the body inside a hollow prop. On a 0.25 s grid
 * over the character's lines with gestures on (`layers`: its blocks before the talk gestures; `lengthOf`: a line's
 * trimmed length, as withTalkGestures is given it).
 */
export function noTalkGestureSpans(raw: SceneDoc, entity: CharacterEntity, layers: LayerBlocks | null | undefined,
  lengthOf: (clip: AudioClip) => number = (clip) => clipLength(clip, raw.imports)): Array<[number, number]> {
  const voice = raw.timeline.tracks[entity.id]?.voice ?? [];
  const base = layers?.base ?? [];
  const out: Array<[number, number]> = [];
  for (const clip of voice) {
    if (!clip.talk?.gesture) continue;
    const end = clip.start + lengthOf(clip);
    for (let t = Math.floor(clip.start / STEP) * STEP; t < end; t += STEP) {
      const at = t + STEP / 2;
      const clipId = baseClipAt(entity, raw, base, at).clipId;
      const lying = infoOf(clipId)?.posture.startsWith('lie') ?? false;
      if (!lying && clipId !== CROUCH_INSIDE && enclosureAt(raw, entity.id, at) === null) continue;
      const last = out[out.length - 1];
      if (last && last[1] >= t - 1e-9) last[1] = Math.max(last[1], t + STEP);
      else out.push([t, t + STEP]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** withTalkGestures with the follow-up #44 gate: no gestures over the noTalkGestureSpans of the character `id`. */
export function withGatedTalkGestures(raw: SceneDoc, id: Id, layers: LayerBlocks | null | undefined, voice: readonly AudioClip[] | undefined,
  lengthOf: (clip: AudioClip) => number): LayerBlocks | null | undefined {
  const entity = raw.entities[id];
  const blocked = entity?.kind === 'character' && voice?.some((c) => c.talk?.gesture) ? noTalkGestureSpans(raw, entity, layers, lengthOf) : [];
  return withTalkGestures(layers, voice, lengthOf, blocked);
}

/** Posture spans on a 0.25 s grid (a block of a walk or one-shot gives no posture). */
export function postureSpans(entity: CharacterEntity, raw: SceneDoc, layers: LayerBlocks | null | undefined, horizon: number): PostureSpan[] {
  const base = layers?.base ?? [];
  const out: PostureSpan[] = [];
  for (let t = 0; t < horizon; t += STEP) {
    const at = baseClipAt(entity, raw, base, t + STEP / 2);
    const info = infoOf(at.clipId);
    const idleLike = info && (info.kind === 'loop' || info.kind === 'pose') && !at.clipId.includes('walk');
    const posture = idleLike ? lifePosture(info.posture) : null;
    const last = out[out.length - 1];
    if (last && last.posture === posture && last.clipId === at.clipId) last.end = t + STEP;
    else out.push({ start: t, end: t + STEP, posture, clipId: at.clipId });
  }
  return out;
}

function moodSpans(layers: LayerBlocks | null | undefined, word: string): Span[] {
  const out: Span[] = [];
  for (const list of Object.values(layers ?? {})) {
    for (const b of list ?? []) if (b.clipId.includes(word)) out.push({ start: b.start, end: b.start + b.length });
  }
  return out;
}

/** Another character's voice lines (start, end) as attention spans. */
export function speakerSpans(raw: SceneDoc, id: Id): SpeakerSpan[] {
  const out: SpeakerSpan[] = [];
  for (const [other, tracks] of Object.entries(raw.timeline.tracks)) {
    if (other === id || raw.entities[other]?.kind !== 'character') continue;
    for (const clip of tracks?.voice ?? []) {
      if (clip.volume <= 0) continue;
      out.push({ id: other, start: clip.start, end: clip.start + clipLength(clip, raw.imports) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Follow-up #44: the spans (0.25 s grid) with the character's head inside a head box. */
function headInsideSpans(raw: SceneDoc, entity: CharacterEntity, horizon: number): Span[] {
  const keys = raw.timeline.tracks[entity.id]?.attachKeys;
  if (!keys?.length && !entity.attachment) return [];
  const out: Span[] = [];
  for (let t = 0; t < horizon; t += STEP) {
    if (!fidgetPlaceAt(raw, entity, t + STEP / 2).headInside) continue;
    const last = out[out.length - 1];
    if (last && last.end >= t - 1e-9) last.end = t + STEP;
    else out.push({ start: t, end: t + STEP });
  }
  return out;
}

/** The fidget layers the Pose tab already uses (an upper or head action, a held prop) are skipped. */
function blockedLayers(entity: CharacterEntity): Set<string> {
  const out = new Set<string>();
  const layers = entity.pose.layers;
  if (layers?.upper) out.add('upper');
  if (layers?.head) out.add('head');
  if (entity.pose.handProp !== 'auto' && entity.pose.handProp !== 'none') out.add('upper');
  return out;
}

/** §49.3: the spans a keyed hand prop (`character.handProp` step keys other than Auto / None) is in the hand. */
export function heldPropSpans(raw: SceneDoc, id: Id, horizon: number): Span[] {
  const keys = raw.timeline.tracks[id]?.params?.[HAND_PROP_PARAM];
  if (!keys?.length) return [];
  const free = new Set([handPropIndex('auto'), handPropIndex('none')]);
  const out: Span[] = [];
  keys.forEach((k, i) => {
    if (free.has(Math.round(k.value))) return;
    // Step keys: the first key's value holds from 0.
    out.push({ start: i === 0 ? 0 : k.t, end: keys[i + 1]?.t ?? horizon });
  });
  return out;
}

/** The life plan and fidgets of a character (`layers`: its blocks before the fidgets). */
export function characterLife(raw: SceneDoc, entity: CharacterEntity, layers: LayerBlocks | null | undefined, speakers: readonly SpeakerSpan[]): CharacterLife {
  const settings = lifeOf(entity);
  const busy = busySpans(layers, infoOf);
  const pose = [entity.pose.clipId, entity.pose.layers?.upper?.clipId ?? ''];
  const plan: LifePlan = {
    busy, speakers: settings.speakers ? speakers : [],
    thinking: moodSpans(layers, 'thinking'), embarrassed: moodSpans(layers, 'embarrassed'),
    poseMood: { thinking: pose.some((c) => c.includes('thinking')) ? 1 : 0, embarrassed: pose.some((c) => c.includes('embarrassed')) ? 1 : 0 },
  };
  const horizon = raw.timeline.duration + 1;
  const headInside = headInsideSpans(raw, entity, horizon);
  if (headInside.length) plan.headInside = headInside;
  if (!settings.fidgets || entity.source.type !== 'builtin') return { settings, plan, fidgets: [] };
  const blocked = blockedLayers(entity);
  const clipFor = (def: FidgetDef): string | null => {
    if (blocked.has(def.layer)) return null;
    const wanted = def.id === 'cross_arms' ? def.clips[crossArmsVariant(entity.body)] : def.clips[0];
    if (wanted && hasClip(wanted)) return wanted;
    return def.clips[0] && hasClip(def.clips[0]) ? def.clips[0] : null;
  };
  const fidgets = scheduleFidgets({
    seed: (seedFromId(entity.id) ^ 0x51ed27) >>> 0, liveliness: settings.liveliness, horizon,
    postures: postureSpans(entity, raw, layers, horizon), busy: [...busy, ...heldPropSpans(raw, entity.id, horizon)], clipFor, placeAt: (t) => fidgetPlaceAt(raw, entity, t),
    lengthOf: (clipId) => {
      const d = useAssets.getState().registry?.get(clipId)?.clip?.duration;
      return typeof d === 'number' && d > 0 ? d : null;
    },
  });
  return { settings, plan, fidgets };
}

/** QR4: the derived fidget blocks of each character, as the character view merged them (the Fit layer reads them). */
export const lifeBlocks = new Map<Id, LayerBlocks>();

const speakerCache = new WeakMap<object, Map<Id, SpeakerSpan[]>>();

/** `speakerSpans` cached per tracks object (a stable array for the view's selector). */
export function speakersOf(raw: SceneDoc, id: Id): SpeakerSpan[] {
  let byId = speakerCache.get(raw.timeline.tracks);
  if (!byId) {
    byId = new Map();
    speakerCache.set(raw.timeline.tracks, byId);
  }
  let list = byId.get(id);
  if (!list) {
    list = speakerSpans(raw, id);
    byId.set(id, list);
  }
  return list;
}

/** The fidget blocks per layer (the Fit layer fades under them). */
export function fidgetLayers(fidgets: readonly ScheduledFidget[]): LayerBlocks {
  const out: Partial<Record<ScheduledFidget['layer'], ClipBlock[]>> = {};
  for (const f of fidgets) (out[f.layer] ??= []).push(fidgetBlock(f));
  return out;
}

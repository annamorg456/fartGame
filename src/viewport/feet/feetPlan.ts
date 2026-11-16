// The foot plan of a free-standing character in the live scene (SPEC §43.2, QR2), cached per document and clip
// registry: the root path (transform keys, else the free transform of attachment keys, else the entity's), what the
// base layer does at each time (FootMode: blocks crossfaded as the pose runtime does, the default pose under them,
// each clip's contacts and walk speed for the variant this character plays), the speed-matched walk blocks
// (animation/feet/walk.ts) and the plan itself (animation/feet/plan.ts). Pure inputs only, so scrubbing and
// rendering agree. No React.
import { Euler, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import type { ClipInfo } from '../../assets/manifest.ts';
import { seedFromId } from '../../character/head/blink.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { variantFor } from '../../animation/clips/variation.ts';
import { type ClipContacts, type FootSide, stanceAt } from '../../animation/feet/contacts.ts';
import { type FootMode, type FootPlan, planFeet } from '../../animation/feet/plan.ts';
import { isWalkClip, matchWalk, type RootPathFn, type WalkMatch, walkSpeed } from '../../animation/feet/walk.ts';
import { limbsOf } from '../../animation/limbs.ts';
import { blockClipTime, blockSpans, spanEnvelope } from '../../animation/timeline/crossfade.ts';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import { sampleStep, sampleTransform } from '../../animation/timeline/sample.ts';
import { polishOf } from '../../animation/polish/settings.ts';
import { isYawOnly, turnFirstYaw } from '../../animation/polish/turn.ts';
import { withFallBlocks } from '../../stacking/collapse.ts';

const DEG = Math.PI / 180;
const euler = new Euler();
const quat = new Quaternion();
const fwd = new Vector3();
const OFF: FootMode = { weight: 0, walk: 0, planted: { l: false, r: false }, offset: { l: 0, r: 0 } };

interface ClipMeta {
  info: ClipInfo;
  contacts: ClipContacts | undefined;
  walk: boolean;
}

export interface CharacterFeet {
  path: RootPathFn;
  mode: (t: number) => FootMode;
  plan: FootPlan;
  walks: Map<string, WalkMatch>;
  halfWidth: number;
  scale: number;
  feet: boolean;
}

/**
 * What a plan depends on: the entity and its tracks (Immer keeps both identical while untouched, so editing someone
 * else re-plans nobody), the timeline length and rate, the registry and the body size.
 */
interface Inputs {
  entity: unknown;
  tracks: unknown;
  duration: number;
  fps: number;
  registry: unknown;
  scale: string;
}

const cache = new Map<Id, { inputs: Inputs; value: CharacterFeet | null }>();

const sameInputs = (a: Inputs, b: Inputs): boolean => a.entity === b.entity && a.tracks === b.tracks && a.duration === b.duration
  && a.fps === b.fps && a.registry === b.registry && a.scale === b.scale;

/** The clip a character plays for a clip id (its seeded variant) with the variant's own contacts and speed. */
function clipMeta(clipId: string, seed: number): ClipMeta | null {
  const registry = useAssets.getState().registry;
  const main = registry?.get(clipId)?.clip;
  if (!registry || !main) return null;
  const picked = variantFor(registry, clipId, seed);
  const own = picked !== clipId ? registry.get(picked)?.clip : undefined;
  const info: ClipInfo = own ? { ...main, kind: own.kind, duration: own.duration, markers: own.markers, contacts: own.contacts ?? main.contacts, speed: own.speed ?? main.speed } : main;
  return { info, contacts: info.contacts, walk: isWalkClip(clipId, info) };
}

/** The character's root path: transform keys, else the free transform of its attachment keys, else its transform. */
export function rootPathOf(raw: SceneDoc, entity: CharacterEntity): RootPathFn {
  const tracks = raw.timeline.tracks[entity.id];
  const keys = tracks?.transformKeys;
  const attach = tracks?.attachKeys;
  const fixed = entity.transform;
  // Sampled rotations come back as Euler XYZ from a quaternion (a yaw past ±90° reads as (180, 180 − yaw, 180)):
  // the heading is the forward vector's.
  const yawOf = (deg: readonly number[]): number => {
    quat.setFromEuler(euler.set((deg[0] ?? 0) * DEG, (deg[1] ?? 0) * DEG, (deg[2] ?? 0) * DEG, 'XYZ'));
    fwd.set(0, 0, 1).applyQuaternion(quat);
    return Math.atan2(fwd.x, fwd.z);
  };
  // QR3: the same turn before walking as the scene evaluation (animation/polish/turn.ts).
  const turnFirst = polishOf(entity).turnFirst;
  return (t) => {
    const k = keys?.length ? sampleTransform(keys, t) : undefined;
    if (k) {
      const yaw = yawOf(k.rotationDeg);
      const turned = turnFirst && isYawOnly(k.rotationDeg) ? turnFirstYaw(keys, t, yaw / DEG) : null;
      return { x: k.position[0], z: k.position[2], yaw: turned === null ? yaw : turned * DEG };
    }
    const a = attach?.length ? sampleStep(attach, t) : undefined;
    const tr = a && !a.attachment ? a.transform : fixed;
    return { x: tr.position[0], z: tr.position[2], yaw: yawOf(tr.rotationDeg) };
  };
}

function attachedAt(raw: SceneDoc, entity: CharacterEntity, t: number): boolean {
  const keys = raw.timeline.tracks[entity.id]?.attachKeys;
  if (keys?.length) return !!sampleStep(keys, t)?.attachment;
  return entity.attachment !== null;
}

function defaultClipAt(raw: SceneDoc, entity: CharacterEntity, t: number): string {
  const keys = raw.timeline.tracks[entity.id]?.attachKeys;
  const clip = keys?.length ? sampleStep(keys, t)?.clipId : undefined;
  return clip?.startsWith('clip.') ? clip : entity.pose.clipId;
}

function build(raw: SceneDoc, entity: CharacterEntity, sizeScale: number): CharacterFeet | null {
  const limbs = limbsOf(entity);
  const id = entity.id;
  const seed = seedFromId(id);
  const sex = entity.source.sex;
  const tracks = raw.timeline.tracks[id];
  const layers = withFallBlocks(tracks?.layers, tracks?.stackEvents);
  const base: readonly ClipBlock[] = layers?.base ?? [];
  const spans = blockSpans(base, raw.timeline.fps);
  const path = rootPathOf(raw, entity);
  const metas = new Map<string, ClipMeta | null>();
  const meta = (clipId: string): ClipMeta | null => {
    if (!metas.has(clipId)) metas.set(clipId, clipMeta(clipId, seed));
    return metas.get(clipId) ?? null;
  };
  const walks = new Map<string, WalkMatch>();
  if (limbs.speedMatch) {
    for (const block of base) {
      const m = meta(block.clipId);
      if (!m?.walk || !block.loop) continue;
      const match = matchWalk({
        path, start: block.start, end: block.start + block.length, speed: walkSpeed(m.info, sex, sizeScale),
        duration: m.info.duration, contacts: m.contacts,
      });
      if (match) walks.set(block.id, match);
    }
  }
  const mode = (t: number): FootMode => {
    if (attachedAt(raw, entity, t)) return OFF;
    let used = 0;
    let off = 0;
    let walk = 0;
    let best: { w: number; m: ClipMeta; c: number; loop: boolean; speed: number } | null = null;
    const add = (w: number, m: ClipMeta | null, c: number, loop: boolean): void => {
      if (!m || m.info.posture !== 'stand') {
        off += w;
        return;
      }
      if (m.walk) walk += w;
      if (!best || w > best.w) best = { w, m, c, loop, speed: m.walk ? walkSpeed(m.info, sex, sizeScale) : 0 };
    };
    for (const span of spans) {
      const env = spanEnvelope(span, t);
      if (env <= 0) continue;
      const w = env * Math.min(1, Math.max(0, span.block.weight));
      if (w <= 1e-4) continue;
      const m = meta(span.block.clipId);
      const d = m?.info.duration ?? 1;
      const matched = walks.get(span.block.id);
      const c = matched ? matched.clipTime(t) : blockClipTime(span.block, t, d);
      add(w, m, c, span.block.loop);
      used += w;
    }
    if (used < 1) {
      const m = meta(defaultClipAt(raw, entity, t));
      add(1 - used, m, t % Math.max(1e-3, m?.info.duration ?? 1), m?.info.kind !== 'oneshot');
    }
    if (off > 0.5 || !best) return OFF;
    const b = best as { w: number; m: ClipMeta; c: number; loop: boolean; speed: number };
    const stance = (side: FootSide) => stanceAt(b.m.contacts?.[side], b.c, b.m.info.duration, b.loop);
    const l = stance('l');
    const r = stance('r');
    const offset = (s: typeof l): number => (b.m.walk && s.planted && Number.isFinite(s.left) ? (b.speed * (s.left - s.since)) / 2 : 0);
    return {
      weight: Math.min(1, Math.max(0, 1 - off)), walk: Math.min(1, walk),
      planted: { l: l.planted, r: r.planted }, offset: { l: offset(l), r: offset(r) },
    };
  };
  const scale = sizeScale;
  const halfWidth = 0.1 * scale;
  const plan = planFeet({ start: 0, end: Math.max(raw.timeline.duration, 0.1), path, mode, halfWidth, scale });
  return { path, mode, plan, walks, halfWidth, scale, feet: limbs.feet };
}

/** The foot plan of a character (null for attached characters with no free span, or a missing clip registry). */
export function feetOf(raw: SceneDoc, id: Id, sizeScale: number): CharacterFeet | null {
  const registry = useAssets.getState().registry;
  const entity = raw.entities[id];
  if (entity?.kind !== 'character' || !registry) return null;
  const inputs: Inputs = {
    entity, tracks: raw.timeline.tracks[id], duration: raw.timeline.duration, fps: raw.timeline.fps, registry, scale: sizeScale.toFixed(3),
  };
  const hit = cache.get(id);
  if (hit && sameInputs(hit.inputs, inputs)) return hit.value;
  const value = build(raw, entity, sizeScale);
  cache.set(id, { inputs, value });
  return value;
}

/** QR2: the speed-matched clip time of a walk block (for the pose runtime), or null for the clock. */
export function walkTimeOf(feet: CharacterFeet | null, blockId: string, t: number): number | null {
  return feet?.walks.get(blockId)?.clipTime(t) ?? null;
}

const timeFns = new WeakMap<CharacterFeet, (blockId: string, t: number) => number | null>();

/** The pose runtime's walk-time function of a character (stable per plan; null without matched walks). */
export function walkTimesFor(raw: SceneDoc, id: Id, sizeScale: number): ((blockId: string, t: number) => number | null) | null {
  const entity = raw.entities[id];
  if (entity?.kind !== 'character' || !limbsOf(entity).speedMatch) return null;
  const feet = feetOf(raw, id, sizeScale);
  if (!feet || feet.walks.size === 0) return null;
  let fn = timeFns.get(feet);
  if (!fn) {
    fn = (blockId, t) => walkTimeOf(feet, blockId, t);
    timeFns.set(feet, fn);
  }
  return fn;
}

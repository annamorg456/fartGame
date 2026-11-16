// Layered playback on the stock AnimationMixer (SPEC §30.2, L1). The base clip runs as seven masked actions (masks.ts
// BASE_PARTS: lower, trunk, the two clavicles, the two arms, neck). three.js blends a property by normalized weights and
// fills the rest up to 1 with the bind pose, so while a layer overrides a part at weight w, that base part gets 1 − w:
// clean overrides without forking the mixer. Follow-up #44: an upper clip overrides only the arms it moves (each with
// its clavicle), and plays its trunk and the idle arms' clavicles (the head layer: its neck) as a delta against its
// authoring reference (layers/reference.ts) on top of the base, which keeps that part at full weight; the trunk delta
// is scaled by the base's gain (0 lying). Clips without a reference override those parts as before. The additive
// layer uses AdditiveAnimationBlendMode on top. Every action has timeScale 0: times are set from the scene clock each
// frame. Clip swaps (base or layer) crossfade with ramps advanced by the frame delta; a ramped-out action is stopped and
// uncached. ANIME1 (SPEC §46.1): on the 'scene' clock (renders, Final idle, measure steps) `settle()` finishes every
// swap at once, so a pose depends on t alone.
import type { AnimationAction, AnimationClip, AnimationMixer, Quaternion } from 'three';
import { clipTime, type ClipTiming } from '../mixer/time.ts';
import { additiveClip, referenceClip } from './additive.ts';
import { type BasePart, BASE_PARTS, partsClip } from './masks.ts';
import { headDeltaOf, writeAll } from './mixerUtil.ts';
import { type ArmSide, clipParts, type LayerRefs, NO_REFS } from './reference.ts';
import { ACTION_LAYERS, type ActionLayer } from './types.ts';
import type { LayerSample } from '../timeline/crossfade.ts';

export const LAYER_FADE = 0.25;

interface BaseSet {
  actions: Record<BasePart, AnimationAction>;
  ramp: number;
  /** Share of an upper clip's trunk delta this base takes (reference.ts trunkGain). */
  gain: number;
}

/** Playback values of a layer action. */
export interface LayerPlayback {
  weight: number;
  speed: number;
  offset: number;
  loop: boolean;
}

/**
 * The actions of one layer clip: the arms it overrides (with their clavicles), its trunk/neck (override or reference
 * delta; on the upper layer with the idle arms' clavicles, `coreSides`), or the additive copy.
 */
export interface ClipActions {
  arms: AnimationAction | null;
  sides: Readonly<Record<ArmSide, boolean>>;
  core: AnimationAction | null;
  coreSides: Readonly<Record<ArmSide, boolean>>;
  coreDelta: boolean;
  additive: AnimationAction | null;
}

interface Slot {
  clipId: string;
  actions: ClipActions;
  duration: number;
  playback: LayerPlayback;
  ramp: number;
}

/** Override covers of the base parts this frame (0–1). */
export interface PartCovers {
  trunk: number;
  clavL: number;
  clavR: number;
  armL: number;
  armR: number;
  neck: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const COVERED: ReadonlyArray<keyof PartCovers> = ['trunk', 'clavL', 'clavR', 'armL', 'armR', 'neck'];

/**
 * B14: timeline blocks at this frame (pure samples from timeline/crossfade.ts) and their clips. Blocks override the
 * Pose tab per layer by their total weight: the default pose (and each layer's Pose tab action) keeps the remainder.
 * Follow-up #44: `refs` (upper/head clips) and `gain` (base clips) as for the Pose-tab clips; absent = none / 1.
 */
export interface TimelineFrame {
  samples: readonly LayerSample[];
  clip: (clipId: string) => AnimationClip | undefined;
  refs?: (clipId: string) => LayerRefs;
  gain?: (clipId: string) => number;
}

interface TimelineEntry {
  clipId: string;
  layer: LayerSample['layer'];
  source: AnimationClip;
  refs: LayerRefs;
  base: Record<BasePart, AnimationAction> | null;
  clip: ClipActions | null;
}

const actionsOf = (c: ClipActions): AnimationAction[] => [c.arms, c.core, c.additive].filter((a): a is AnimationAction => a !== null);

export class LayeredMixer {
  private bases: BaseSet[] = [];
  private readonly slots: Record<ActionLayer, Slot[]> = { upper: [], head: [], additive: [] };
  private readonly current: Record<ActionLayer, Slot | null> = { upper: null, head: null, additive: null };
  /** Effective (ramped) weights of the upper and head layers after the last update, for correctives. */
  readonly effective: Record<ActionLayer, number> = { upper: 0, head: 0, additive: 0 };
  /** Follow-up #44: how much of each base part the layers override after the last update (the Fit's arm weights). */
  readonly cover: PartCovers = { trunk: 0, clavL: 0, clavR: 0, armL: 0, armR: 0, neck: 0 };
  /** Called when a ramped-out action was removed (the posed shape can change). */
  onSettled: (() => void) | null = null;
  /** B14: share of the default base after the last update (1 without timeline base blocks). */
  defaultBaseShare = 1;
  /** B14: timeline base clips and their weights after the last update (correctives, posture). */
  timelineBase: Array<[string, number]> = [];
  private readonly timelineActions = new Map<string, TimelineEntry>();

  constructor(private readonly mixer: AnimationMixer, private readonly fade = LAYER_FADE) {}

  /** Starts a new base clip; the previous one ramps out (frozen at its last time). The first base plays at once. */
  setBase(clip: AnimationClip, gain = 1): void {
    this.bases.push({ actions: this.startBase(clip), ramp: this.bases.length === 0 ? 1 : 0, gain });
  }

  /**
   * The clip of a layer action (a null id removes it); a different clip crossfades in, the same one keeps playing with
   * the new playback values (the clip may then be null). `refs`: its reference and the arms it moves (reference.ts).
   */
  setLayer(layer: ActionLayer, clipId: string | null, clip: AnimationClip | null, playback: LayerPlayback | null, refs: LayerRefs = NO_REFS): void {
    const list = this.slots[layer];
    const current = this.current[layer];
    if (!clipId || !playback) {
      this.current[layer] = null; // it ramps out
      return;
    }
    if (current?.clipId === clipId) {
      current.playback = { ...playback };
      return;
    }
    // A slot of the same clip that is still fading out comes back (it owns the mixer's actions for that clip).
    const revived = list.find((s) => s.clipId === clipId);
    if (revived) {
      list.splice(list.indexOf(revived), 1);
      list.push(revived);
      revived.playback = { ...playback };
      this.current[layer] = revived;
      return;
    }
    if (!clip) return;
    const slot: Slot = { clipId, actions: this.startClip(layer, clip, refs), duration: clip.duration, playback: { ...playback }, ramp: 0 };
    list.push(slot);
    this.current[layer] = slot;
  }

  /**
   * PERF5: no crossfade in progress (one base at full weight, every layer action at full weight or gone), so a
   * paused character poses the same every frame and the demand loop may stop.
   */
  get settled(): boolean {
    if (this.bases.length > 1 || (this.bases[0] !== undefined && this.bases[0].ramp < 1)) return false;
    for (const layer of ACTION_LAYERS) {
      for (const slot of this.slots[layer]) if (slot !== this.current[layer] || slot.ramp < 1) return false;
    }
    return true;
  }

  /**
   * ANIME1 (SPEC §46.1): finishes every crossfade now: the newest base and each layer's current action at full ramp,
   * everything ramping out removed. A swap is an edit, not a timed event: a render shows the document's state at t.
   */
  settle(): void {
    if (!this.settled) this.advance(Number.POSITIVE_INFINITY);
  }

  /** Clip id of a layer's current action ('' when none). */
  layerClipId(layer: ActionLayer): string {
    return this.current[layer]?.clipId ?? '';
  }

  /**
   * Poses for scene time `t`: the current base at `baseTime` (seconds into its clip), each layer action at its own
   * clip time. `dt` (wall clock) advances the crossfade ramps only; dt = 0 re-evaluates without fading.
   */
  update(t: number, dt: number, baseTime: number, timeline?: TimelineFrame): void {
    this.advance(dt);
    const current = this.bases[this.bases.length - 1];
    if (current) for (const part of BASE_PARTS) current.actions[part].time = baseTime;
    // Timeline totals per layer (each layer's blocks never add up past full weight).
    const raw = { base: 0, upper: 0, head: 0, face: 0, additive: 0, hair: 0 };
    for (const s of timeline?.samples ?? []) raw[s.layer] += s.weight;
    const tlScale = (layer: keyof typeof raw): number => (raw[layer] > 1 ? 1 / raw[layer] : 1);
    const tlTotal = (layer: keyof typeof raw): number => Math.min(1, raw[layer]);
    const share = 1 - tlTotal('base');
    this.defaultBaseShare = share;
    const total = this.bases.reduce((s, b) => s + b.ramp, 0) || 1;
    // The trunk gain of the base contributors by weight (the default clip(s) and the timeline base blocks).
    let gain = 0;
    let gainWeight = 0;
    for (const base of this.bases) {
      const w = (base.ramp / total) * share;
      gain += w * base.gain;
      gainWeight += w;
    }
    for (const s of timeline?.samples ?? []) {
      if (s.layer !== 'base') continue;
      const w = s.weight * tlScale('base');
      gain += w * (timeline?.gain?.(s.clipId) ?? 1);
      gainWeight += w;
    }
    gain = gainWeight > 1e-6 ? gain / gainWeight : 1;
    const cover = this.cover;
    cover.trunk = cover.clavL = cover.clavR = cover.armL = cover.armR = cover.neck = 0;
    for (const layer of ACTION_LAYERS) {
      let sum = 0;
      for (const slot of this.slots[layer]) {
        const timing: ClipTiming = { kind: slot.playback.loop ? 'loop' : 'oneshot', duration: slot.duration };
        const time = clipTime(timing, t, slot.playback.speed, slot.playback.offset);
        for (const action of actionsOf(slot.actions)) {
          action.time = time;
          action.weight = 0;
        }
        sum += clamp01(slot.playback.weight) * slot.ramp;
      }
      // Overlapping slots of one layer never add up past full weight; timeline blocks take their share first.
      const keep = 1 - tlTotal(layer);
      const scale = (sum > 1 ? 1 / sum : 1) * keep;
      for (const slot of this.slots[layer]) this.weigh(layer, slot.actions, clamp01(slot.playback.weight) * slot.ramp * scale, gain);
      this.effective[layer] = tlTotal(layer) + keep * Math.min(1, sum);
    }
    this.applyTimeline(timeline, tlScale, gain);
    for (const part of COVERED) cover[part] = clamp01(cover[part]);
    for (const base of this.bases) this.weighBase(base.actions, (base.ramp / total) * share);
    for (const entry of this.timelineActions.values()) if (entry.base) this.weighBase(entry.base, entry.base.lower.weight);
    this.mixer.update(dt);
    writeAll(this.mixer);
  }

  /**
   * Follow-up #44: the head layer's reference delta of a bone (`neck_01`, `head`) this frame, identity without one.
   * The look-at measures where the head would look without the head clips, so they play on top of the look.
   */
  headDelta(bone: string, out: Quaternion): Quaternion {
    out.identity();
    for (const slot of this.slots.head) if (slot.actions.coreDelta && slot.actions.core) headDeltaOf(slot.actions.core, bone, out);
    for (const entry of this.timelineActions.values()) {
      if (entry.layer === 'head' && entry.clip?.coreDelta && entry.clip.core) headDeltaOf(entry.clip.core, bone, out);
    }
    return out;
  }

  /** Drops timeline actions of clips no longer used by any block. */
  pruneTimeline(keep: ReadonlySet<string>): void {
    for (const [key, entry] of this.timelineActions) {
      if (keep.has(entry.clipId)) continue;
      this.retireEntry(entry);
      this.timelineActions.delete(key);
    }
  }

  /** A layer clip's actions at weight `w` (the trunk's × gain); adds what they override to the covers. */
  private weigh(layer: ActionLayer | 'base', c: ClipActions, w: number, gain: number): void {
    if (w <= 0) return;
    if (c.additive) c.additive.weight += w;
    const cover = this.cover;
    if (c.arms) {
      c.arms.weight += w;
      if (c.sides.l) cover.armL += w;
      if (c.sides.l) cover.clavL += w;
      if (c.sides.r) cover.armR += w;
      if (c.sides.r) cover.clavR += w;
    }
    if (c.core) {
      const cw = layer === 'upper' ? w * gain : w;
      c.core.weight += cw;
      if (c.coreDelta) return;
      cover[layer === 'upper' ? 'trunk' : 'neck'] += cw;
      if (c.coreSides.l) cover.clavL += cw;
      if (c.coreSides.r) cover.clavR += cw;
    }
  }

  /** Base part weights: `w` for the lower body, w × (1 − cover) for the parts the layers override. */
  private weighBase(actions: Record<BasePart, AnimationAction>, w: number): void {
    actions.lower.weight = w;
    for (const part of COVERED) actions[part].weight = w * (1 - this.cover[part]);
  }

  private applyTimeline(timeline: TimelineFrame | undefined, scale: (layer: LayerSample['layer']) => number, gain: number): void {
    for (const entry of this.timelineActions.values()) {
      if (entry.base) for (const part of BASE_PARTS) entry.base[part].weight = 0;
      if (entry.clip) for (const a of actionsOf(entry.clip)) a.weight = 0;
    }
    this.timelineBase = [];
    if (!timeline) return;
    for (const s of timeline.samples) {
      if (s.layer === 'face' || s.layer === 'hair') continue;
      const clip = timeline.clip(s.clipId);
      if (!clip) continue;
      const entry = this.timelineEntry(s, clip, s.layer === 'upper' || s.layer === 'head' ? timeline.refs?.(s.clipId) ?? NO_REFS : NO_REFS);
      const w = s.weight * scale(s.layer);
      if (entry.base) {
        this.timelineBase.push([s.clipId, w]);
        for (const part of BASE_PARTS) entry.base[part].time = s.localTime;
        // The lower part carries the block weight until the covers are known (update() weighs the rest).
        entry.base.lower.weight += w;
      } else if (entry.clip) {
        for (const a of actionsOf(entry.clip)) a.time = s.localTime;
        this.weigh(s.layer, entry.clip, w, gain);
      }
    }
  }

  private timelineEntry(s: LayerSample, clip: AnimationClip, refs: LayerRefs): TimelineEntry {
    const key = `${s.layer}:${s.clipId}`;
    let entry = this.timelineActions.get(key);
    if (!entry || entry.source !== clip || entry.refs !== refs) {
      if (entry) this.retireEntry(entry);
      const layer = s.layer as ActionLayer | 'base';
      entry = {
        clipId: s.clipId, layer: s.layer, source: clip, refs,
        base: layer === 'base' ? this.startBase(clip) : null,
        clip: layer === 'base' ? null : this.startClip(layer, clip, refs),
      };
      this.timelineActions.set(key, entry);
    }
    return entry;
  }

  dispose(): void {
    for (const entry of this.timelineActions.values()) this.retireEntry(entry);
    this.timelineActions.clear();
    for (const base of this.bases) this.retire(Object.values(base.actions));
    for (const layer of ACTION_LAYERS) for (const slot of this.slots[layer]) this.retire(actionsOf(slot.actions));
    this.bases = [];
    this.onSettled = null;
  }

  private startBase(clip: AnimationClip): Record<BasePart, AnimationAction> {
    const actions = {} as Record<BasePart, AnimationAction>;
    for (const part of BASE_PARTS) actions[part] = this.start(partsClip(clip, [part]));
    return actions;
  }

  /**
   * The actions of a layer clip: upper = the arms it moves with their clavicles + its trunk with the idle arms'
   * clavicles, head = its neck, additive = the frame-0 copy.
   */
  private startClip(layer: ActionLayer, clip: AnimationClip, refs: LayerRefs): ClipActions {
    if (layer === 'additive') {
      const none = { l: false, r: false };
      return { arms: null, sides: none, core: null, coreSides: none, coreDelta: false, additive: this.start(additiveClip(clip)) };
    }
    const p = clipParts(layer, refs);
    return {
      arms: p.arms.length > 0 ? this.start(partsClip(clip, p.arms)) : null, sides: p.sides,
      core: this.start(p.delta && refs.ref ? referenceClip(clip, p.core, refs.ref) : partsClip(clip, p.core)),
      coreSides: p.coreSides, coreDelta: p.delta, additive: null,
    };
  }

  private start(clip: AnimationClip): AnimationAction {
    const action = this.mixer.clipAction(clip);
    action.timeScale = 0; // time is set from the scene clock every frame
    action.weight = 0;
    action.enabled = true;
    action.play();
    return action;
  }

  private advance(dt: number): void {
    if (dt <= 0) return;
    const step = dt / Math.max(this.fade, 1e-3);
    let removed = false;
    const last = this.bases[this.bases.length - 1];
    for (const base of this.bases) base.ramp = clamp01(base.ramp + (base === last ? step : -step));
    const kept = this.bases.filter((b) => b === last || b.ramp > 0);
    if (kept.length !== this.bases.length) {
      for (const base of this.bases) if (!kept.includes(base)) this.retire(Object.values(base.actions));
      this.bases = kept;
      removed = true;
    }
    for (const layer of ACTION_LAYERS) {
      const current = this.current[layer];
      for (const slot of this.slots[layer]) slot.ramp = clamp01(slot.ramp + (slot === current ? step : -step));
      const live = this.slots[layer].filter((s) => s === current || s.ramp > 0);
      if (live.length !== this.slots[layer].length) {
        for (const slot of this.slots[layer]) if (!live.includes(slot)) this.retire(actionsOf(slot.actions));
        this.slots[layer] = live;
        removed = true;
      }
    }
    if (removed) this.onSettled?.();
  }

  private retireEntry(entry: TimelineEntry): void {
    if (entry.base) this.retire(Object.values(entry.base));
    if (entry.clip) this.retire(actionsOf(entry.clip));
  }

  private retire(actions: AnimationAction[]): void {
    for (const action of actions) {
      action.stop();
      this.mixer.uncacheAction(action.getClip());
    }
  }
}

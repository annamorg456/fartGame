// Per-character pose runtime (SPEC §7.4, §7.5, §30): one AnimationMixer, the default clip of the Pose tab (the Base
// layer) with speed and start offset, the upper, head and additive layer actions (L1, layers/layeredMixer.ts), then
// (after the mixer, before render) the body-aware correctives, the torso/head tweaks, the back-arch posture (BODY2),
// the hand-grip overlay and the look-at. Clip time is a pure function of the scene clock (mixer/time.ts); the frame delta only advances short
// crossfades between clips. Clips load lazily per sex; the old clip keeps playing until the new one is ready.
// QR3 (§43.3): the motion polish (polish/rig.ts) around the mixer: inertial blends at block boundaries, posture
// offsets, timing and amplitude, anticipation and overshoot, the overlapping action.
// Follow-up #44: layer clips play their trunk/neck against their authoring reference and override only the arms they
// move (layers/reference.ts); the look-at keeps the head-layer motion on top; upper gestures whose arms differ a lot
// dip through the base instead of crossfading through the body (timeline/crossfade.ts dipCrossfades).
import {
  type AnimationClip, type AnimationMixer, type Bone, type Group, Quaternion, type Skeleton, type Vector3,
  type VectorKeyframeTrack,
} from 'three';
import type { ClipInfo } from '../../assets/manifest.ts';
import { type ArmSource, faceHold } from '../reach/sources.ts';
import { adjustRootTrack, type Vec3 } from '../../character/body/rootMotion.ts';
import { DEFAULT_CLIP_ID, GRIP_CLIP_ID, type Sex } from '../clips/catalog.ts';
import { type ClipAssetSource, loadClip } from '../clips/loader.ts';
import {
  loopsLike, motionVariation, type MotionVariation, variantFor, variantInfo, variedPlayback, varyAmplitude,
  warps, warpTime,
} from '../clips/variation.ts';
import { applyCorrectives, resolveCorrectives } from '../correctives/correctives.ts';
import { applyLookAt, limitHeadYaw, type LookRig, neutralLook, type YawPitch } from '../lookAt/lookAt.ts';
import { applyCarried, restRotations } from '../tweaks/carried.ts';
import { applyBackArch } from './backArch.ts';
import { armSources, NO_ARM_SOURCES } from './armSources.ts';
import { applyTweaks } from '../tweaks/tweaks.ts';
import { struggleRotations } from '../../stacking/struggle.ts';
import { type CharacterClock, clampSpeed, clipTime, type ClipTiming } from './time.ts';
import { characterSampleTime } from './sampleTime.ts';
import { HandPropSlot, type HandPropChoice } from '../attach/HandPropSlot.ts';
import { LayeredMixer } from '../layers/layeredMixer.ts';
import { layerCorrectives } from '../layers/correctives.ts';
import { dipTest } from '../layers/dip.ts';
import { LayerRefCache, NO_REFS, restLocals, trunkGain } from '../layers/reference.ts';
import { ACTION_LAYERS, type ActionLayer, type LayerAction, type LayerActions, NO_LAYER_ACTIONS } from '../layers/types.ts';
import { dipCrossfades, type LayerSample, sampleLayers } from '../timeline/crossfade.ts';
import { PolishRig } from '../polish/rig.ts';
import { requestBaseClip } from './clipRequest.ts';
import { postureShare } from '../polish/posture.ts';
import type { PolishSettings } from '../polish/settings.ts';
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';

/** B14: a clip used by timeline blocks (cloned per character: the pelvis track is rewritten per body). */
interface TimelineClip {
  clip: AnimationClip;
  /** The clip id loaded for it (the character's variant). */
  played: string;
  info: ClipInfo | null;
  pelvis: { track: VectorKeyframeTrack; source: Float32Array } | null;
  correctives: Resolved;
}

export interface PoseState {
  clipId: string;
  speed: number;
  offset: number;
  torsoTwist: number;
  headTilt: number;
  handProp: HandPropChoice;
  /** L1: upper, head and additive actions over the base clip (none when missing). */
  layers?: LayerActions;
}

export const DEFAULT_POSE_STATE: PoseState = { clipId: DEFAULT_CLIP_ID, speed: 1, offset: 0, torsoTwist: 0, headTilt: 0, handProp: 'auto' };

const PELVIS = 'pelvis';
const NECK_DELTA = new Quaternion();
const HEAD_DELTA = new Quaternion();
/** Follow-up #44: the most the look turns a head whose face a hand fully holds (degrees; more as the hold fades). */
const FACE_HOLD_TURN = 20;
const FINGER = /^(thumb|index|middle|ring|pinky)_0[1-3]_([lr])$/;

interface Active {
  clipId: string;
  info: ClipInfo | null;
  duration: number;
  pelvis: { track: VectorKeyframeTrack; source: Float32Array } | null;
}

type Resolved = Array<[string, [number, number, number]]>;

export interface PoseControllerOptions {
  mixer: AnimationMixer;
  skeleton: Skeleton;
  source: ClipAssetSource;
  sex: Sex;
  /** Clip used when the library is not installed (the B5 idle). */
  fallback: AnimationClip | null;
  /** ANQ1: the character's motion seed (variants, timing, amplitude; 0 or none = the clips as authored). */
  seed?: number;
}

export class PoseController {
  /** Called when a clip swap finished (stats, UI). */
  onChange: (() => void) | null = null;
  /** Bumped when the posed shape can change (clip swap start and end of its crossfade, body): seat-point caches. */
  revision = 0;
  /**
   * BLQ1: clip loads in flight (pose, layer and timeline clips) and loads finished so far (the cloth recorder waits).
   * BLQ2: `finishedLoads` counts each clip once: the Pose-tab clip a bed action switches to (and pruned timeline clips)
   * re-load from the cache whenever the timeline is stepped across the switch, which made the cloth recorder restart
   * every sweep.
   */
  pendingLoads = 0;
  finishedLoads = 0;
  private readonly loadedOnce = new Set<string>();
  private readonly bones = new Map<string, Bone>();
  private readonly rest: Map<string, Quaternion>;
  private readonly base: Vec3;
  private corrected: Vec3;
  private body: Readonly<Record<string, number>> = {};
  private state: PoseState = DEFAULT_POSE_STATE;
  private active: Active | null = null;
  private requested = '';
  private correctives: Resolved = [];
  private readonly layers: LayeredMixer;
  private layerState: LayerActions = NO_LAYER_ACTIONS;
  private readonly layerRequested: Record<ActionLayer, string> = { upper: '', head: '', additive: '' };
  private readonly layerInfo: Record<ActionLayer, ClipInfo | null> = { upper: null, head: null, additive: null };
  private readonly layerCorrectives: Record<ActionLayer, Resolved> = { upper: [], head: [], additive: [] };
  private timeline: { layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>>; fps: number } | null = null;
  /** Follow-up #44: the blocks as set (`timeline` holds them with the upper-layer dips). */
  private timelineSource: { layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>>; fps: number } | null = null;
  /** Follow-up #44: each clip's layer data for this character (layers/reference.ts). */
  private readonly refs: LayerRefCache;
  /** Follow-up #44: the head's yaw range from the chest (degrees; null = none), e.g. a head inside a box. */
  private headYawLimit: number | null = null;
  private readonly timelineClips = new Map<string, TimelineClip>();
  private readonly timelineRequested = new Set<string>();
  private grip: Map<string, Quaternion> | null = null;
  /** QR2 (§43.2): clip times of speed-matched walk blocks (by block id; null = the clock), set by the view. */
  private blockTimes: ((blockId: string, t: number) => number | null) | null = null;
  /** S3 (§29.7): the squished-bottom struggle (weight 0–1, seed), set every frame by the view. */
  private struggle = { weight: 0, seed: 0 };
  private readonly hand: HandPropSlot;
  private readonly look: LookRig | null;
  private readonly variation: MotionVariation;
  private disposed = false;
  /** QR3: the motion polish and the revision of its cached inputs (clips, body, timeline, walk times). */
  private readonly polish: PolishRig;
  private polishRevision = 0;
  /** QR4 (§43.4): the idle life layer, after the struggle and before the grip overlay and the look-at. */
  private lifeHook: ((t: number) => void) | null = null;
  /** Follow-up #44 (runtime reach): the timeline samples and scene time of the last pose (armSources reads them). */
  private frameSamples: readonly LayerSample[] = [];
  private frameT = 0;
  /** Counts the poses; the arm sources measured for one are kept until the next. */
  private frameStamp = 0;
  private sourcesStamp = -1;
  private sources: readonly ArmSource[] = NO_ARM_SOURCES;
  /**
   * ANIME1 (SPEC §46.1, profile.characterClock): 'scene' finishes clip-swap crossfades before posing (renders, Final
   * idle, measure steps); 'live' ramps them on the frame delta (the editor).
   */
  clock: CharacterClock = 'live';

  constructor(private readonly opts: PoseControllerOptions) {
    this.variation = motionVariation(opts.seed ?? 0);
    for (const bone of opts.skeleton.bones) this.bones.set(bone.name, bone);
    this.rest = restRotations(opts.skeleton);
    this.refs = new LayerRefCache(opts.sex, restLocals(this.rest, (bone) => this.bones.get(bone)?.parent?.name ?? null));
    this.polish = new PolishRig(opts.skeleton, this.rest);
    const pelvis = this.bones.get(PELVIS);
    this.base = pelvis ? [pelvis.position.x, pelvis.position.y, pelvis.position.z] : [0, 0, 0];
    this.corrected = this.base;
    this.hand = new HandPropSlot(opts.skeleton, this.bones);
    this.layers = new LayeredMixer(opts.mixer);
    this.layers.onSettled = () => this.revision++;
    const [chest, neck, head] = ['spine_03', 'neck_01', 'head'].map((n) => this.bones.get(n));
    const chestRest = this.rest.get('spine_03');
    const headRest = this.rest.get('head');
    this.look = chest && neck && head && chestRest && headRest ? { chest, neck, head, chestRest, headRest } : null;
    // The B5 idle plays until the library clip is loaded (or when the library is not installed).
    if (opts.fallback) this.play('fallback', null, opts.fallback.clone());
    void loadClip(opts.source, GRIP_CLIP_ID, opts.sex).then((clip) => {
      this.grip = new Map();
      for (const track of clip.tracks) {
        const [bone, prop] = track.name.split('.');
        if (prop === 'quaternion' && bone && FINGER.test(bone)) {
          const q = this.bones.get(bone)?.quaternion.clone();
          if (q) this.grip.set(bone, q.fromArray(track.values, 0));
        }
      }
    }, () => undefined);
  }

  get clipId(): string {
    return this.active?.clipId ?? '';
  }

  /** QR2: speed-matched walk block times (viewport/feet/walkTimes.ts); they replace the clock and the variation warp. */
  setBlockTimes(fn: ((blockId: string, t: number) => number | null) | null): void {
    if (fn !== this.blockTimes) this.polishRevision++;
    this.blockTimes = fn;
  }

  /**
   * QR3 (§43.3): the Motion polish settings. A posture change re-clones the clips (its amplitude is baked into the
   * character's copies, as ANQ1's variation is).
   */
  setPolish(settings: PolishSettings): void {
    const before = this.polish.posture.amplitude;
    this.polish.setSettings(settings);
    this.polishRevision++;
    const after = this.polish.posture.amplitude;
    if (before.lower === after.lower && before.upper === after.upper && before.head === after.head) return;
    if (this.timelineSource) {
      this.timelineClips.clear();
      this.setTimeline(this.timelineSource.layers, this.timelineSource.fps);
    }
    const active = this.active;
    if (active && active.clipId !== 'fallback') {
      this.requested = '';
      this.active = { ...active, clipId: '' };
      void this.setPose({ ...this.state, clipId: active.clipId });
    }
  }

  /** QR4: the idle life offsets (animation/life/rig.ts), applied every update before the grip and the look-at. */
  setLifeHook(fn: ((t: number) => void) | null): void {
    this.lifeHook = fn;
  }

  /** QR3: the Motion polish settings in effect. */
  get polishSettings(): PolishSettings {
    return this.polish.polish;
  }

  /** QR2: the grip overlay's finger rotations (local), once loaded: the finger rig measures its flex axes on them. */
  get gripPose(): ReadonlyMap<string, Quaternion> | null {
    return this.grip;
  }

  /** QR2: the hand holding a hand prop (phone, book) and which prop, or null. */
  get holding(): { prop: string; hand: 'l' | 'r' } | null {
    return this.hand.holding;
  }

  get info(): ClipInfo | null {
    return this.active?.info ?? null;
  }

  /** PERF5: no clip loading and no crossfade running (a paused pose is final). */
  get settled(): boolean {
    return this.pendingLoads === 0 && this.layers.settled;
  }

  /** ANQ1: the clip id this character plays for a library clip id (its seeded variant; follow-up #44: the Fit's arms). */
  playedClipId(clipId: string): string {
    return this.variant(clipId).id;
  }

  /** Info of a layer's current action (null when none or still loading). */
  layerClip(layer: ActionLayer): ClipInfo | null {
    return this.layers.layerClipId(layer) ? this.layerInfo[layer] : null;
  }

  /** BLQ1: counts a clip load in flight until it settles (BLQ2: a clip's first load only bumps finishedLoads). */
  private track<T>(clipId: string, load: Promise<T>): Promise<T> {
    this.pendingLoads++;
    const done = (): void => {
      this.pendingLoads--;
      if (this.loadedOnce.has(clipId)) return;
      this.loadedOnce.add(clipId);
      this.finishedLoads++;
    };
    return load.then((value) => {
      done();
      return value;
    }, (error: unknown) => {
      done();
      throw error;
    });
  }

  /** Applies the Pose tab state; a new clip loads first and then crossfades in. */
  async setPose(state: PoseState): Promise<void> {
    const posture = this.postureOf(this.state.clipId);
    this.state = { ...state, speed: clampSpeed(state.speed) };
    // Follow-up #44: another default posture can change the variants of the timeline clips (variantChoices).
    if (this.timelineSource && this.postureOf(state.clipId) !== posture) this.setTimeline(this.timelineSource.layers, this.timelineSource.fps);
    const layers = this.setLayers(state.layers ?? NO_LAYER_ACTIONS);
    this.syncHand();
    // F45 (clipRequest.ts): asking for the playing clip again drops a load still pending for another one.
    const request = requestBaseClip(state.clipId, this.active?.clipId, this.requested);
    this.requested = request.requested;
    if (!request.load) return layers;
    const { id, info } = this.variant(state.clipId);
    try {
      const clip = await this.track(state.clipId, loadClip(this.opts.source, id, this.opts.sex));
      if (this.disposed || this.requested !== state.clipId) return;
      this.play(state.clipId, info, this.vary(clip, info));
    } catch (error) {
      if (this.requested === state.clipId) this.requested = '';
      console.warn(`Pose clip ${state.clipId} could not be loaded`, error);
    }
    return layers;
  }

  /**
   * B14 (SPEC §26.1, §30): the character's timeline blocks per layer (null = none). Their clips load (cloned, pelvis
   * rewritten for the body); until a clip is ready its blocks are skipped. Unused clips are released.
   */
  setTimeline(layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined, fps: number): void {
    const used = new Set<string>();
    for (const [layer, blocks] of Object.entries(layers ?? {})) {
      if (layer === 'face' || layer === 'hair') continue;
      for (const b of blocks ?? []) used.add(b.clipId);
    }
    this.timelineSource = used.size > 0 && layers ? { layers, fps } : null;
    // A clip whose variant changed with the character's postures loads again (and its layer data is read again).
    let replayed = false;
    for (const [id, entry] of [...this.timelineClips]) {
      if (used.has(id) && entry.played === this.variant(id).id) continue;
      this.timelineClips.delete(id);
      replayed ||= used.has(id);
    }
    if (replayed) this.refs.clear();
    this.applyDips();
    this.layers.pruneTimeline(used);
    for (const clipId of used) {
      if (this.timelineClips.has(clipId) || this.timelineRequested.has(clipId)) continue;
      this.timelineRequested.add(clipId);
      const { id, info } = this.variant(clipId);
      this.track(clipId, loadClip(this.opts.source, id, this.opts.sex)).then((loaded) => {
        this.timelineRequested.delete(clipId);
        if (this.disposed) return;
        const clip = this.vary(loaded, info);
        const track = clip.tracks.find((t) => t.name === `${PELVIS}.position`) as VectorKeyframeTrack | undefined;
        const pelvis = track ? { track, source: Float32Array.from(track.values) } : null;
        if (pelvis) adjustRootTrack(pelvis.source, pelvis.track.values, this.base, this.corrected);
        this.timelineClips.set(clipId, { clip, played: id, info, pelvis, correctives: resolveCorrectives(info?.correctives, this.body) });
        this.applyDips();
        this.revision++;
        this.onChange?.();
      }, (error: unknown) => {
        this.timelineRequested.delete(clipId);
        console.warn(`Timeline clip ${clipId} could not be loaded`, error);
      });
    }
  }

  /**
   * Follow-up #44: the timeline with the upper-layer gesture pairs that would crossfade through the body turned into
   * dips through the base (re-run as their clips load), and the polish on those blocks.
   */
  private applyDips(): void {
    const src = this.timelineSource;
    const upper = src?.layers.upper;
    const loaded = dipTest((id) => {
      const entry = this.timelineClips.get(id);
      return entry ? { clip: entry.clip, arms: this.refs.of(id, entry.info).arms } : null;
    });
    const layers = src && upper?.length ? { ...src.layers, upper: dipCrossfades(upper, src.fps, loaded) } : src?.layers;
    this.timeline = src && layers ? { layers, fps: src.fps } : null;
    this.polish.setTimeline(this.timeline?.layers, src?.fps ?? 30, (clipId) => {
      const info = this.variant(clipId).info;
      return info ? { oneshot: info.kind === 'oneshot', duration: info.duration } : null;
    });
    this.polishRevision++;
  }

  /** Follow-up #44: keeps the head within ±`yaw` degrees of the chest (null = no limit), e.g. a head inside a box. */
  setHeadLimit(yaw: number | null): void {
    this.headYawLimit = yaw;
  }

  /** BODY2 (SPEC §40.1): the back-arch offset by the posture of the base contributors (backArch.ts). */
  private applyBackArch(): void {
    const contributors: Array<[string | undefined, number]> = [[this.active?.info?.posture, this.layers.defaultBaseShare]];
    for (const [clipId, w] of this.layers.timelineBase) contributors.push([this.timelineClips.get(clipId)?.info?.posture, w]);
    applyBackArch(this.bones, this.rest, this.body.backArch ?? 0, contributors);
  }

  /** S3: the squished-bottom struggle on the arms and head (a pure function of t; 0 = off). */
  setStruggle(weight: number, seed: number): void {
    this.struggle = { weight: Math.min(1, Math.max(0, weight)), seed };
  }

  private applyStruggle(t: number): void {
    const { weight, seed } = this.struggle;
    if (weight <= 0) return;
    for (const [name, degrees] of struggleRotations(t, seed, weight, this.posture)) {
      const bone = this.bones.get(name);
      if (bone) applyCarried(bone.quaternion, this.rest.get(name), degrees);
    }
  }

  /** The posture of the strongest base contributor (the default clip or a timeline base block). */
  get posture(): ClipInfo['posture'] | undefined {
    let best = this.layers.defaultBaseShare;
    let posture = this.active?.info?.posture;
    for (const [clipId, w] of this.layers.timelineBase) {
      if (w > best) {
        best = w;
        posture = this.timelineClips.get(clipId)?.info?.posture ?? posture;
      }
    }
    return posture;
  }

  /**
   * ANQ3: the share of the base pose (the default clip and the timeline base blocks, by weight) whose clip matches:
   * its posture (`sit`) or a test on the clip id (leaning).
   */
  baseShare(match: (clipId: string, info: ClipInfo | null | undefined) => boolean): number {
    let share = this.active && match(this.active.clipId, this.active.info) ? this.layers.defaultBaseShare : 0;
    for (const [clipId, w] of this.layers.timelineBase) if (match(clipId, this.timelineClips.get(clipId)?.info)) share += w;
    return Math.min(1, share);
  }

  /**
   * ANQ3: weights of the upper and head actions (Pose-tab layers and timeline blocks) this frame. Follow-up #44: `arms`,
   * how much of each arm they override (an idle arm stays the base's, so a Fit can keep holding it).
   */
  get layerWeights(): { upper: number; head: number; arms: { l: number; r: number } } {
    const { effective, cover } = this.layers;
    return { upper: effective.upper, head: effective.head, arms: { l: cover.armL, r: cover.armR } };
  }

  /**
   * Follow-up #44 (SPEC §48.8, runtime reach: animation/reach/apply.ts): the clips posing the arms this frame with their
   * contact tracks (the played variant's own), clip times and share of each arm: upper clips the arms they override,
   * base clips what the upper layer leaves (armSources.ts: by linear envelopes, so an inertial step's share fades with
   * its decay). The Pose-tab upper action counts only once the mixer plays it (a clip still loading has its own layer
   * data and clip time; asked with the playing one's info, its refs were cached wrong). A shared empty list when no
   * loaded clip carries a contact track. Measured once per pose (the look-at and the reach both read it).
   */
  get armSources(): readonly ArmSource[] {
    if (this.sourcesStamp !== this.frameStamp) {
      this.sources = this.measureArmSources();
      this.sourcesStamp = this.frameStamp;
    }
    return this.sources;
  }

  private measureArmSources(): readonly ArmSource[] {
    const active = this.active;
    const upper = this.layerState.upper;
    const upperInfo = upper && this.layers.layerClipId('upper') === upper.clipId ? this.layerInfo.upper : null;
    if (!active?.info?.handReach && !upperInfo?.handReach && !this.timelineReach()) return NO_ARM_SOURCES;
    const tl = this.timeline;
    const t = this.frameT;
    const rate = this.polish.posture.speed;
    const samples = tl ? sampleLayers({ base: tl.layers.base, upper: tl.layers.upper }, t, tl.fps, (id) => this.timelineClips.get(id)?.clip.duration ?? null, {
      rate: (b) => (b.loop ? rate.loop : rate.oneshot),
    }).map((s) => this.timedSample(s, t)) : [];
    const playback = upper && upperInfo ? this.layerPlayback(upper) : null;
    return armSources({
      samples,
      mixed: this.frameSamples,
      cover: this.layers.cover,
      timelineClip: (clipId) => this.timelineClips.get(clipId),
      arms: (clipId, info) => this.refs.of(clipId, info).arms,
      base: active ? { clipId: active.clipId, info: active.info, time: this.baseTime(active.info ?? { kind: 'loop', duration: active.duration }, t) } : null,
      upper: upper && upperInfo && playback ? {
        clipId: upper.clipId, info: upperInfo, weight: upper.weight,
        time: clipTime({ kind: playback.loop ? 'loop' : 'oneshot', duration: upperInfo.duration }, t, playback.speed, playback.offset),
      } : null,
    });
  }

  /** True when a loaded timeline clip carries a contact track (runtime reach). */
  private timelineReach(): boolean {
    for (const entry of this.timelineClips.values()) if (entry.info?.handReach) return true;
    return false;
  }

  /**
   * Follow-up #44: poses the clips at scene time `t` for a side measurement (a ragdoll's start, stack members below a
   * falling one), then puts back the frame state the runtime reach reads (the samples, the scene time and the mixer's
   * layer shares): a paused editor frame restores the skeleton without posing again, and the reach then followed the
   * bake time's tracks.
   */
  updateAside(t: number, root: Group): void {
    const { frameSamples, frameT, frameStamp, layers } = this;
    const cover = { ...layers.cover };
    const effective = { ...layers.effective };
    const { defaultBaseShare, timelineBase } = layers;
    this.update(t, 0, null, root);
    this.frameSamples = frameSamples;
    this.frameT = frameT;
    this.frameStamp = frameStamp;
    Object.assign(layers.cover, cover);
    Object.assign(layers.effective, effective);
    layers.defaultBaseShare = defaultBaseShare;
    layers.timelineBase = timelineBase;
  }

  /** Body change: pelvis track rest (joint offsets and leg length) and the body-aware correctives. */
  setBody(body: Readonly<Record<string, number>>, correctedPelvis: Vec3): void {
    this.body = body;
    this.corrected = correctedPelvis;
    if (this.active?.pelvis) adjustRootTrack(this.active.pelvis.source, this.active.pelvis.track.values, this.base, this.corrected);
    for (const entry of this.timelineClips.values()) {
      if (entry.pelvis) adjustRootTrack(entry.pelvis.source, entry.pelvis.track.values, this.base, this.corrected);
      entry.correctives = resolveCorrectives(entry.info?.correctives, body);
    }
    this.correctives = resolveCorrectives(this.active?.info?.correctives, body);
    for (const layer of ['upper', 'head'] as const) this.layerCorrectives[layer] = resolveCorrectives(this.layerInfo[layer]?.correctives, body);
    this.hand.refresh();
    this.revision++;
    this.polishRevision++;
  }

  /**
   * Poses the skeleton at clip time 0 (seat points are measured there, SPEC §33.1). The next update() poses the scene
   * time again.
   */
  poseAtClipStart(root: Group): void {
    this.layers.update(0, 0, 0);
    applyCorrectives(this.bones, this.rest, this.weightedCorrectives());
    applyTweaks(this.bones, this.rest, this.state);
    this.applyBackArch();
    root.updateMatrixWorld(true);
  }

  /**
   * ANIME1: forgets what earlier frames left behind: running crossfades finish and the polish measures its boundary
   * decays again (a render's first step starts from the document alone, whatever the page did before).
   */
  resync(): void {
    this.layers.settle();
    this.polishRevision++;
    this.revision++;
  }

  /**
   * Poses the skeleton for scene time `t` (seconds); `dt` advances crossfades only ('live' clock; 'scene' finishes them
   * first). `look` is a world point or null.
   */
  update(t: number, frameDt: number, look: Vector3 | null, root: Group): void {
    if (this.clock === 'scene') this.layers.settle();
    const dt = this.clock === 'scene' ? 0 : frameDt;
    const active = this.active;
    const timing = active ? active.info ?? { kind: 'loop' as const, duration: active.duration } : null;
    const tl = this.timeline;
    const rate = this.polish.posture.speed;
    const clip = (id: string): AnimationClip | undefined => this.timelineClips.get(id)?.clip;
    // QR3: the layered pose at clip time `time`, the block envelopes read at `envelopeT` (inertial sides are steps).
    const evalAt = (time: number, envelopeT: number, step: number): void => {
      const samples = tl ? sampleLayers(tl.layers, time, tl.fps, (id) => clip(id)?.duration ?? null, {
        inertial: this.polish.inertial, envelopeT, rate: (b) => (b.loop ? rate.loop : rate.oneshot),
      }).map((s) => this.timedSample(s, time)) : [];
      this.frameSamples = samples;
      const frame = tl ? {
        samples,
        clip,
        refs: (id: string) => this.refs.of(id, this.timelineClips.get(id)?.info),
        gain: (id: string) => trunkGain(id, this.timelineClips.get(id)?.info),
      } : undefined;
      this.layers.update(time, step, timing ? this.baseTime(timing, time) : 0, frame);
    };
    this.polish.invalidate(this.polishRevision);
    if (tl) this.polish.prepare(t, evalAt, this.layers.settled);
    evalAt(t, t, dt);
    this.frameT = t;
    this.frameStamp++;
    // Follow-up #44: where the head looks without the head-layer clips (they and later head offsets ride on the look).
    const neutral = look && this.look ? this.lookNeutral() : null;
    if (tl) this.polish.afterMixer(t);
    applyCorrectives(this.bones, this.rest, this.weightedCorrectives());
    applyTweaks(this.bones, this.rest, this.state);
    this.polish.afterTweaks(t, postureShare(this.posture), clip);
    this.applyBackArch();
    this.applyStruggle(t);
    this.lifeHook?.(t);
    // Follow-up #61: a hanging hand prop (the pendulum, the laundry) hangs down from the posed hand and swings.
    this.hand.swing(t);
    const holder = this.hand.holding;
    const holds = this.holds();
    if (holder && this.grip && !(holds?.hand === holder.hand && holds.prop === holder.prop)) {
      for (const [name, q] of this.grip) if (name.endsWith(`_${holder.hand}`)) this.bones.get(name)?.quaternion.copy(q);
    }
    if (look && this.look) {
      root.updateMatrixWorld(true);
      // Follow-up #44: a hand holding the face (a contact track on a face landmark) keeps the look's turn small, so the
      // runtime reach can keep it on the face (the look swung cover-nose and cough heads 45-60° away from the hand).
      const hold = faceHold(this.armSources, this.opts.sex);
      applyLookAt(this.look, look, 1, { neutral, ...(hold > 1e-3 ? { maxTurn: FACE_HOLD_TURN / hold } : {}) });
    }
    if (this.headYawLimit !== null && this.look) limitHeadYaw(this.look, this.headYawLimit);
  }

  /** Follow-up #44: the head's look direction (chest frame) with the head layer's reference deltas taken out. */
  private lookNeutral(): YawPitch | null {
    if (!this.look) return null;
    return neutralLook(this.look, this.layers.headDelta('neck_01', NECK_DELTA), this.layers.headDelta('head', HEAD_DELTA));
  }

  /** World position of the eyes (for other characters looking at this one): 7.5 cm above, 6 cm in front of the head joint. */
  eyePosition(out: Vector3): Vector3 {
    const head = this.bones.get('head');
    const rest = this.rest.get('head');
    if (!head || !rest) return out.set(0, 1.6, 0);
    head.updateWorldMatrix(true, false);
    return head.localToWorld(out.set(0, 0.075, 0.06).applyQuaternion(rest.clone().invert()));
  }

  dispose(): void {
    this.disposed = true;
    this.layers.dispose();
    this.hand.dispose();
    this.onChange = null;
  }

  /** Layer actions (SPEC §30): playback values apply at once; a new clip loads (shared per sex), then crossfades in. */
  private async setLayers(layers: LayerActions): Promise<void> {
    this.layerState = layers;
    await Promise.all(ACTION_LAYERS.map(async (layer) => {
      const action = layers[layer];
      if (!action) {
        this.layerRequested[layer] = '';
        this.layers.setLayer(layer, null, null, null);
        this.layerCorrectives[layer] = [];
        return;
      }
      if (this.layers.layerClipId(layer) === action.clipId) {
        this.layers.setLayer(layer, action.clipId, null, this.layerPlayback(action));
        return;
      }
      if (this.layerRequested[layer] === action.clipId) return;
      this.layerRequested[layer] = action.clipId;
      try {
        const { id, info } = this.variant(action.clipId);
        const clip = await this.track(action.clipId, loadClip(this.opts.source, id, this.opts.sex));
        const latest = this.layerState[layer];
        if (this.disposed || this.layerRequested[layer] !== action.clipId || latest?.clipId !== action.clipId) return;
        this.layerRequested[layer] = '';
        const refs = layer === 'additive' ? NO_REFS : this.refs.of(action.clipId, info);
        this.layers.setLayer(layer, action.clipId, latest.loop && this.variation.seed ? this.vary(clip, info) : clip, this.layerPlayback(latest), refs);
        this.layerInfo[layer] = info;
        this.layerCorrectives[layer] = layer === 'additive' ? [] : resolveCorrectives(info?.correctives, this.body);
        this.revision++;
        this.syncHand();
        this.onChange?.();
      } catch (error) {
        if (this.layerRequested[layer] === action.clipId) this.layerRequested[layer] = '';
        console.warn(`Layer clip ${action.clipId} could not be loaded`, error);
      }
    }));
  }

  /** The manifest posture of a clip (undefined: unknown). */
  private postureOf(clipId: string | undefined): string | undefined {
    return clipId ? this.opts.source.get(clipId)?.clip?.posture : undefined;
  }

  /** Follow-up #44: the postures this character's base takes (its default clip, every timeline base block). */
  private basePostures(): Set<string> {
    const out = new Set<string>();
    for (const id of [this.state.clipId, ...(this.timelineSource?.layers.base ?? []).map((b) => b.clipId)]) {
      const posture = this.postureOf(id);
      if (posture) out.add(posture);
    }
    return out;
  }

  /**
   * ANQ1: the variant this character plays for a clip id, with the main clip's metadata (variation.ts); follow-up #44:
   * among the variants that suit every base the character takes.
   */
  private variant(clipId: string): { id: string; info: ClipInfo | null } {
    const picked = variantFor(this.opts.source, clipId, this.variation.seed, this.basePostures());
    const id = this.opts.source.get(picked)?.files[this.opts.sex] ? picked : clipId;
    const own = this.opts.source.get(id)?.clip;
    const info = variantInfo(this.opts.source.get(clipId)?.clip, own);
    // Follow-up #44: the layer data is the played clip's own (a mirrored variant moves the other arm).
    return { id, info: info && own && info !== own ? { ...info, spineRef: own.spineRef, activeArms: own.activeArms, handReach: own.handReach } : info };
  }

  /** The character's own clone of a loaded clip; loops and poses get the amplitude variation (QR3: and the posture's). */
  private vary(clip: AnimationClip, info: ClipInfo | null): AnimationClip {
    const own = clip.clone();
    if (!info || !loopsLike(info.kind)) return own;
    const v = this.variation.seed ? this.variation.amplitude : { lower: 1, upper: 1, head: 1 };
    const p = this.polish.posture.amplitude;
    const amplitude = { lower: v.lower * p.lower, upper: v.upper * p.upper, head: v.head * p.head };
    if (Math.abs(amplitude.lower - 1) + Math.abs(amplitude.upper - 1) + Math.abs(amplitude.head - 1) < 1e-4) return own;
    return varyAmplitude(own, { ...this.variation, amplitude });
  }

  /** Seconds into the base clip: speed and offset (loops and poses varied), then the warp. */
  private baseTime(timing: ClipTiming & { layerHint?: string }, t: number): number {
    // QR3: the posture's timing (loops and poses, one-shots) on top of the Pose-tab speed.
    const rate = loopsLike(timing.kind) ? this.polish.posture.speed.loop : this.polish.posture.speed.oneshot;
    const p = variedPlayback(timing.kind, this.state.speed * rate, this.state.offset, this.variation);
    const time = clipTime(timing, t, p.speed, p.offset);
    return warps(timing) ? warpTime(time, timing.duration, this.variation.warp, timing.kind !== 'oneshot') : time;
  }

  private layerPlayback(action: LayerAction): LayerAction {
    const rate = action.loop ? this.polish.posture.speed.loop : this.polish.posture.speed.oneshot;
    return { ...action, ...variedPlayback(action.loop ? 'loop' : 'oneshot', action.speed * rate, action.offset, this.variation) };
  }

  /** QR2/ANQ1: a timeline sample's clip time for this character (sampleTime.ts). */
  private timedSample(s: LayerSample, t: number): LayerSample {
    const entry = this.timelineClips.get(s.clipId);
    return characterSampleTime(s, this.blockTimes?.(s.blockId, t), entry && { duration: entry.clip.duration, info: entry.info }, this.variation);
  }

  private play(clipId: string, info: ClipInfo | null, clip: AnimationClip): void {
    const track = clip.tracks.find((t) => t.name === `${PELVIS}.position`) as VectorKeyframeTrack | undefined;
    const pelvis = track ? { track, source: Float32Array.from(track.values) } : null;
    if (pelvis) adjustRootTrack(pelvis.source, pelvis.track.values, this.base, this.corrected);
    // Masked base actions share the clone's tracks, so the per-body pelvis rewrite reaches base-lower.
    this.layers.setBase(clip, trunkGain(clipId, info));
    this.polishRevision++;
    this.active = { clipId, info, duration: clip.duration, pelvis };
    this.revision++;
    this.requested = '';
    this.correctives = resolveCorrectives(info?.correctives, this.body);
    this.syncHand();
    this.onChange?.();
  }

  /** Correctives by layer weight (SPEC §7.5, §30; layers/correctives.ts). */
  private weightedCorrectives(): Resolved {
    const timeline: Array<[Resolved, number]> = [];
    for (const [clipId, w] of this.layers.timelineBase) {
      const list = this.timelineClips.get(clipId)?.correctives;
      if (list) timeline.push([list, w]);
    }
    return layerCorrectives({
      base: this.correctives, share: this.layers.defaultBaseShare, timeline, upper: this.layerCorrectives.upper,
      head: this.layerCorrectives.head, effective: this.layers.effective, cover: this.layers.cover,
    });
  }

  /** The prop the playing clips hold: an upper action's wins over the base's. */
  private holds(): ClipInfo['holds'] {
    return (this.layers.layerClipId('upper') ? this.layerInfo.upper?.holds : undefined) ?? this.active?.info?.holds;
  }

  /** Follow-up #45 (SPEC §49.3): the hand prop at the playhead (keyed `character.handProp`); true when it changed. */
  setHandProp(choice: HandPropChoice): boolean {
    if (choice === this.state.handProp) return false;
    this.state = { ...this.state, handProp: choice };
    this.syncHand();
    return true;
  }

  private syncHand(): void {
    const holds = this.holds();
    const choice = this.state.handProp;
    if (choice === 'none' || (choice === 'auto' && !holds)) this.hand.set(null);
    else this.hand.set({ prop: choice === 'auto' ? holds!.prop : choice, hand: holds?.hand ?? 'r' });
  }
}

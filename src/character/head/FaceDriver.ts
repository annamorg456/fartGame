// QR5 (SPEC §43.5): the face of one character at scene time t. Layers, in order: the held expression and the Face
// row's presets (onset/apex/offset curves, seeded asymmetry, the character's intensity), single-unit keys, the
// automatic accompaniment, micro-expressions while idle or listening, lip sync v2 (mouth shapes from the voice's
// bands), the eyelids following the eyes, and the blinks; then `clampUnits`. The result is one weight per managed
// morph (every unit, the baked B6 expressions, mouth_open, lips_part, blink_l/r), so writing it overwrites the last
// frame. Bodies without unit morphs (built before QR5) fall back to the baked expressions and V1's mouth_open.
// No React, no three.js.
import { blockSpans, type Span, spanEnvelope } from '../../animation/timeline/crossfade.ts';
import type { ClipBlock, TimelineLayer } from '../../animation/timeline/model.ts';
import type { TalkFrame } from '../../animation/talk.ts';
import { accompany, clipSignals, type FaceSignals } from './accompany.ts';
import { asymmetryOf, type Asymmetry, faceLayersAt, type FaceLayers, mixPresets, NO_FACE, presetUnits, sidedUnits } from './engine.ts';
import { DEFAULT_FACE_DETAIL, type FaceDetailSettings } from './faceDetail.ts';
import { microAt } from './micro.ts';
import { BAKED_EXPRESSIONS } from './presets.ts';
import { addUnits, clampUnits, FACE_UNITS, type UnitWeights } from './units.ts';
import { visemeUnits } from './visemes.ts';

export interface FaceInputs {
  t: number;
  held: { id: string | null; amount: number };
  /** The Face tab's mouth slider (0–1). */
  mouthOpen: number;
  talk: Readonly<TalkFrame>;
  /** Eyelid closure of the blinks (0–1). */
  blink: number;
  /** Eye angles (degrees: yaw toward the left, pitch down), or null. */
  eyes: { l: { yaw: number; pitch: number }; r: { yaw: number; pitch: number } } | null;
  /** The Pose tab's clip (manifest id). */
  poseClip: string;
}

/** The lid lines of the last frame (eye shading): eyelid closure and the lids' extra raise/drop per side. */
export interface LidState {
  closure: { l: number; r: number };
  wide: { l: number; r: number };
  squint: { l: number; r: number };
  down: { l: number; r: number };
}

/** Clip ids the accompaniment reacts to (sniff, strain, relief, holding a breath). */
const SIGNAL_CLIP = /sniff|smell|strain|struggle|push|heavy|lift_|squish|squeeze|clench|relief|sigh|exhale|phew|breath/i;
const BODY_LAYERS: readonly TimelineLayer[] = ['base', 'upper', 'head', 'additive'];
const MANAGED: readonly string[] = [...FACE_UNITS, ...BAKED_EXPRESSIONS, 'mouth_open', 'lips_part', 'blink_l', 'blink_r'];

export class FaceDriver {
  private blocks: readonly ClipBlock[] = [];
  private fps = 30;
  private signalSpans: Span[] = [];
  private listening: ReadonlyArray<{ start: number; end: number }> = [];
  private settings: FaceDetailSettings = { ...DEFAULT_FACE_DETAIL };
  private asym: Asymmetry;
  private liveliness = 0.5;
  private idle = true;
  readonly lids: LidState = { closure: { l: 0, r: 0 }, wide: { l: 0, r: 0 }, squint: { l: 0, r: 0 }, down: { l: 0, r: 0 } };

  constructor(readonly hasUnits: boolean, private readonly seed: number) {
    this.asym = asymmetryOf(seed, this.settings.asymmetry);
  }

  setBlocks(face: readonly ClipBlock[] | undefined, layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined, fps: number): void {
    this.blocks = face ?? [];
    this.fps = fps;
    const signal = BODY_LAYERS.flatMap((l) => (layers?.[l] ?? []).filter((b) => SIGNAL_CLIP.test(b.clipId)));
    this.signalSpans = signal.length ? blockSpans(signal, fps) : [];
  }

  setSettings(settings: FaceDetailSettings): void {
    this.settings = settings;
    this.asym = asymmetryOf(this.seed, settings.asymmetry);
  }

  /** QR4's life: idle on and its Liveliness; spans where another character talks (listening). */
  setLife(idle: boolean, liveliness: number, listening: ReadonlyArray<{ start: number; end: number }>): void {
    this.idle = idle;
    this.liveliness = liveliness;
    this.listening = listening;
  }

  get detail(): FaceDetailSettings {
    return this.settings;
  }

  /** Preset weights at t (held expression + Face row; skin flush, gaze aversion and blink moods read them). */
  presetsAt(t: number, held: { id: string | null; amount: number }): Record<string, number> {
    return mixPresets(held, this.layersAt(t));
  }

  private layersAt(t: number): FaceLayers {
    return this.blocks.length ? faceLayersAt(this.blocks, t, this.fps) : NO_FACE;
  }

  /** Every managed morph's weight at the inputs' time. */
  evaluate(input: FaceInputs): Record<string, number> {
    const out: Record<string, number> = {};
    for (const name of MANAGED) out[name] = 0;
    const { t } = input;
    const s = this.settings;
    const center = this.layersAt(t);
    const presets = mixPresets(input.held, center);
    const talkMouth = input.talk.mouth;
    const blink = Math.min(1, Math.max(0, input.blink));
    if (!this.hasUnits) {
      const fallback: Record<string, number> = {};
      presetUnits(presets, s.intensity, fallback);
      for (const id of BAKED_EXPRESSIONS) out[id] = Math.min(1, fallback[id] ?? 0);
      const mouth = Math.max(Math.min(1, Math.max(0, input.mouthOpen)), talkMouth);
      out.mouth_open = mouth;
      out.lips_part = Math.min(1, mouth * 0.6);
      out.blink_l = blink;
      out.blink_r = blink;
      return round(out);
    }
    const sideLayers = (lag: number): FaceLayers => (lag > 1e-4 ? this.layersAt(t - lag) : center);
    const left = sideLayers(this.asym.lag.l);
    const right = sideLayers(this.asym.lag.r);
    const unitsOf = (layers: FaceLayers): UnitWeights =>
      addUnits(presetUnits(layers === center ? presets : mixPresets(input.held, layers), s.intensity), layers.units);
    const cu = unitsOf(center);
    const units = sidedUnits(cu, left === center ? cu : unitsOf(left), right === center ? cu : unitsOf(right), this.asym);
    // Accompaniment.
    const visemes = s.lipSync ? input.talk.visemes : null;
    if (s.accompany) {
      const signals: FaceSignals = { presets, emphasis: input.talk.emphasis, ...this.clipSignalsAt(t, input.poseClip) };
      addUnits(units, accompany(signals, Math.min(1.25, s.intensity), units));
    }
    // Micro-expressions (QR4's idle life drives them).
    const total = Object.values(presets).reduce((a, b) => a + b, 0);
    if (s.micro && this.idle) {
      const listening = this.listening.some((span) => t >= span.start && t < span.end) ? 1 : 0;
      const duck = Math.min(1, total + (talkMouth > 0.02 || visemes ? 0.7 : 0));
      addUnits(units, microAt(this.seed, t, { liveliness: this.liveliness, listening, duck }));
    }
    // Lip sync v2: mouth shapes; else V1's amplitude on mouth_open.
    let mouth = Math.min(1, Math.max(0, input.mouthOpen));
    if (visemes) addUnits(units, visemeUnits(visemes));
    else mouth = Math.max(mouth, talkMouth);
    out.mouth_open = mouth;
    out.lips_part = Math.min(1, mouth * 0.6);
    // The eyelids follow the eyes up and down (the eyeLook units move the lids only, the eyes turn in the shader).
    if (input.eyes) {
      for (const [side, suffix] of [['l', 'Left'], ['r', 'Right']] as const) {
        const pitch = input.eyes[side].pitch;
        addUnits(units, { [`eyeLookDown${suffix}`]: Math.min(1, Math.max(0, pitch / 30)) * 0.6, [`eyeLookUp${suffix}`]: Math.min(1, Math.max(0, -pitch / 25)) * 0.45 } as UnitWeights);
      }
    }
    // Blinks close over whatever the expression does with the lids (a union, never past shut).
    for (const suffix of ['Left', 'Right'] as const) {
      const key = `eyeBlink${suffix}` as const;
      const expr = Math.min(1, Math.max(0, units[key] ?? 0));
      units[key] = 1 - (1 - expr) * (1 - blink);
    }
    const final = clampUnits(units);
    for (const [k, v] of Object.entries(final)) out[k] = v;
    this.lids.closure.l = final.eyeBlinkLeft ?? 0;
    this.lids.closure.r = final.eyeBlinkRight ?? 0;
    this.lids.wide.l = final.eyeWideLeft ?? 0;
    this.lids.wide.r = final.eyeWideRight ?? 0;
    this.lids.squint.l = final.eyeSquintLeft ?? 0;
    this.lids.squint.r = final.eyeSquintRight ?? 0;
    this.lids.down.l = (final.eyeLookDownLeft ?? 0) - (final.eyeLookUpLeft ?? 0);
    this.lids.down.r = (final.eyeLookDownRight ?? 0) - (final.eyeLookUpRight ?? 0);
    return round(out);
  }

  private clipSignalsAt(t: number, poseClip: string): Pick<FaceSignals, 'sniff' | 'strain' | 'relief' | 'holdBreath'> {
    const clips: Array<{ clipId: string; weight: number }> = [];
    if (SIGNAL_CLIP.test(poseClip)) clips.push({ clipId: poseClip, weight: 1 });
    for (const span of this.signalSpans) {
      const w = spanEnvelope(span, t) * Math.min(1, Math.max(0, span.block.weight));
      if (w > 1e-4) clips.push({ clipId: span.block.clipId, weight: w });
    }
    return clipSignals(clips);
  }
}

function round(out: Record<string, number>): Record<string, number> {
  for (const k of Object.keys(out)) out[k] = Math.round((out[k] ?? 0) * 1000) / 1000;
  return out;
}

// QR5 (SPEC §43.5): automatic accompaniment. Faces rarely move one region at a time: brows rise with surprise and on
// stressed syllables, disgust pulls the brows down and wrinkles the nose, a genuine smile squints the eyes (Duchenne),
// the nostrils flare on disgust and sniffs, the lips press while holding back a laugh, the cheeks puff while holding
// a breath, the eyes squeeze shut with strain and close with relief (the brows dropping). Each rule reads signals
// (preset weights and what the body is doing) and adds units on top of the presets. Pure.
import { addUnits, type FaceUnit, pair, type UnitWeights } from './units.ts';

/** What the face reacts to at one instant (each 0–1). */
export interface FaceSignals {
  /** Preset weights (held + Face row), by preset id. */
  presets: Readonly<Record<string, number>>;
  /** A stressed syllable of the voice (a bump around each talk peak). */
  emphasis: number;
  /** A sniff clip plays. */
  sniff: number;
  /** A straining clip plays (pushing, lifting, the squished struggle). */
  strain: number;
  /** A relief clip plays or a reaction just ended. */
  relief: number;
  /** Holding a breath (a clip). */
  holdBreath: number;
}

export const NO_SIGNALS: Readonly<FaceSignals> = { presets: {}, emphasis: 0, sniff: 0, strain: 0, relief: 0, holdBreath: 0 };

export interface AccompanyRule {
  id: string;
  label: string;
  /** The rule's drive (0–1) from the signals. */
  drive(s: FaceSignals): number;
  /** Units at drive 1. */
  units: UnitWeights;
}

const p = (s: FaceSignals, id: string): number => Math.min(1, Math.max(0, s.presets[id] ?? 0));
const one = (unit: FaceUnit, v: number): UnitWeights => ({ [unit]: v });
const u = (...parts: UnitWeights[]): UnitWeights => Object.assign({}, ...parts) as UnitWeights;
const cap = (v: number): number => Math.min(1, Math.max(0, v));

export const ACCOMPANY_RULES: readonly AccompanyRule[] = [
  { id: 'surprise-brows', label: 'Brows rise with surprise',
    drive: (s) => cap(p(s, 'expr_surprised') + 0.6 * p(s, 'expr_scared')),
    units: u(one('browInnerUp', 0.4), pair('browOuterUp', 0.4), pair('eyeWide', 0.3)) },
  { id: 'speech-brows', label: 'Brows rise on stressed syllables',
    drive: (s) => cap(s.emphasis),
    units: u(one('browInnerUp', 0.22), pair('browOuterUp', 0.28)) },
  { id: 'disgust-frown', label: 'Brows frown with disgust',
    drive: (s) => cap(p(s, 'expr_disgusted') + 0.4 * p(s, 'expr_sniff')),
    units: u(pair('browDown', 0.35), pair('eyeSquint', 0.2), pair('cheekSquint', 0.15)) },
  { id: 'duchenne', label: 'Eyes squint with a genuine smile',
    drive: (s) => cap(p(s, 'expr_smile') + p(s, 'expr_laugh') + 0.4 * p(s, 'expr_hold_laugh') + 0.3 * p(s, 'expr_relief')),
    units: u(pair('cheekSquint', 0.35), pair('eyeSquint', 0.2)) },
  { id: 'nostril-flare', label: 'Nostrils flare on disgust and sniffs',
    drive: (s) => cap(p(s, 'expr_disgusted') + p(s, 'expr_sniff') + s.sniff + 0.5 * p(s, 'expr_angry')),
    units: u(pair('noseSneer', 0.3), pair('mouthUpperUp', 0.05)) },
  { id: 'hold-laugh', label: 'Lips press while holding back a laugh',
    drive: (s) => cap(p(s, 'expr_hold_laugh')),
    units: u(pair('mouthPress', 0.3), one('mouthRollLower', 0.15), pair('mouthDimple', 0.2)) },
  { id: 'hold-breath', label: 'Cheeks puff while holding a breath',
    drive: (s) => cap(p(s, 'expr_hold_breath') + s.holdBreath),
    units: u(one('cheekPuff', 0.3), pair('mouthPress', 0.15)) },
  { id: 'strain-squeeze', label: 'Eyes squeeze shut with strain',
    drive: (s) => cap(p(s, 'expr_strain') + s.strain),
    units: u(pair('eyeBlink', 0.45), pair('eyeSquint', 0.3), pair('browDown', 0.2), pair('noseSneer', 0.1)) },
  { id: 'relief-close', label: 'Eyes close with relief',
    drive: (s) => cap(p(s, 'expr_relief') + s.relief),
    units: u(pair('eyeBlink', 0.5), pair('browDown', 0.1), pair('mouthSmile', 0.05)) },
];

/** Units the brows give up with relief (dropped brows): every brow raise is scaled down by the relief drive. */
const RAISES: readonly FaceUnit[] = ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight'];

/**
 * The accompaniment units for the signals (`amount` 0–1 scales everything). `base`: the units so far (presets,
 * keys); relief lowers their brow raises in place.
 */
export function accompany(s: FaceSignals, amount = 1, base?: UnitWeights): UnitWeights {
  const out: UnitWeights = {};
  if (amount <= 0) return out;
  for (const rule of ACCOMPANY_RULES) {
    const d = rule.drive(s);
    if (d > 1e-4) addUnits(out, rule.units, d * amount);
  }
  const relief = cap(p(s, 'expr_relief') + s.relief) * amount;
  if (base && relief > 0) for (const r of RAISES) if (base[r]) base[r] = base[r]! * (1 - 0.7 * relief);
  return out;
}

/** Signals from the body: the clip ids playing (with weights) matched by name. */
export function clipSignals(clips: ReadonlyArray<{ clipId: string; weight: number }>): Pick<FaceSignals, 'sniff' | 'strain' | 'relief' | 'holdBreath'> {
  let sniff = 0;
  let strain = 0;
  let relief = 0;
  let holdBreath = 0;
  for (const { clipId, weight } of clips) {
    const id = clipId.toLowerCase();
    const w = cap(weight);
    if (/sniff|smell/.test(id)) sniff = Math.max(sniff, w);
    if (/strain|struggle|push|heavy|lift_|squish|squeeze|clench/.test(id)) strain = Math.max(strain, w);
    if (/relief|sigh|exhale|phew/.test(id)) relief = Math.max(relief, w);
    if (/hold_breath|holding_breath|breath_hold/.test(id)) holdBreath = Math.max(holdBreath, w);
  }
  return { sniff, strain, relief, holdBreath };
}

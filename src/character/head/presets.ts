// QR5 (SPEC §43.5): expression presets made of facial units. The five B6 expressions keep their baked look: their
// recipe here is the core, and the automatic accompaniment (accompany.ts: the Duchenne squint of a smile, the brows of
// surprise, the frown of disgust) adds the rest, so with accompaniment on they match `config/faces.json`. `fallback`:
// the baked B6 morphs that stand in on body assets built before the units existed. Pure data.
import { type FaceUnit, pair, type UnitWeights } from './units.ts';

export const PRESET_IDS = [
  'expr_smile', 'expr_laugh', 'expr_surprised', 'expr_disgusted', 'expr_embarrassed',
  'expr_smirk', 'expr_angry', 'expr_sad', 'expr_scared', 'expr_strain', 'expr_relief', 'expr_eyes_closed',
  'expr_hold_laugh', 'expr_hold_breath', 'expr_sniff', 'expr_stink_shut',
] as const;

export type PresetId = typeof PRESET_IDS[number];

export interface FacePreset {
  id: PresetId;
  label: string;
  units: UnitWeights;
  /** Baked B6 morphs used when the body has no unit morphs. */
  fallback: Record<string, number>;
}

const u = (...parts: UnitWeights[]): UnitWeights => Object.assign({}, ...parts) as UnitWeights;
const one = (unit: FaceUnit, v: number): UnitWeights => ({ [unit]: v });

export const FACE_PRESETS: readonly FacePreset[] = [
  { id: 'expr_smile', label: 'Smile', fallback: { expr_smile: 1 },
    units: u(pair('mouthSmile', 0.85), pair('mouthDimple', 0.12)) },
  { id: 'expr_laugh', label: 'Laugh', fallback: { expr_laugh: 1 },
    units: u(pair('mouthSmile', 1), one('jawOpen', 0.35), pair('cheekSquint', 0.35), pair('eyeSquint', 0.35), pair('mouthUpperUp', 0.25), one('browInnerUp', 0.2)) },
  { id: 'expr_surprised', label: 'Surprised', fallback: { expr_surprised: 1 },
    units: u(one('browInnerUp', 0.5), pair('browOuterUp', 0.5), pair('eyeWide', 0.6), one('jawOpen', 0.4), one('mouthFunnel', 0.25)) },
  { id: 'expr_disgusted', label: 'Disgusted', fallback: { expr_disgusted: 1 },
    units: u(pair('noseSneer', 0.6), pair('mouthUpperUp', 0.6), pair('browDown', 0.35), pair('mouthFrown', 0.45), pair('eyeSquint', 0.25),
      one('mouthShrugLower', 0.3), one('mouthLeft', 0.15)) },
  { id: 'expr_embarrassed', label: 'Embarrassed', fallback: { expr_embarrassed: 1 },
    units: u(pair('mouthSmile', 0.35, 0.3), pair('mouthPress', 0.45), one('browInnerUp', 0.65), one('mouthRollLower', 0.25),
      pair('eyeLookDown', 0.4), pair('eyeSquint', 0.2), one('mouthLeft', 0.15)) },
  { id: 'expr_smirk', label: 'Smirk', fallback: { expr_smile: 0.45 },
    units: u(pair('mouthSmile', 0.7, 0.05), pair('mouthDimple', 0.4, 0), pair('cheekSquint', 0.3, 0.05), pair('eyeSquint', 0.15, 0.05),
      one('mouthLeft', 0.2), pair('browOuterUp', 0, 0.3), pair('browDown', 0.15, 0), pair('mouthPress', 0, 0.2)) },
  { id: 'expr_angry', label: 'Angry', fallback: { expr_disgusted: 0.6 },
    units: u(pair('browDown', 0.9), pair('noseSneer', 0.35), pair('eyeSquint', 0.3), pair('mouthPress', 0.5), pair('mouthFrown', 0.4),
      one('jawForward', 0.15), one('mouthRollUpper', 0.1), pair('cheekSquint', 0.2)) },
  { id: 'expr_sad', label: 'Sad', fallback: { expr_embarrassed: 0.5 },
    units: u(one('browInnerUp', 0.8), pair('browDown', 0.25), pair('mouthFrown', 0.6), one('mouthShrugLower', 0.35), pair('mouthPress', 0.2),
      pair('eyeLookDown', 0.2), pair('eyeSquint', 0.15), pair('mouthLowerDown', 0.1)) },
  { id: 'expr_scared', label: 'Scared', fallback: { expr_surprised: 0.8 },
    units: u(one('browInnerUp', 0.9), pair('browOuterUp', 0.45), pair('browDown', 0.15), pair('eyeWide', 0.75), pair('mouthStretch', 0.6),
      one('jawOpen', 0.2), pair('mouthLowerDown', 0.3)) },
  { id: 'expr_strain', label: 'Strain', fallback: { expr_disgusted: 0.7 },
    units: u(pair('eyeSquint', 0.35), pair('eyeBlink', 0.4), pair('browDown', 0.45), one('browInnerUp', 0.2), pair('noseSneer', 0.3),
      pair('mouthStretch', 0.45), pair('mouthPress', 0.4), one('mouthRollLower', 0.2), pair('mouthUpperUp', 0.2), pair('cheekSquint', 0.4),
      one('jawForward', 0.1)) },
  { id: 'expr_relief', label: 'Relief', fallback: { expr_smile: 0.3 },
    units: u(pair('eyeBlink', 0.3), pair('browDown', 0.1), one('jawOpen', 0.1), one('mouthFunnel', 0.15), pair('mouthSmile', 0.25),
      one('mouthShrugUpper', 0.1)) },
  { id: 'expr_eyes_closed', label: 'Eyes closed', fallback: {},
    units: u(pair('eyeBlink', 1)) },
  { id: 'expr_hold_laugh', label: 'Holding a laugh', fallback: { expr_embarrassed: 0.5, expr_smile: 0.3 },
    units: u(pair('mouthPress', 0.3), one('mouthRollLower', 0.2), one('mouthRollUpper', 0.15), pair('mouthSmile', 0.3), pair('cheekSquint', 0.3),
      one('cheekPuff', 0.15), pair('eyeSquint', 0.25), one('browInnerUp', 0.25)) },
  { id: 'expr_hold_breath', label: 'Holding breath', fallback: { expr_embarrassed: 0.3 },
    units: u(one('cheekPuff', 0.45), pair('mouthPress', 0.3), one('mouthRollLower', 0.15), pair('eyeWide', 0.2), one('browInnerUp', 0.15)) },
  { id: 'expr_sniff', label: 'Sniff', fallback: { expr_disgusted: 0.4 },
    units: u(pair('noseSneer', 0.35), pair('mouthUpperUp', 0.25), pair('eyeSquint', 0.15), pair('browDown', 0.1), one('mouthShrugUpper', 0.15)) },
  // Follow-up #33: the smell hits (gas in the mask, a fart in the prank box): eyes squeezed shut, nose and cheeks up.
  { id: 'expr_stink_shut', label: 'Eyes shut (stink)', fallback: { expr_disgusted: 1 },
    units: u(pair('eyeBlink', 1), pair('eyeSquint', 0.7), pair('cheekSquint', 0.65), pair('browDown', 0.75), pair('noseSneer', 0.85),
      pair('mouthUpperUp', 0.5), pair('mouthFrown', 0.35), pair('mouthPress', 0.35), one('mouthShrugUpper', 0.2)) },
];

const BY_ID = new Map<string, FacePreset>(FACE_PRESETS.map((p) => [p.id, p]));
export const presetOf = (id: string): FacePreset | undefined => BY_ID.get(id);
export const isPresetId = (id: string): id is PresetId => BY_ID.has(id);

/** The B6 expression morphs baked into body assets (used only by the fallback). */
export const BAKED_EXPRESSIONS = ['expr_smile', 'expr_laugh', 'expr_surprised', 'expr_disgusted', 'expr_embarrassed'] as const;

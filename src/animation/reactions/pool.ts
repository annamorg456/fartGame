// Reaction pool (SPEC §23.4, P2): the nine reactions (the "lean back / step away" one has a seated and a standing
// variant), the layers each plays on, the base postures it suits, and its facial expression. Reactions become clip
// blocks on the character's layer rows plus an expression block on the Face row (`face.<expression>`), so they stay
// editable on the timeline. Pure data and functions; no three.js.
// Follow-up #44: the reaction clips are authored standing (their trunk and arms on the UAL idle), so they suit upright
// bodies only. A lying body, or one shut in a hollow prop (`Enclosure`: the head inside a head box; the body inside a
// box, crouched or with the head out through the lid), keeps its trunk and arms: a reaction there plays only its
// head-safe layers (`confined`, the head-only cough), else only its expression. No hand goes to a face in a box.
// The `lying` reactions are made for a body on its back instead (its arms stay down by the body: palms slapping or fists
// pounding the floor, a fist shaken over the chest, never a hand at the face), so they play whole there, a head in a head
// box included, and on no other body.
import type { Posture } from '../../assets/manifest.ts';
import type { ExpressionId } from '../../document/types.ts';
import type { PoseFamily } from '../fartPerformance/styles.ts';
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';

export const REACTION_IDS = [
  'cover_nose', 'wave_face', 'lean_back', 'step_away', 'cough', 'laugh_point', 'embarrassed', 'look_around', 'jump_up', 'faint', 'gag',
  'lie_tap_out', 'lie_drum_floor', 'lie_fist_shake',
] as const;
export type ReactionId = (typeof REACTION_IDS)[number];

export interface ReactionDef {
  id: ReactionId;
  label: string;
  /** Manifest clip id. */
  clipId: string;
  /** Layer rows the clip plays on (upper + head for most; base for the full-body ones). */
  layers: readonly TimelineLayer[];
  /** Base postures it suits whole (§30.3). */
  bases: readonly Posture[];
  /** Follow-up #44: the layers it keeps on a lying or boxed body (absent: only its expression plays there). */
  confined?: readonly TimelineLayer[];
  /** Follow-up #44: made for lying on the back (its `bases`), hands never at the face: whole there, a boxed head included. */
  lying?: boolean;
  expression: { id: ExpressionId; amount: number };
  /** Block speed (the jump up plays the stand-up clip fast). */
  speed: number;
  /** The block holds its last frame to the end of the timeline (they stay fainted, standing or stepped away). */
  hold: boolean;
  /** Offered by "Add reactions to nearby characters" (embarrassed is the farter's own reaction). */
  nearby: boolean;
  /** Relative pick weight in the nearby pool. */
  weight: number;
}

const UPPER_HEAD: readonly TimelineLayer[] = ['upper', 'head'];
const UPPER: readonly TimelineLayer[] = ['upper'];
const HEAD: readonly TimelineLayer[] = ['head'];
const LIE_BACK: readonly Posture[] = ['lie_back'];
const ALL_BASES: readonly Posture[] = ['stand', 'sit', 'kneel', 'lie_back', 'lie_front', 'lie_side', 'stacked'];
/** Where the standing-authored upper body of a reaction fits (no lying base: it would dive the trunk into the floor). */
const UPRIGHT: readonly Posture[] = ['stand', 'sit', 'kneel', 'stacked'];

export const REACTIONS: readonly ReactionDef[] = [
  { id: 'cover_nose', label: 'Cover nose', clipId: 'clip.react_cover_nose', layers: UPPER_HEAD,
    bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: 1 },
    speed: 1, hold: false, nearby: true, weight: 3 },
  { id: 'wave_face', label: 'Wave hand in front of face', clipId: 'clip.react_wave_face', layers: UPPER_HEAD,
    bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: 0.85 },
    speed: 1, hold: false, nearby: true, weight: 3 },
  { id: 'lean_back', label: 'Disgusted lean back', clipId: 'clip.react_lean_back', layers: UPPER_HEAD,
    bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: 1 },
    speed: 1, hold: false, nearby: true, weight: 2 },
  { id: 'step_away', label: 'Step away', clipId: 'clip.react_step_away', layers: ['base'],
    bases: ['stand'], expression: { id: 'expr_disgusted', amount: 0.9 },
    speed: 1, hold: true, nearby: true, weight: 2 },
  { id: 'cough', label: 'Cough', clipId: 'clip.react_cough', layers: UPPER_HEAD, confined: HEAD,
    bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: 0.6 },
    speed: 1, hold: false, nearby: true, weight: 2 },
  { id: 'laugh_point', label: 'Laugh pointing', clipId: 'clip.react_laugh_point', layers: UPPER_HEAD,
    bases: UPRIGHT, expression: { id: 'expr_laugh', amount: 1 },
    speed: 1, hold: false, nearby: true, weight: 2 },
  { id: 'embarrassed', label: 'Embarrassed (hands on face)', clipId: 'clip.react_embarrassed', layers: UPPER_HEAD,
    bases: UPRIGHT, expression: { id: 'expr_embarrassed', amount: 1 },
    speed: 1, hold: false, nearby: false, weight: 1 },
  { id: 'look_around', label: 'Look around suspiciously', clipId: 'clip.react_look_around', layers: HEAD,
    bases: ALL_BASES, expression: { id: 'expr_surprised', amount: 0.4 },
    speed: 1, hold: false, nearby: true, weight: 1 },
  { id: 'jump_up', label: 'Jump up from the couch', clipId: 'clip.react_jump_up', layers: ['base'],
    bases: ['sit'], expression: { id: 'expr_surprised', amount: 1 },
    speed: 1.25, hold: true, nearby: true, weight: 1 },
  { id: 'faint', label: 'Faint (couch or bed)', clipId: 'clip.react_faint', layers: UPPER_HEAD,
    bases: ['sit'], expression: { id: 'expr_disgusted', amount: 0.8 },
    speed: 1, hold: true, nearby: true, weight: 1 },
  // BL3 (§38.2): whoever lifts the blanket on trapped gas gets it first: a fast, retching cough with full disgust.
  { id: 'gag', label: 'Gag', clipId: 'clip.react_cough', layers: UPPER_HEAD, confined: HEAD,
    bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: 1 },
    speed: 1.35, hold: false, nearby: false, weight: 0 },
  // Follow-up #44: lying on the back (the man with his head in the glass box): the arms react, the face stays clear.
  { id: 'lie_tap_out', label: 'Slap the floor (lying)', clipId: 'clip.react_lie_tap_out', layers: UPPER,
    bases: LIE_BACK, lying: true, expression: { id: 'expr_disgusted', amount: 0.9 },
    speed: 1, hold: false, nearby: true, weight: 2 },
  { id: 'lie_drum_floor', label: 'Pound the floor (lying)', clipId: 'clip.react_lie_drum_floor', layers: UPPER,
    bases: LIE_BACK, lying: true, expression: { id: 'expr_angry', amount: 0.8 },
    speed: 1, hold: false, nearby: true, weight: 2 },
  { id: 'lie_fist_shake', label: 'Shake a fist (lying)', clipId: 'clip.react_lie_fist_shake', layers: UPPER,
    bases: LIE_BACK, lying: true, expression: { id: 'expr_angry', amount: 0.9 },
    speed: 1, hold: false, nearby: true, weight: 1 },
];

export function reaction(id: string): ReactionDef | undefined {
  return REACTIONS.find((r) => r.id === id);
}

/**
 * Follow-up #44: shut in a hollow prop. 'head': only the head is inside (lying with the head in a head box, its face
 * under the glass); 'body': the body is inside (crouched in a box, or sitting in it with the head out through the lid).
 */
export type Enclosure = 'head' | 'body';

/** What a reaction plays on: the base posture (null = unknown), the pose family and the enclosure, when known. */
export interface ReactionBody {
  posture: Posture | null;
  /** The pose family (fartPerformance poseFamily): 'box' is the crouch inside a box, whose clip says posture kneel. */
  family?: PoseFamily | null;
  enclosed?: Enclosure | null;
}

const bodyOf = (b: Posture | null | ReactionBody): ReactionBody => (b !== null && typeof b === 'object' ? b : { posture: b });

/** Shut in a box: the stated enclosure (null: not, e.g. crouched in an open carton), else (unknown) the crouch inside a box. */
export const enclosureOf = (b: ReactionBody): Enclosure | null => (b.enclosed !== undefined ? b.enclosed : b.family === 'box' ? 'body' : null);

/** Lying (posture or family): the trunk rests on its back, front or side. */
export const lyingBody = (b: ReactionBody): boolean => Boolean(b.posture?.startsWith('lie_') || b.family?.startsWith('lie_'));

/** Lying or shut in a box: the body keeps its trunk and arms (only head-safe layers and the face react). */
export const confinedBody = (b: ReactionBody): boolean => lyingBody(b) || enclosureOf(b) !== null;

/**
 * How a reaction suits a body: 'full' (all its layers), 'confined' (only its head-safe `confined` layers, on a lying or
 * boxed body), 'face' (a lying or boxed body with nothing safe to play: only its expression) or null (an upright
 * posture it is not made for).
 */
export function reactionFit(def: ReactionDef, body: Posture | null | ReactionBody): 'full' | 'confined' | 'face' | null {
  const b = bodyOf(body);
  if (def.lying) {
    // Made for lying on the back: whole on its postures (a head in a head box too), nowhere else; an unknown body as below.
    const lying = b.posture ?? (b.family?.startsWith('lie_') ? b.family : null);
    if (lying === null) return b.family ? null : 'full';
    return (def.bases as readonly string[]).includes(lying) && enclosureOf(b) !== 'body' ? 'full' : null;
  }
  const posed = b.posture === null || def.bases.includes(b.posture);
  if (!confinedBody(b)) return posed ? 'full' : null;
  // A head-only reaction (look around) turns the head of any body; the others keep their trunk and arms off it.
  if (def.layers.every((l) => l === 'head') && (posed || enclosureOf(b) !== null)) return 'full';
  return def.confined ? 'confined' : 'face';
}

/** The layer rows a reaction plays on for a body ([] = only its expression), or null when it does not suit it. */
export function reactionLayers(def: ReactionDef, body: Posture | null | ReactionBody): readonly TimelineLayer[] | null {
  const fit = reactionFit(def, body);
  return fit === 'full' ? def.layers : fit === 'confined' ? def.confined ?? [] : fit === 'face' ? [] : null;
}

/**
 * Reactions that suit a base posture or body (null = unknown posture: every reaction). A lying or boxed body gets the
 * ones that still move it (look around, the head-only cough; on its back also the lying ones).
 */
export function compatibleReactions(body: Posture | null | ReactionBody, nearbyOnly = false): ReactionDef[] {
  return REACTIONS.filter((r) => (!nearbyOnly || r.nearby) && (reactionLayers(r, body)?.length ?? 0) > 0);
}

/** The Face row clip id of an expression, and back. */
export const faceClipId = (expression: ExpressionId): string => `face.${expression}`;
export const faceExpression = (clipId: string): ExpressionId | null =>
  clipId.startsWith('face.') && !clipId.startsWith('face.unit.') ? (clipId.slice(5) as ExpressionId) : null;

/** Default clip lengths when the manifest is not loaded (seconds, at speed 1). */
const FALLBACK_LENGTH = 3;

export interface ReactionBlocks {
  /** One block per layer the reaction plays on, plus its expression on the Face row. */
  entries: Array<{ layer: TimelineLayer; block: ClipBlock }>;
  /** End of the reaction (seconds). */
  end: number;
}

/**
 * The blocks of one reaction starting at `start`: the clip on each of its layers (one-shot, 0.25 s blend in, 0.35 s
 * blend out; `hold` reactions run to the end of the timeline and do not blend out) and the expression on the Face row
 * over the same span (weight = the expression amount). `newId` makes block ids. Follow-up #44: `layers` replaces the
 * reaction's own rows (`reactionLayers` for the body; [] = only the expression).
 */
export function reactionBlocks(def: ReactionDef, start: number, o: {
  clipDuration: number | null; timelineDuration: number; newId: () => string; layers?: readonly TimelineLayer[];
}): ReactionBlocks {
  const d = Math.max(0.1, (o.clipDuration ?? FALLBACK_LENGTH) / def.speed);
  const s = Math.max(0, Math.min(start, o.timelineDuration - 0.1));
  const length = Math.max(0.1, def.hold ? o.timelineDuration - s : Math.min(d, o.timelineDuration - s));
  const entries: ReactionBlocks['entries'] = (o.layers ?? def.layers).map((layer) => ({
    layer,
    block: {
      id: o.newId(), clipId: def.clipId, start: s, length, speed: def.speed, offset: 0, weight: 1,
      blendIn: Math.min(0.25, length / 2), blendOut: def.hold ? 0 : Math.min(0.35, length / 2), loop: false,
    },
  }));
  const faceLength = def.hold ? Math.min(length, Math.max(d + 1, 2)) : length;
  entries.push({
    layer: 'face',
    block: {
      id: o.newId(), clipId: faceClipId(def.expression.id), start: s, length: faceLength, speed: 1, offset: 0,
      weight: def.expression.amount, blendIn: Math.min(0.2, faceLength / 2), blendOut: Math.min(0.5, faceLength / 2), loop: true,
    },
  });
  return { entries, end: s + length };
}

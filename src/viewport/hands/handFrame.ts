// The finger inputs of a character from the document (SPEC §43.2, QR2): the Feet and hands settings (natural fingers
// on, the per-hand pose override) and the grips of the prank props it holds (spray can, air freshener, the gas mask's
// hose end held in a hand). Follow-up #45 (SPEC §49.3): grips from step keys are time-aware: a hand grips only while
// the key sampled at t puts the item in that hand (a hose end, a carried gas mask until it is on the face, and any kind
// another module registers with `registerHandKeys`, e.g. the leash's handle); a held prank prop (spray can) lets go
// while its `prop.visible` keys hide it. Cached per document. No React.
import type { HandFrame } from '../../animation/hands/handLayer.ts';
import { type GripKind, gripFor } from '../../animation/hands/grips.ts';
import { limbsOf } from '../../animation/limbs.ts';
import type { Keyframe } from '../../animation/timeline/model.ts';
import { PROP_VISIBLE_PARAM } from '../../animation/timeline/rows/propRows.ts';
import { sampleNumber } from '../../animation/timeline/sample.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { type HoseEndKey, ON_MOVE, sampleEnd } from '../../interaction/pranks/gasMask/model.ts';

type Side = 'l' | 'r';

/** Step keys that may put an item in a character's hand (bone targets `hand_l` / `hand_r`), with the grip it takes. */
export interface HandKeySource {
  grip: GripKind;
  keys: readonly HoseEndKey[];
  /** The item leaves the hand at this time whatever the keys say (a carried mask going on the face), if set. */
  until?: number;
}

/** Lists timed hand sources of a document (called once per document change). */
export type HandKeyProvider = (doc: SceneDoc) => Iterable<HandKeySource>;

/** The built-in sources: hose ends (a firm wrap) and gas masks carried before they go on (a wide soft hold). */
function* builtIn(doc: SceneDoc): Iterable<HandKeySource> {
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'prop' || !e.prank) continue;
    if (e.prank.kind === 'hoseend' && e.prank.hose?.keys.length) yield { grip: 'hose', keys: e.prank.hose.keys };
    const mask = e.prank.kind === 'gasmask' ? e.prank.mask : undefined;
    if (mask?.carry?.length && mask.onAt != null) yield { grip: 'pillow', keys: mask.carry, until: mask.onAt + ON_MOVE / 2 };
  }
}

const providers: HandKeyProvider[] = [builtIn];

/**
 * Registers another kind of timed hand item, without touching the grip logic: `registerHandKeys((doc) => [{ grip:
 * 'hose', keys: leash.keys }])`. Call it once at module load; the same provider is never added twice.
 */
export function registerHandKeys(provider: HandKeyProvider): void {
  if (!providers.includes(provider)) providers.push(provider);
  cache = { doc: null, chars: new Map() };
}

/** Which hand a bone-target key puts the item in for a character (null: not this character's hand). */
const handOf = (key: HoseEndKey['target'], id: Id): Side | null =>
  key.type === 'bone' && key.characterId === id && /^hand_[lr]$/.test(key.bone) ? (key.bone.endsWith('_l') ? 'l' : 'r') : null;

/** True when a timed source holds the item in `side` at t (any key on that hand when t is not given). */
export function sourceHolds(source: HandKeySource, id: Id, side: Side, t?: number): boolean {
  if (t === undefined) return source.keys.some((k) => handOf(k.target, id) === side);
  if (source.until !== undefined && t >= source.until) return false;
  return handOf(sampleEnd(source.keys, t).target, id) === side;
}

interface CharacterHands {
  frame: Omit<HandFrame, 'grip'> | null;
  /** Grips of the props held by a holder socket (static). */
  fixed: Record<Side, GripKind | null>;
  /** The `prop.visible` keys of each hand's held prop: it lets go while keyed hidden. */
  shown: Record<Side, readonly Keyframe<number>[] | null>;
  /** Timed sources with a key on one of this character's hands. */
  timed: HandKeySource[];
  /** Frames handed out, by grip pair (the same object while the grips are the same). */
  frames: Map<string, HandFrame>;
}

let cache: { doc: SceneDoc | null; chars: Map<Id, CharacterHands> } = { doc: null, chars: new Map() };

function handsOf(doc: SceneDoc, id: Id): CharacterHands {
  if (cache.doc !== doc) cache = { doc, chars: new Map() };
  let hands = cache.chars.get(id);
  if (hands) return hands;
  const entity = doc.entities[id];
  const fixed: Record<Side, GripKind | null> = { l: null, r: null };
  const shown: Record<Side, readonly Keyframe<number>[] | null> = { l: null, r: null };
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'prop' || !e.prank?.holder || e.prank.holder.characterId !== id) continue;
    const side = e.prank.holder.socket === 'hand_l' ? 'l' : e.prank.holder.socket === 'hand_r' ? 'r' : null;
    if (!side) continue;
    fixed[side] = gripFor({ prank: e.prank.kind }) ?? 'cup';
    const keys = doc.timeline.tracks[e.id]?.params?.[PROP_VISIBLE_PARAM];
    shown[side] = keys?.length ? keys : null;
  }
  const timed: HandKeySource[] = [];
  for (const provider of providers) for (const source of provider(doc)) if (source.keys.some((k) => handOf(k.target, id) !== null)) timed.push(source);
  let frame: CharacterHands['frame'] = null;
  if (entity?.kind === 'character') {
    const limbs = limbsOf(entity);
    frame = { fingers: limbs.fingers, pose: { l: limbs.handPose.l === 'auto' ? null : limbs.handPose.l, r: limbs.handPose.r === 'auto' ? null : limbs.handPose.r } };
  }
  hands = { frame, fixed, shown, timed, frames: new Map() };
  cache.chars.set(id, hands);
  return hands;
}

/**
 * The grip of what each hand of a character holds at t (null: nothing). Without `t`, an item keyed into a hand at any
 * time counts (the pose audit's old behaviour).
 */
export function heldGrips(doc: SceneDoc, id: Id, t?: number): Record<Side, GripKind | null> {
  const hands = handsOf(doc, id);
  const out: Record<Side, GripKind | null> = { l: hands.fixed.l, r: hands.fixed.r };
  if (t !== undefined) {
    for (const side of ['l', 'r'] as const) if ((sampleNumber(hands.shown[side] ?? undefined, t, 'step') ?? 1) < 0.5) out[side] = null;
  }
  for (const source of hands.timed) {
    for (const side of ['l', 'r'] as const) if (out[side] === null && sourceHolds(source, id, side, t)) out[side] = source.grip;
  }
  return out;
}

/** The hand frame of a character at scene time t (null for imported or missing ones). */
export function handFrameOf(doc: SceneDoc, id: Id, t?: number): HandFrame | null {
  const hands = handsOf(doc, id);
  if (!hands.frame) return null;
  const grip = heldGrips(doc, id, t);
  const key = `${grip.l}|${grip.r}`;
  let frame = hands.frames.get(key);
  if (!frame) hands.frames.set(key, (frame = { ...hands.frame, grip }));
  return frame;
}

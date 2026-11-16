// Follow-up #60 (asked for in chat): passes over every prank template as `npm run templates` writes it (after the
// calm passes of tools/calmFilms.ts).
// (1) Hair: "all characters must have long hair, not buns". Every woman wears long hair: loose long hair, long waves, a
// braid or a ponytail; a bun or a short cut becomes loose long hair. The men are no longer bald ("add hairs to the
// guy because he's bald"): a short cut close to the head (short, side part, slicked), so it stays inside the head boxes.
// (2) Face-sitting: "the face should be really buried ... the girl a little bit forward than it is now, so the face is
// really between the back hips and not under". On every face seat (the auto frame on his spine_01 or his head bone)
// she sits FORWARD m further in her facing (her seat point passes his face, so his face lands under the back of her
// hips) and DEEPER m lower, the keyed seat heights while she is on his face included.
// (3) The fart sounds stay natural in slow motion: the scene audio no longer follows the slow motion (at half speed a
// recording drops an octave and sounds like a meme).
// (4) Follow-up #62: "all eyes must be brown, no blue or any other color". The cast (tools/cast) is brown at the source;
// this pass is the guard: an iris that is not one of the shipped browns becomes the canonical brown.
import type { Attachment } from '../src/interaction/attachment/model.ts';
import { BROWN_EYES, isBrownEye } from '../src/character/head/params.ts';
import type { CharacterEntity, SceneDoc } from '../src/document/types.ts';

/** How much further forward (m, in her facing) and how much lower (m) she sits on his face. */
export const FACE_FORWARD = 0.07;
export const FACE_DEEPER = 0.04;

/**
 * Long hair for the women: a bun, a short cut or a style made only for the men becomes one of these. Follow-up #61: only
 * styles with a women's model (`hair.long_waves` and `hair.low_ponytail` have only a men's one, so the women given them
 * rendered bald: "there are GIRL characters that are BALD").
 */
export const LONG_HAIR = ['hair.long', 'hair.braid', 'hair.ponytail'] as const;
const LONG_OK = new Set<string>(LONG_HAIR);
/**
 * Short cuts close to the head for the men. Follow-up #65: not `hair.slicked` (thin combed-back cards: from the side or
 * above, a man's head tilted back read as bald from the forehead to the crown, "half bald"); the men it fell to wear
 * the short cut (POOL keeps everyone else's pick).
 */
export const SHORT_HAIR = ['hair.short', 'hair.side_part'] as const;
const POOL = ['hair.short', 'hair.side_part', 'hair.short'] as const;

const hash = (s: string): number => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

export function hairFor(c: CharacterEntity): string | null {
  const style = c.hair.styleId;
  if (c.source.sex === 'female') return style && LONG_OK.has(style) ? style : LONG_HAIR[hash(c.id) % 2]!;
  return style && (SHORT_HAIR as readonly string[]).includes(style) ? style : POOL[hash(c.id) % POOL.length]!;
}

export function longHair(doc: SceneDoc): void {
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'character' || e.source.type !== 'builtin') continue;
    e.hair = { ...e.hair, styleId: hairFor(e) };
  }
}

/** Brown eyes on every character (follow-up #62): a shipped brown stays, anything else becomes the canonical brown. */
export function brownEyes(doc: SceneDoc): void {
  for (const e of Object.values(doc.entities)) {
    if (e.kind === 'character' && !isBrownEye(e.head.eyes)) e.head = { ...e.head, eyes: BROWN_EYES };
  }
}

/** A seat on a man's face: sitting on a character on the auto frame on his spine_01 (the floor or a bed) or his head. */
export function isFaceSeat(a: Attachment | null | undefined): a is Attachment {
  const bone = a?.autoFrame?.bone;
  return !!a && a.target.type === 'character' && a.pose === 'sit' && (bone === 'spine_01' || bone === 'head');
}

export function buryFaces(doc: SceneDoc): void {
  const done = new WeakSet<Attachment>();
  const move = (a: Attachment): void => {
    if (done.has(a)) return;
    done.add(a);
    const yaw = ((a.rotationDeg?.yaw ?? 0) * Math.PI) / 180;
    const [sx, cz] = [Math.sin(yaw), Math.cos(yaw)];
    const ahead = Math.max(0, FACE_FORWARD - (a.offset[0] * sx + a.offset[2] * cz));
    const r = (v: number): number => Math.round(v * 10000) / 10000;
    a.offset = [r(a.offset[0] + sx * ahead), r(a.offset[1] - FACE_DEEPER), r(a.offset[2] + cz * ahead)];
  };
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'character') continue;
    const track = doc.timeline.tracks[e.id];
    const keys = [...(track?.attachKeys ?? [])].sort((a, b) => a.t - b.t);
    // The spans she sits on a face: from the entity's own seat (before the first key) and from each face seat key.
    const spans: Array<[number, number]> = [];
    if (isFaceSeat(e.attachment)) spans.push([-Infinity, keys[0]?.t ?? Infinity]);
    keys.forEach((k, i) => {
      if (isFaceSeat(k.value.attachment)) spans.push([k.t, keys[i + 1]?.t ?? Infinity]);
    });
    if (!spans.length) continue;
    if (isFaceSeat(e.attachment)) move(e.attachment);
    for (const k of keys) if (isFaceSeat(k.value.attachment)) move(k.value.attachment);
    for (const k of track?.params?.['attachment.offset.y'] ?? []) {
      if (spans.some(([a, b]) => k.t >= a - 1e-6 && k.t < b - 1e-6)) k.value = Math.round((k.value - FACE_DEEPER) * 10000) / 10000;
    }
  }
}

export function naturalSlowmo(doc: SceneDoc): void {
  doc.timeline.pitchFollowsSlowmo = false;
}

export function filmLook(doc: SceneDoc): void {
  longHair(doc);
  brownEyes(doc);
  buryFaces(doc);
  naturalSlowmo(doc);
}

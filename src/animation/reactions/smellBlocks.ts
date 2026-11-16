// QR7 (SPEC §43.7): a smell reaction as derived timeline blocks (never stored until converted), like QR6's performance:
//   - the body on the Additive row: `smell.<kind>` carrying its plan (`ClipBlock.smell.body`), posed by the FartRig;
//   - reaction clips on Upper + Head (cover, fan, cough, gag, laugh) or Base (step away, jump up) from the P2 pool,
//     when the clip is installed and suits the posture (posture-safe characters never get Base clips);
//   - the face on the Face row (sniff, nose wrinkle units, disgust, holding breath, eyes shut);
//   - the comic extras (extras.ts): `smell.green`, `smell.tears`, `smell.cross` and `smell.lines` markers on the
//     Additive row (the skin, the eyes, the gaze and the head's stink lines read them), the hair on the Hair row and the
//     dazed sway as a body block.
// Ids `sm~<event>~<character>~<part>`; a stored block whose `smell.eventId` is the event's (converted) keeps the
// derived reaction of that event away for that character. Pure.
// Follow-up #44: a pool clip plays only on a body it suits whole (pool.ts reactionFit): a lying or boxed body (its
// standing-authored arms would dive the trunk or reach into the box) gets the posture-safe smell bodies instead.
import type { Posture } from '../../assets/manifest.ts';
import { unitClipId } from '../../character/head/units.ts';
import type { ExpressionId } from '../../document/types.ts';
import type { PoseFamily } from '../fartPerformance/styles.ts';
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';
import { extraBlocks } from './extras.ts';
import type { LadderPick, SmellRung } from './ladder.ts';
import { SMELL_RUNGS } from './ladder.ts';
import { type Enclosure, faceClipId, reaction, reactionFit, type ReactionId } from './pool.ts';
import type { SmellExtra } from './settings.ts';
import { SMELL_BODY_LENGTH, type SmellBody, type SmellBodyKind } from './sniff.ts';

export type LayerBlocks = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

export const SMELL_CLIP_PREFIX = 'smell.';
export const isSmellClip = (clipId: string): boolean => clipId.startsWith(SMELL_CLIP_PREFIX);
export const smellClipId = (kind: string): string => `${SMELL_CLIP_PREFIX}${kind}`;
export const smellBlockId = (eventId: string, characterId: string, part: string): string => `sm~${eventId}~${characterId}~${part}`;
export const isDerivedSmell = (b: { id: string }): boolean => b.id.startsWith('sm~');

/** Timeline labels of the `smell.<kind>` blocks. */
export const SMELL_CLIP_LABELS: Readonly<Record<string, string>> = {
  notice: 'notices', wrinkle: 'nose wrinkle', sniff: 'sniff check', hold: 'holding breath', gag: 'gag', daze: 'dazed sway',
  swoon: 'faints', green: 'green face', tears: 'watering eyes', cross: 'crossed eyes', lines: 'stink lines',
};

/** What a smell block carries (`ClipBlock.smell`): its event, and on a body block the plan. */
export interface SmellTag {
  eventId: string;
  body?: SmellBody;
}

export interface SmellPlan {
  eventId: string;
  characterId: string;
  /** Who farted (the turn aims at them). */
  sourceId: string;
  pick: LadderPick;
  /** When the cloud reaches the nose, and when the reaction starts (arrival + latency). */
  arrival: number;
  start: number;
  /** Seconds above the notice level (holding the breath lasts about that long). */
  exposed: number;
  family: PoseFamily;
  posture: Posture | null;
  /** Posture-safe: lying, resting on another character or shut in a box (no Base clips). */
  safe: boolean;
  seated: boolean;
  /** Follow-up #44: shut in a hollow prop (null: not; absent: unknown, the crouch family 'box' counts as shut in). */
  enclosed?: Enclosure | null;
  extras: readonly SmellExtra[];
  seed: number;
}

export interface SmellBlockOptions {
  hasClip: (clipId: string) => boolean;
  clipLength: (clipId: string) => number | null;
  timelineDuration: number;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export const rungIndex = (r: SmellRung): number => SMELL_RUNGS.indexOf(r);

/** Collects the blocks of one plan. */
class Builder {
  readonly layers: Partial<Record<TimelineLayer, ClipBlock[]>> = {};
  constructor(private readonly plan: SmellPlan, private readonly o: SmellBlockOptions) {}

  private push(layer: TimelineLayer, part: string, clipId: string, start: number, length: number, extra: Partial<ClipBlock> = {}): ClipBlock | null {
    const end = this.o.timelineDuration;
    const s = r3(Math.max(0, start));
    const len = r3(Math.min(length, end - s));
    if (len < 0.1) return null;
    const b: ClipBlock = {
      id: smellBlockId(this.plan.eventId, this.plan.characterId, part), clipId, start: s, length: len, speed: 1, offset: 0, weight: 1,
      blendIn: Math.min(0.25, len / 2), blendOut: Math.min(0.35, len / 2), loop: false, ...extra, smell: { eventId: this.plan.eventId, ...(extra.smell ?? {}) },
    };
    (this.layers[layer] ??= []).push(b);
    return b;
  }

  body(part: string, kind: SmellBodyKind, start: number, length: number, scale: number): void {
    const body: SmellBody = {
      kind, family: this.plan.family, scale: r3(scale), length: r3(length), seed: this.plan.seed,
      ...(kind === 'notice' || kind === 'sniff' || kind === 'wrinkle' ? { target: this.plan.sourceId } : {}),
    };
    const b = this.push('additive', part, smellClipId(kind), start, length, { blendIn: 0, blendOut: Math.min(0.3, length / 3) });
    if (b) b.smell = { eventId: this.plan.eventId, body: { ...body, length: b.length < length ? b.length : body.length } };
  }

  face(part: string, face: ExpressionId | { unit: string }, start: number, length: number, weight: number, blend: [number, number] = [0.15, 0.35]): void {
    const clipId = typeof face === 'string' ? faceClipId(face) : unitClipId(face.unit as Parameters<typeof unitClipId>[0]);
    this.push('face', part, clipId, start, length, {
      loop: true, weight: r3(Math.max(0, Math.min(1, weight))), blendIn: Math.min(blend[0], length / 2), blendOut: Math.min(blend[1], length / 2),
    });
  }

  marker(part: string, kind: string, start: number, length: number, weight: number, blend: [number, number]): void {
    this.push('additive', part, smellClipId(kind), start, length, { weight: r3(Math.max(0, Math.min(1, weight))), blendIn: blend[0], blendOut: blend[1] });
  }

  hair(part: string, clipId: string, start: number, length: number, weight: number): void {
    this.push('hair', part, clipId, start, length, { weight: r3(Math.max(0, Math.min(1, weight))), blendIn: 0.1, blendOut: 0.6 });
  }

  /** A P2 pool reaction (its layers), if installed and suited to the body whole; returns its end or null. */
  clip(part: string, id: ReactionId, start: number, weight: number): number | null {
    const def = reaction(id);
    if (!def || !this.o.hasClip(def.clipId)) return null;
    const { posture, family, enclosed } = this.plan;
    if (reactionFit(def, { posture, family, enclosed }) !== 'full') return null;
    if (this.plan.safe && def.layers.includes('base')) return null;
    const own = this.o.clipLength(def.clipId) ?? 3;
    const d = Math.max(0.3, own / def.speed);
    const length = def.hold ? Math.max(d, this.o.timelineDuration - start) : d;
    let end: number | null = null;
    for (const layer of def.layers) {
      const b = this.push(layer, `${part}${layer[0]}`, def.clipId, start, length, {
        speed: def.speed, weight: r3(Math.min(1, weight)), blendIn: 0.25, blendOut: def.hold ? 0 : 0.35,
      });
      if (b) end = b.start + Math.min(b.length, d);
    }
    return end;
  }
}

/** The derived blocks of one smell reaction, by layer. */
export function smellBlocks(plan: SmellPlan, o: SmellBlockOptions): LayerBlocks {
  const b = new Builder(plan, o);
  const { pick } = plan;
  const s = plan.start;
  const k = pick.intensity;
  const w = Math.min(1, 0.55 + 0.35 * k);
  let end = s + 2;
  switch (pick.action) {
    case 'notice':
      b.body('body', 'notice', s, SMELL_BODY_LENGTH.notice, 0.8 * k);
      b.face('f0', 'expr_sniff', s, 1.6, 0.45 + 0.25 * k);
      end = s + SMELL_BODY_LENGTH.notice;
      break;
    case 'wrinkle':
      b.body('body', 'wrinkle', s, SMELL_BODY_LENGTH.wrinkle, k);
      b.face('f0', 'expr_sniff', s, 0.7, 0.6, [0.1, 0.2]);
      b.face('f1', 'expr_disgusted', s + 0.4, 2.1, 0.5 + 0.3 * k);
      b.face('f2', { unit: 'noseSneerLeft' }, s + 0.2, 2, 0.55 + 0.3 * k);
      b.face('f3', { unit: 'noseSneerRight' }, s + 0.2, 2, 0.5 + 0.3 * k);
      end = s + SMELL_BODY_LENGTH.wrinkle;
      break;
    case 'gag':
      b.face('f0', 'expr_stink_shut', s, 0.9, 0.75, [0.08, 0.3]);
      b.face('f1', 'expr_disgusted', s + 0.6, 2.4, 1);
      b.body('body', 'gag', s, SMELL_BODY_LENGTH.gag, k);
      end = b.clip('c', 'gag', s + 0.2, w) ?? s + SMELL_BODY_LENGTH.gag;
      break;
    case 'cough':
      b.face('f0', 'expr_stink_shut', s, 0.6, 0.6, [0.08, 0.25]);
      b.face('f1', 'expr_disgusted', s + 0.4, 2.6, 0.7 + 0.2 * k);
      end = b.clip('c', 'cough', s, w) ?? fallbackBody(b, s, k, 'gag');
      break;
    case 'fan': {
      b.face('f0', 'expr_disgusted', s, 3, 0.85);
      b.body('body', 'wrinkle', s, SMELL_BODY_LENGTH.wrinkle, 0.6 * k);
      end = b.clip('c', 'wave_face', s + 0.1, w) ?? b.clip('c', 'cover_nose', s + 0.1, w) ?? s + SMELL_BODY_LENGTH.wrinkle;
      break;
    }
    case 'flee': {
      b.face('f0', 'expr_disgusted', s, 3, 0.9);
      const id: ReactionId = plan.seated ? 'jump_up' : 'step_away';
      end = b.clip('c', id, s, 1) ?? b.clip('c', 'wave_face', s, w) ?? fallbackBody(b, s, k, 'wrinkle');
      if (plan.seated) b.face('f1', 'expr_surprised', s - 0.1, 0.5, 0.8, [0.05, 0.2]);
      break;
    }
    case 'faint': {
      b.face('f0', 'expr_stink_shut', s, 1.4, 0.9, [0.1, 0.3]);
      const hold = Math.min(8, Math.max(3, o.timelineDuration - s - 1.4));
      b.face('f1', 'expr_eyes_closed', s + 1.2, hold, 0.95, [0.3, 0.8]);
      const clip = plan.seated ? b.clip('c', 'faint', s + 0.3, 1) : null;
      if (clip === null) {
        if (plan.family === 'stand') b.body('body', 'swoon', s, Math.min(8, Math.max(4, hold)), k);
        else b.body('body', 'daze', s, Math.min(6, hold), 1.2 * k);
      }
      end = s + 1.4 + hold;
      break;
    }
    case 'hold': {
      const length = Math.min(5.5, Math.max(2.2, plan.exposed + 0.8));
      b.body('body', 'hold', s, length, k);
      b.marker('flush', 'hold', s, length, Math.min(1, 0.5 + 0.4 * k), [0.6, 0.6]);
      b.face('f0', 'expr_hold_breath', s, length - 0.3, 0.85 + 0.15 * Math.min(1, k), [0.25, 0.2]);
      b.face('f1', 'expr_disgusted', s + length - 0.4, 1.6, 0.65);
      end = s + length;
      break;
    }
    case 'investigate': {
      b.body('body', 'sniff', s, SMELL_BODY_LENGTH.sniff, Math.max(0.8, k));
      b.face('f0', 'expr_sniff', s + 0.5, 1.0, 0.8, [0.2, 0.1]);
      b.face('f1', { unit: 'noseSneerLeft' }, s + 0.7, 0.75, 0.7, [0.1, 0.1]);
      b.face('f2', { unit: 'noseSneerRight' }, s + 0.7, 0.75, 0.7, [0.1, 0.1]);
      b.face('f3', { unit: 'eyeSquintLeft' }, s + 0.6, 0.85, 0.5, [0.15, 0.1]);
      b.face('f4', { unit: 'eyeSquintRight' }, s + 0.6, 0.85, 0.5, [0.15, 0.1]);
      b.face('f5', 'expr_stink_shut', s + 1.4, 0.9, 0.9, [0.06, 0.3]);
      b.face('f6', 'expr_disgusted', s + 2.1, 1.6, 0.75);
      end = s + SMELL_BODY_LENGTH.sniff;
      // A strong one: the sniff check ends in a cough.
      if (rungIndex(pick.rung) >= 2) end = Math.max(end, b.clip('c', 'cough', s + 1.75, w) ?? end);
      break;
    }
    case 'laugh':
      b.face('f0', 'expr_sniff', s, 0.5, 0.5, [0.1, 0.15]);
      b.face('f1', 'expr_laugh', s + 0.35, 2.6, 0.9);
      end = b.clip('c', 'laugh_point', s + 0.3, w) ?? s + 2.5;
      if (end === s + 2.5) b.body('body', 'notice', s, SMELL_BODY_LENGTH.notice, 0.6);
      break;
  }
  extraBlocks(b, plan, end);
  const out: LayerBlocks = {};
  for (const [layer, list] of Object.entries(b.layers) as Array<[TimelineLayer, ClipBlock[]]>) {
    if (list.length) out[layer] = list.sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
  }
  return out;
}

/** The body alone when the reaction's clip is missing or does not suit the posture. */
function fallbackBody(b: Builder, s: number, k: number, kind: SmellBodyKind): number {
  b.body('body', kind, s, SMELL_BODY_LENGTH[kind], k);
  return s + SMELL_BODY_LENGTH[kind];
}

export type SmellBuilder = Builder;

/** Merges derived blocks into the character's rows (sorted by start; the same object when there are none). */
export function withSmell(layers: LayerBlocks | null | undefined, extra: LayerBlocks | null): LayerBlocks | null | undefined {
  if (!extra || Object.keys(extra).length === 0) return layers;
  const out: LayerBlocks = { ...(layers ?? {}) };
  for (const [layer, list] of Object.entries(extra) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
    if (!list.length) continue;
    out[layer] = [...(out[layer] ?? []), ...list].sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
  }
  return out;
}

/** Events whose reaction on this character the user converted (a stored block keeps its `smell.eventId`). */
export function convertedSmell(layers: LayerBlocks | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(layers ?? {})) for (const b of list ?? []) if (b.smell && !isDerivedSmell(b)) out.add(b.smell.eventId);
  return out;
}

/** "Convert to editable": stored copies of a reaction's blocks with fresh ids. */
export function editableSmell(layers: LayerBlocks, newId: () => string): Array<{ layer: TimelineLayer; block: ClipBlock }> {
  const out: Array<{ layer: TimelineLayer; block: ClipBlock }> = [];
  for (const [layer, list] of Object.entries(layers) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
    for (const blk of list) out.push({ layer, block: { ...blk, id: newId() } });
  }
  return out;
}

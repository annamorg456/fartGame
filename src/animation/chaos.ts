// Chaos helper (SPEC §30.5, L2): for some characters and a time range, fills the upper, head and additive layer rows
// (plus matching expressions on the Face row) with random actions that suit each character's base posture: flailing,
// laughing, pointing, clapping, looking around, head shakes and a jittery additive "struggle", with seeded start
// offsets, speeds, lengths and gaps so no two characters move in sync. Blocks that are not chaos blocks stay: chaos
// only fills the free time on each row. The base layer is never touched, so seated, lying and stacked characters stay
// where they are (the upper/head/additive masks never move the root, pelvis or legs, §30.1). Follow-up #44: only clips
// the library has, and nothing that swings the arms or reaches the face inside a box (the body in a hollow prop), or
// turns the head or reaches the face with the head in a head box. Seeded and pure: the same seed gives the same result;
// the app turns the plan into one undo step and Reroll uses a new seed.
import type { Posture } from '../assets/manifest.ts';
import type { ExpressionId } from '../document/types.ts';
import { hash01 } from '../particles/hash.ts';
import { faceClipId } from './reactions/pool.ts';
import type { ClipBlock, TimelineLayer } from './timeline/model.ts';

export type ChaosLayer = 'upper' | 'head' | 'additive' | 'face';
export const CHAOS_LAYERS: readonly ChaosLayer[] = ['upper', 'head', 'additive', 'face'];
/** Rows that get actions of their own (the Face row follows the upper actions). */
const ACTION_ROWS = ['upper', 'head', 'additive'] as const;
type ActionRow = (typeof ACTION_ROWS)[number];

type Range = readonly [number, number];

export interface ChaosAction {
  id: string;
  label: string;
  row: ActionRow;
  clipId: string;
  /** Loops wrap inside a block of a random length; one-shots play once (at most to the end of their gap). */
  loop: boolean;
  speed: Range;
  /** Block length range for loops (seconds). */
  length?: Range;
  weight: Range;
  /** Relative pick weight. */
  pick: number;
  /** Base postures it suits when the clip metadata is not loaded (§30.3). */
  bases: readonly Posture[];
  expression?: { id: ExpressionId; amount: Range };
  /** Follow-up #44: what it moves besides the row's bones: the arms swing wide, or a hand comes to the face. */
  reach?: 'arms' | 'face';
}

const UPRIGHT: readonly Posture[] = ['stand', 'sit', 'kneel', 'stacked'];
const MOST: readonly Posture[] = ['stand', 'sit', 'kneel', 'lie_back', 'stacked'];
const ALL: readonly Posture[] = ['stand', 'sit', 'kneel', 'lie_back', 'lie_front', 'lie_side', 'stacked'];

export const CHAOS_ACTIONS: readonly ChaosAction[] = [
  // Upper body: flail (waving played fast), laugh, point, clap, waves. The face reactions are standing-authored: not on
  // lying bodies (their trunk and arms would go through the floor).
  { id: 'flail', label: 'Flail', row: 'upper', clipId: 'clip.waving', loop: true, speed: [1.6, 2], length: [1.2, 2.6],
    weight: [0.85, 1], pick: 3, bases: UPRIGHT, expression: { id: 'expr_surprised', amount: [0.55, 0.95] }, reach: 'arms' },
  { id: 'flail_face', label: 'Frantic fanning', row: 'upper', clipId: 'clip.react_wave_face', loop: false, speed: [1.3, 1.8],
    weight: [0.85, 1], pick: 1.5, bases: UPRIGHT, expression: { id: 'expr_disgusted', amount: [0.5, 0.8] }, reach: 'face' },
  { id: 'laugh', label: 'Laugh', row: 'upper', clipId: 'clip.laughing', loop: true, speed: [0.9, 1.35], length: [1.6, 3.2],
    weight: [0.85, 1], pick: 3, bases: UPRIGHT, expression: { id: 'expr_laugh', amount: [0.8, 1] }, reach: 'arms' },
  { id: 'laugh_point', label: 'Laugh pointing', row: 'upper', clipId: 'clip.react_laugh_point', loop: false, speed: [0.9, 1.25],
    weight: [0.9, 1], pick: 2.5, bases: UPRIGHT, expression: { id: 'expr_laugh', amount: [0.85, 1] }, reach: 'face' },
  { id: 'point', label: 'Point', row: 'upper', clipId: 'clip.point', loop: false, speed: [0.9, 1.3],
    weight: [0.9, 1], pick: 2, bases: UPRIGHT, expression: { id: 'expr_surprised', amount: [0.4, 0.8] }, reach: 'arms' },
  { id: 'clap', label: 'Clap', row: 'upper', clipId: 'clip.clap', loop: false, speed: [1, 1.45],
    weight: [0.85, 1], pick: 1.5, bases: UPRIGHT, expression: { id: 'expr_laugh', amount: [0.6, 0.9] }, reach: 'arms' },
  { id: 'wave', label: 'Wave', row: 'upper', clipId: 'clip.wave_once', loop: false, speed: [1.1, 1.6],
    weight: [0.85, 1], pick: 1, bases: UPRIGHT, expression: { id: 'expr_smile', amount: [0.6, 1] }, reach: 'arms' },
  // Head: look around (one-shot and the idle loop played fast), shake, nod (a head nod, not the nod_yes arm cheer).
  { id: 'look_around', label: 'Look around', row: 'head', clipId: 'clip.react_look_around', loop: false, speed: [0.9, 1.4],
    weight: [0.85, 1], pick: 3, bases: ALL },
  { id: 'look_around_fast', label: 'Look around (fast)', row: 'head', clipId: 'clip.idle_look_around', loop: true, speed: [1.4, 2],
    length: [1.5, 3], weight: [0.8, 1], pick: 2, bases: MOST },
  { id: 'shake', label: 'Head shake', row: 'head', clipId: 'clip.shake_no', loop: true, speed: [1, 1.7], length: [0.9, 2],
    weight: [0.7, 1], pick: 1.5, bases: UPRIGHT },
  { id: 'nod', label: 'Nod', row: 'head', clipId: 'clip.nod', loop: false, speed: [1.1, 1.7],
    weight: [0.7, 1], pick: 1, bases: UPRIGHT },
  // Additive: struggle jitter (loops added on top at a low weight, fast), clenching hands.
  { id: 'jitter', label: 'Struggle jitter', row: 'additive', clipId: 'clip.laughing', loop: true, speed: [1.6, 2], length: [1, 2.6],
    weight: [0.3, 0.55], pick: 3, bases: ALL, reach: 'arms' },
  { id: 'jitter_arms', label: 'Arm jitter', row: 'additive', clipId: 'clip.waving', loop: true, speed: [1.7, 2], length: [0.8, 2],
    weight: [0.2, 0.4], pick: 2, bases: ALL, reach: 'arms' },
  { id: 'grip', label: 'Clench hands', row: 'additive', clipId: 'clip.hand_grip', loop: true, speed: [1.4, 2], length: [0.8, 1.8],
    weight: [0.6, 1], pick: 1, bases: ALL },
];

/** Pause between two actions on a row (seconds), and the first action's latest start after the range start. */
const GAPS: Readonly<Record<ActionRow, Range>> = { upper: [0.12, 0.7], head: [0.25, 1.1], additive: [0.5, 1.6] };
const FIRST_START: Readonly<Record<ActionRow, number>> = { upper: 0.9, head: 1.2, additive: 1.5 };
/** Shortest block chaos places (a gap shorter than this stays empty). */
export const MIN_CHAOS_BLOCK = 0.6;
const FALLBACK_LENGTH = 3;

export interface ChaosClipInfo {
  duration: number;
  compatibleBases: readonly Posture[];
}

/** Follow-up #44: what encloses a character (viewport/life/place.ts enclosureAt): its head (a head box) or its body. */
export type ChaosEnclosure = 'head' | 'body' | null;

export interface ChaosCharacter {
  id: string;
  /** Base posture at scene time t (null: unknown, every action allowed). */
  postureAt: (t: number) => Posture | null;
  /** What encloses the character at scene time t (absent: nothing). */
  enclosureAt?: (t: number) => ChaosEnclosure;
  /** Blocks that stay (not chaos blocks), per row: chaos fills the time around them. */
  busy?: Partial<Record<TimelineLayer, ReadonlyArray<{ start: number; length: number }>>>;
}

export interface ChaosOptions {
  start: number;
  end: number;
  seed: number;
  /** Rows to fill (absent = all four). */
  layers?: Partial<Record<ChaosLayer, boolean>>;
  /** Clip metadata from the manifest (absent: the pool's own lengths and bases; null for a clip: not installed, skipped). */
  clipInfo?: (clipId: string) => ChaosClipInfo | null;
  newId: () => string;
}

export interface ChaosEntry {
  characterId: string;
  layer: ChaosLayer;
  block: ClipBlock;
  /** The action it plays (the Face row: the upper action it goes with). */
  actionId: string;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const lerp = (range: Range, u: number): number => range[0] + (range[1] - range[0]) * u;
const ROW_CHANNEL: Readonly<Record<ActionRow, number>> = { upper: 11, head: 23, additive: 37 };
const GOLDEN = 0.6180339887;

/** True when the action suits the posture (null: unknown, allowed), by the clip metadata, else the pool's bases. */
export function chaosSuits(action: ChaosAction, posture: Posture | null, info?: ChaosClipInfo | null): boolean {
  if (posture === null) return true;
  return (info?.compatibleBases ?? action.bases).includes(posture);
}

/**
 * Follow-up #44: true when the action fits what encloses the character: inside a box nothing swings the arms or comes
 * to the face (they would go through its walls); with the head in a head box nothing turns the head or reaches the face.
 */
export function chaosFits(action: ChaosAction, enclosure: ChaosEnclosure): boolean {
  if (enclosure === 'body') return !action.reach;
  if (enclosure === 'head') return action.row !== 'head' && action.reach !== 'face';
  return true;
}

/**
 * The actions of a row that suit a posture and an enclosure. With clip metadata, only the clips the library has (a
 * clip added in a later library build stays out until it is installed).
 */
export function chaosPool(row: ActionRow, posture: Posture | null, clipInfo?: ChaosOptions['clipInfo'], enclosure: ChaosEnclosure = null): ChaosAction[] {
  return CHAOS_ACTIONS.filter((a) => {
    if (a.row !== row || !chaosFits(a, enclosure)) return false;
    const info = clipInfo?.(a.clipId);
    return (!clipInfo || !!info) && chaosSuits(a, posture, info);
  });
}

function pickWeighted(pool: readonly ChaosAction[], u: number): ChaosAction | undefined {
  const total = pool.reduce((s, a) => s + a.pick, 0);
  let x = u * total;
  for (const a of pool) {
    x -= a.pick;
    if (x < 0) return a;
  }
  return pool[pool.length - 1];
}

/** Free spans of [start, end] around the busy blocks. */
export function freeSpans(start: number, end: number, busy: ReadonlyArray<{ start: number; length: number }> = []): Array<[number, number]> {
  const sorted = busy.map((b) => [b.start, b.start + b.length] as const).filter(([a, b]) => b > start && a < end).sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  let cursor = start;
  for (const [a, b] of sorted) {
    if (a > cursor) out.push([cursor, Math.min(a, end)]);
    cursor = Math.max(cursor, b);
    if (cursor >= end) break;
  }
  if (cursor < end) out.push([cursor, end]);
  return out.filter(([a, b]) => b - a >= MIN_CHAOS_BLOCK);
}

function rowBlocks(c: ChaosCharacter, ci: number, slot: number, row: ActionRow, o: ChaosOptions): ChaosEntry[] {
  const out: ChaosEntry[] = [];
  const ch = ROW_CHANNEL[row];
  const h = (k: number, n: number): number => hash01(o.seed, ci * 7919 + k, ch * 16 + n);
  // Characters start at well-spread times (a golden-ratio sequence over a seeded shuffle of the characters, turned
  // by a seeded amount per row, plus a tiny jitter), so nobody moves in sync.
  const turn = hash01(o.seed, 0, ch);
  const stagger = (((slot * GOLDEN + turn) % 1) * 0.96 + 0.04 * h(0, 0)) * FIRST_START[row];
  let cursor = o.start + stagger;
  let prev: string | null = null;
  let k = 0;
  for (const [a, b] of freeSpans(o.start, o.end, c.busy?.[row])) {
    cursor = Math.max(cursor, a);
    while (b - cursor >= MIN_CHAOS_BLOCK && k < 500) {
      const pool = chaosPool(row, c.postureAt(cursor), o.clipInfo, c.enclosureAt?.(cursor) ?? null);
      const fresh = pool.length > 1 ? pool.filter((x) => x.id !== prev) : pool;
      const action = pickWeighted(fresh, h(k, 1));
      if (!action) { cursor += 0.5; k++; continue; }
      const info = o.clipInfo?.(action.clipId);
      const clipLength = Math.max(0.2, info?.duration ?? FALLBACK_LENGTH);
      const speed = r3(lerp(action.speed, h(k, 2)));
      const wanted = action.loop ? lerp(action.length ?? [1.5, 2.5], h(k, 3)) : clipLength / speed;
      const length = r3(Math.min(wanted, b - cursor));
      const blend = Math.min(action.loop ? 0.3 : 0.2, length / 3);
      out.push({
        characterId: c.id, layer: row, actionId: action.id,
        block: {
          id: o.newId(), clipId: action.clipId, start: r3(cursor), length, speed,
          offset: action.loop ? r3(h(k, 4) * clipLength) : 0, weight: r3(lerp(action.weight, h(k, 5))),
          blendIn: r3(blend), blendOut: r3(Math.min(0.35, length / 3)), loop: action.loop, chaos: { seed: o.seed },
        },
      });
      if (action.expression) {
        out.push({
          characterId: c.id, layer: 'face', actionId: action.id,
          block: {
            id: o.newId(), clipId: faceClipId(action.expression.id), start: r3(cursor), length, speed: 1, offset: 0,
            weight: r3(lerp(action.expression.amount, h(k, 6))), blendIn: r3(Math.min(0.2, length / 3)),
            blendOut: r3(Math.min(0.4, length / 3)), loop: true, chaos: { seed: o.seed },
          },
        });
      }
      prev = action.id;
      cursor += length + lerp(GAPS[row], h(k, 7));
      k++;
    }
  }
  return out;
}

/** True when a block overlaps one of the spans. */
const overlaps = (block: { start: number; length: number }, list: ReadonlyArray<{ start: number; length: number }> = []): boolean =>
  list.some((b) => block.start < b.start + b.length && b.start < block.start + block.length);

/** The chaos blocks for the characters over [start, end] (one list; the app dispatches it as one step). */
export function planChaos(characters: readonly ChaosCharacter[], o: ChaosOptions): ChaosEntry[] {
  if (!(o.end - o.start >= MIN_CHAOS_BLOCK)) return [];
  const on = (layer: ChaosLayer): boolean => o.layers?.[layer] !== false;
  const out: ChaosEntry[] = [];
  // A seeded shuffle of the characters gives each one its slot in the start stagger.
  const order = characters.map((_, i) => i).sort((a, b) => hash01(o.seed, a, 97) - hash01(o.seed, b, 97) || a - b);
  const slots = new Map(order.map((ci, slot) => [ci, slot]));
  characters.forEach((c, ci) => {
    for (const row of ACTION_ROWS) {
      if (!on(row)) continue;
      // Expressions go with the upper actions, unless the Face row is off or already has something there.
      for (const entry of rowBlocks(c, ci, slots.get(ci) ?? ci, row, o)) {
        if (entry.layer === 'face' && (!on('face') || overlaps(entry.block, c.busy?.face))) continue;
        out.push(entry);
      }
    }
  });
  return out;
}

/** A short summary of a plan ("6 characters · 41 actions"). */
export function chaosSummary(entries: readonly ChaosEntry[]): string {
  const people = new Set(entries.map((e) => e.characterId)).size;
  const actions = entries.filter((e) => e.layer !== 'face').length;
  return `${people} ${people === 1 ? 'character' : 'characters'} · ${actions} ${actions === 1 ? 'action' : 'actions'}`;
}

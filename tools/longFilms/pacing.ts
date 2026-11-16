// Follow-up #59 (asked for in chat): fart pacing for every long film. "There has to be a fart max every 10-15 seconds,
// unless there is a cut scene and movement", and the girls "must never fart at the same time ... but at random, separate
// times". Every fart a film lays down through LongFilm.fartBeat (and his answer through take) is recorded: who farted,
// on whom, into which box. When the film finishes, a gap of more than MAX_GAP seconds gets a fart from a recorded pair
// that sits exactly as it sat for that recorded fart (the same attach step value for her, him and the rider through the
// whole beat, nobody and no box moved by a transform key), at an uneven time, clear of every other fart's sound, a
// different girl than the last one when another is in place. A gap where nobody sits as they did for some fart (a walk,
// a seat change, a scene change) stays a gap.
import { clipEnd } from '../../src/audio/clips.ts';
import type { CharacterEntity, PropEntity, SceneDoc } from '../../src/document/types.ts';
import type { Kind, Take } from './kit.ts';

/** The longest wait between two farts while everybody sits still (s; follow-up #61: 8, was 15: "far less" time between farts). */
export const MAX_GAP = 8;
/** Two farts start at least this far apart (s), and a fart never starts before the last one's sound has ended. */
export const MIN_SEP = 3;
const QUIET = 0.15;
/** A filled fart starts this far from the farts around it (s): his answer to the last one has ended. */
const FILL_MIN = 5;
/** The beat around a filled fart (s): her strain before it, his answer after it. */
const BEFORE = 1.5;
const AFTER = 5.5;
/** How long a filled fart's sound may run (s): a long recording up to about 6.8 s, any other up to about 4 s. */
const LONG_SOUND = 7;
const SOUND = 4;

/** One fart a film laid down, and (once take ran) his answer to it. */
export interface FartRecord {
  t: number;
  girl: CharacterEntity;
  box?: PropEntity;
  kind: Kind;
  man: CharacterEntity | null;
  rider: CharacterEntity | null;
  take: Take | null;
  riderY: number;
}

export interface Fill { t: number; record: FartRecord; kind: Kind; take: Take | null }

/**
 * Follow-up #62: a film's own choice of a fill's kind and answer at `t` (`room`: seconds to the next fart); null or a
 * missing field keeps the default (the nearest scripted fart's mood). A 'long' one still needs room for its sound.
 */
export type FillChoice = (t: number, record: FartRecord, room: number) => { kind?: Kind; take?: Take | null } | null;

/** Every fart's time, whose track it is on and when its sound ends, in time order. */
export function fartTimes(doc: SceneDoc): Array<{ t: number; who: string; end: number }> {
  const ends = new Map<string, number>();
  for (const clip of doc.timeline.audio ?? []) {
    if (clip.linkedEventId) ends.set(clip.linkedEventId, Math.max(ends.get(clip.linkedEventId) ?? 0, clipEnd(clip, doc.imports)));
  }
  const out: Array<{ t: number; who: string; end: number }> = [];
  for (const [who, track] of Object.entries(doc.timeline.tracks)) {
    for (const e of track.events ?? []) if (e.kind === 'fart') out.push({ t: e.t, who, end: ends.get(e.id) ?? e.t + 1 });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Farts that come together (the second starts within MIN_SEP of the first or while a sound still plays): the check. */
export function closeFarts(doc: SceneDoc): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let busy = -Infinity;
  let last = -Infinity;
  for (const f of fartTimes(doc)) {
    if (f.t - last < MIN_SEP || f.t < busy + QUIET) out.push([last, f.t]);
    busy = Math.max(busy, f.end);
    last = f.t;
  }
  return out;
}

/** The attach step value in effect at `t` (JSON; '' before the first key: the entity's own placement, which holds). */
function stateAt(doc: SceneDoc, id: string, t: number): string {
  let value: unknown = null;
  for (const k of doc.timeline.tracks[id]?.attachKeys ?? []) {
    if (k.t > t + 1e-6) break;
    value = k.value;
  }
  return value === null ? '' : JSON.stringify(value);
}

/** True when nothing moves the entity from `from` to `to` (no transform key: a walk, a drag). */
function unmoved(doc: SceneDoc, id: string, from: number, to: number): boolean {
  return (doc.timeline.tracks[id]?.transformKeys ?? []).every((k) => k.t < from || k.t > to);
}

/** True when the character sits from `from` to `to` exactly as at `ref` (no key in between changes it), unmoved. */
function still(doc: SceneDoc, id: string, from: number, to: number, ref: string): boolean {
  if (stateAt(doc, id, from) !== ref || !unmoved(doc, id, from, to)) return false;
  return (doc.timeline.tracks[id]?.attachKeys ?? []).every((k) => k.t <= from || k.t > to || JSON.stringify(k.value) === ref);
}

/** The light kinds a filled fart takes (a silent film stays silent; no deadly ones: those belong to the script). */
const MIX: readonly Kind[] = ['puff', 'wet', 'sputter', 'squeak', 'puff', 'silent', 'wet', 'long'];
/** His answers turn within a family so the same one does not come twice in a row (when the film used both). */
const OTHER: Readonly<Record<Take, Take>> = { gag: 'protest', protest: 'gag', sniff: 'enjoy', enjoy: 'sniff', none: 'none' };

/** The fills of a film whose script ends at `end` (the freeze), seeded. */
export function planFills(doc: SceneDoc, records: readonly FartRecord[], end: number, seed: number, choose?: FillChoice): Fill[] {
  let x = (seed % 2147483646) + 1;
  const rand = (): number => (x = (x * 48271) % 2147483647) / 2147483647;
  const states = new Map<FartRecord, Array<[string, string]>>();
  for (const r of records) {
    const people = [r.girl, r.man, r.rider].filter((c): c is CharacterEntity => c !== null);
    states.set(r, [...new Set(people.map((c) => c.id))].map((id) => [id, stateAt(doc, id, r.t)]));
  }
  const inPlace = (r: FartRecord, t: number): boolean =>
    (states.get(r) ?? []).every(([id, ref]) => still(doc, id, t - BEFORE, t + AFTER, ref)) &&
    (!r.box || unmoved(doc, r.box.id, t - BEFORE, t + AFTER));
  const lastTake = new Map<string, Take>();
  const fills: Fill[] = [];
  const farts = fartTimes(doc);
  let last = { t: 0, who: '', end: 0 };
  let i = 0;
  for (;;) {
    const next = farts[i] ?? { t: end, who: '', end };
    if (next.t - last.t <= MAX_GAP) {
      if (i >= farts.length) break;
      last = next;
      i += 1;
      continue;
    }
    const pick = (t: number): FartRecord | null => {
      const ok = records.filter((r) => inPlace(r, t));
      if (!ok.length) return null;
      const fresh = ok.filter((r) => r.girl.id !== last.who);
      const pool = fresh.length ? fresh : ok;
      return pool[Math.floor(rand() * pool.length)] ?? null;
    };
    // Aim 9-13 s after the last fart; if nobody sits still there, the first moment after the move.
    const lo = Math.max(last.t + FILL_MIN, last.end + 0.4);
    const hi = Math.min(next.t - FILL_MIN, last.t + MAX_GAP - 0.5);
    const aim = Math.min(hi, Math.max(lo, last.t + 9 + rand() * 4));
    const tries: number[] = [];
    for (let d = 0; aim - d >= lo || aim + d <= hi; d += 0.25) {
      if (aim + d <= hi) tries.push(aim + d);
      if (d > 0 && aim - d >= lo) tries.push(aim - d);
    }
    for (let t = Math.max(lo, hi + 0.25); t <= next.t - FILL_MIN; t += 0.25) tries.push(t);
    let found: Fill | null = null;
    for (const t of tries) {
      const record = pick(t);
      if (!record) continue;
      found = { t: Math.round(t * 100) / 100, record, ...answer(record, t, next.t - t) };
      break;
    }
    if (!found) {
      if (i >= farts.length) break;
      last = next;
      i += 1;
      continue;
    }
    fills.push(found);
    last = { t: found.t, who: found.record.girl.id, end: found.t + (found.kind === 'long' ? LONG_SOUND : SOUND) };
  }
  return fills;

  /**
   * The kind and his answer: the nearest recorded fart of the same pair sets the mood (a silent film stays silent); a
   * long one only where its sound ends before the next fart.
   */
  function answer(record: FartRecord, t: number, room: number): { kind: Kind; take: Take | null } {
    const base = scripted(record, t, room);
    const own = choose?.(t, record, room) ?? null;
    if (!own) return base;
    let kind = own.kind ?? base.kind;
    if (kind === 'long' && room < LONG_SOUND + 0.5) kind = 'wet';
    return { kind, take: own.take === undefined ? base.take : own.take };
  }

  function scripted(record: FartRecord, t: number, room: number): { kind: Kind; take: Take | null } {
    const same = records.filter((r) => r.girl === record.girl && r.man === record.man && r.box === record.box);
    const near = same.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a), record);
    let kind: Kind = near.kind === 'silent' ? 'silent' : MIX[Math.floor(rand() * MIX.length)]!;
    if (kind === 'long' && room < LONG_SOUND + 0.5) kind = 'wet';
    if (!near.take || !record.man) return { kind, take: null };
    // Only an answer the film already gave him in this seat (inside the lying box he has no room for his arms).
    const key = record.man.id;
    const other = OTHER[near.take];
    let take = lastTake.get(key) === near.take && same.some((r) => r.take === other) ? other : near.take;
    // Follow-up #60: sniffing is the centre of the films: half the fills are a sniff where he has sniffed in this seat.
    if (take !== 'sniff' && same.some((r) => r.take === 'sniff' || r.take === 'enjoy') && rand() < 0.5) take = 'sniff';
    lastTake.set(key, take);
    return { kind, take };
  }
}

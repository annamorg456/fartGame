// Her farts as timeline events (docs/GAME_PLAN.md §2, §7.2), written into the live document the way the films' passes
// leave them (tools/calmFilms.ts): the normal cloud size with the colour telling the kind (a long one deep brown, a
// deadly one olive, a silent one pale), a calm body move (a small, slow style, no aftermath), and a deep natural
// recording at its own speed and pitch (tools/realFart.ts DEEP_SHORT / DEEP_LONG, never slowed or pitch-shifted),
// sometimes followed by one or two short ones (a run of 2 to 3).
import type { Draft } from 'immer';
import type { AudioClip, SceneEvent } from '../../animation/timeline/model.ts';
import { addEvents } from '../../document/commands/timeline/events.ts';
import { createId } from '../../document/factory.ts';
import type { PaletteId, SceneDoc } from '../../document/types.ts';
import { createFartEvent } from '../../particles/events.ts';
import type { FartShape } from '../../particles/shape.ts';
import { DEEP_LONG, DEEP_SHORT, deepFartClip, type Recording } from '../../../tools/realFart.ts';
import { between, type Rand } from '../core/random.ts';
import type { FartKind } from '../data/foods.ts';

interface KindSpec { palette: PaletteId; shape: FartShape; size: number; colors?: readonly [string, string]; long: boolean; silent?: boolean }

/** The films' fart shapes after the calm passes (kit.ts FART + calmFilms.ts evenClouds). */
const KINDS: Readonly<Record<FartKind, KindSpec>> = {
  puff: { palette: 'green', size: 0.85, shape: { duration: 0.5, linger: 2.8 }, long: false },
  squeak: { palette: 'mix', size: 0.8, shape: { duration: 0.4, linger: 2.6 }, long: false },
  sputter: { palette: 'mix', size: 1, shape: { duration: 1.6, curve: 'sputter', sputterRate: 4, linger: 3 }, long: true },
  wet: { palette: 'green', size: 1, shape: { duration: 0.9, linger: 3 }, long: true },
  silent: { palette: 'brown', size: 0.8, shape: { linger: 3 }, colors: ['#9fae84', '#dfe6cf'], long: false, silent: true },
  long: { palette: 'brown', size: 1, shape: { duration: 3.2, curve: 'fadeOut', linger: 3 }, colors: ['#5a3d1c', '#b39a72'], long: true },
  deadly: { palette: 'brown', size: 1, shape: { duration: 3, linger: 3 }, colors: ['#4d5a14', '#a9b36a'], long: true },
};

const CALM_STYLES = ['sneaky', 'strained', 'relieved'] as const;
let lastStyle = '';

export const isHeavy = (k: FartKind): boolean => k === 'long' || k === 'deadly';

/** The event (cloud, performance) for a kind at `t`. */
export function fartEvent(kind: FartKind, t: number, seed: number, r: Rand): SceneEvent {
  const spec = KINDS[kind];
  const event = createFartEvent(createId(), t, { presetId: 'fart-puff', palette: spec.palette, sizeScale: spec.size, seed, linger: true, shape: { ...spec.shape } });
  if (spec.colors) event.shape = { ...(event.shape ?? {}), colors: [spec.colors[0], spec.colors[1]] };
  const styles = CALM_STYLES.filter((s) => s !== lastStyle);
  const style = styles[Math.floor(r() * styles.length)]!;
  lastStyle = style;
  event.performance = { style, amount: Math.round(between(r, 0.32, 0.5) * 100) / 100, take: Math.floor(r() * 4), aftermath: 'none' };
  return event;
}

function pick(list: readonly Recording[], r: Rand): Recording {
  return list[Math.floor(r() * list.length)]!;
}

export interface WrittenFart {
  event: SceneEvent;
  /** When its last sound ends (s). */
  endsAt: number;
}

/**
 * Writes one fart of `girlId` at `t` into a document (a draft inside an edit): the event, its deep sound and, when
 * `run` > 1, the run's short follow-up sounds (0.45–1.1 s apart, linked to the same event).
 */
export function writeFart(doc: Draft<SceneDoc> | SceneDoc, girlId: string, kind: FartKind, t: number, r: Rand, run = 1): WrittenFart {
  const seed = Math.floor(r() * 1e6);
  const event = fartEvent(kind, t, seed, r);
  const spec = KINDS[kind];
  const rec = spec.long ? pick(DEEP_LONG, r) : pick(DEEP_SHORT, r);
  const audio: AudioClip = deepFartClip(createId(), t, event.id, seed, rec, spec.silent ? 0.12 : 0.9);
  addEvents.apply(doc as Draft<SceneDoc>, { entries: [{ id: girlId, event, audio }] });
  let end = t + rec.seconds;
  const extra: AudioClip[] = [];
  for (let k = 1; k < run && !spec.silent; k++) {
    const more = pick(DEEP_SHORT, r);
    const at = Math.round((end + between(r, 0.45, 1.1)) * 1000) / 1000;
    extra.push(deepFartClip(createId(), at, event.id, seed + k, more, between(r, 0.7, 0.9)));
    end = at + more.seconds;
  }
  if (extra.length) doc.timeline.audio = [...doc.timeline.audio, ...extra].sort((a, b) => a.start - b.start) as typeof doc.timeline.audio;
  return { event, endsAt: end };
}

/** A cloud without a sound or a body move (a fart already heard): it lingers at her hips. */
export function silentCloud(doc: Draft<SceneDoc> | SceneDoc, girlId: string, t: number, r: Rand, size = 0.9): SceneEvent {
  const event = createFartEvent(createId(), t, { presetId: 'fart-puff', palette: 'green', sizeScale: size, seed: Math.floor(r() * 1e6), linger: true, shape: { duration: 0.6, linger: 3 } });
  event.performance = { enabled: false };
  addEvents.apply(doc as Draft<SceneDoc>, { entries: [{ id: girlId, event }] });
  return event;
}

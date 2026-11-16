// QR6 (SPEC §43.6): the plan of one fart performance from its event: the pose family at the event (from the
// attachment, else the base clip), the style (chosen or automatic), the side, the scale (the amount × how strong the
// fart reads) and the timing from the event's shape: anticipation 0.2–0.5 s before the gas, the action over the
// emission (P6 duration and curve; a burst is short; a sputter carries its puffs), the release, the aftermath beat and
// a fade. Pure.
import { eventAmount, eventShaped } from '../../particles/events.ts';
import { sputterPulses } from '../../particles/envelope.ts';
import { hash01 } from '../../particles/hash.ts';
import type { SceneEvent } from '../timeline/model.ts';
import type { PerfBody } from './body.ts';
import {
  autoStyle, chooseAftermath, type FartStyle, type PerformanceSettings, performanceOf, type PoseFamily, presetVigor, STYLE_TIMING,
} from './styles.ts';

/** The pose family from the attachment pose (when attached), the base clip's posture or its id. */
export function poseFamily(o: { attachment?: string | null; posture?: string | null; clipId?: string | null }): PoseFamily {
  const a = o.attachment;
  if (a) {
    if (a.startsWith('sit')) return 'sit';
    if (a === 'lay-back') return 'lie_back';
    if (a === 'lay-front') return 'lie_front';
    if (a === 'lay-side') return 'lie_side';
    if (a === 'kneel') return 'kneel';
    if (a === 'crouch-inside') return 'box';
    return 'stand';
  }
  const id = o.clipId ?? '';
  // The crouch inside a box claims posture 'kneel' in the library: told apart by its id first.
  if (/crouch_inside/.test(id)) return 'box';
  switch (o.posture) {
    case 'sit': return 'sit';
    case 'lie_back': return 'lie_back';
    case 'lie_front': return 'lie_front';
    case 'lie_side': return 'lie_side';
    case 'kneel': return 'kneel';
    case 'stand': case 'stacked': return 'stand';
    default: break;
  }
  if (/lie_front|lay_front/.test(id)) return 'lie_front';
  if (/lie_side|lay_side/.test(id)) return 'lie_side';
  if (/lie_|lay_|lying/.test(id)) return 'lie_back';
  if (/kneel/.test(id)) return 'kneel';
  if (/sit/.test(id)) return 'sit';
  return 'stand';
}

export type PerfEvent = Pick<SceneEvent, 'id' | 't' | 'kind' | 'presetId' | 'palette' | 'sizeScale' | 'seed' | 'duration' | 'shape' | 'overrides'> & {
  performance?: SceneEvent['performance'];
};

export interface Emission {
  curve: PerfBody['curve'];
  /** Seconds of the action (the gas coming out; capped at MAX_ACTION). */
  duration: number;
  /** The shaped amount of gas (1 = the preset as is). */
  gas: number;
  pulses?: Array<[number, number, number]>;
}

export const MAX_ACTION = 8;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** How the gas comes out: a burst (short action by size and vigor), or a timed emission with its curve and puffs. */
export function emissionOf(event: PerfEvent): Emission {
  const shaped = eventShaped(event);
  const gas = eventAmount(event as SceneEvent);
  const mode = shaped.mode;
  if (mode.type === 'burst') {
    const d = 0.28 + 0.12 * Math.sqrt(Math.max(0, gas)) * presetVigor(event.presetId);
    return { curve: 'burst', duration: r3(Math.min(0.8, Math.max(0.25, d))), gas };
  }
  const duration = Math.min(MAX_ACTION, Math.max(0.2, mode.duration));
  const curve = mode.curve?.kind ?? 'steady';
  if (curve !== 'sputter' || !mode.curve) return { curve, duration: r3(duration), gas };
  const list = sputterPulses(mode.curve.rate, mode.duration, event.seed);
  const n = list.length;
  const pulses = list
    .map((p): [number, number, number] => [r3(((p.a + p.b) / 2) * mode.duration), r3(Math.max(0.06, (p.b - p.a) * mode.duration * 0.9)),
      r3(Math.min(1.5, Math.max(0.5, p.weight * n)))])
    .filter(([c]) => c <= duration)
    .slice(0, 32);
  return { curve, duration: r3(duration), gas, pulses };
}

export interface PlanContext {
  family: PoseFamily;
  /** Other characters near enough to blame or waft at, nearest first. */
  near: readonly string[];
  timelineDuration: number;
}

export interface PerformancePlan {
  eventId: string;
  /** Scene time the performance starts (the anticipation, before the gas). */
  start: number;
  /** Seconds (the sum of the body's phases). */
  length: number;
  /** The fart's time. */
  t: number;
  body: PerfBody;
  settings: PerformanceSettings;
}

/** Angle scale: the amount × how strongly the fart reads (preset vigor, amount of gas). */
export function performanceScale(amount: number, presetId: string, gas: number): number {
  const vigor = Math.min(1.6, Math.max(0.5, presetVigor(presetId) * (0.6 + 0.4 * Math.sqrt(Math.max(0, gas)))));
  return r3(Math.min(2, Math.max(0, amount * vigor)));
}

/** The style of a performance (the chosen one, else the automatic pick). */
export function styleFor(settings: PerformanceSettings, event: PerfEvent, emission: Emission, ctx: PlanContext): FartStyle {
  if (settings.style !== 'auto') return settings.style;
  return autoStyle({
    presetId: event.presetId, gas: emission.gas, curve: emission.curve, duration: emission.duration,
    someoneNear: ctx.near.length > 0, family: ctx.family, seed: event.seed, take: settings.take,
  });
}

/** The performance of a fart event (null: off, not a fart, or no time left on the timeline). */
export function performancePlan(event: PerfEvent, ctx: PlanContext): PerformancePlan | null {
  if (event.kind !== 'fart') return null;
  const settings = performanceOf(event);
  if (!settings.enabled || settings.amount <= 0) return null;
  const emission = emissionOf(event);
  const style = styleFor(settings, event, emission, ctx);
  const { seed } = event;
  const take = settings.take;
  const h = (channel: number): number => hash01(seed, take, channel);
  const scale = performanceScale(settings.amount, event.presetId, emission.gas);
  const someoneNear = ctx.near.length > 0;
  const after = chooseAftermath(settings.aftermath, style, ctx.family, { someoneNear, seed, take });
  const tm = STYLE_TIMING[style];
  const vig = Math.min(1.5, Math.max(0.5, scale));
  const wanted = Math.min(0.5, Math.max(0.2, tm.anticipation * (0.85 + 0.15 * vig) * (0.9 + 0.2 * h(77))));
  const start = Math.max(0, event.t - wanted);
  const phases: PerfBody['phases'] = [
    r3(event.t - start), emission.duration, r3(tm.release * (0.9 + 0.2 * h(78))), r3(after ? tm.aftermath * (0.9 + 0.2 * h(79)) : 0.4), 0.5,
  ];
  // Fit the timeline: the aftermath shrinks first, then the fade and the release.
  let over = start + phases.reduce((s, p) => s + p, 0) - ctx.timelineDuration;
  for (const [i, min] of [[3, 0], [4, 0.15], [2, 0.1], [1, 0.1]] as const) {
    if (over <= 0) break;
    const cut = Math.min(over, Math.max(0, phases[i] - min));
    phases[i] = r3(phases[i] - cut);
    over -= cut;
  }
  const length = r3(phases.reduce((s, p) => s + p, 0));
  if (length < 0.2 || start >= ctx.timelineDuration) return null;
  const target = (style === 'blame' || after === 'waft') ? ctx.near[0] : undefined;
  const body: PerfBody = {
    style, family: ctx.family, side: h(75) < 0.5 ? 'l' : 'r', scale, phases, curve: emission.curve, seed,
    ...(style === 'proud' && ctx.family === 'stand' && h(76) < 0.35 ? { legBack: true } : {}),
    ...(emission.pulses?.length ? { pulses: emission.pulses } : {}),
    ...(after ? { after } : {}),
    ...(target ? { target } : {}),
  };
  return { eventId: event.id, start: r3(start), length, t: event.t, body, settings };
}

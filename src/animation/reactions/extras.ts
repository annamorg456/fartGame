// QR7 (SPEC §43.7): the comic extras of a smell reaction, per event (optional, off unless the marker allows them):
//   green   — the face tints green (skin shader, from the wrinkle up);
//   tears   — watering eyes: a brighter catchlight and wet line (from the wrinkle up);
//   crossed — the eyes cross for a moment (from the gag up);
//   lines   — stink lines rise round the head;
//   hair    — the hair puffs out, blown back (HAIR1's frizz on the Hair row);
//   daze    — a dazed sway after the reaction (from the gag up).
// Each is a derived block; the strength follows the reaction's intensity. The runtime reads the markers by clip id
// (`smell.green`, `smell.tears`, `smell.cross`, `smell.lines`): `extraAt` is their weight at a time. Pure.
import type { ClipBlock } from '../timeline/model.ts';
import { hairMoveClipId } from '../../character/hair/moves.ts';
import type { SmellBuilder, SmellPlan } from './smellBlocks.ts';
import { SMELL_RUNGS } from './ladder.ts';

/** Markers the runtime reads (the Additive row's `smell.<kind>` blocks without a body). */
export const EXTRA_MARKERS = ['green', 'tears', 'cross', 'lines', 'hold'] as const;
export type ExtraMarker = (typeof EXTRA_MARKERS)[number];

const smooth = (x: number): number => {
  const u = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return u * u * (3 - 2 * u);
};

/** Weight of a block at t (its weight × smoothstep blend ramps). */
export function markerEnvelope(b: Pick<ClipBlock, 'start' | 'length' | 'weight' | 'blendIn' | 'blendOut'>, t: number): number {
  if (t < b.start || t > b.start + b.length) return 0;
  const inW = b.blendIn > 1e-4 ? smooth((t - b.start) / b.blendIn) : 1;
  const outW = b.blendOut > 1e-4 ? smooth((b.start + b.length - t) / b.blendOut) : 1;
  return b.weight * Math.min(inW, outW);
}

/** The strongest weight of a marker kind at t among `blocks` (0 when none plays). */
export function extraAt(blocks: readonly ClipBlock[], kind: ExtraMarker, t: number): number {
  const id = `smell.${kind}`;
  let w = 0;
  for (const b of blocks) if (b.clipId === id) w = Math.max(w, markerEnvelope(b, t));
  return Math.min(1, w);
}

/** Crossed-eye inward rotation (degrees per eye) at full weight. */
export const CROSS_DEG = 14;

/** Adds the event's extras for one reaction (`end`: when its main reaction ends). */
export function extraBlocks(b: SmellBuilder, plan: SmellPlan, end: number): void {
  const extras = new Set(plan.extras);
  if (!extras.size) return;
  const i = SMELL_RUNGS.indexOf(plan.pick.rung);
  const k = plan.pick.intensity;
  const s = plan.start;
  if (extras.has('lines')) b.marker('xl', 'lines', s, 3.2, 1, [0.3, 0.8]);
  if (extras.has('hair')) b.hair('xh', hairMoveClipId('frizz'), s + 0.1, 2.6, Math.min(1, 0.45 + 0.4 * k));
  if (i < 1) return;
  if (extras.has('green')) b.marker('xg', 'green', s + 0.15, 2.4 + 2 * k, Math.min(1, 0.35 + 0.45 * k), [0.7, 1.2]);
  if (extras.has('tears')) b.marker('xt', 'tears', s + 0.5, 3.5, Math.min(1, 0.5 + 0.35 * k), [0.6, 1]);
  if (i < 2) return;
  if (extras.has('crossed')) b.marker('xc', 'cross', s + 0.3, 1.7, 1, [0.25, 0.4]);
  if (extras.has('daze') && plan.pick.action !== 'faint') b.body('xd', 'daze', end - 0.3, 3, Math.min(1.2, 0.6 + 0.4 * k));
}

// Live status of the Fit layer (SPEC §43.1, QR1), kept apart from the layer so panels can read it without pulling in
// the viewport: the QA bypass, the leg mode each character's Auto resolved to on the last frame and (follow-up #44,
// QA) what its arms did. No React.
import type { Id } from '../../document/types.ts';
import type { LegMode } from '../../interaction/fit/layer.ts';

/** One arm of the last frame's Fit: where its wrist was sent (world; null = left to the clip) and by how much. */
export interface FitArmStatus {
  kind: string;
  wrist: [number, number, number] | null;
  weight: number;
}

export const fitState = {
  /** QA A/B: the layer off for every character. */
  bypass: false,
  /** The leg mode each character resolved to on the last frame (Placement shows it next to Auto). */
  resolved: new Map<Id, LegMode>(),
  /** QA: the seated arms of each character on the last frame. */
  arms: new Map<Id, Partial<Record<'l' | 'r', FitArmStatus>>>(),
};

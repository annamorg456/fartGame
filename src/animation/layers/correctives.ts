// Body-aware correctives by layer weight (SPEC §7.5, §30): the base clip's (and the timeline base blocks') on the
// parts their masked actions still own (an upper clip overriding an arm at weight w leaves 1 − w of the base's
// correctives on that arm; follow-up #44: the trunk and neck under a reference delta keep all of the base's), plus
// the upper and head actions' own: on an arm by how much they override it, on the trunk and neck by their weight.
import type { PartCovers } from './layeredMixer.ts';
import { type BasePart, partOf } from './masks.ts';

export type Resolved = Array<[string, [number, number, number]]>;

export interface CorrectiveInputs {
  /** The default base clip's correctives and its share of the base. */
  base: Resolved;
  share: number;
  /** Timeline base blocks: correctives and weight. */
  timeline: ReadonlyArray<readonly [Resolved, number]>;
  /** The Pose-tab upper and head actions' correctives. */
  upper: Resolved;
  head: Resolved;
  effective: Readonly<{ upper: number; head: number }>;
  cover: Readonly<PartCovers>;
}

export function layerCorrectives(i: CorrectiveInputs): Resolved {
  const { upper, head } = i.effective;
  if (upper === 0 && head === 0 && i.share === 1) return i.base;
  const c = i.cover;
  const keep: Record<BasePart, number> = {
    lower: 1, trunk: 1 - c.trunk, clavL: 1 - c.clavL, clavR: 1 - c.clavR, armL: 1 - c.armL, armR: 1 - c.armR, neck: 1 - c.neck,
  };
  const out: Resolved = [];
  const push = (list: Resolved, weight: (bone: string) => number): void => {
    for (const [bone, r] of list) {
      const w = weight(bone);
      if (w > 1e-3) out.push([bone, [r[0] * w, r[1] * w, r[2] * w]]);
    }
  };
  push(i.base, (bone) => keep[partOf(bone)] * i.share);
  for (const [list, w] of i.timeline) push(list, (bone) => keep[partOf(bone)] * w);
  const own: Record<BasePart, number> = { lower: 0, trunk: upper, clavL: upper, clavR: upper, armL: c.armL, armR: c.armR, neck: 0 };
  push(i.upper, (bone) => own[partOf(bone)]);
  push(i.head, (bone) => (partOf(bone) === 'neck' ? head : 0));
  return out;
}

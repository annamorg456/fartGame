// Loose-garment pose correctives (SPEC §6.3 step 6): the B8 `pose_sit` / `pose_lie` shape keys, activated by the
// clip's posture from B10 on. Pure.

/** Sitting postures drive `pose_sit`, lying postures `pose_lie`; everything else turns both off. */
export function garmentPoseWeights(posture: string | undefined): { sit: number; lie: number } {
  if (posture === 'sit') return { sit: 1, lie: 0 };
  if (posture === 'lie_back' || posture === 'lie_front' || posture === 'lie_side') return { sit: 0, lie: 1 };
  return { sit: 0, lie: 0 };
}

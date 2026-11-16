// The ragdoll's body (ANQ3, SPEC §44.6): its sixteen points, their collision radii and masses, and the rigid links
// between them. Shared by the bake (ragdoll.ts), its joint limits (limits.ts) and its self-collision (collide.ts). Pure.

export const RAGDOLL_POINTS = [
  'pelvis', 'chest', 'neck', 'head',
  'shoulder_l', 'elbow_l', 'wrist_l', 'shoulder_r', 'elbow_r', 'wrist_r',
  'hip_l', 'knee_l', 'ankle_l', 'hip_r', 'knee_r', 'ankle_r',
] as const;
export type RagdollPoint = (typeof RAGDOLL_POINTS)[number];
export const POINT_COUNT = RAGDOLL_POINTS.length;
/** Index of each point. */
export const P = Object.fromEntries(RAGDOLL_POINTS.map((n, i) => [n, i])) as Record<RagdollPoint, number>;

/** Collision radius of each point (m): the flesh around the joint on the side it lands on. */
export const POINT_RADII: readonly number[] = [0.11, 0.12, 0.06, 0.1, 0.06, 0.05, 0.045, 0.06, 0.05, 0.045, 0.09, 0.06, 0.05, 0.09, 0.06, 0.05];
/** Relative masses (the inverse masses weight the corrections). */
export const MASSES: readonly number[] = [12, 14, 2, 5, 2.5, 1.6, 0.6, 2.5, 1.6, 0.6, 7, 3.5, 1.2, 7, 3.5, 1.2];

/** The skeleton's links (rigid). */
export const LINKS: ReadonlyArray<readonly [number, number]> = [
  [P.pelvis, P.chest], [P.chest, P.neck], [P.neck, P.head],
  [P.chest, P.shoulder_l], [P.shoulder_l, P.elbow_l], [P.elbow_l, P.wrist_l],
  [P.chest, P.shoulder_r], [P.shoulder_r, P.elbow_r], [P.elbow_r, P.wrist_r],
  [P.pelvis, P.hip_l], [P.hip_l, P.knee_l], [P.knee_l, P.ankle_l],
  [P.pelvis, P.hip_r], [P.hip_r, P.knee_r], [P.knee_r, P.ankle_r],
];

export const isLink = (a: number, b: number): boolean => LINKS.some(([u, v]) => (u === a && v === b) || (u === b && v === a));

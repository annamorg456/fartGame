// Humanoid roles of imported rigs (SPEC §12, B17). A role is the ss-humanoid-v1 bone it drives, so the bone map of an
// imported character reads `{ pelvis: 'mixamorigHips', … }` and every system that names our bones (layer masks,
// anchors, capsules, look-at) finds the imported bone through it. The 20 roles of the mapping dialog are required for
// a full mapping; the 16 core roles are the minimum for automatic detection. Toes and fingers are optional extras.
// Pure: no three.js.

export type Side = 'l' | 'r';

export interface RoleDef {
  /** ss-humanoid-v1 bone name. */
  id: string;
  label: string;
  /** The role's parent role (the diagram's lines and the hierarchy checks). */
  parent: string | null;
  /** Mini diagram position (0–1 across, 0–1 down; the character faces the viewer, so its left is on the right). */
  at: [number, number];
  core: boolean;
}

const side = (s: Side): string => (s === 'l' ? 'Left' : 'Right');
const x = (s: Side, dx: number): number => (s === 'l' ? 0.5 + dx : 0.5 - dx);

function limbRoles(s: Side): RoleDef[] {
  return [
    { id: `clavicle_${s}`, label: `${side(s)} shoulder`, parent: 'spine_03', at: [x(s, 0.09), 0.25], core: false },
    { id: `upperarm_${s}`, label: `${side(s)} upper arm`, parent: `clavicle_${s}`, at: [x(s, 0.18), 0.27], core: true },
    { id: `lowerarm_${s}`, label: `${side(s)} forearm`, parent: `upperarm_${s}`, at: [x(s, 0.3), 0.36], core: true },
    { id: `hand_${s}`, label: `${side(s)} hand`, parent: `lowerarm_${s}`, at: [x(s, 0.4), 0.45], core: true },
    { id: `thigh_${s}`, label: `${side(s)} thigh`, parent: 'pelvis', at: [x(s, 0.08), 0.55], core: true },
    { id: `calf_${s}`, label: `${side(s)} shin`, parent: `thigh_${s}`, at: [x(s, 0.09), 0.75], core: true },
    { id: `foot_${s}`, label: `${side(s)} foot`, parent: `calf_${s}`, at: [x(s, 0.1), 0.93], core: true },
  ];
}

/** The 20 roles of the mapping dialog, parents first. */
export const HUMANOID_ROLES: readonly RoleDef[] = [
  { id: 'pelvis', label: 'Hips', parent: null, at: [0.5, 0.52], core: true },
  { id: 'spine_01', label: 'Spine', parent: 'pelvis', at: [0.5, 0.43], core: true },
  { id: 'spine_02', label: 'Chest', parent: 'spine_01', at: [0.5, 0.35], core: false },
  { id: 'spine_03', label: 'Upper chest', parent: 'spine_02', at: [0.5, 0.27], core: false },
  { id: 'neck_01', label: 'Neck', parent: 'spine_03', at: [0.5, 0.18], core: true },
  { id: 'head', label: 'Head', parent: 'neck_01', at: [0.5, 0.08], core: true },
  ...limbRoles('l'),
  ...limbRoles('r'),
];

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type Finger = typeof FINGERS[number];

/** Optional roles: toes and three joints per finger (mapped automatically when the names are known). */
export const OPTIONAL_ROLES: readonly string[] = (['l', 'r'] as const).flatMap((s) => [
  `ball_${s}`,
  ...FINGERS.flatMap((f) => [1, 2, 3].map((i) => `${f}_0${i}_${s}`)),
]);

export const CORE_ROLES: readonly string[] = HUMANOID_ROLES.filter((r) => r.core).map((r) => r.id);
export const REQUIRED_ROLES: readonly string[] = HUMANOID_ROLES.map((r) => r.id);
export const ALL_ROLES: readonly string[] = [...REQUIRED_ROLES, ...OPTIONAL_ROLES];

const ROLE_BY_ID = new Map(HUMANOID_ROLES.map((r) => [r.id, r]));

export function roleDef(id: string): RoleDef | undefined {
  return ROLE_BY_ID.get(id);
}

/** Role id → imported bone name. */
export type RoleMap = Record<string, string>;

/** Missing core roles of a map (empty = the rig can be retargeted). */
export function missingCore(map: RoleMap): string[] {
  return CORE_ROLES.filter((r) => !map[r]);
}

/** Drops roles that name no bone of the rig and bones claimed twice (the first role keeps it). */
export function cleanRoleMap(map: RoleMap, bones: readonly string[]): RoleMap {
  const known = new Set(bones);
  const used = new Set<string>();
  const out: RoleMap = {};
  for (const role of ALL_ROLES) {
    const bone = map[role];
    if (!bone || !known.has(bone) || used.has(bone)) continue;
    used.add(bone);
    out[role] = bone;
  }
  return out;
}

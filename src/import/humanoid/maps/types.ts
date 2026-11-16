// A known rig naming convention (SPEC §12): candidate bone names per humanoid role. Names are compared after
// normalization (detect.ts: lower case, namespaces and separators removed), so `mixamorig:LeftArm`, the FBX loader's
// sanitized `mixamorigLeftArm` and `LeftArm` all match the same candidate.
import { FINGERS, type Finger, type Side } from '../roles.ts';

export interface RigConvention {
  id: string;
  label: string;
  roles: Readonly<Record<string, readonly string[]>>;
}

/** Builds the finger roles of a convention from a name function (null = the convention has no such bone). */
export function fingerRoles(name: (finger: Finger, joint: 1 | 2 | 3, side: Side) => string | string[] | null): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const side of ['l', 'r'] as const) {
    for (const finger of FINGERS) {
      for (const joint of [1, 2, 3] as const) {
        const value = name(finger, joint, side);
        if (value) out[`${finger}_0${joint}_${side}`] = Array.isArray(value) ? value : [value];
      }
    }
  }
  return out;
}

/** Builds per-side roles: `{ upperarm: (s) => … }` → `{ upperarm_l: […], upperarm_r: […] }`. */
export function sidedRoles(parts: Readonly<Record<string, (side: Side) => string | string[]>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const side of ['l', 'r'] as const) {
    for (const [role, name] of Object.entries(parts)) {
      const value = name(side);
      out[`${role}_${side}`] = Array.isArray(value) ? value : [value];
    }
  }
  return out;
}

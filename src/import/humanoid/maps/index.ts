// The built-in rig conventions, in the order ties are broken (SPEC §12).
import { BIPED } from './biped.ts';
import { MAKEHUMAN } from './makehuman.ts';
import { MIXAMO } from './mixamo.ts';
import { QUATERNIUS } from './quaternius.ts';
import { RIGIFY } from './rigify.ts';
import type { RigConvention } from './types.ts';
import { UNITY } from './unity.ts';
import { UNREAL } from './unreal.ts';
import { VRM } from './vrm.ts';

export type { RigConvention } from './types.ts';

export const RIG_CONVENTIONS: readonly RigConvention[] = [MIXAMO, UNREAL, RIGIFY, QUATERNIUS, UNITY, VRM, MAKEHUMAN, BIPED];

export function rigLabel(id: string): string {
  return RIG_CONVENTIONS.find((c) => c.id === id)?.label ?? (id === 'custom' ? 'Custom mapping' : 'Guessed from the names');
}

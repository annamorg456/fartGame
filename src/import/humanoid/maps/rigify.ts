// Blender Rigify deform bones (`DEF-upper_arm.L`; Quaternius Universal Animation Library 1) and the plain metarig names.
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'L' : 'R');
const both = (name: string): string[] => [`DEF-${name}`, name, `ORG-${name}`];

export const RIGIFY: RigConvention = {
  id: 'rigify',
  label: 'Blender Rigify',
  roles: {
    pelvis: [...both('hips'), 'DEF-spine'], spine_01: both('spine.001'), spine_02: both('spine.002'), spine_03: both('spine.003'),
    neck_01: [...both('neck'), 'DEF-spine.004'], head: [...both('head'), 'DEF-spine.006'],
    ...sidedRoles({
      clavicle: (s) => both(`shoulder.${S(s)}`), upperarm: (s) => both(`upper_arm.${S(s)}`), lowerarm: (s) => both(`forearm.${S(s)}`),
      hand: (s) => both(`hand.${S(s)}`), thigh: (s) => both(`thigh.${S(s)}`), calf: (s) => both(`shin.${S(s)}`), foot: (s) => both(`foot.${S(s)}`),
      ball: (s) => both(`toe.${S(s)}`),
    }),
    ...fingerRoles((f, j, s) => both(f === 'thumb' ? `thumb.0${j}.${S(s)}` : `f_${f}.0${j}.${S(s)}`)),
  },
};

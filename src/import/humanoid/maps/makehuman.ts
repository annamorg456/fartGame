// MakeHuman default rig (163 bones; intermediate spine, twist and metacarpal bones stay unmapped) and its simpler
// "game engine" export, which uses the Unreal names.
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'L' : 'R');

export const MAKEHUMAN: RigConvention = {
  id: 'makehuman',
  label: 'MakeHuman default',
  roles: {
    pelvis: ['root'], spine_01: ['spine04'], spine_02: ['spine03'], spine_03: ['spine01'], neck_01: ['neck01'], head: ['head'],
    ...sidedRoles({
      clavicle: (s) => `clavicle.${S(s)}`, upperarm: (s) => `upperarm01.${S(s)}`, lowerarm: (s) => `lowerarm01.${S(s)}`,
      hand: (s) => `wrist.${S(s)}`, thigh: (s) => `upperleg01.${S(s)}`, calf: (s) => `lowerleg01.${S(s)}`, foot: (s) => `foot.${S(s)}`,
      ball: (s) => `toe3-1.${S(s)}`,
    }),
    ...fingerRoles((f, j, s) => `finger${['thumb', 'index', 'middle', 'ring', 'pinky'].indexOf(f) + 1}-${j}.${S(s)}`),
  },
};

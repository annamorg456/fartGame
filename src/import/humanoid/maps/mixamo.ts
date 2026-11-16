// Mixamo-style rigs (`mixamorig:Hips`, …). Only the naming convention: Scene Studio ships no Mixamo files, but users may
// import characters rigged with this widely copied naming (SPEC §12).
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'Left' : 'Right');
const FINGER = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky' } as const;

export const MIXAMO: RigConvention = {
  id: 'mixamo',
  label: 'Mixamo-style',
  roles: {
    pelvis: ['Hips'], spine_01: ['Spine'], spine_02: ['Spine1'], spine_03: ['Spine2'], neck_01: ['Neck'], head: ['Head'],
    ...sidedRoles({
      clavicle: (s) => `${S(s)}Shoulder`, upperarm: (s) => `${S(s)}Arm`, lowerarm: (s) => `${S(s)}ForeArm`, hand: (s) => `${S(s)}Hand`,
      thigh: (s) => `${S(s)}UpLeg`, calf: (s) => `${S(s)}Leg`, foot: (s) => `${S(s)}Foot`, ball: (s) => `${S(s)}ToeBase`,
    }),
    ...fingerRoles((f, j, s) => `${S(s)}Hand${FINGER[f]}${j}`),
  },
};

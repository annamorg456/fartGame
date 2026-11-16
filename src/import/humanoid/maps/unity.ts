// Unity Humanoid-style names (the avatar's role names, common on rigs exported for Unity).
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'Left' : 'Right');
const FINGER = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Little' } as const;
const JOINT = { 1: 'Proximal', 2: 'Intermediate', 3: 'Distal' } as const;

export const UNITY: RigConvention = {
  id: 'unity',
  label: 'Unity Humanoid',
  roles: {
    pelvis: ['Hips'], spine_01: ['Spine'], spine_02: ['Chest'], spine_03: ['UpperChest'], neck_01: ['Neck'], head: ['Head'],
    ...sidedRoles({
      clavicle: (s) => `${S(s)}Shoulder`, upperarm: (s) => `${S(s)}UpperArm`, lowerarm: (s) => `${S(s)}LowerArm`, hand: (s) => `${S(s)}Hand`,
      thigh: (s) => `${S(s)}UpperLeg`, calf: (s) => `${S(s)}LowerLeg`, foot: (s) => `${S(s)}Foot`, ball: (s) => `${S(s)}Toes`,
    }),
    ...fingerRoles((f, j, s) => [`${S(s)}${FINGER[f]}${JOINT[j]}`, `${S(s)}Hand${FINGER[f]}${JOINT[j]}`]),
  },
};

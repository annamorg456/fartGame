// VRM humanoid (VRoid Studio exports name the nodes `J_Bip_C_Hips`, `J_Bip_L_UpperArm`, …; plain VRM role names are
// covered by the Unity convention).
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'L' : 'R');
const FINGER = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Little' } as const;

export const VRM: RigConvention = {
  id: 'vrm',
  label: 'VRM / VRoid',
  roles: {
    pelvis: ['J_Bip_C_Hips'], spine_01: ['J_Bip_C_Spine'], spine_02: ['J_Bip_C_Chest'], spine_03: ['J_Bip_C_UpperChest'],
    neck_01: ['J_Bip_C_Neck'], head: ['J_Bip_C_Head'],
    ...sidedRoles({
      clavicle: (s) => `J_Bip_${S(s)}_Shoulder`, upperarm: (s) => `J_Bip_${S(s)}_UpperArm`, lowerarm: (s) => `J_Bip_${S(s)}_LowerArm`,
      hand: (s) => `J_Bip_${S(s)}_Hand`, thigh: (s) => `J_Bip_${S(s)}_UpperLeg`, calf: (s) => `J_Bip_${S(s)}_LowerLeg`,
      foot: (s) => `J_Bip_${S(s)}_Foot`, ball: (s) => `J_Bip_${S(s)}_ToeBase`,
    }),
    ...fingerRoles((f, j, s) => `J_Bip_${S(s)}_${FINGER[f]}${j}`),
  },
};

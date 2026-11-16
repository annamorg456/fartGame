// Unreal-mannequin style rigs (also Quaternius Universal Animation Library 2 and our own ss-humanoid-v1).
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

export const UNREAL: RigConvention = {
  id: 'unreal',
  label: 'Unreal mannequin',
  roles: {
    pelvis: ['pelvis'], spine_01: ['spine_01'], spine_02: ['spine_02'], spine_03: ['spine_03', 'spine_05', 'spine_04'],
    neck_01: ['neck_01', 'neck'], head: ['head'],
    ...sidedRoles({
      clavicle: (s) => `clavicle_${s}`, upperarm: (s) => `upperarm_${s}`, lowerarm: (s) => `lowerarm_${s}`, hand: (s) => `hand_${s}`,
      thigh: (s) => `thigh_${s}`, calf: (s) => `calf_${s}`, foot: (s) => `foot_${s}`, ball: (s) => `ball_${s}`,
    }),
    ...fingerRoles((f, j, s) => `${f}_0${j}_${s}`),
  },
};

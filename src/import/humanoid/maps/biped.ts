// 3ds Max Biped (`Bip001 L UpperArm`, also `Bip01`).
import { fingerRoles, type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'L' : 'R');
const bip = (name: string): string[] => [`Bip001 ${name}`, `Bip01 ${name}`];
const FINGER = { thumb: 0, index: 1, middle: 2, ring: 3, pinky: 4 } as const;

export const BIPED: RigConvention = {
  id: 'biped',
  label: '3ds Max Biped',
  roles: {
    pelvis: bip('Pelvis'), spine_01: bip('Spine'), spine_02: bip('Spine1'), spine_03: bip('Spine2'), neck_01: bip('Neck'), head: bip('Head'),
    ...sidedRoles({
      clavicle: (s) => bip(`${S(s)} Clavicle`), upperarm: (s) => bip(`${S(s)} UpperArm`), lowerarm: (s) => bip(`${S(s)} Forearm`),
      hand: (s) => bip(`${S(s)} Hand`), thigh: (s) => bip(`${S(s)} Thigh`), calf: (s) => bip(`${S(s)} Calf`), foot: (s) => bip(`${S(s)} Foot`),
      ball: (s) => bip(`${S(s)} Toe0`),
    }),
    ...fingerRoles((f, j, s) => bip(`${S(s)} Finger${FINGER[f]}${j === 1 ? '' : j - 1}`)),
  },
};

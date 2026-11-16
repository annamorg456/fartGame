// Quaternius characters (CC0): the Universal Animation Library rigs are Rigify / Unreal style (covered there); the
// older animated character packs use short Blender names (`Hips`, `UpperArm.L`, `Fist.L`, …).
import { type RigConvention, sidedRoles } from './types.ts';

const S = (s: 'l' | 'r'): string => (s === 'l' ? 'L' : 'R');

export const QUATERNIUS: RigConvention = {
  id: 'quaternius',
  label: 'Quaternius',
  roles: {
    pelvis: ['Hips', 'Pelvis'], spine_01: ['Abdomen', 'Spine', 'LowerBack'], spine_02: ['Torso', 'Chest', 'Spine1', 'Spine.001'],
    spine_03: ['UpperChest', 'Spine2', 'Spine.002'], neck_01: ['Neck'], head: ['Head'],
    ...sidedRoles({
      clavicle: (s) => [`Shoulder.${S(s)}`, `Clavicle.${S(s)}`],
      upperarm: (s) => [`UpperArm.${S(s)}`, `Arm.${S(s)}`],
      lowerarm: (s) => [`LowerArm.${S(s)}`, `ForeArm.${S(s)}`, `Forearm.${S(s)}`],
      hand: (s) => [`Fist.${S(s)}`, `Hand.${S(s)}`, `Wrist.${S(s)}`, `Palm.${S(s)}`],
      thigh: (s) => [`UpperLeg.${S(s)}`, `Thigh.${S(s)}`, `UpLeg.${S(s)}`],
      calf: (s) => [`LowerLeg.${S(s)}`, `Shin.${S(s)}`, `Leg.${S(s)}`, `Calf.${S(s)}`],
      foot: (s) => [`Foot.${S(s)}`, `Ankle.${S(s)}`],
      ball: (s) => [`Toes.${S(s)}`, `Toe.${S(s)}`, `ToeBase.${S(s)}`],
    }),
  },
};

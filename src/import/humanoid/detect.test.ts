import { describe, expect, it } from 'vitest';
import { detectHumanoid, guessRoles, nameTokens, normalizeBoneName, type RigBone } from './detect.ts';
import { cleanRoleMap, CORE_ROLES, missingCore, REQUIRED_ROLES } from './roles.ts';

/** A chain-shaped rig from [name, parent] pairs. */
const rig = (pairs: ReadonlyArray<[string, string | null]>): RigBone[] => pairs.map(([name, parent]) => ({ name, parent }));

function mixamo(prefix: string): RigBone[] {
  const p = (n: string): string => `${prefix}${n}`;
  const pairs: Array<[string, string | null]> = [
    [p('Hips'), null], [p('Spine'), p('Hips')], [p('Spine1'), p('Spine')], [p('Spine2'), p('Spine1')], [p('Neck'), p('Spine2')],
    [p('Head'), p('Neck')], [p('HeadTop_End'), p('Head')],
  ];
  for (const s of ['Left', 'Right']) {
    pairs.push([p(`${s}Shoulder`), p('Spine2')], [p(`${s}Arm`), p(`${s}Shoulder`)], [p(`${s}ForeArm`), p(`${s}Arm`)], [p(`${s}Hand`), p(`${s}ForeArm`)],
      [p(`${s}HandIndex1`), p(`${s}Hand`)], [p(`${s}UpLeg`), p('Hips')], [p(`${s}Leg`), p(`${s}UpLeg`)], [p(`${s}Foot`), p(`${s}Leg`)],
      [p(`${s}ToeBase`), p(`${s}Foot`)]);
  }
  return rig(pairs);
}

function rigifyDef(): RigBone[] {
  const pairs: Array<[string, string | null]> = [
    ['DEF-hips', null], ['DEF-spine.001', 'DEF-hips'], ['DEF-spine.002', 'DEF-spine.001'], ['DEF-spine.003', 'DEF-spine.002'],
    ['DEF-neck', 'DEF-spine.003'], ['DEF-head', 'DEF-neck'],
  ];
  for (const s of ['L', 'R']) {
    pairs.push([`DEF-shoulder.${s}`, 'DEF-spine.003'], [`DEF-upper_arm.${s}`, `DEF-shoulder.${s}`], [`DEF-forearm.${s}`, `DEF-upper_arm.${s}`],
      [`DEF-hand.${s}`, `DEF-forearm.${s}`], [`DEF-thigh.${s}`, 'DEF-hips'], [`DEF-shin.${s}`, `DEF-thigh.${s}`], [`DEF-foot.${s}`, `DEF-shin.${s}`],
      [`DEF-toe.${s}`, `DEF-foot.${s}`]);
  }
  return rig(pairs);
}

describe('humanoid detection (B17, SPEC §12)', () => {
  it('normalizes namespaces, sanitized names and separators alike', () => {
    expect(normalizeBoneName('mixamorig:LeftArm')).toBe('leftarm');
    expect(normalizeBoneName('mixamorigLeftArm')).toBe('leftarm');
    expect(normalizeBoneName('mixamorig1:LeftArm')).toBe('leftarm');
    expect(normalizeBoneName('DEF-upper_arm.L')).toBe(normalizeBoneName('DEF-upper_armL'));
    expect(nameTokens('J_Bip_L_UpperArm')).toEqual(['j', 'bip', 'l', 'upper', 'arm']);
    expect(nameTokens('mixamorigLeftUpLeg')).toEqual(['left', 'up', 'leg']);
  });

  it('maps a Mixamo-style rig automatically (colon and FBX-sanitized names)', () => {
    for (const prefix of ['mixamorig:', 'mixamorig']) {
      const result = detectHumanoid(mixamo(prefix));
      expect(result.rig).toBe('mixamo');
      expect(result.score).toBe(1);
      expect(result.auto).toBe(true);
      expect(result.map.lowerarm_l).toBe(`${prefix}LeftForeArm`);
      expect(result.map.calf_r).toBe(`${prefix}RightLeg`);
      expect(result.map.index_01_l).toBe(`${prefix}LeftHandIndex1`);
    }
  });

  it('maps a Quaternius (Rigify deform) rig automatically, also with glTF-sanitized names', () => {
    const result = detectHumanoid(rigifyDef());
    expect(result.rig).toBe('rigify');
    expect(result.auto).toBe(true);
    expect(result.map.upperarm_l).toBe('DEF-upper_arm.L');
    const sanitized = rigifyDef().map((b) => ({ name: b.name.replace(/\./g, ''), parent: b.parent?.replace(/\./g, '') ?? null }));
    const again = detectHumanoid(sanitized);
    expect(again.auto).toBe(true);
    expect(again.map.thigh_r).toBe('DEF-thighR');
  });

  it('guesses unusual names from keywords, sides and the spine chain, without mapping automatically', () => {
    const pairs: Array<[string, string | null]> = [
      ['root_jnt', null], ['hip_ctr', 'root_jnt'], ['back_a', 'hip_ctr'], ['back_b', 'back_a'], ['back_c', 'back_b'], ['back_d', 'back_c'],
      ['neck_jnt', 'back_d'], ['head_jnt', 'neck_jnt'],
    ];
    for (const s of ['lf', 'rt']) {
      pairs.push([`${s}_collar`, 'back_d'], [`${s}_arm_upper`, `${s}_collar`], [`${s}_elbow`, `${s}_arm_upper`], [`${s}_wrist`, `${s}_elbow`],
        [`${s}_thigh`, 'hip_ctr'], [`${s}_knee`, `${s}_thigh`], [`${s}_ankle`, `${s}_knee`]);
    }
    const result = detectHumanoid(rig(pairs));
    expect(result.auto).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.map.pelvis).toBe('hip_ctr');
    expect(result.map.spine_01).toBe('back_a');
    expect(result.map.spine_03).toBe('back_d');
    expect(result.map.lowerarm_l).toBe('lf_elbow');
    expect(result.map.calf_r).toBe('rt_knee');
    expect(result.map.clavicle_r).toBe('rt_collar');
  });

  it('skips twist and helper bones and cleans claimed or unknown bones', () => {
    const pairs: Array<[string, string | null]> = [['pelvis', null], ['thigh_l', 'pelvis'], ['thigh_twist_01_l', 'thigh_l']];
    expect(guessRoles(rig(pairs)).thigh_l).toBe('thigh_l');
    expect(cleanRoleMap({ thigh_l: 'thigh_l', thigh_r: 'thigh_l', calf_l: 'nope' }, ['thigh_l'])).toEqual({ thigh_l: 'thigh_l' });
  });

  it('lists 20 required roles and 16 core roles', () => {
    expect(REQUIRED_ROLES).toHaveLength(20);
    expect(CORE_ROLES).toHaveLength(16);
    expect(missingCore({})).toHaveLength(16);
  });
});

describe('imported layer masks (B17, SPEC §30.6)', () => {
  it('derives each imported bone\'s layer part from its role; legs and hips never join the upper or head layers', async () => {
    const { roleMapParts } = await import('../../animation/layers/masks.ts');
    const bones = mixamo('mixamorig');
    const { map } = detectHumanoid(bones);
    const parts = roleMapParts(map, bones.map((b) => b.name));
    expect(parts.mixamorigLeftArm).toBe('upper');
    expect(parts.mixamorigSpine2).toBe('upper');
    expect(parts.mixamorigHead).toBe('head');
    expect(parts.mixamorigHips).toBe('lower');
    expect(parts.mixamorigLeftUpLeg).toBe('lower');
    expect(parts.mixamorigHeadTop_End).toBe('lower');
  });
});

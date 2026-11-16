// QR9 (SPEC §43.9): garment chains from geometry, chain collisions against the legs, gust response, wrinkle weights.
import { describe, expect, it } from 'vitest';
import { solveChain } from '../hair/collide.ts';
import { length, sub, type Vec3 } from '../hair/vec.ts';
import { NEUTRAL_ANGLES } from '../softTissue/flex.ts';
import { buildClothRig, chainU, CLOTH_NODES, packChains, unpackChains } from './clothChains.ts';
import { clothBlock, clothProfile, profileMoves } from './clothProfiles.ts';
import { chainBones, chainTargets, clothGustAt, moveOnChain, selfClothGust } from './clothSolve.ts';
import { garmentWrinkleZones, packZone, unpackZone, WRINKLE_JOINTS, wrinkleAmounts, wrinkleStrength } from './wrinkles.ts';

const JOINTS: Record<string, Vec3> = {
  pelvis: [0, 0.864, 0.022], spine_01: [0, 0.935, -0.024], spine_02: [0, 0.997, -0.002], spine_03: [0, 1.086, 0.01],
  thigh_l: [0.1, 0.851, 0.017], calf_l: [0.136, 0.469, 0.048], foot_l: [0.165, 0.069, 0.026],
  thigh_r: [-0.1, 0.851, 0.017], calf_r: [-0.136, 0.469, 0.048], foot_r: [-0.165, 0.069, 0.026],
  upperarm_l: [0.158, 1.302, 0.021], lowerarm_l: [0.321, 1.124, 0.026], hand_l: [0.434, 1.0, 0.167],
  upperarm_r: [-0.158, 1.302, 0.021], lowerarm_r: [-0.321, 1.124, 0.026], hand_r: [-0.434, 1.0, 0.167],
};

/** A cone skirt: rings of vertices from the waist (y 0.96) to the hem (y 0.6), radius growing downward. */
function skirtPositions(rings = 13, around = 36): Float32Array {
  const out: number[] = [];
  for (let r = 0; r < rings; r++) {
    const y = 0.96 - (r / (rings - 1)) * 0.36;
    const radius = 0.16 + (0.96 - y) * 0.25;
    for (let a = 0; a < around; a++) {
      const th = (a / around) * Math.PI * 2;
      out.push(Math.sin(th) * radius, y, 0.02 + Math.cos(th) * radius);
    }
  }
  return Float32Array.from(out);
}

describe('garment chains', () => {
  it('builds a ring of chains under the hips for a skirt, every vertex below linked', () => {
    const positions = skirtPositions();
    const rig = buildClothRig({ positions, index: null, zone: null, armWeight: null, joints: JOINTS, profile: clothProfile('garment.skirt'), maxChains: 12 });
    expect(rig.chains.length).toBe(12);
    for (const chain of rig.chains) {
      expect(chain.nodes).toHaveLength(CLOTH_NODES);
      expect(chain.rootY).toBeCloseTo(0.851, 3);
      expect(chain.span).toBeGreaterThan(0.2);
      expect(chainU(chain, chain.rootY - chain.span)).toBe(1);
    }
    const count = positions.length / 3;
    for (let i = 0; i < count; i++) {
      const y = positions[i * 3 + 1]!;
      const linked = rig.links[i * 3]! >= 0 || rig.links[i * 3 + 1]! >= 0;
      expect(linked).toBe(y < 0.851);
    }
  });

  it('turns small zone-2 pieces into dangles and leaves strings around the body alone', () => {
    // A hanging tie tail (4 cm, zone 2) and a long horizontal string (30 cm, zone 2).
    const positions: number[] = [];
    const zone: number[] = [];
    const index: number[] = [];
    const strip = (x0: number, y0: number, dx: number, dy: number, n: number): void => {
      const start = positions.length / 3;
      for (let k = 0; k <= n; k++) {
        positions.push(x0 + dx * (k / n), y0 + dy * (k / n), 0.1, x0 + dx * (k / n) + 0.004, y0 + dy * (k / n), 0.1);
        zone.push(2, 2);
      }
      for (let k = 0; k < n; k++) index.push(start + k * 2, start + k * 2 + 1, start + k * 2 + 2, start + k * 2 + 1, start + k * 2 + 3, start + k * 2 + 2);
    };
    strip(0.19, 0.9, 0, -0.04, 8);
    strip(-0.15, 0.95, 0.3, 0, 20);
    const rig = buildClothRig({
      positions: Float32Array.from(positions), index, zone, armWeight: null, joints: JOINTS, profile: clothProfile('garment.swim_side_tie'), maxChains: 12,
    });
    expect(rig.chains).toHaveLength(1);
    expect(rig.chains[0]!.kind).toBe('dangle');
    expect(rig.chains[0]!.span).toBeCloseTo(0.04, 3);
    expect(rig.links[(positions.length / 3 - 1) * 3]).toBe(-1);
  });

  it('packs chain pairs and zones losslessly enough for the shader', () => {
    const v = packChains(22, 33, 0.4);
    const u = unpackChains(v);
    expect(u.a).toBe(22);
    expect(u.b).toBe(33);
    expect(u.wB).toBeCloseTo(0.4, 3);
    expect(unpackChains(packChains(-1, 5, 1))).toMatchObject({ a: -1, b: 5 });
    expect(unpackZone(packZone(3, 0.75))).toEqual({ zone: 3, weight: expect.closeTo(0.75, 5) as number });
    expect(packZone(0, 1)).toBe(0);
  });

  it('puts garments in their category block', () => {
    expect(clothBlock('bottom')).toEqual({ base: 10, size: 12 });
    expect(clothBlock('outer')?.base).toBe(22);
    expect(clothBlock('footwear')).toBeNull();
    expect(profileMoves(clothProfile('garment.coat'))).toBe(true);
    expect(profileMoves(clothProfile('garment.jeans'))).toBe(false);
    expect(clothProfile('garment.jeans').wrinkles).toContain('knee_l');
  });
});

describe('chain solve', () => {
  const straight: Vec3[] = [[0.1, 0.85, 0.12], [0.1, 0.75, 0.12], [0.1, 0.65, 0.12], [0.1, 0.55, 0.12]];

  it('keeps a skirt chain out of a thigh that swings into it (never passes through the leg)', () => {
    // The left thigh swung forward: its capsule now passes where the hung chain hangs.
    const thigh = { kind: 'capsule' as const, a: [0.1, 0.85, 0.05] as Vec3, b: [0.12, 0.5, 0.32] as Vec3, radius: 0.07, own: true };
    // The skinned chain follows the thigh (2 cm outside it), the hung one stays straight.
    const skinned: Vec3[] = [[0.1, 0.85, 0.14], [0.104, 0.75, 0.215], [0.11, 0.66, 0.29], [0.115, 0.57, 0.36]];
    const targets = chainTargets({ skinned, hung: straight, lag: [], elevations: [-Math.PI / 2, -Math.PI / 2, -Math.PI / 2] },
      { follow: 0.2, gravity: 0.7, blow: [0, 0, 0] });
    const solved = solveChain(skinned, targets, [thigh], 0.008);
    for (const p of solved.slice(1)) {
      const ab = sub(thigh.b, thigh.a);
      const t = Math.min(1, Math.max(0, ((p[0] - thigh.a[0]) * ab[0] + (p[1] - thigh.a[1]) * ab[1] + (p[2] - thigh.a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
      const c: Vec3 = [thigh.a[0] + ab[0] * t, thigh.a[1] + ab[1] * t, thigh.a[2] + ab[2] * t];
      // Never deeper than the skinned garment there (a few tenths of a millimetre at most).
      expect(length(sub(p, c))).toBeGreaterThanOrEqual(thigh.radius - 0.001);
    }
    // The hung chain alone would sit inside the thigh: the solve moved the front forward.
    expect(solved[3]![2]).toBeGreaterThan(straight[3]![2] + 0.05);
  });

  it('maps the skinned chain onto the solved one (bones), the root fade keeping the waist still', () => {
    const skinned = straight;
    const solved: Vec3[] = [[0.1, 0.85, 0.12], [0.1, 0.752, 0.14], [0.1, 0.655, 0.17], [0.1, 0.56, 0.2]];
    const bones = chainBones(skinned, solved);
    const tip = moveOnChain(skinned[3]!, 1, bones, 0.3);
    expect(length(sub(tip, solved[3]!))).toBeLessThan(0.02);
    const root = moveOnChain(skinned[0]!, 0, bones, 0.3);
    expect(length(sub(root, skinned[0]!))).toBeLessThan(1e-9);
  });

  it('follows the skinned chain fully when seated (the correctives win) and hangs otherwise', () => {
    const skinned: Vec3[] = [[0.1, 0.5, 0.1], [0.1, 0.5, 0.2], [0.1, 0.5, 0.3], [0.1, 0.5, 0.4]];
    const hung: Vec3[] = [[0.1, 0.5, 0.1], [0.1, 0.4, 0.1], [0.1, 0.3, 0.1], [0.1, 0.2, 0.1]];
    const el = [-Math.PI / 2, -Math.PI / 2, -Math.PI / 2];
    const seated = chainTargets({ skinned, hung, lag: [], elevations: el }, { follow: 1, gravity: 0.7, blow: [0, 0, 0] });
    expect(length(sub(seated[3]!, skinned[3]!))).toBeLessThan(1e-9);
    const standing = chainTargets({ skinned, hung, lag: [], elevations: el }, { follow: 0, gravity: 0.7, blow: [0, 0, 0] });
    expect(length(sub(standing[3]!, hung[3]!))).toBeLessThan(1e-9);
  });
});

describe('gusts on clothes', () => {
  const gust = { t: 1, source: [0, 0.8, 0] as Vec3, direction: [0, 0, 1] as Vec3, size: 1, strength: 1 };

  it('pushes a nearby skirt away from the source after the gust arrives, then settles', () => {
    const point: Vec3 = [0, 0.7, 0.5];
    expect(length(clothGustAt(gust, point, 0.9))).toBe(0);
    const peak = clothGustAt(gust, point, 1 + 0.5 / 3 + 0.15);
    expect(peak[2]).toBeGreaterThan(0.05);
    expect(length(clothGustAt(gust, point, 6))).toBe(0);
    // Out of reach or behind the source: nothing.
    expect(length(clothGustAt(gust, [0, 0.7, 3], 1.5))).toBe(0);
    expect(length(clothGustAt(gust, [0, 0.7, -0.5], 1.3))).toBe(0);
  });

  it('puffs the own skirt along the gas with a lift; bigger farts push more', () => {
    const own = selfClothGust({ ...gust, direction: [0, -0.3, -1] }, 1.2);
    expect(own[2]).toBeLessThan(0);
    const big = selfClothGust({ ...gust, direction: [0, -0.3, -1], size: 3 }, 1.2);
    expect(length(big)).toBeGreaterThan(length(own));
    expect(length(selfClothGust({ ...gust, strength: 0 }, 1.2))).toBe(0);
  });
});

describe('wrinkles', () => {
  it('weights wrinkles by joint angle: none straight, full when bent', () => {
    const straight = wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [0.1, 0.1], knee: [0, 0], hipFlex: [0, 0], spineFlex: 0 });
    expect(Array.from(straight).every((v) => v === 0)).toBe(true);
    const bent = wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [2.2, 0.1], knee: [1.0, 2.0], hipFlex: [1.57, 0], spineFlex: 0.4 });
    expect(bent[WRINKLE_JOINTS.indexOf('elbow_l')]).toBe(1);
    expect(bent[WRINKLE_JOINTS.indexOf('elbow_r')]).toBe(0);
    expect(bent[WRINKLE_JOINTS.indexOf('knee_l')]).toBeGreaterThan(0.3);
    expect(bent[WRINKLE_JOINTS.indexOf('knee_l')]).toBeLessThan(1);
    expect(bent[WRINKLE_JOINTS.indexOf('knee_r')]).toBe(1);
    expect(bent[WRINKLE_JOINTS.indexOf('hip_l')]).toBe(1);
    expect(bent[WRINKLE_JOINTS.indexOf('waist')]).toBeGreaterThan(0.3);
    // Scaled by the Clothing motion amount, never above 1.
    expect(wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [1.1, 0.1] }, 0)[0]).toBe(0);
    expect(wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [2.2, 0.1] }, 2)[0]).toBe(1);
  });

  it('zones the inner elbow of a sleeve more than its outside, and nothing far from the joint', () => {
    const elbow = JOINTS.lowerarm_l!;
    // The forearm bends forward (+Z) at rest: the inner side is in front of the elbow.
    const inner: Vec3 = [elbow[0], elbow[1], elbow[2] + 0.05];
    const outer: Vec3 = [elbow[0], elbow[1], elbow[2] - 0.05];
    const far: Vec3 = [JOINTS.upperarm_l![0], JOINTS.upperarm_l![1], JOINTS.upperarm_l![2] + 0.05];
    const { zone } = garmentWrinkleZones(Float32Array.from([...inner, ...outer, ...far]), JOINTS, ['elbow_l', 'elbow_r']);
    const zi = unpackZone(zone[0]!);
    const zo = unpackZone(zone[1]!);
    expect(zi.zone).toBe(WRINKLE_JOINTS.indexOf('elbow_l') + 1);
    expect(zi.weight).toBeGreaterThan(zo.weight);
    expect(zone[2]).toBe(0);
    const amounts = wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [2.2, 0.1] });
    expect(wrinkleStrength(zone[0]!, amounts)).toBeCloseTo(zi.weight, 5);
    expect(wrinkleStrength(zone[0]!, wrinkleAmounts({ ...NEUTRAL_ANGLES, elbow: [0.1, 0.1] }))).toBe(0);
  });

  it('gives knees wrinkles on trousers and none on a garment without wrinkle joints', () => {
    const knee = JOINTS.calf_l!;
    const p = Float32Array.from([knee[0], knee[1], knee[2] - 0.06]);
    expect(unpackZone(garmentWrinkleZones(p, JOINTS, clothProfile('garment.jeans').wrinkles).zone[0]!).zone).toBe(WRINKLE_JOINTS.indexOf('knee_l') + 1);
    expect(garmentWrinkleZones(p, JOINTS, clothProfile('garment.skirt').wrinkles).zone[0]).toBe(0);
  });
});

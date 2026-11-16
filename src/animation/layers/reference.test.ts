import { AnimationClip, AnimationMixer, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { layerCorrectives } from './correctives.ts';
import { armsDiffer } from './dip.ts';
import { LayeredMixer } from './layeredMixer.ts';
import { BASE_PARTS, partOf, partsClip, trackAllowed } from './masks.ts';
import {
  clipParts, composeLayers, LayerRefCache, layerRefs, type LayerRefs, NO_REFS, partMode, REFERENCE_BONES, restLocals, trunkGain,
} from './reference.ts';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const q = (axis: Vector3, deg: number): Quaternion => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
const deg = (a: Quaternion, b: Quaternion): number => (a.angleTo(b) * 180) / Math.PI;
const hold = (name: string, value: Quaternion): QuaternionKeyframeTrack =>
  new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [...value.toArray(), ...value.toArray()]);

const BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'neck_01', 'head', 'thigh_l'];
const PARENT: Record<string, string> = {
  spine_01: 'pelvis', spine_02: 'spine_01', spine_03: 'spine_02', clavicle_l: 'spine_03', clavicle_r: 'spine_03',
  upperarm_l: 'clavicle_l', upperarm_r: 'clavicle_r', neck_01: 'spine_03', head: 'neck_01', thigh_l: 'pelvis',
};

function rig() {
  const root = new Group();
  const bones = new Map<string, Bone>();
  for (const name of BONES) {
    const bone = Object.assign(new Bone(), { name });
    bone.position.set(0, name === 'pelvis' ? 1 : 0.1, 0);
    (PARENT[name] ? bones.get(PARENT[name]!)! : root).add(bone);
    bones.set(name, bone);
  }
  return { root, bones, mixer: new AnimationMixer(root) };
}

/** A clip holding one rotation per bone. */
const pose = (name: string, rotations: Record<string, Quaternion>): AnimationClip =>
  new AnimationClip(name, 1, Object.entries(rotations).map(([bone, r]) => hold(bone, r)));

// Base: a stooped-forward idle (spine 10° forward each), arms down, neck tipped 5°.
const BASE: Record<string, Quaternion> = {
  pelvis: q(X, 0), spine_01: q(X, 10), spine_02: q(X, 10), spine_03: q(X, 10), clavicle_l: q(Z, 5), clavicle_r: q(Z, -5),
  upperarm_l: q(Z, 80), upperarm_r: q(Z, -80), neck_01: q(X, 5), head: q(Y, 0), thigh_l: q(X, 0),
};
// Reference of the gesture: an extended idle (spine −15°, clavicles back 30°), the family the gesture was keyed on.
const REF: Record<string, Quaternion> = {
  spine_01: q(X, -15), spine_02: q(X, -15), spine_03: q(X, -15), clavicle_l: q(Y, 30), clavicle_r: q(Y, -30), neck_01: q(X, 0), head: q(Y, 0),
};
// The gesture: its reference plus a 6° forward bend of spine_02 and a head turn; right arm raised, left arm unchanged.
const GESTURE: Record<string, Quaternion> = {
  ...REF, spine_02: REF.spine_02!.clone().multiply(q(X, 6)), head: q(Y, 25), upperarm_r: q(Z, 10), upperarm_l: q(Z, 60),
};
const refsOf = (arms: LayerRefs['arms'] = { l: false, r: true }): LayerRefs => ({ ref: new Map(Object.entries(REF)), arms });
const tuple = (r: Quaternion): [number, number, number, number] => [r.x, r.y, r.z, r.w];

describe('layer reference (follow-up #44, SPEC §30.2)', () => {
  it('lying bases and the crouch inside a box take no trunk delta', () => {
    expect(trunkGain('clip.lie_back', { posture: 'lie_back' })).toBe(0);
    expect(trunkGain('clip.bed_lie_l_side', { posture: 'lie_side' })).toBe(0);
    expect(trunkGain('clip.lay_front', { posture: 'lie_front' })).toBe(0);
    expect(trunkGain('clip.crouch_inside', { posture: 'kneel' })).toBe(0);
    expect(trunkGain('clip.kneel', { posture: 'kneel' })).toBe(1);
    expect(trunkGain('clip.sit_couch', { posture: 'sit' })).toBe(1);
    expect(trunkGain('fallback', null)).toBe(1);
  });

  it('completes a manifest reference with the rest rotations and reads the moved arms per sex', () => {
    const rest = new Map(REFERENCE_BONES.map((b) => [b, q(Z, 1)]));
    const refs = layerRefs({ spineRef: { female: { spine_01: tuple(q(X, -15)) } }, activeArms: ['r'] }, 'female', rest);
    expect(deg(refs.ref!.get('spine_01')!, q(X, -15))).toBeLessThan(1e-3);
    expect(deg(refs.ref!.get('head')!, q(Z, 1))).toBeLessThan(1e-3);
    expect(refs.ref!.size).toBe(REFERENCE_BONES.length);
    expect(refs.arms).toEqual({ l: false, r: true });
    // Another sex without a map, or no metadata at all: no reference (the layer overrides), both arms.
    expect(layerRefs({ spineRef: { female: {} } }, 'male', rest)).toEqual(NO_REFS);
    expect(layerRefs(null, 'male', rest)).toEqual(NO_REFS);
    expect(layerRefs({ activeArms: [] }, 'male', rest).arms).toEqual({ l: true, r: true }); // an empty list: both
    const cache = new LayerRefCache('female', rest);
    expect(cache.of('clip.x', null)).toBe(NO_REFS);
    const first = cache.of('clip.x', { activeArms: ['l'] });
    expect(cache.of('clip.x', { activeArms: ['r'] })).toBe(first);
  });

  it('rest locals come from the bind world rotations of each bone and its parent', () => {
    const world = new Map<string, Quaternion>([['spine_02', q(X, 10)], ['spine_03', q(X, 25)], ['neck_01', q(X, 25).multiply(q(Y, 5))]]);
    const locals = restLocals(world, (b) => ({ spine_03: 'spine_02', neck_01: 'spine_03' })[b] ?? null);
    expect(deg(locals.get('spine_03')!, q(X, 15))).toBeLessThan(1e-3);
    expect(deg(locals.get('neck_01')!, q(Y, 5))).toBeLessThan(1e-3);
    expect(locals.has('spine_01')).toBe(false);
  });

  it('plays the trunk as q_base · q_ref⁻¹ · q_clip and overrides only the arms the clip moves', () => {
    const base = new Map(Object.entries(BASE));
    const out = composeLayers(base, [{ layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight: 1, refs: refsOf() }], 1);
    expect(deg(out.get('spine_01')!, BASE.spine_01!)).toBeLessThan(1e-3); // no family difference
    expect(deg(out.get('spine_02')!, BASE.spine_02!.clone().multiply(q(X, 6)))).toBeLessThan(1e-3); // its own bend kept
    expect(deg(out.get('clavicle_l')!, BASE.clavicle_l!)).toBeLessThan(1e-3); // the idle arm's clavicle: no retraction
    // Round 4: the moved arm hangs from the clip's own clavicle (the base's 5° roll no longer swings the hand).
    expect(deg(out.get('clavicle_r')!, GESTURE.clavicle_r!)).toBeLessThan(1e-3);
    expect(deg(out.get('upperarm_r')!, GESTURE.upperarm_r!)).toBeLessThan(1e-3);
    expect(deg(out.get('upperarm_l')!, BASE.upperarm_l!)).toBeLessThan(1e-3); // the idle arm stays the base's
    expect(deg(out.get('neck_01')!, BASE.neck_01!)).toBeLessThan(1e-3); // the upper layer leaves the head alone
    // Lying (gain 0): the whole trunk stays, the idle clavicle too; the moved arm still takes its clavicle.
    const lying = composeLayers(base, [{ layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight: 1, refs: refsOf() }], 0);
    for (const b of ['spine_01', 'spine_02', 'spine_03', 'clavicle_l']) expect(deg(lying.get(b)!, BASE[b]!)).toBeLessThan(1e-3);
    expect(deg(lying.get('clavicle_r')!, GESTURE.clavicle_r!)).toBeLessThan(1e-3);
    // Half weight: the moved arm's clavicle slerps halfway to the clip's.
    const half = composeLayers(base, [{ layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight: 0.5, refs: refsOf() }], 1);
    expect(deg(half.get('clavicle_r')!, BASE.clavicle_r!.clone().slerp(GESTURE.clavicle_r!, 0.5))).toBeLessThan(1e-3);
    const old = composeLayers(base, [{ layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight: 1, refs: NO_REFS }], 1);
    expect(deg(old.get('spine_01')!, GESTURE.spine_01!)).toBeLessThan(1e-3); // older manifests: override as before
    expect(deg(old.get('upperarm_l')!, GESTURE.upperarm_l!)).toBeLessThan(1e-3);
  });

  it('LayeredMixer plays exactly what composeLayers models (Pose-tab slots, timeline blocks, weights, gain)', () => {
    for (const [weight, gain] of [[1, 1], [0.5, 1], [1, 0], [0.7, 0.4]] as const) {
      const r = rig();
      const layers = new LayeredMixer(r.mixer);
      layers.setBase(pose('base', BASE), gain);
      layers.setLayer('upper', 'clip.gesture', pose('gesture', GESTURE), { weight, speed: 1, offset: 0, loop: true }, refsOf());
      layers.setLayer('head', 'clip.gesture', pose('gesture-h', GESTURE), { weight, speed: 1, offset: 0, loop: true }, refsOf());
      layers.update(0, 1, 0);
      const want = composeLayers(new Map(Object.entries(BASE)), [
        { layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight, refs: refsOf() },
        { layer: 'head', pose: new Map(Object.entries(GESTURE)), weight, refs: refsOf() },
      ], gain);
      // 0.05°: float32 keys (angleTo of nearly equal quaternions reads their rounding as a few hundredths of a degree).
      for (const b of BONES) expect(deg(r.bones.get(b)!.quaternion, want.get(b)!), `${b} w${weight} g${gain}`).toBeLessThan(0.05);
      expect(layers.cover.armR).toBeCloseTo(weight, 5);
      expect(layers.cover.clavR).toBeCloseTo(weight, 5);
      expect(layers.cover.armL).toBe(0);
      expect(layers.cover.clavL).toBe(0);
      expect(layers.cover.trunk).toBe(0);
      // The head layer's delta, for the look-at: q_ref⁻¹ · q_clip by its weight.
      const d = layers.headDelta('head', new Quaternion());
      expect(deg(d, new Quaternion().slerp(q(Y, 25), weight))).toBeLessThan(0.01);
    }
  });

  it('timeline blocks use their refs; a timeline base block brings its gain', () => {
    const r = rig();
    const layers = new LayeredMixer(r.mixer);
    layers.setBase(pose('stand', BASE), 1);
    const lie = pose('lie', { ...BASE, spine_01: q(X, -90) });
    const clips: Record<string, AnimationClip> = { 'clip.lie': lie, 'clip.gesture': pose('gesture', GESTURE) };
    layers.update(0, 1, 0, {
      samples: [
        { layer: 'base', blockId: 'a', clipId: 'clip.lie', localTime: 0, weight: 1 },
        { layer: 'upper', blockId: 'b', clipId: 'clip.gesture', localTime: 0, weight: 1 },
      ],
      clip: (id) => clips[id],
      refs: () => refsOf(),
      gain: (id) => (id === 'clip.lie' ? 0 : 1),
    });
    expect(deg(r.bones.get('spine_01')!.quaternion, q(X, -90))).toBeLessThan(0.05); // the lying trunk stays (float32 keys)
    expect(deg(r.bones.get('spine_02')!.quaternion, BASE.spine_02!)).toBeLessThan(0.01);
    expect(deg(r.bones.get('upperarm_r')!.quaternion, GESTURE.upperarm_r!)).toBeLessThan(0.01);
    expect(deg(r.bones.get('upperarm_l')!.quaternion, BASE.upperarm_l!)).toBeLessThan(0.01);
    expect(deg(r.bones.get('clavicle_r')!.quaternion, GESTURE.clavicle_r!)).toBeLessThan(0.05); // its clavicle, lying too
    expect(deg(r.bones.get('clavicle_l')!.quaternion, BASE.clavicle_l!)).toBeLessThan(0.01);
  });

  it('without a reference (an older manifest) an idle clavicle follows the trunk override, scaled by the gain', () => {
    for (const gain of [1, 0.5, 0]) {
      const r = rig();
      const layers = new LayeredMixer(r.mixer);
      layers.setBase(pose('base', BASE), gain);
      const refs: LayerRefs = { ref: null, arms: { l: false, r: true } };
      layers.setLayer('upper', 'clip.gesture', pose('gesture', GESTURE), { weight: 1, speed: 1, offset: 0, loop: true }, refs);
      layers.update(0, 1, 0);
      const want = composeLayers(new Map(Object.entries(BASE)), [{ layer: 'upper', pose: new Map(Object.entries(GESTURE)), weight: 1, refs }], gain);
      for (const b of BONES) expect(deg(r.bones.get(b)!.quaternion, want.get(b)!), `${b} g${gain}`).toBeLessThan(0.05);
      expect(layers.cover.clavL).toBeCloseTo(gain, 5);
      expect(layers.cover.clavR).toBeCloseTo(1, 5);
    }
  });
});

describe('base parts (follow-up #44)', () => {
  it('partition every bone: lower, trunk, each clavicle, each arm, neck', () => {
    expect(BASE_PARTS).toEqual(['lower', 'trunk', 'clavL', 'clavR', 'armL', 'armR', 'neck']);
    expect(['pelvis', 'thigh_l', 'Root', 'tail'].map(partOf)).toEqual(['lower', 'lower', 'lower', 'lower']);
    expect(['spine_01', 'spine_03', 'clavicle_l', 'clavicle_r'].map(partOf)).toEqual(['trunk', 'trunk', 'clavL', 'clavR']);
    expect(['upperarm_l', 'hand_l', 'pinky_03_l'].map(partOf)).toEqual(['armL', 'armL', 'armL']);
    expect(['lowerarm_r', 'thumb_01_r'].map(partOf)).toEqual(['armR', 'armR']);
    expect(['neck_01', 'head'].map(partOf)).toEqual(['neck', 'neck']);
    // The upper mask is exactly the trunk, the clavicles and both arms.
    for (const b of ['spine_02', 'clavicle_l', 'upperarm_r', 'index_02_l']) expect(trackAllowed('upper', `${b}.quaternion`)).toBe(true);
  });

  it('part clips share the source tracks and are cached per (clip, parts)', () => {
    const clip = pose('wave', { pelvis: q(X, 0), spine_01: q(X, 5), upperarm_l: q(Z, 10), upperarm_r: q(Z, 20), head: q(Y, 3) });
    const arms = partsClip(clip, ['armR', 'armL']);
    expect(partsClip(clip, ['armL', 'armR'])).toBe(arms);
    expect(arms.tracks.map((t) => t.name)).toEqual(['upperarm_l.quaternion', 'upperarm_r.quaternion']);
    expect(arms.tracks[0]).toBe(clip.tracks[2]);
    expect(partsClip(clip, ['trunk']).tracks.map((t) => t.name)).toEqual(['spine_01.quaternion']);
    expect(partsClip(clip, ['lower']).tracks.map((t) => t.name)).toEqual(['pelvis.quaternion']);
  });

  it('a clip overrides each moved arm with its clavicle; its core carries the trunk and the idle clavicles', () => {
    const one = clipParts('upper', refsOf());
    expect(one.arms).toEqual(['armR', 'clavR']);
    expect(one.core).toEqual(['trunk', 'clavL']);
    expect(one.coreSides).toEqual({ l: true, r: false });
    expect(one.delta).toBe(true);
    const both = clipParts('upper', { ref: null, arms: { l: true, r: true } });
    expect(both.arms).toEqual(['armL', 'clavL', 'armR', 'clavR']);
    expect(both.core).toEqual(['trunk']);
    expect(both.delta).toBe(false);
    expect(clipParts('head', refsOf())).toMatchObject({ arms: [], core: ['neck'], delta: true });
    expect(partMode('upper', 'clavR', refsOf())).toBe('override');
    expect(partMode('upper', 'clavL', refsOf())).toBe('delta');
    expect(partMode('upper', 'clavL', { ref: null, arms: { l: false, r: true } })).toBe('override');
    expect(partMode('head', 'clavL', refsOf())).toBe('none');
  });
});

describe('layer correctives and crossfade dips (follow-up #44)', () => {
  it('base arm correctives give way only on the arm a clip overrides', () => {
    const out = layerCorrectives({
      base: [['upperarm_l', [10, 0, 0]], ['upperarm_r', [10, 0, 0]], ['spine_02', [4, 0, 0]]], share: 1, timeline: [],
      upper: [['upperarm_r', [0, 6, 0]]], head: [], effective: { upper: 1, head: 0 }, cover: { trunk: 0, clavL: 0, clavR: 1, armL: 0, armR: 1, neck: 0 },
    });
    expect(out).toEqual([['upperarm_l', [10, 0, 0]], ['spine_02', [4, 0, 0]], ['upperarm_r', [0, 6, 0]]]);
  });

  it('a pair dips when an arm both clips move turns more than 60° at the shoulder', () => {
    const a = { clip: pose('hips', { upperarm_r: q(Z, -40) }), time: 0, arms: { l: true, r: true } };
    const near = { clip: pose('near', { upperarm_r: q(Z, -10) }), time: 0, arms: { l: true, r: true } };
    const far = { clip: pose('far', { upperarm_r: q(X, 70) }), time: 0, arms: { l: true, r: true } };
    expect(armsDiffer(a, near)).toBe(false);
    expect(armsDiffer(a, far)).toBe(true);
    expect(armsDiffer(a, { ...far, arms: { l: true, r: false } })).toBe(false); // the right arm only goes back to the base
  });
});

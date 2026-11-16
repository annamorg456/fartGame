import { AnimationClip, AnimationMixer, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { LayeredMixer } from './layeredMixer.ts';

const q = (axis: Vector3, deg: number): Quaternion => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
const Z = new Vector3(0, 0, 1);
const Y = new Vector3(0, 1, 0);
const hold = (name: string, value: Quaternion): QuaternionKeyframeTrack =>
  new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [...value.toArray(), ...value.toArray()]);

function rig() {
  const root = new Group();
  const pelvis = Object.assign(new Bone(), { name: 'pelvis' });
  const arm = Object.assign(new Bone(), { name: 'upperarm_r' });
  const head = Object.assign(new Bone(), { name: 'head' });
  const thigh = Object.assign(new Bone(), { name: 'thigh_l' });
  root.add(pelvis);
  pelvis.add(arm, head, thigh);
  return { root, pelvis, arm, head, thigh, mixer: new AnimationMixer(root) };
}

// Base: seated (pelvis low, thigh bent, arm down 10°, head straight). Wave: arm up 90°, but it also carries pelvis and
// thigh tracks that the upper mask must drop.
const base = (): AnimationClip => new AnimationClip('sit', 1, [
  new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 0.45, 0, 0, 0.45, 0]),
  hold('thigh_l', q(Z, 80)), hold('upperarm_r', q(Z, 10)), hold('head', q(Y, 0)),
]);
const wave = (): AnimationClip => new AnimationClip('wave', 1, [
  new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 1, 0, 0, 1, 0]),
  hold('thigh_l', q(Z, 0)), hold('upperarm_r', q(Z, 90)), hold('head', q(Y, 30)),
]);
const deg = (a: Quaternion, b: Quaternion): number => (a.angleTo(b) * 180) / Math.PI;

describe('layered mixer (SPEC §30.2)', () => {
  it('an upper action overrides the arms by its weight; hips and legs stay on the base', () => {
    const r = rig();
    const layers = new LayeredMixer(r.mixer);
    layers.setBase(base());
    layers.setLayer('upper', 'clip.wave', wave(), { weight: 1, speed: 1, offset: 0, loop: true });
    layers.update(0, 1, 0); // dt ≥ fade: fully ramped in
    expect(deg(r.arm.quaternion, q(Z, 90))).toBeLessThan(0.5);
    expect(r.pelvis.position.y).toBeCloseTo(0.45, 5);
    expect(deg(r.thigh.quaternion, q(Z, 80))).toBeLessThan(0.5);
    expect(deg(r.head.quaternion, q(Y, 0))).toBeLessThan(0.5); // the upper mask leaves the head to the base

    layers.setLayer('upper', 'clip.wave', null, { weight: 0.5, speed: 1, offset: 0, loop: true });
    layers.update(0, 0, 0);
    expect(deg(r.arm.quaternion, q(Z, 50))).toBeLessThan(0.5); // halfway between 10° and 90°
  });

  it('head and upper layers combine; removing an action ramps back to the base', () => {
    const r = rig();
    const layers = new LayeredMixer(r.mixer);
    layers.setBase(base());
    layers.setLayer('upper', 'clip.wave', wave(), { weight: 1, speed: 1, offset: 0, loop: true });
    layers.setLayer('head', 'clip.shake', wave(), { weight: 1, speed: 1, offset: 0, loop: true });
    layers.update(0, 1, 0);
    expect(deg(r.head.quaternion, q(Y, 30))).toBeLessThan(0.5);
    expect(deg(r.arm.quaternion, q(Z, 90))).toBeLessThan(0.5);
    layers.setLayer('head', null, null, null);
    layers.update(0, 1, 0);
    expect(deg(r.head.quaternion, q(Y, 0))).toBeLessThan(0.5);
    expect(layers.layerClipId('head')).toBe('');
  });

  it('nothing drifts over 30 s of play', () => {
    const r = rig();
    const layers = new LayeredMixer(r.mixer);
    layers.setBase(base());
    layers.setLayer('upper', 'clip.wave', wave(), { weight: 1, speed: 1.3, offset: 0, loop: true });
    layers.setLayer('additive', 'clip.breathe', wave(), { weight: 1, speed: 1, offset: 0, loop: true });
    for (let t = 0; t <= 30; t += 1 / 30) layers.update(t, 1 / 30, t % 1);
    expect(r.pelvis.position.y).toBeCloseTo(0.45, 5);
    expect(deg(r.thigh.quaternion, q(Z, 80))).toBeLessThan(0.5);
  });

  it('ANIME1: settle() finishes a clip swap at once, whatever ramp the frame clock had reached', () => {
    const pose = (frames: number): Quaternion => {
      const r = rig();
      const layers = new LayeredMixer(r.mixer);
      layers.setBase(base());
      layers.update(0, 0, 0);
      layers.setBase(wave()); // a Pose-tab swap
      layers.setLayer('upper', 'clip.wave', base(), { weight: 1, speed: 1, offset: 0, loop: true });
      for (let i = 0; i < frames; i++) layers.update(0, 1 / 60, 0); // part of the crossfade on the live clock
      layers.settle();
      expect(layers.settled).toBe(true);
      layers.update(0, 0, 0);
      return r.thigh.quaternion.clone();
    };
    const a = pose(0);
    const b = pose(5);
    expect(deg(a, b)).toBeLessThan(1e-4);
    expect(deg(a, q(Z, 0))).toBeLessThan(0.5); // the new base's thigh, fully in
  });
});

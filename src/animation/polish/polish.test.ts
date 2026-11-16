// QR3 (SPEC §43.3): inertial blend math, transition insertion from attach keys, anticipation timing, posture offsets,
// overlap and turning before walking.
import { AnimationClip, Bone, Quaternion, QuaternionKeyframeTrack, Skeleton, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { AttachKeyValue, ClipBlock, Keyframe, KeyTransform } from '../timeline/model.ts';
import { sampleLayers } from '../timeline/crossfade.ts';
import { counterWeight, moveEvents, overshootWeight } from './anticipation.ts';
import { axisAngle, blendsInertially, boundaries, decayOf, inertialize, quatDiff, rotationVector } from './inertial.ts';
import { mul, overlapLocals, toward } from './overlap.ts';
import { POSTURE_STYLES, postureOffsets, postureShare, scaledPosture } from './posture.ts';
import { PolishRig } from './rig.ts';
import { DEFAULT_POLISH, isDefaultPolish, mergePolish, polishOf } from './settings.ts';
import { deriveTransitions, rootBlendAt, SIT_DOWN_CLIP, STAND_UP_CLIP, withTransitionBlocks } from './transitions.ts';
import { turnFirstYaw, wrapDeg, yawOfRotation } from './turn.ts';

const block = (o: Partial<ClipBlock> & Pick<ClipBlock, 'id' | 'start' | 'length'>): ClipBlock => ({
  clipId: 'clip.x', speed: 1, offset: 0, weight: 1, blendIn: 0.25, blendOut: 0.25, loop: false, ...o,
});

describe('inertial blending', () => {
  it('starts at the difference, ends at zero with zero slope, and never overshoots', () => {
    const T = 0.4;
    expect(inertialize(1, 0, T, 0)).toBeCloseTo(1, 6);
    expect(inertialize(1, 0, T, T)).toBe(0);
    const h = 1e-4;
    expect((inertialize(1, 0, T, T - h) - inertialize(1, 0, T, T - 2 * h)) / h).toBeCloseTo(0, 2);
    let last = 1;
    for (let t = 0; t <= T; t += T / 50) {
      const x = inertialize(1, 0, T, t);
      expect(x).toBeLessThanOrEqual(last + 1e-9);
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      last = x;
    }
  });

  it('keeps the incoming velocity and shortens the blend for a fast approach', () => {
    const h = 1e-5;
    expect((inertialize(1, -2, 0.5, h) - 1) / h).toBeCloseTo(-2, 1);
    // A velocity of −20/s reaches zero within 5·x0/|v0| = 0.25 s.
    expect(inertialize(1, -20, 1, 0.26)).toBe(0);
    // Negative differences mirror.
    expect(inertialize(-1, 0, 0.4, 0.1)).toBeCloseTo(-inertialize(1, 0, 0.4, 0.1), 9);
  });

  it('measures a rotation difference as axis and angle, with its velocity', () => {
    const a = axisAngle([0, 1, 0], 0.5);
    const b = axisAngle([0, 1, 0], 0.1);
    const now = rotationVector(quatDiff(a, b));
    expect(now[1]).toBeCloseTo(0.4, 6);
    const earlier = rotationVector(quatDiff(axisAngle([0, 1, 0], 0.45), b));
    const d = decayOf(now, earlier, 0.1)!;
    expect(d.x0).toBeCloseTo(0.4, 6);
    // The difference grew from 0.35 to 0.4 rad over 0.1 s.
    expect(d.v0).toBeCloseTo(0.5, 4);
  });

  it('inertial sides switch at once and give boundaries; linear blocks keep their ramps', () => {
    const a = block({ id: 'a', start: 0, length: 2, blendOut: 0.5, loop: true });
    const b = block({ id: 'b', start: 1.5, length: 2, blendIn: 0.5, loop: true });
    const duration = (): number => 1;
    const linear = sampleLayers({ base: [a, b] }, 1.75, 30, duration);
    expect(linear.map((s) => s.weight)).toEqual([expect.closeTo(0.5, 5), expect.closeTo(0.5, 5)]);
    const inertial = sampleLayers({ base: [a, b] }, 1.75, 30, duration, { inertial: () => true });
    expect(inertial.map((s) => s.blockId)).toEqual(['b']);
    expect(inertial[0]!.weight).toBe(1);
    // Read just before the switch, the outgoing block still has full weight.
    expect(sampleLayers({ base: [a, b] }, 1.5, 30, duration, { inertial: () => true, envelopeT: 1.5 - 1e-4 }).map((s) => s.blockId)).toEqual(['a']);
    const list = boundaries([
      { block: a, start: 0, end: 2, fadeIn: 0.25, fadeOut: 0.5, inertialIn: true, inertialOut: true },
      { block: b, start: 1.5, end: 3.5, fadeIn: 0.5, fadeOut: 0.25, inertialIn: true, inertialOut: false },
    ]);
    expect(list).toEqual([{ t: 0, length: 0.25 }, { t: 1.5, length: 0.5 }]);
  });

  it('follows the block mode, else the character; derived falls stay linear', () => {
    expect(blendsInertially({ id: 'x' }, true)).toBe(true);
    expect(blendsInertially({ id: 'x', blendMode: 'linear' }, true)).toBe(false);
    expect(blendsInertially({ id: 'x', blendMode: 'inertial' }, false)).toBe(true);
    expect(blendsInertially({ id: 'fall:1' }, true)).toBe(false);
  });
});

const stand: KeyTransform = { position: [0, 0, 1], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };
const sitValue = (clipId = 'clip.sit_couch'): AttachKeyValue => ({
  attachment: {
    target: { type: 'object', id: 'couch' }, anchor: 'seat_left', pose: 'sit', followTarget: true,
    offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 },
  },
  clipId, transform: stand,
});
const freeValue = (clipId = 'clip.idle_breathing'): AttachKeyValue => ({ attachment: null, clipId, transform: stand });
const key = (t: number, value: AttachKeyValue): Keyframe<AttachKeyValue> => ({ t, value, easing: 'linear' });
const durations = (id: string): number | null => ({ [SIT_DOWN_CLIP]: 1.3, [STAND_UP_CLIP]: 1.03 } as Record<string, number>)[id] ?? 4;

describe('transitions from attach keys', () => {
  it('sits down after a free → sit key and stands up before a sit → free key', () => {
    const list = deriveTransitions({ keys: [key(0, freeValue()), key(2, sitValue()), key(6, freeValue())], base: [], duration: durations, defaultClip: 'clip.idle_breathing' });
    expect(list.map((t) => t.kind)).toEqual(['sit-down', 'stand-up']);
    const [down, up] = list;
    expect(down!.block!.clipId).toBe(SIT_DOWN_CLIP);
    // The clip's first frame plays at the key (a lead-in hold before it).
    expect(down!.block!.start + (0 - down!.block!.offset)).toBeCloseTo(2, 6);
    expect(down!.root).toMatchObject({ start: 2, toward: 'attached' });
    expect(up!.block!.clipId).toBe(STAND_UP_CLIP);
    // Standing up ends at the key, then blends out.
    expect(up!.block!.start + 1.03 - up!.block!.offset).toBeCloseTo(6, 6);
    expect(up!.root).toMatchObject({ end: 6, toward: 'free' });
  });

  it('a stored one-shot near the key or a converted transition keeps the derived block away; loops do not', () => {
    const keys = [key(0, freeValue()), key(2, sitValue())];
    const own = block({ id: 'own', clipId: SIT_DOWN_CLIP, start: 2, length: 1.3 });
    expect(deriveTransitions({ keys, base: [own], duration: durations, defaultClip: 'clip.idle_breathing' })[0]!.block).toBeNull();
    const walk = block({ id: 'walk', clipId: 'clip.walk_happy', start: 0, length: 2, loop: true });
    expect(deriveTransitions({ keys, base: [walk], duration: durations, defaultClip: 'clip.idle_breathing' })[0]!.block).not.toBeNull();
    const converted = block({ id: 'c', clipId: SIT_DOWN_CLIP, start: 1.8, length: 1.5, transition: { key: 2 } });
    expect(deriveTransitions({ keys, base: [converted], duration: durations, defaultClip: 'clip.idle_breathing' })[0]!.block).toBeNull();
  });

  it('lying, hopping and settling; nothing when nothing changes', () => {
    const lie: AttachKeyValue = { ...sitValue('clip.lie_back'), attachment: { ...sitValue().attachment!, pose: 'lay-back' } };
    const on: AttachKeyValue = { ...sitValue('clip.stand_neutral'), attachment: { ...sitValue().attachment!, pose: 'stand-on' } };
    const kinds = (values: AttachKeyValue[]): string[] =>
      deriveTransitions({ keys: values.map((v, i) => key(i * 3, v)), base: [], duration: durations, defaultClip: 'clip.idle_breathing' }).map((t) => t.kind);
    expect(kinds([freeValue(), lie, freeValue()])).toEqual(['lie-down', 'get-up']);
    expect(kinds([freeValue(), on, freeValue()])).toEqual(['hop-on', 'hop-off']);
    expect(kinds([sitValue(), lie])).toEqual(['settle']);
    expect(kinds([freeValue(), freeValue('clip.stand_neutral')])).toEqual([]);
    expect(kinds([sitValue(), sitValue('clip.sit_talking')])).toEqual([]);
  });

  it('root blends ease in and hops lift in the middle; derived blocks join the Base layer', () => {
    const list = deriveTransitions({ keys: [key(0, freeValue()), key(1, sitValue())], base: [], duration: durations, defaultClip: 'clip.idle_breathing' });
    expect(rootBlendAt(list, 0.5)).toBeNull();
    const mid = rootBlendAt(list, 1 + 0.225)!;
    expect(mid.u).toBeCloseTo(0.5, 6);
    expect(mid.lift).toBe(0);
    const layers = withTransitionBlocks({ base: [block({ id: 'w', start: 0, length: 1, loop: true })] }, list);
    expect(layers?.base?.map((b) => b.id)).toEqual(['w', 'tr:1000']);
  });
});

describe('anticipation', () => {
  it('winds up against the move before it starts, releases as it starts, and overshoots after it lands', () => {
    expect(counterWeight(2, 1.7)).toBe(0);
    expect(counterWeight(2, 1.97)).toBeLessThan(-0.3);
    expect(counterWeight(2, 2)).toBeCloseTo(-0.35, 6);
    expect(counterWeight(2, 2.2)).toBe(0);
    // A longer wind-up starts earlier.
    expect(counterWeight(2, 1.75, 1.5)).toBeLessThan(0);
    expect(overshootWeight(3, 2.9)).toBe(0);
    expect(overshootWeight(3, 3.1)).toBeGreaterThan(0);
    expect(overshootWeight(3, 3.6)).toBeLessThan(0);
    expect(Math.abs(overshootWeight(3, 3.85))).toBeLessThan(0.01);
    expect(overshootWeight(null, 3.1)).toBe(0);
  });

  it('takes one-shots on Base and Upper (their first frame and landing), not loops, faces or light blocks', () => {
    const events = moveEvents({
      base: [block({ id: 'sit', start: 1.8, length: 1.5, offset: -0.2 }), block({ id: 'walk', start: 0, length: 2, loop: true })],
      upper: [block({ id: 'react', start: 4, length: 1 }), block({ id: 'light', start: 6, length: 3, weight: 0.2 })],
      face: [block({ id: 'face', start: 1, length: 1 })],
    }, () => ({ oneshot: true, duration: 1.3 }));
    expect(events.map((e) => e.blockId)).toEqual(['sit', 'react']);
    expect(events[0]!.start).toBeCloseTo(2, 6);
    expect(events[0]!.end).toBeCloseTo(3.3, 6);
    // Cut before it lands: no overshoot.
    expect(events[1]!.end).toBeNull();
  });

  it('lying (posture share 0): the resting arm keeps still, the trunk winds up a fifth as much', () => {
    // A chest and an upper arm; the clip lifts both in its first half second.
    const chest = new Bone();
    chest.name = 'spine_02';
    const arm = new Bone();
    arm.name = 'upperarm_r';
    chest.add(arm);
    const skeleton = new Skeleton([chest, arm]);
    const rest = new Map([['spine_02', new Quaternion()], ['upperarm_r', new Quaternion()]]);
    const lift = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.3);
    const track = (bone: string): QuaternionKeyframeTrack => new QuaternionKeyframeTrack(`${bone}.quaternion`, [0, 0.5, 1.5], [0, 0, 0, 1, ...lift.toArray(), ...lift.toArray()]);
    const clip = new AnimationClip('lift', 1.5, [track('spine_02'), track('upperarm_r')]);
    const windup = (share: number): [number, number] => {
      const rig = new PolishRig(skeleton, rest);
      rig.setSettings({ ...DEFAULT_POLISH, overlap: 0 });
      rig.setTimeline({ upper: [block({ id: 'r', start: 2, length: 1.5 })] }, 30, () => ({ oneshot: true, duration: 1.5 }));
      chest.quaternion.identity();
      arm.quaternion.identity();
      rig.afterTweaks(2, share, () => clip);
      return [chest.quaternion.angleTo(new Quaternion()), arm.quaternion.angleTo(new Quaternion())];
    };
    const [standChest, standArm] = windup(1);
    const [lieChest, lieArm] = windup(0);
    expect(standArm).toBeGreaterThan(0.05);
    expect(lieArm).toBe(0);
    expect(lieChest).toBeCloseTo(standChest * 0.2, 4);
  });
});

describe('posture styles', () => {
  it('six styles; neutral has no offset; offsets scale with the amount and the base posture', () => {
    expect(POSTURE_STYLES).toHaveLength(6);
    expect(postureOffsets(scaledPosture('neutral', 1), 1)).toEqual([]);
    const slouchy = scaledPosture('slouchy', 1);
    const half = scaledPosture('slouchy', 0.5);
    const spine = (list: ReturnType<typeof postureOffsets>): number => list.find(([b]) => b === 'spine_02')![1][0];
    expect(spine(postureOffsets(slouchy, 1))).toBeGreaterThan(0);
    expect(spine(postureOffsets(half, 1))).toBeCloseTo(spine(postureOffsets(slouchy, 1)) / 2, 6);
    expect(spine(postureOffsets(slouchy, postureShare('sit')))).toBeCloseTo(spine(postureOffsets(slouchy, 1)) * 0.6, 6);
    expect(postureOffsets(slouchy, postureShare('lie_back'))).toEqual([]);
    expect(half.speed.loop).toBeCloseTo((1 + slouchy.speed.loop) / 2, 6);
  });

  it('every style differs from every other on the same clip (offsets or timing)', () => {
    const sig = (s: (typeof POSTURE_STYLES)[number]): string => JSON.stringify(scaledPosture(s, 1));
    expect(new Set(POSTURE_STYLES.map(sig)).size).toBe(6);
    // Mirrored sides: the confident shoulders go back on both sides.
    const confident = Object.fromEntries(postureOffsets(scaledPosture('confident', 1), 1));
    expect(confident.clavicle_l![1]).toBeCloseTo(-confident.clavicle_r![1], 6);
  });

  it('settings default, merge and clean', () => {
    expect(polishOf({})).toEqual(DEFAULT_POLISH);
    expect(isDefaultPolish(polishOf({}))).toBe(true);
    const tired = mergePolish(polishOf({}), { posture: 'tired', overlap: 5 });
    expect(tired.posture).toBe('tired');
    expect(tired.overlap).toBe(2);
    expect(polishOf({ polish: { posture: 'nope' as never } }).posture).toBe('neutral');
  });
});

describe('overlapping action', () => {
  it('lags the arms behind a turning chest and leads with the head', () => {
    const id: [number, number, number, number] = [0, 0, 0, 1];
    const turned = axisAngle([0, 1, 0], 0.3);
    const now = new Map([['pelvis', id], ['spine_01', turned], ['spine_02', id], ['spine_03', id], ['neck_01', id], ['head', id],
      ['clavicle_l', id], ['upperarm_l', id], ['lowerarm_l', id], ['hand_l', id]]);
    const before = new Map([...now].map(([k]) => [k, id] as const));
    const out = overlapLocals(now, before, 1);
    // The upper arm's character-space rotation stays behind the chest's 0.3 rad: its local turns back.
    const upper = rotationVector(out.get('upperarm_l')!);
    expect(upper[1]).toBeLessThan(0);
    const head = rotationVector(out.get('head')!);
    expect(head[1]).toBeGreaterThan(0);
    // Hands lag the most.
    const world = (bones: string[]): number => rotationVector(bones.reduce<[number, number, number, number]>((q, b) => mul(q, out.get(b) ?? now.get(b)!), id))[1];
    expect(world(['pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l']))
      .toBeLessThan(world(['pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'upperarm_l']));
    expect(overlapLocals(now, before, 0).size).toBe(0);
  });

  it('caps the change', () => {
    const q = toward([0, 0, 0, 1], axisAngle([1, 0, 0], 3), 1, 0.2);
    expect(rotationVector(q)[0]).toBeCloseTo(0.2, 6);
  });
});

describe('turning before walking', () => {
  const tk = (t: number, x: number, z: number, yaw: number): Keyframe<KeyTransform> => ({
    t, value: { position: [x, 0, z], rotationDeg: [0, yaw, 0], scale: [1, 1, 1] }, easing: 'linear',
  });

  it('turns toward a path behind it before the walk, faces the path, then the keyed facing', () => {
    // Facing +Z, walking to −Z (behind) from 2 s to 5 s, the end keyed at 180°.
    const keys = [tk(0, 0, 0, 0), tk(2, 0, 0, 0), tk(5, 0, -3, 180)];
    expect(turnFirstYaw(keys, 1, 0)).toBeNull();
    const mid = turnFirstYaw(keys, 1.7, 0)!;
    expect(Math.abs(mid)).toBeGreaterThan(20);
    expect(Math.abs(wrapDeg(turnFirstYaw(keys, 2.8, 30)! - 180))).toBeLessThan(1);
    expect(Math.abs(wrapDeg(turnFirstYaw(keys, 5, 180)! - 180))).toBeLessThan(1e-6);
    // A path ahead does not turn.
    expect(turnFirstYaw([tk(0, 0, 0, 0), tk(2, 0, 3, 0)], 1, 0)).toBeNull();
  });

  it('reads flipped Euler yaws', () => {
    expect(yawOfRotation([180, 30, 180])).toBeCloseTo(150, 6);
    expect(yawOfRotation([0, -45, 0])).toBeCloseTo(-45, 6);
  });
});

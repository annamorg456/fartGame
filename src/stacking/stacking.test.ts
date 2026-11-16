/// <reference types="node" />
// S1 (SPEC §29.1–§29.4): stack anchor math, seat alignment, stack levels and the body-shape compensation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { manifestSchema } from '../assets/manifest.ts';
import { DEFAULT_BODY } from '../character/body/params.ts';
import { type Capsule, capsuleRadii } from '../character/proxy/capsules.ts';
import { type Attachment, createAttachment } from '../interaction/attachment/model.ts';
import {
  findStackAnchor, placeStackAnchor, type StackAnchor, stackAnchorFrame, stackCandidates, stackOptionLabel, stackPoses,
} from './anchors.ts';
import { MAX_COMPENSATION, neutralRadii, stackContact, surfaceDelta } from './compensation.ts';
import { compensatedSeatCapsule, stackPoseFor } from './seatPoints.ts';
import { heightAbove, MAX_STACK_DEPTH, stackLevels, stackMembers, stackRefusal, stackRoot } from './solver.ts';

type Vec3 = [number, number, number];

const anchor = (over: Partial<StackAnchor> = {}): StackAnchor => ({
  id: 'belly', bone: 'spine_01', offset: [0, 0.1, 0.2], rotation: [0, 0, 0, 1], poses: ['lay-front', 'sit'],
  supportHeight: { female: 0.2, male: 0.2 }, radius: 0.25, ...over,
});

const close = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 4): void => {
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i] ?? 0, digits);
};

describe('stack anchor frames', () => {
  it('turns the bone-space rotation into a frame (Y = normal, Z = forward) and keeps the bone', () => {
    const f = stackAnchorFrame(anchor());
    expect(f).toEqual({ position: [0, 0.1, 0.2], normal: [0, 1, 0], forward: [0, 0, 1], bone: 'spine_01' });
    const s = Math.SQRT1_2;
    const turned = stackAnchorFrame(anchor({ rotation: [s, 0, 0, s] })); // 90° around X: Y → Z, Z → −Y
    close(turned.normal, [0, 0, 1]);
    close(turned.forward, [0, -1, 0]);
  });

  it('places an anchor on its posed bone in world', () => {
    const bone = new Matrix4().compose(new Vector3(1, 0.5, 2), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2), new Vector3(1, 1, 1));
    const w = placeStackAnchor('c1', anchor(), bone);
    close(w.world, [1 + 0.2, 0.6, 2]); // local +Z (0.2) turns into world +X
    close(w.normal, [0, 1, 0]);
    close(w.forward, [1, 0, 0]);
  });
});

describe('seat alignment (upperRoot = anchorBoneWorld × anchorLocal × inverse(seatPoint))', () => {
  const placement = { offset: [0, 0, 0] as Vec3, rotationDeg: { yaw: 0, pitch: 0, roll: 0 } };
  const bone = new Matrix4().compose(
    new Vector3(0.3, 0.7, -1), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2), new Vector3(1, 1, 1),
  );
  const a = anchor({ rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] }); // undoes the bone's tilt: the normal is world up
  const seat: Vec3 = [0, 0.45, -0.05];

  it('puts the upper seat point exactly on the anchor point, upright on the normal', () => {
    const root = stackRoot({ boneWorld: bone, anchor: a, placement, seatPoint: seat });
    const anchorWorld = placeStackAnchor('c1', a, bone);
    const seatWorld = new Vector3(...seat).applyMatrix4(root);
    close([seatWorld.x, seatWorld.y, seatWorld.z], anchorWorld.world);
    close(new Vector3(0, 1, 0).transformDirection(root).toArray(), anchorWorld.normal);
  });

  it('moves the seat point along the normal by the contact offset and keeps the root rigid', () => {
    const root = stackRoot({ boneWorld: bone, anchor: a, placement, seatPoint: seat, contact: [0, 0.05, 0] });
    const anchorWorld = placeStackAnchor('c1', a, bone);
    const seatWorld = new Vector3(...seat).applyMatrix4(root);
    close([seatWorld.x, seatWorld.y - 0.05, seatWorld.z], anchorWorld.world);
    const s = new Vector3();
    root.decompose(new Vector3(), new Quaternion(), s);
    close(s.toArray(), [1, 1, 1]);
  });

  it('scales the anchor point with a taller base but never the upper character', () => {
    const tall = new Matrix4().compose(new Vector3(0, 0, 0), new Quaternion(), new Vector3(1.1, 1.1, 1.1));
    const root = stackRoot({ boneWorld: tall, anchor: anchor(), placement, seatPoint: [0, 0, 0] });
    close(new Vector3().setFromMatrixPosition(root).toArray(), [0, 0.11, 0.22]);
    const s = new Vector3();
    root.decompose(new Vector3(), new Quaternion(), s);
    close(s.toArray(), [1, 1, 1]);
  });

  it('applies Placement in the anchor frame on every level', () => {
    const root = stackRoot({ boneWorld: new Matrix4(), anchor: anchor(), placement: { ...placement, offset: [0.1, 0.02, 0] }, seatPoint: [0, 0, 0] });
    close(new Vector3().setFromMatrixPosition(root).toArray(), [0.1, 0.12, 0.2]);
  });
});

type Graph = Parameters<typeof stackLevels>[0];
const on = (id: string, anchorId = 'belly'): Attachment => createAttachment({ type: 'character', id }, 'sit', undefined, anchorId);
const graph = (entries: Record<string, Attachment | null>): Graph => ({
  entities: Object.fromEntries(Object.entries(entries).map(([id, attachment]) => [id, { kind: 'character', attachment }])),
});

describe('stack levels', () => {
  const g = graph({
    a: createAttachment({ type: 'object', id: 'bed' }, 'lay-back', undefined, 'lie_left'), b: on('a'), c: on('b', 'back'), d: on('a', 'chest'),
    lone: null,
  });

  it('numbers levels from the base and groups members', () => {
    const levels = stackLevels(g);
    expect(levels.get('a')).toEqual({ base: 'a', level: 0 });
    expect(levels.get('b')).toEqual({ base: 'a', level: 1 });
    expect(levels.get('c')).toEqual({ base: 'a', level: 2 });
    expect(levels.get('d')).toEqual({ base: 'a', level: 1 });
    expect(levels.has('lone')).toBe(false);
    expect(stackMembers(g, 'c').map((m) => `${m.id}${m.level}`)).toEqual(['a0', 'b1', 'd1', 'c2']);
    expect(heightAbove(g, 'a')).toBe(2);
    expect(heightAbove(g, 'c')).toBe(0);
  });

  it('refuses loops, itself and stacks above the depth limit', () => {
    expect(stackRefusal(g, 'a', 'c')).toMatch(/loop/);
    expect(stackRefusal(g, 'b', 'b')).toMatch(/itself/);
    expect(stackRefusal(g, 'lone', 'c')).toBeNull();
    const chain: Record<string, Attachment | null> = { l0: null };
    for (let i = 1; i <= MAX_STACK_DEPTH; i++) chain[`l${i}`] = on(`l${i - 1}`);
    chain.extra = null;
    const tall = graph(chain);
    expect(stackRefusal(tall, 'extra', `l${MAX_STACK_DEPTH - 1}`)).toBeNull();
    expect(stackRefusal(tall, 'extra', `l${MAX_STACK_DEPTH}`)).toMatch(/at most/);
  });
});

describe('body-shape compensation', () => {
  const segment = (id: string, radius: number): Capsule => ({ id, a: [-0.2, 0.2, 0], b: [0.2, 0.2, 0], radius });
  const neutral = neutralRadii(DEFAULT_BODY, 'female');
  const at: Vec3 = [0, 0.2 + (neutral.spine ?? 0), 0];

  it('is zero for the neutral body and follows the lower capsule at the anchor', () => {
    expect(stackContact({ anchor: at, lower: [segment('spine', neutral.spine ?? 0)], lowerNeutral: neutral })).toEqual([0, 0, 0]);
    const heavy = capsuleRadii({ ...DEFAULT_BODY, weight: 1 }, 'female');
    const slim = capsuleRadii({ ...DEFAULT_BODY, weight: -1 }, 'female');
    expect(stackContact({ anchor: at, lower: [segment('spine', heavy.spine ?? 0)], lowerNeutral: neutral })[1]).toBeGreaterThan(0.03);
    expect(stackContact({ anchor: at, lower: [segment('spine', slim.spine ?? 0)], lowerNeutral: neutral })[1]).toBeLessThan(-0.03);
  });

  it('picks the support capsule nearest the anchor, never an arm lying on the belly', () => {
    const arm: Capsule = { id: 'forearm_l', a: [-0.2, 0.33, 0], b: [0.2, 0.33, 0], radius: 0.2 };
    expect(surfaceDelta([arm, segment('spine', (neutral.spine ?? 0) + 0.02)], neutral, at)).toBeCloseTo(0.02, 6);
  });

  it('adds the upper seat capsule for nominal seat points and stays bounded', () => {
    const lower = [segment('spine', neutral.spine ?? 0)];
    expect(stackContact({ anchor: at, lower, lowerNeutral: neutral, upper: { radius: 0.15, neutral: 0.13 } })[1]).toBeCloseTo(0.02, 4);
    expect(stackContact({ anchor: at, lower, lowerNeutral: neutral, upper: { radius: 1, neutral: 0.1 } })[1]).toBe(MAX_COMPENSATION.above);
    expect(compensatedSeatCapsule('lay-front')).toBe('chest');
    expect(compensatedSeatCapsule('sit')).toBeNull(); // measured on the seat markers already
  });
});

describe('anchor choice', () => {
  it('labels the popup options and picks a pose with a clip', () => {
    expect(stackOptionLabel('belly', 'sit')).toBe('Sit on belly');
    expect(stackOptionLabel('belly', 'lay-front')).toBe('Lie on top');
    expect(stackOptionLabel('lap', 'kneel')).toBe('Kneel on lap');
    expect(stackPoses(anchor({ poses: ['sit', 'nonsense', 'lay-front'] }))).toEqual(['sit', 'lay-front']);
    expect(stackPoseFor(anchor(), () => true)).toBe('lay-front');
    expect(stackPoseFor(anchor(), () => true, 'sit')).toBe('sit');
    expect(stackPoseFor(anchor(), (p) => p === 'sit', 'kneel')).toBe('sit');
    expect(stackPoseFor(anchor(), () => false)).toBeNull();
  });

  it('finds an anchor on the playing clip first, then any clip that declares it', () => {
    const playing = { id: 'clip.a', anchors: [anchor({ id: 'chest', bone: 'spine_03' })] };
    const other = { id: 'clip.b', anchors: [anchor({ id: 'lap', bone: 'pelvis' })] };
    expect(findStackAnchor('chest', [playing], [other])?.bone).toBe('spine_03');
    expect(findStackAnchor('lap', [playing, undefined], [other])?.bone).toBe('pelvis');
    expect(findStackAnchor('nope', [playing], [other])).toBeNull();
  });

  it('highlights anchors near the pelvis, nearest first', () => {
    const near = [
      { characterId: 'x', anchor: anchor({ id: 'chest' }), world: [0.3, 0.7, 0] as Vec3 },
      { characterId: 'x', anchor: anchor({ id: 'belly' }), world: [0.05, 0.7, 0] as Vec3 },
      { characterId: 'y', anchor: anchor({ id: 'lap' }), world: [2, 0.6, 0] as Vec3 },
    ];
    expect(stackCandidates(near, [0, 0.95, 0]).map((a) => a.anchor.id)).toEqual(['belly', 'chest']);
  });
});

describe('manifest stack anchors (B9 clip metadata)', () => {
  const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
  const clips = new Map(manifest.assets.filter((a) => a.clip).map((a) => [a.id, a.clip]));

  it('declares the §29.1 anchors on the stackable base poses, with unit frames and real poses', () => {
    const ids = (clipId: string): string[] => (clips.get(clipId)?.anchors ?? []).map((a) => a.id);
    expect(ids('clip.lie_back')).toEqual(expect.arrayContaining(['belly', 'chest']));
    expect(ids('clip.lay_front')).toEqual(expect.arrayContaining(['back', 'lower_back']));
    expect(ids('clip.lie_side')).toContain('hip_side');
    expect(ids('clip.sit_couch')).toEqual(expect.arrayContaining(['lap', 'shoulders']));
    expect(ids('clip.kneel')).toContain('back');
    expect(ids('clip.stand_neutral')).toEqual(expect.arrayContaining(['shoulders', 'piggyback']));
    for (const clip of clips.values()) {
      for (const a of clip?.anchors ?? []) {
        const f = stackAnchorFrame(a);
        expect(Math.hypot(...f.normal)).toBeCloseTo(1, 3);
        expect(Math.abs(f.normal[0] * f.forward[0] + f.normal[1] * f.forward[1] + f.normal[2] * f.forward[2])).toBeLessThan(1e-3);
        expect(stackPoses(a).length).toBeGreaterThan(0);
      }
    }
    expect(stackPoses(clips.get('clip.lie_back')?.anchors?.find((a) => a.id === 'belly') ?? anchor({ poses: [] }))).toEqual(['lay-front', 'sit']);
  });
});

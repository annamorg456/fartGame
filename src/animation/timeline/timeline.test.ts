import { Euler, Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import { createCamera, createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import type { CharacterEntity, SceneDoc } from '../../document/types.ts';
import { createAttachment } from '../../interaction/attachment/model.ts';
import { blockClipTime, layerTotals, sampleLayers } from './crossfade.ts';
import { ease, easeCurve } from './easing.ts';
import { evaluateDoc, evaluateEntity } from './evaluate.ts';
import { type ClipBlock, EASINGS, type Keyframe, type KeyTransform, playRange, snapToFrame } from './model.ts';
import { hitTest } from './rows.ts';
import { catmullRom, sampleNumber, sampleStep, sampleTransform, slerpRotation } from './sample.ts';

const key = <T>(t: number, value: T, easing: Keyframe<T>['easing'] = 'linear'): Keyframe<T> => ({ t, value, easing });
const tf = (x: number, yaw = 0): KeyTransform => ({ position: [x, 0, 0], rotationDeg: [0, yaw, 0], scale: [1, 1, 1] });
const block = (id: string, clipId: string, start: number, length: number, extra: Partial<ClipBlock> = {}): ClipBlock => ({
  id, clipId, start, length, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: true, ...extra,
});

describe('easing (SPEC §25.5)', () => {
  it('every curve goes from 0 to 1', () => {
    for (const e of EASINGS) {
      expect(easeCurve(e, 0)).toBeCloseTo(0);
      expect(easeCurve(e, 1)).toBeCloseTo(1);
    }
  });
  it('ease in-out and smooth differ from linear and from each other', () => {
    expect(easeCurve('easeInOut', 0.25)).not.toBeCloseTo(0.25);
    expect(easeCurve('smooth', 0.25)).not.toBeCloseTo(easeCurve('easeInOut', 0.25));
    expect(easeCurve('smooth', 0.5)).toBeCloseTo(0.5);
  });
  it('ease amount 0 is linear, 1 the full curve', () => {
    expect(ease('smooth', 0.3, 0)).toBeCloseTo(0.3);
    expect(ease('smooth', 0.3, 1)).toBeCloseTo(easeCurve('smooth', 0.3));
  });
});

describe('key sampling (SPEC §11.3)', () => {
  const keys = [key(0, 10), key(2, 20)];
  it('holds the first and last values outside the keys', () => {
    expect(sampleNumber(keys, -1)).toBe(10);
    expect(sampleNumber(keys, 5)).toBe(20);
    expect(sampleNumber([], 1)).toBeUndefined();
  });
  it('interpolates linearly, in log space and as steps', () => {
    expect(sampleNumber(keys, 1)).toBeCloseTo(15);
    expect(sampleNumber([key(0, 24), key(1, 96)], 0.5, 'log')).toBeCloseTo(48);
    expect(sampleNumber(keys, 1.9, 'step')).toBe(10);
    expect(sampleStep([key(0, 'a'), key(2, 'b')], 2)).toBe('b');
  });
  it('the leaving key easing shapes the segment', () => {
    const eased = [key(0, 0, 'smooth'), key(1, 1)];
    expect(sampleNumber(eased, 0.25)).toBeCloseTo(easeCurve('smooth', 0.25));
  });
  it('transforms: linear positions, slerped rotations, exact at keys, same result every time', () => {
    const k = [key(0, tf(0, 0)), key(3, tf(3, 90))];
    const mid = sampleTransform(k, 1.5)!;
    expect(mid.position[0]).toBeCloseTo(1.5);
    expect(mid.rotationDeg[1]).toBeCloseTo(45);
    expect(sampleTransform(k, 3)).toEqual(tf(3, 90));
    expect(sampleTransform(k, 1.234)).toEqual(sampleTransform(k, 1.234));
  });
  it('slerp takes the short way round', () => {
    const r = slerpRotation([0, 170, 0], [0, -170, 0], 0.5).map((d) => (d * Math.PI) / 180) as [number, number, number];
    const q = new Quaternion().setFromEuler(new Euler(...r, 'XYZ'));
    const yaw180 = new Quaternion().setFromEuler(new Euler(0, Math.PI, 0, 'XYZ'));
    expect(Math.abs(q.dot(yaw180))).toBeCloseTo(1);
  });
  it('Catmull-Rom passes through the keys', () => {
    const p = catmullRom([0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 0], 0);
    expect(p[0]).toBeCloseTo(1);
    const q = catmullRom([0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 0], 1);
    expect(q[1]).toBeCloseTo(1);
    const cam = sampleTransform([key(0, tf(0)), key(1, tf(1)), key(2, tf(3))], 1, 'catmullRom')!;
    expect(cam.position[0]).toBeCloseTo(1);
  });
});

describe('clip blocks (SPEC §11.3, §30.2)', () => {
  const dur = (): number => 2;
  it('overlapping blocks crossfade across the overlap (weights sum to 1)', () => {
    const layers = { base: [block('a', 'clip.talking', 0, 3), block('b', 'clip.laughing', 2, 3)] };
    for (const t of [2.1, 2.5, 2.9]) {
      const s = sampleLayers(layers, t, 30, dur);
      expect(s.reduce((sum, x) => sum + x.weight, 0)).toBeCloseTo(1);
    }
    const early = sampleLayers(layers, 2.1, 30, dur);
    expect(early.find((x) => x.blockId === 'a')!.weight).toBeGreaterThan(0.9);
    expect(sampleLayers(layers, 1, 30, dur)).toHaveLength(1);
  });
  it('touching blocks get a 0.4 s crossfade centred on the boundary', () => {
    const layers = { base: [block('a', 'clip.x', 0, 2), block('b', 'clip.y', 2, 2)] };
    const s = sampleLayers(layers, 2, 30, dur);
    expect(s).toHaveLength(2);
    expect(s[0]!.weight).toBeCloseTo(0.5);
    expect(sampleLayers(layers, 1.75, 30, dur)).toHaveLength(1);
  });
  it('blend in ramps the weight and the block weight scales it', () => {
    const layers = { upper: [block('w', 'clip.waving', 1, 2, { blendIn: 0.5, weight: 0.8 })] };
    expect(sampleLayers(layers, 1, 30, dur)).toHaveLength(0);
    expect(sampleLayers(layers, 1.25, 30, dur)[0]!.weight).toBeCloseTo(0.4);
    expect(sampleLayers(layers, 2, 30, dur)[0]!.weight).toBeCloseTo(0.8);
    expect(layerTotals(sampleLayers(layers, 2, 30, dur)).upper).toBeCloseTo(0.8);
  });
  it('loops wrap inside the block; one-shots hold the last frame', () => {
    expect(blockClipTime(block('l', 'c', 1, 10), 4.5, 2)).toBeCloseTo(1.5);
    expect(blockClipTime(block('o', 'c', 1, 10, { loop: false }), 6, 2)).toBe(2);
    expect(blockClipTime(block('s', 'c', 1, 10, { speed: 2, offset: 0.5 }), 1.25, 3)).toBeCloseTo(1);
  });
  it('unknown clips are skipped; sampling is deterministic', () => {
    const layers = { base: [block('a', 'clip.a', 0, 3)] };
    expect(sampleLayers(layers, 1, 30, () => null)).toHaveLength(0);
    expect(sampleLayers(layers, 1.37, 30, dur)).toEqual(sampleLayers(layers, 1.37, 30, dur));
  });
});

describe('model helpers', () => {
  it('snaps to frames and clamps the play range', () => {
    expect(snapToFrame(1.01, 30)).toBeCloseTo(1);
    expect(playRange({ duration: 5, inOut: [1, 9] })).toEqual([1, 5]);
    expect(playRange({ duration: 5 })).toEqual([0, 5]);
  });
  it('hit-testing prefers keys over blocks', () => {
    const items = [{ kind: 'block' as const, id: 'b', t: 0, length: 4 }, { kind: 'key' as const, id: '2', t: 2 }];
    expect(hitTest(items, 2.05, 0.1)?.kind).toBe('key');
    expect(hitTest(items, 1, 0.1)?.id).toBe('b');
    expect(hitTest(items, 5, 0.1)).toBeNull();
  });
});

describe('evaluation at time t (SPEC §26)', () => {
  function doc(): SceneDoc {
    const d = createEmptyDocument('T', '2026-01-01T00:00:00.000Z');
    d.entities.p = createProp('p', 'prop.vase', 'Vase');
    d.entities.cam = createCamera('cam', 'Cam');
    d.order = ['p', 'cam'];
    return d;
  }
  it('keyed props move; unkeyed changes show the document value; others are untouched', () => {
    const d = doc();
    d.timeline.tracks.p = { transformKeys: [key(0, tf(0)), key(3, tf(3))] };
    expect(evaluateDoc(d, 1.5).entities.p!.transform.position[0]).toBeCloseTo(1.5);
    expect(evaluateDoc(d, 1.5, { p: ['transform'] }).entities.p!.transform.position[0]).toBe(0);
    expect(evaluateDoc(d, 1.5).entities.cam).toBe(d.entities.cam);
    expect(evaluateDoc(doc(), 1)).toEqual(doc());
  });
  it('camera params: focal in log space', () => {
    const d = doc();
    d.timeline.tracks.cam = { params: { 'camera.focal': [key(0, 24), key(2, 96)] } };
    const cam = evaluateDoc(d, 1).entities.cam!;
    expect(cam.kind === 'camera' && cam.focalLengthMm).toBeCloseTo(48);
  });
  it('placement keys slide an attached character; a detach step key puts it on the floor', () => {
    const c = createCharacter('c', 'female', 'Woman');
    const sofa = createProp('sofa', 'furniture.sofa', 'Sofa');
    c.attachment = createAttachment({ type: 'object', id: 'sofa' }, 'sit', { position: [0, 0.45, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
    const tracks = {
      params: { 'attachment.offset.z': [key(0, 0), key(2, 0.4)] },
      attachKeys: [
        key(0, { attachment: c.attachment, clipId: 'clip.sit_couch', transform: tf(0) }, 'linear'),
        key(2, { attachment: null, clipId: 'clip.idle_breathing', transform: tf(1.2) }, 'linear'),
      ],
    };
    void sofa;
    const mid = evaluateEntity(c, tracks, 1) as CharacterEntity;
    expect(mid.attachment?.offset[2]).toBeCloseTo(0.2);
    const after = evaluateEntity(c, tracks, 2.5) as CharacterEntity;
    expect(after.attachment).toBeNull();
    expect(after.pose.clipId).toBe('clip.idle_breathing');
    expect(after.transform.position[0]).toBe(1.2);
    expect(c.attachment.offset[2]).toBe(0);
  });
});

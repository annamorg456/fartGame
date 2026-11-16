// Follow-up #44: which blocks fade the Fit layer: an upper clip's arms (the ones it moves, both for a held pose), the
// fade following the block's own blends, and per-arm fades that skip blocks moving the other arm.
import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import { armActivity, blockCover, fadeUnder, idleCover, keepsLyingFit, measureClipArms } from './fitBlocks.ts';

const track = (bone: string, degrees: number[]): QuaternionKeyframeTrack => {
  const values = degrees.flatMap((deg) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (deg * Math.PI) / 180).toArray());
  return new QuaternionKeyframeTrack(`${bone}.quaternion`, degrees.map((_, i) => i * 0.5), values);
};

const block = (over: Partial<ClipBlock>): ClipBlock => ({
  id: 'b', clipId: 'clip.x', start: 2, length: 2, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: false, ...over,
});

describe('Fit fades under played blocks (follow-up #44)', () => {
  it('finds the arms a clip moves; a held pose places both', () => {
    const cough = new AnimationClip('cough', 2, [track('upperarm_r', [0, 40, 60]), track('lowerarm_l', [0, 3, -2]), track('spine_02', [0, 20])]);
    expect(armActivity(cough)).toEqual(['r']);
    const held = new AnimationClip('hips', 2, [track('upperarm_l', [30, 30]), track('upperarm_r', [30, 31])]);
    expect(armActivity(held)).toEqual(['l', 'r']);
  });

  it('fades over 0.25 s before an instant block and with a blended one, back out after', () => {
    const instant = block({});
    expect(blockCover(instant, 1.7)).toBe(0);
    expect(blockCover(instant, 2)).toBeCloseTo(1, 6);
    expect(blockCover(instant, 4.25)).toBe(0);
    const blended = block({ blendIn: 0.5, blendOut: 0.5 });
    expect(blockCover(blended, 1.99)).toBe(0);
    expect(blockCover(blended, 2.25)).toBeCloseTo(0.5, 6);
    expect(blockCover(blended, 3)).toBeCloseTo(1, 6);
    expect(blockCover(blended, 3.75)).toBeCloseTo(0.5, 6);
    expect(blockCover(blended, 4)).toBe(0);
  });

  it('keeps the other arm while a one-armed clip plays, once its arms are known', async () => {
    const blocks = [block({ clipId: 'clip.cough_test' })];
    const clip = new AnimationClip('cough', 2, [track('hand_r', [0, 30])]);
    expect(fadeUnder(blocks, 3, { side: 'l', sex: 'female' })).toBe(0); // unknown yet: both arms
    measureClipArms('female', ['clip.cough_test'], () => Promise.resolve(clip));
    await Promise.resolve();
    await Promise.resolve();
    expect(fadeUnder(blocks, 3, { side: 'l', sex: 'female' })).toBe(1);
    expect(fadeUnder(blocks, 3, { side: 'r', sex: 'female' })).toBe(0);
    expect(fadeUnder(blocks, 3)).toBe(0);
  });

  it('only a measured clip’s idle arm is the Fit’s; a listed idle arm stays the base’s', async () => {
    const measured = [block({ clipId: 'clip.wave_measured' })];
    measureClipArms('male', ['clip.wave_measured'], () => Promise.resolve(new AnimationClip('wave', 2, [track('upperarm_r', [0, 60])])));
    await Promise.resolve();
    await Promise.resolve();
    expect(idleCover(measured, 3, { side: 'l', sex: 'male' })).toBeCloseTo(1, 6); // the mix overrides it with a leftover
    const listed = [block({ clipId: 'clip.wave_listed' })];
    measureClipArms('male', ['clip.wave_listed'], () => Promise.reject(new Error('not loaded')), () => ['r']);
    expect(fadeUnder(listed, 3, { side: 'l', sex: 'male' })).toBe(1);
    expect(idleCover(listed, 3, { side: 'l', sex: 'male' })).toBe(0);
    // An empty list counts as none (as in the layer mix): the clip is measured, a held pose places both arms.
    const held = new AnimationClip('held', 2, [track('upperarm_l', [30, 30])]);
    measureClipArms('male', ['clip.held_empty'], () => Promise.resolve(held), () => []);
    await Promise.resolve();
    await Promise.resolve();
    expect(fadeUnder([block({ clipId: 'clip.held_empty' })], 3, { side: 'l', sex: 'male' })).toBe(0);
  });

  it('reads the arms of the variant the character plays (a mirrored one moves the other arm)', () => {
    measureClipArms('female', ['clip.cover_test', 'clip.cover_test_b'], () => Promise.reject(new Error('no load')),
      (id) => (id.endsWith('_b') ? ['l'] : ['r']));
    const blocks = [block({ clipId: 'clip.cover_test' })];
    const played = (id: string): string => `${id}_b`;
    expect(fadeUnder(blocks, 3, { side: 'l', sex: 'female', played })).toBe(0);
    expect(fadeUnder(blocks, 3, { side: 'r', sex: 'female', played })).toBe(1);
    expect(fadeUnder(blocks, 3, { side: 'l', sex: 'female' })).toBe(1);
  });

  it('a lying loop or pose in the body’s own posture keeps the lying Fit; a one-shot or another posture fades it', () => {
    expect(keepsLyingFit({ posture: 'lie_back', kind: 'loop' }, 'lie_back')).toBe(true); // the leg kicks
    expect(keepsLyingFit({ posture: 'lie_back', kind: 'pose' }, 'lie_back')).toBe(true);
    expect(keepsLyingFit({ posture: 'lie_back', kind: 'oneshot' }, 'lie_back')).toBe(false); // sit up, roll over
    expect(keepsLyingFit({ posture: 'stand', kind: 'loop' }, 'lie_back')).toBe(false);
    expect(keepsLyingFit({ posture: 'lie_side', kind: 'loop' }, 'lie_back')).toBe(false);
    expect(keepsLyingFit(undefined, 'lie_back')).toBe(false);
  });
});

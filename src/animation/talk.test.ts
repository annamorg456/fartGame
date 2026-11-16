// Follow-up #44: "gesture while talking" keeps off the spans where the body cannot gesture (lying, the box crouch,
// inside a hollow prop), as it keeps off the user's own upper blocks.
import { describe, expect, it } from 'vitest';
import { cleanTalk } from '../audio/voice.ts';
import { talkGestureBlocks, withTalkGestures } from './talk.ts';
import type { AudioClip } from './timeline/model.ts';

const line = (start: number): AudioClip => ({
  id: `v${start}`, source: { type: 'file', assetId: 'audio.x' }, start, trimIn: 0, trimOut: 0, volume: 1, fadeIn: 0, fadeOut: 0,
  timeBase: 'scene', talk: cleanTalk({ gesture: true }),
});

describe('talk gestures and posture', () => {
  it('cuts the gesture blocks around the blocked spans and drops the short leftovers', () => {
    const blocks = talkGestureBlocks([line(0)], [], () => 6, [[2, 3.6], [5.7, 9]]);
    expect(blocks.map((b) => [b.start, b.start + b.length])).toEqual([[0, 2], [3.6, 5.7]]);
    expect(talkGestureBlocks([line(0)], [], () => 6, [[0, 6]])).toEqual([]);
  });

  it('keeps the layers as they are when the whole line is blocked', () => {
    const layers = { upper: [] };
    expect(withTalkGestures(layers, [line(1)], () => 2, [[0, 4]])).toEqual({ upper: [] });
    expect(withTalkGestures(layers, [line(1)], () => 2)?.upper?.length).toBe(1);
  });
});

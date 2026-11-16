import { describe, expect, it } from 'vitest';
import type { ClipInfo } from '../../assets/manifest.ts';
import type { LayerSample } from '../timeline/crossfade.ts';
import { armSources, type ArmSourceFrame } from './armSources.ts';

const track = { to: ['nose'], turn: [[0, 0, 0]], s: [[0, 1, 0, 0, 0, 0, 0, 0, 0]] };
const info = (id: string, reach = true): ClipInfo => ({
  id, kind: 'loop', duration: 2, ...(reach ? { handReach: { female: { r: track } } } : {}),
}) as unknown as ClipInfo; // unknown: a test stub carries only the fields armSources reads

const sample = (layer: 'base' | 'upper', clipId: string, weight: number, localTime = 0.5): LayerSample => ({
  layer, blockId: `b-${clipId}`, clipId, localTime, weight,
});

function frame(over: Partial<ArmSourceFrame>): ArmSourceFrame {
  const clips: Record<string, ClipInfo> = {
    'clip.rub_nose': info('clip.rub_nose'), 'clip.idle': info('clip.idle'), 'clip.plain': info('clip.plain', false),
  };
  return {
    samples: [], cover: { armL: 0, armR: 0 },
    timelineClip: (id) => (clips[id] ? { played: `${id}_b`, info: clips[id]! } : undefined),
    arms: (id) => (id === 'clip.rub_nose' ? { l: false, r: true } : { l: true, r: true }),
    base: null, upper: null, ...over,
  };
}

describe('arm sources (runtime reach inputs)', () => {
  it('gives an upper block the arms it overrides and a base block what the upper layer leaves', () => {
    const out = armSources(frame({
      samples: [sample('upper', 'clip.rub_nose', 0.5, 1.2), sample('base', 'clip.idle', 1)],
      cover: { armL: 0, armR: 0.5 },
    }));
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ clipId: 'clip.rub_nose_b', time: 1.2, arms: { l: 0, r: 0.5 } });
    expect(out[1]).toMatchObject({ clipId: 'clip.idle_b', arms: { l: 1, r: 0.5 } });
  });

  it('normalizes overlapping blocks of a layer and skips clips without tracks or other layers', () => {
    const out = armSources(frame({
      samples: [sample('base', 'clip.idle', 1), sample('base', 'clip.rub_nose', 1), sample('base', 'clip.plain', 1),
        { ...sample('base', 'clip.idle', 1), layer: 'head' }],
    }));
    // Three base samples weigh 3 in all: each counts a third; the trackless one is left out.
    expect(out.map((s) => s.arms.l)).toEqual([1 / 3, 1 / 3]);
  });

  it('adds the Pose-tab clip by its base share and the Pose-tab upper action by what the timeline leaves', () => {
    const out = armSources(frame({
      // A trackless base block takes half the base: the Pose-tab clip has the other half.
      samples: [sample('upper', 'clip.rub_nose', 0.25), sample('base', 'clip.plain', 0.5)],
      cover: { armL: 0, armR: 0.4 },
      base: { clipId: 'clip.idle', info: info('clip.idle'), time: 0.7 },
      upper: { clipId: 'clip.rub_nose', info: info('clip.rub_nose'), weight: 2, time: 1.5 },
    }));
    expect(out[1]).toMatchObject({ clipId: 'clip.idle', time: 0.7, arms: { l: 0.5, r: 0.3 } });
    // Weight clamped to 1, times what the timeline's upper blocks leave (1 − 0.25), on the arm it overrides only.
    expect(out[2]).toMatchObject({ clipId: 'clip.rub_nose', time: 1.5, arms: { l: 0, r: 0.75 } });
    expect(armSources(frame({ base: { clipId: 'clip.plain', info: info('clip.plain', false), time: 0 } }))).toEqual([]);
  });

  it("fades shares across an inertial step with the ramped envelope, not the mixer's step", () => {
    // Just after an upper block's inertial end step: the mixer no longer plays it (cover 0), the ramp still has 0.8 of it.
    const out = armSources(frame({
      samples: [sample('upper', 'clip.rub_nose', 0.8, 1.9), sample('base', 'clip.idle', 1)],
      mixed: [sample('base', 'clip.idle', 1)],
      cover: { armL: 0, armR: 0 },
    }));
    expect(out[0]).toMatchObject({ clipId: 'clip.rub_nose_b', time: 1.9, arms: { l: 0, r: 0.8 } });
    // The base keeps what the ramped upper block leaves of the right arm, not all of it.
    expect(out[1]!.arms.l).toBeCloseTo(1, 9);
    expect(out[1]!.arms.r).toBeCloseTo(0.2, 9);
    // The other way round (an incoming block stepped in, ramped at 0.3): the base keeps 0.7 of the right arm.
    const incoming = armSources(frame({
      samples: [sample('upper', 'clip.rub_nose', 0.3), sample('base', 'clip.idle', 1)],
      mixed: [sample('upper', 'clip.rub_nose', 1), sample('base', 'clip.idle', 1)],
      cover: { armL: 0, armR: 1 },
    }));
    expect(incoming[1]!.arms.r).toBeCloseTo(0.7, 9);
  });
});

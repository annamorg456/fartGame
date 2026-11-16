import { describe, expect, it } from 'vitest';
import type { CameraCut } from '../animation/timeline/model.ts';
import { crossfadeOther, cutHere, moveBorder, normalizeTrack, removeBlock, shotAt, whipAt, zoomPunchAt } from './cuts.ts';

let n = 0;
const newId = (): string => `cut${++n}`;

describe('camera track', () => {
  it('builds a sequence with "Cut here"', () => {
    let track: CameraCut[] = [];
    track = cutHere(track, 2, 'B', 6, newId, 'A');
    expect(track.map((c) => [c.cameraId, c.start, c.end])).toEqual([['A', 0, 2], ['B', 2, 6]]);
    track = cutHere(track, 4, 'C', 6, newId, 'A');
    expect(track.map((c) => [c.cameraId, c.start, c.end])).toEqual([['A', 0, 2], ['B', 2, 4], ['C', 4, 6]]);
    expect(shotAt(track, 1).cameraId).toBe('A');
    expect(shotAt(track, 3).cameraId).toBe('B');
    expect(shotAt(track, 5.9).cameraId).toBe('C');
  });

  it('starts with one camera when cutting at 0, and switches a block at its start', () => {
    let track = cutHere([], 0, 'B', 5, newId, 'A');
    expect(track.map((c) => [c.cameraId, c.start, c.end])).toEqual([['B', 0, 5]]);
    track = cutHere(track, 3, 'A', 5, newId, 'A');
    track = cutHere(track, 3, 'C', 5, newId, 'A');
    expect(track.map((c) => [c.cameraId, c.start, c.end])).toEqual([['B', 0, 3], ['C', 3, 5]]);
  });

  it('moves a border, keeping both shots at least 0.1 s', () => {
    const track = cutHere(cutHere([], 2, 'B', 6, newId, 'A'), 4, 'C', 6, newId, 'A');
    const moved = moveBorder(track, 1, 2.5, 6);
    expect(moved.map((c) => [c.start, c.end])).toEqual([[0, 2.5], [2.5, 4], [4, 6]]);
    const clamped = moveBorder(track, 1, 10, 6);
    expect(clamped[1]!.start).toBeCloseTo(3.9);
  });

  it('merges same-camera neighbours and removes blocks', () => {
    const track = cutHere(cutHere([], 2, 'B', 6, newId, 'A'), 4, 'A', 6, newId, 'A');
    const removed = removeBlock(track, track[1]!.id, 6);
    expect(removed.map((c) => [c.cameraId, c.start, c.end])).toEqual([['A', 0, 6]]);
  });

  it('keeps the track contiguous over the duration', () => {
    const raw: CameraCut[] = [
      { id: 'x', cameraId: 'B', start: 3, end: 3.5, transitionIn: 'crossfade', transitionDuration: 9 },
      { id: 'y', cameraId: 'A', start: 0.5, end: 1, transitionIn: 'whip', transitionDuration: 0.3 },
    ];
    const clean = normalizeTrack(raw, 5);
    expect(clean.map((c) => [c.cameraId, c.start, c.end, c.transitionIn, c.transitionDuration]))
      .toEqual([['A', 0, 3, 'cut', 0], ['B', 3, 5, 'crossfade', 2]]);
  });

  it('reports the transition window around a cut', () => {
    const base = cutHere([], 2, 'B', 6, newId, 'A');
    const track = normalizeTrack(base.map((c, i) => (i === 1 ? { ...c, transitionIn: 'crossfade' as const, transitionDuration: 0.5 } : c)), 6);
    expect(shotAt(track, 1.7).transition).toBeNull();
    const before = shotAt(track, 1.875);
    expect(before.cameraId).toBe('A');
    expect(before.transition).toMatchObject({ type: 'crossfade', fromId: 'A', toId: 'B' });
    expect(before.transition!.progress).toBeCloseTo(0.25);
    const after = shotAt(track, 2.125);
    expect(after.cameraId).toBe('B');
    expect(after.transition!.progress).toBeCloseTo(0.75);
  });

  it('transition curves are continuous at the cut and settle at the ends', () => {
    expect(crossfadeOther(0)).toBe(0);
    expect(crossfadeOther(0.5)).toBeCloseTo(0.5);
    expect(crossfadeOther(0.4999)).toBeCloseTo(crossfadeOther(0.5001), 3);
    expect(crossfadeOther(1)).toBe(0);
    expect(whipAt(0).yawDeg).toBeCloseTo(0);
    expect(whipAt(1).yawDeg).toBeCloseTo(0);
    expect(Math.abs(whipAt(0.49).yawDeg)).toBeGreaterThan(60);
    expect(zoomPunchAt(0)).toBe(1);
    expect(zoomPunchAt(1)).toBe(1);
    expect(zoomPunchAt(0.49)).toBeGreaterThan(2);
  });
});

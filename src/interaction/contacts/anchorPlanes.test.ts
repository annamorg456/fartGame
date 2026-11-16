import { describe, expect, it } from 'vitest';
import { anchorContactPlanes } from './anchorPlanes.ts';

describe('anchorContactPlanes', () => {
  it('gives a seat its surface and the backrest behind the sitter', () => {
    const planes = anchorContactPlanes({ type: 'sit', backrest: { offset: 0.17 } }, 0);
    expect(planes.map((p) => p.source)).toEqual(['surface', 'backrest']);
    expect(planes[1]).toEqual({ point: [0, 0.3, -0.17], normal: [0, 0, 1], extent: 0.45, source: 'backrest' });
    expect(planes[0]!.extent).toBe(0.45);
  });

  it('gives a lying anchor a long surface', () => {
    const planes = anchorContactPlanes({ type: 'lie_back' }, 0.02);
    expect(planes).toEqual([{ point: [0, 0.02, 0], normal: [0, 1, 0], extent: 1.1, source: 'surface' }]);
  });

  it('leaves out the notch backrest of a head box (the head passes through it)', () => {
    const planes = anchorContactPlanes({ type: 'lie_back', backrest: { offset: 0.44 }, headInside: true }, 0);
    expect(planes.map((p) => p.source)).toEqual(['surface']);
  });

  it('gives leaning and standing anchors no surface', () => {
    expect(anchorContactPlanes({ type: 'lean', backrest: { offset: 0.1 } }, 0).map((p) => p.source)).toEqual(['backrest']);
    expect(anchorContactPlanes({ type: 'stand_facing' }, 0)).toEqual([]);
  });
});

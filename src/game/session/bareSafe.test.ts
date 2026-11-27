import { describe, expect, it } from 'vitest';
import { bareSafe, headAndShoulders, inFrontOf, type Her } from './bareSafe.ts';

// She sits facing +Z at the origin, shoulders at 1.0 m.
const her: Her = { at: [0, 0.5, 0], facing: [0, 0, 1], shoulderY: 1.0 };

describe('the camera rule with Bare', () => {
  it('tells a lens in front of her from one beside or behind', () => {
    expect(inFrontOf({ eye: [0, 0.8, 2], target: [0, 0.5, 0], mm: 30 }, her)).toBe(true);
    expect(inFrontOf({ eye: [1.2, 0.8, 1.2], target: [0, 0.5, 0], mm: 30 }, her)).toBe(true);
    expect(inFrontOf({ eye: [2, 0.8, 0.2], target: [0, 0.5, 0], mm: 30 }, her)).toBe(false);
    expect(inFrontOf({ eye: [0, 1.2, -2], target: [0, 0.5, 0], mm: 30 }, her)).toBe(false);
  });

  it('allows a head-and-shoulders shot from the front, never her lap from the front', () => {
    const face = { eye: [0.1, 1.15, 0.9] as [number, number, number], target: [0, 1.1, 0] as [number, number, number], mm: 50 };
    expect(headAndShoulders(face, her)).toBe(true);
    expect(bareSafe(face, her)).toBe(true);
    expect(bareSafe({ eye: [0, 0.9, 1.5], target: [0, 0.5, 0], mm: 35 }, her)).toBe(false);
    expect(bareSafe({ eye: [0, 1.15, 3.5], target: [0, 1.1, 0], mm: 50 }, her)).toBe(false);
    expect(bareSafe({ eye: [2, 0.6, 0], target: [0, 0.5, 0], mm: 30 }, her)).toBe(true);
  });
});

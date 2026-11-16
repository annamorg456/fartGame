import { describe, expect, it } from 'vitest';
import { CLIMB_M, groupLift, isVerticalDrag, maxSupportY, supportHeight } from './support.ts';

const floor = { y: 0, normalY: 1 };
const tableTop = { y: 0.45, normalY: 1 };
const shelf = { y: 1.8, normalY: 1 };
const wallEdge = { y: 0.9, normalY: 0.05 };

describe('floor snap support (B12, SPEC §11.1)', () => {
  it('a vase dragged over the coffee table lands on its top', () => {
    expect(supportHeight([shelf, tableTop, floor], maxSupportY(0, false))).toBe(0.45);
  });

  it('dragged off the table, it lands on the floor', () => {
    expect(supportHeight([floor], maxSupportY(0.45, false))).toBe(0);
  });

  it('horizontal drags never climb higher than CLIMB_M above the dragged bottom', () => {
    expect(supportHeight([shelf, tableTop, floor], CLIMB_M)).toBe(0.45);
    expect(supportHeight([shelf, floor], maxSupportY(1, false))).toBe(1.8);
  });

  it('a vertical drop falls onto what is below, never climbs', () => {
    expect(supportHeight([shelf, tableTop, floor], maxSupportY(1.2, true))).toBe(0.45);
    expect(supportHeight([tableTop, floor], maxSupportY(0.45, true))).toBe(0.45);
  });

  it('ignores steep surfaces and falls back to the ground plane', () => {
    expect(supportHeight([wallEdge], 2)).toBe(0);
    expect(supportHeight([], 2)).toBe(0);
  });

  it('moves a whole group by its largest needed lift', () => {
    expect(groupLift([{ bottom: 0, support: 0.45 }, { bottom: 0, support: 0 }])).toBeCloseTo(0.45);
    // A vase resting on a table, both dragged: the vase's own support (floor) must not pull it down.
    expect(groupLift([{ bottom: 0.45, support: 0 }, { bottom: 0, support: 0 }])).toBe(0);
    expect(groupLift([])).toBe(0);
  });

  it('knows which gizmo handles move vertically', () => {
    expect(isVerticalDrag('Y')).toBe(true);
    expect(isVerticalDrag('XY')).toBe(true);
    expect(isVerticalDrag('XYZ')).toBe(true);
    expect(isVerticalDrag('XZ')).toBe(false);
    expect(isVerticalDrag('X')).toBe(false);
    expect(isVerticalDrag(null)).toBe(false);
  });
});

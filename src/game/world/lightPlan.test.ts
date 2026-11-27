import { describe, expect, it } from 'vitest';
import { cellAt, PERIOD_LOOKS, pickWindows, type WindowInfo } from './lightPlan.ts';

const windows: WindowInfo[] = [
  { index: 0, cell: 'entrance', position: [7.8, 1.5, 3] },
  { index: 1, cell: 'living', position: [-7.8, 1.6, 3.8] },
  { index: 2, cell: 'living', position: [-3.4, 1.6, 5.3] },
  { index: 3, cell: 'kitchen', position: [-4.5, 1.6, -5.3] },
  { index: 4, cell: 'kitchen', position: [-7.8, 1.6, -3] },
];

describe('the house lights per period', () => {
  it('keeps a small light set: no sun at night, lamps only in the evening and at night', () => {
    expect(PERIOD_LOOKS.night.sun).toBeNull();
    expect(PERIOD_LOOKS.day.lamps).toHaveLength(0);
    expect(PERIOD_LOOKS.evening.lamps.length).toBeLessThanOrEqual(4);
    for (const look of Object.values(PERIOD_LOOKS)) expect(look.windows).toBeLessThanOrEqual(2);
    expect(PERIOD_LOOKS.evening.presetId).toBe('golden');
  });

  it("lights the camera room's windows first, then the nearest", () => {
    expect(pickWindows(windows, 'living', { x: -5, z: 2 }, 2)).toEqual([1, 2]);
    expect(pickWindows(windows, 'kitchen', { x: -5, z: -3 }, 1)).toEqual([3]);
    // A room without windows: the nearest ones.
    expect(pickWindows(windows, 'corridor', { x: 6.5, z: 0 }, 1)).toEqual([0]);
    expect(pickWindows(windows, null, { x: 0, z: 0 }, 0)).toEqual([]);
  });

  it('finds the room of a floor point', () => {
    const cells = [{ id: 'living', rect: [-7.8, -0.7, -1.6, 5.3] }, { id: 'kitchen', rect: [-7.8, -5.3, -0.3, -0.82] }];
    expect(cellAt(cells, -5, 2)).toBe('living');
    expect(cellAt(cells, -5, -3)).toBe('kitchen');
    expect(cellAt(cells, 5, 5)).toBeNull();
  });
});

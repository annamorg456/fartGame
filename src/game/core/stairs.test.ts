import { describe, expect, it } from 'vitest';
import { STAIRCASE, STAIRS, STAIRWELL, UPPER_ROOMS, levelOfRoom } from '../data/upstairs.ts';
import { stairEndAt } from './stairs.ts';

const ENDS = [STAIRS.bottom, STAIRS.top];
const rad = (d: number): number => (d * Math.PI) / 180;
/** The facing (rad) from (x, z) toward the target. */
const toward = (x: number, z: number, t: { x: number; z: number }): number => Math.atan2(t.x - x, t.z - z);

describe('the stairs between the floors', () => {
  it('offers the way up at the foot of the stairs when he faces them', () => {
    const at = { x: 6.1, z: 4.6 };
    expect(stairEndAt(ENDS, 0, { ...at, yaw: toward(at.x, at.z, STAIRS.bottom.target) })?.label).toBe('Go upstairs');
    // Facing into the hall (north, away from the stairs): nothing.
    expect(stairEndAt(ENDS, 0, { ...at, yaw: rad(180) })).toBeNull();
  });

  it('offers the way down at the top, only on the upper floor', () => {
    const at = { x: 5.4, z: 0.6 };
    expect(stairEndAt(ENDS, 1, { ...at, yaw: rad(0) })?.label).toBe('Go downstairs');
    expect(stairEndAt(ENDS, 0, { ...at, yaw: rad(0) })).toBeNull();
    // Walking past toward the upstairs hall (west): nothing.
    expect(stairEndAt(ENDS, 1, { x: 5.2, z: 0.3, yaw: rad(-90) })).toBeNull();
  });

  it('offers nothing away from the stairs', () => {
    expect(stairEndAt(ENDS, 0, { x: 6.3, z: 2.0, yaw: toward(6.3, 2.0, STAIRS.bottom.target) })).toBeNull();
    expect(stairEndAt(ENDS, 1, { x: 6.6, z: 2.5, yaw: toward(6.6, 2.5, STAIRS.top.target) })).toBeNull();
  });

  it('lands him at the other end, facing away from the stairs (E again is a turn away)', () => {
    for (const [from, other] of [[STAIRS.bottom, STAIRS.top], [STAIRS.top, STAIRS.bottom]] as const) {
      expect(from.to.level).toBe(other.level);
      expect(from.to.level).not.toBe(from.level);
      const d = Math.hypot(from.to.x - other.target.x, from.to.z - other.target.z);
      expect(d).toBeLessThan(other.reach);
      expect(stairEndAt(ENDS, from.to.level, { x: from.to.x, z: from.to.z, yaw: rad(from.to.yaw) })).toBeNull();
      expect(stairEndAt(ENDS, from.to.level, { x: from.to.x, z: from.to.z, yaw: toward(from.to.x, from.to.z, other.target) })).toBe(other);
    }
  });

  it('keeps the stairs, the stairwell and the arrival spots where they belong', () => {
    // The staircase's footprint (0.916 x 3.81) runs from the stairwell's north edge to the foot by the front door.
    const [x0, z0, x1, z1] = STAIRWELL;
    expect(STAIRCASE.at[2] - 3.81 / 2).toBeCloseTo(z0, 3);
    expect(STAIRCASE.at[0] - 0.916 / 2).toBeGreaterThanOrEqual(x0);
    expect(STAIRCASE.at[0] + 0.916 / 2).toBeLessThan(x1);
    // Up: on the landing, north of the stairwell; down: in the entrance hall, east of the stairs.
    expect(STAIRS.bottom.to.z).toBeLessThan(z0);
    expect(STAIRS.top.to.x).toBeGreaterThan(STAIRCASE.at[0] + 0.916 / 2 + 0.24);
    expect(z1).toBeGreaterThan(z0);
  });

  it('knows which floor a room is on', () => {
    expect(UPPER_ROOMS.map(levelOfRoom)).toEqual([1, 1, 1, 1, 1]);
    expect(levelOfRoom('entrance')).toBe(0);
    expect(levelOfRoom('living')).toBe(0);
  });
});

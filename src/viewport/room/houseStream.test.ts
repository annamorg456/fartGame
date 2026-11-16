// HOUSE3 (SPEC §47.4): which pieces may load while a house streams in.
import { describe, expect, it } from 'vitest';
import { type HouseStreamState, streamAllows } from './houseStream.ts';

const state = (phase: HouseStreamState['phase'], released: string[] = []): HouseStreamState =>
  ({ roomId: 'room.house', phase, released: new Set(released), cells: 7, loaded: 0 });

describe('stream gate', () => {
  it('lets everything load in single rooms and once the house is complete', () => {
    expect(streamAllows(state('off'), 'kitchen')).toBe(true);
    expect(streamAllows(state('done'), 'kitchen')).toBe(true);
  });

  it('holds room pieces while deciding and until their room is released', () => {
    expect(streamAllows(state('deciding'), 'kitchen')).toBe(false);
    expect(streamAllows(state('streaming', ['living']), 'kitchen')).toBe(false);
    expect(streamAllows(state('streaming', ['living', 'kitchen']), 'kitchen')).toBe(true);
  });

  it('never holds pieces outside every room', () => {
    expect(streamAllows(state('deciding'), null)).toBe(true);
    expect(streamAllows(state('streaming'), undefined)).toBe(true);
  });
});

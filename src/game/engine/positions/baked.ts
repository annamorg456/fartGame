// Pieces of the baked house a position changes while it plays (W3): some hidden (the couch's throw pillows under her
// real sit), some with their baked light lifted (the couch fabric she presses into shadow), all put back when free roam
// returns (LeanHouse.hideBaked, liftBaked: the bake merges a room by material, 'living:throw_pillows_01'). No React.
import type { LeanPosition } from './types.ts';

/** A position's `enter` that hides and lifts these baked pieces, its stage's `leave` putting them back. */
export function bakedPieces(hide: readonly string[], lift: readonly string[] = []): NonNullable<LeanPosition['enter']> {
  return ({ world }) => {
    const house = world.house;
    if (!house) return null;
    for (const m of hide) house.hideBaked(m, true);
    for (const m of lift) house.liftBaked(m, true);
    return {
      leave(): void {
        for (const m of hide) house.hideBaked(m, false);
        for (const m of lift) house.liftBaked(m, false);
      },
    };
  };
}

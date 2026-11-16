// The room's ceiling for the stack ceiling rule (SPEC §29.6, S2): its height from the room asset (2.7 m when the
// asset does not say), the warning margin, and whether a stack top is over it. "Hide ceiling" is the per-room
// `RoomInstance.hideCeiling` flag: the shell moves the ceiling to HIDDEN_LAYER (cameras and raycasts skip it, shadow
// cameras keep it), so lighting is unchanged (roomRuntime.ts). Pure: no three.js, no React.

/** Room height when the room asset gives none (SPEC §29.6: 2.7 m). */
export const DEFAULT_CEILING_HEIGHT = 2.7;

/** A stack top above `ceiling − margin` warns (SPEC §29.6: 5 cm). */
export const CEILING_MARGIN = 0.05;

/** The ceiling height of a room asset (m), the default when it gives none, or null without a room (no ceiling). */
export function roomCeilingHeight(room: { size?: { height?: number | undefined } | undefined } | null | undefined): number | null {
  if (!room) return null;
  const h = room.size?.height;
  return typeof h === 'number' && Number.isFinite(h) && h > 0.5 ? h : DEFAULT_CEILING_HEIGHT;
}

/** The highest a stack top may reach before the warning (ceiling − margin); Infinity without a ceiling. */
export function ceilingLimit(ceiling: number | null): number {
  return ceiling === null ? Infinity : ceiling - CEILING_MARGIN;
}

/** True when a stack top (m above the floor) is over the warning line. */
export function overCeiling(top: number, ceiling: number | null): boolean {
  return Number.isFinite(top) && top > ceilingLimit(ceiling);
}

// The house's lights in the game (lane LB, performance and time of day; docs/GAME_PLAN.md §4.1, §12.4). Measured in
// headless Chrome on this laptop's integrated GPU: the main scene pass cost ~45 ms at 720p with the presets' 22 lights,
// most of it the ten window fills (area lights are evaluated per pixel; no light is ever culled by distance) and the
// eleven lamps that stay mounted while off. So the game keeps a small, fixed set per period: the sun, a pool of window
// fills moved to the windows of the room the camera is in, and a few lamps on in the evening and at night; every other
// light is unmounted. A set changes only when the period does (a recompile, behind the time card), never per frame.
// Pure: the looks per period and the window pick.
import type { Vec3 } from '../../document/types.ts';
import type { TimeOfDay } from '../core/contracts.ts';

export type HousePreset = 'day' | 'golden' | 'night';

export interface PeriodLook {
  /** The lighting preset (exposure, environment, outside backdrop, AO): the house's own files. */
  presetId: HousePreset;
  /** The sun (null: unmounted). `dirDeg`: [azimuth, elevation], azimuth 0 = north (−Z), 90 = east (+X). */
  sun: { kelvin: number; intensity: number; dirDeg: readonly [number, number] } | null;
  /** The window fills' colour and level (× the room's gain). */
  window: { kelvin: number; intensity: number; gains: Readonly<Record<string, number>> };
  /** How many window fills the pool keeps (at high quality; low keeps one less, at least one). */
  windows: number;
  /** The lamps that are on (lamp prop names), and their level (× the lamp's own). */
  lamps: readonly string[];
  lampScale: number;
}

const EVENING_LAMPS = ['Floor lamp', 'Ceiling light (kitchen and dining)', 'Lamp (left)', 'Ceiling light (game room)'] as const;
const NIGHT_LAMPS = ['Floor lamp', 'Ceiling light (kitchen and dining)', 'Lamp (left)', 'Ceiling light (corridor 1)'] as const;

/** The house presets' values (public/assets/rooms/house/lighting), the morning a lower sun from the east. */
export const PERIOD_LOOKS: Readonly<Record<TimeOfDay, PeriodLook>> = {
  morning: {
    presetId: 'day', sun: { kelvin: 4700, intensity: 3.9, dirDeg: [105, 24] },
    window: { kelvin: 6200, intensity: 2.2, gains: { corridor: 1.6, bathroom: 1.5, entrance: 1.4 } }, windows: 2, lamps: [], lampScale: 1,
  },
  day: {
    presetId: 'day', sun: { kelvin: 5600, intensity: 4.5, dirDeg: [250, 38] },
    window: { kelvin: 6800, intensity: 2.4, gains: { corridor: 1.6, bathroom: 1.5, entrance: 1.4 } }, windows: 2, lamps: [], lampScale: 1,
  },
  evening: {
    presetId: 'golden', sun: { kelvin: 2900, intensity: 3.6, dirDeg: [272, 11] },
    window: { kelvin: 3800, intensity: 1.28, gains: { corridor: 1.4, bathroom: 1.3, entrance: 1.3 } }, windows: 2, lamps: EVENING_LAMPS, lampScale: 0.6,
  },
  night: {
    presetId: 'night', sun: null,
    window: { kelvin: 9000, intensity: 0.28, gains: {} }, windows: 1, lamps: NIGHT_LAMPS, lampScale: 1,
  },
};

export interface WindowInfo {
  index: number;
  cell: string;
  position: Vec3;
}

/**
 * The windows the pool lights: those of the camera's room first (nearest first), then the nearest others; at most
 * `n`. Stable for a camera that stays in one room.
 */
export function pickWindows(windows: readonly WindowInfo[], cell: string | null, at: { x: number; z: number }, n: number): number[] {
  const dist = (w: WindowInfo): number => Math.hypot(w.position[0] - at.x, w.position[2] - at.z);
  const ranked = [...windows].sort((a, b) => {
    const ra = a.cell === cell ? 0 : 1;
    const rb = b.cell === cell ? 0 : 1;
    return ra - rb || dist(a) - dist(b) || a.index - b.index;
  });
  return ranked.slice(0, Math.max(0, n)).map((w) => w.index).sort((a, b) => a - b);
}

/** The room cell containing a floor point (house cells are axis-aligned rects), or null. */
export function cellAt(cells: ReadonlyArray<{ id: string; rect: readonly number[] }>, x: number, z: number): string | null {
  for (const c of cells) {
    const [x0, z0, x1, z1] = c.rect as [number, number, number, number];
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return c.id;
  }
  return null;
}

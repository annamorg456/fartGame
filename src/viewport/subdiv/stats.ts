// What SMOOTH1's driver did in the last frame (PERF4, SPEC §45.4): the perf HUD, the report and the bench read it.
// React-free.

export const subdivFrameStats = {
  characters: 0,
  /** Characters shown at level 1 and level 2. */
  level1: 0,
  level2: 0,
  /** Characters outside the view (editor: level 0). */
  offScreen: 0,
  /** Meshes whose passes ran / kept last frame's textures. */
  ran: 0,
  skipped: 0,
  /** Triangles of every character as drawn. */
  triangles: 0,
  /** PERF10: shown meshes below the requested level (tables still building / failed); renders wait or stop. */
  waiting: 0,
  failed: 0,
};

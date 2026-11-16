// Floor surfaces for footsteps (SPEC §43.10, QR10): what a foot lands on, from the room's floor material (per room of
// a house) and the rugs lying on it. Pure: no three.js, no React.

/** What a footstep sounds on. `bed`: standing on a mattress (a Stand on attachment). */
export type FloorSurface = 'wood' | 'carpet' | 'tiles' | 'concrete' | 'rug' | 'bed';
export const FLOOR_SURFACES: readonly FloorSurface[] = ['wood', 'carpet', 'tiles', 'concrete', 'rug', 'bed'];

export const SURFACE_LABELS: Readonly<Record<FloorSurface, string>> = {
  wood: 'Wood', carpet: 'Carpet', tiles: 'Tiles', concrete: 'Concrete', rug: 'Rug', bed: 'Bed',
};

/**
 * The surface a floor texture walks like (manifest ids such as `texture.floor_oak`): carpet, concrete, hard tiles
 * (tiles, checkerboard, marble, terrazzo, stone), else wood (oak, planks, herringbone, unknown or imported images).
 */
export function floorSurfaceOf(materialId: string | null | undefined): FloorSurface {
  const id = (materialId ?? '').toLowerCase();
  if (id.includes('carpet')) return 'carpet';
  if (id.includes('concrete')) return 'concrete';
  if (/tile|checker|marble|terrazzo|stone/.test(id)) return 'tiles';
  return 'wood';
}

/** A rug on the floor: its centre, half extents (m, scaled) and yaw (radians about +Y). */
export interface RugArea {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  yaw: number;
}

export interface SurfaceMap {
  /** The floor's surface at a point (a house asks the room the point is in). */
  floorAt: (x: number, z: number) => FloorSurface;
  rugs: readonly RugArea[];
}

/** True when (x, z) is on the rug (its rectangle, turned by its yaw). */
export function onRug(rug: RugArea, x: number, z: number): boolean {
  const dx = x - rug.x;
  const dz = z - rug.z;
  const c = Math.cos(rug.yaw);
  const s = Math.sin(rug.yaw);
  // World → rug local (the inverse of the yaw rotation about +Y).
  const lx = c * dx - s * dz;
  const lz = s * dx + c * dz;
  return Math.abs(lx) <= rug.halfW && Math.abs(lz) <= rug.halfD;
}

/** The surface under a foot at (x, z): a rug first, else the floor. */
export function surfaceAt(map: SurfaceMap, x: number, z: number): FloorSurface {
  if (map.rugs.some((r) => onRug(r, x, z))) return 'rug';
  return map.floorAt(x, z);
}

/** A map with one floor surface everywhere and no rugs (tests, rooms without a shell). */
export const flatSurfaces = (surface: FloorSurface, rugs: readonly RugArea[] = []): SurfaceMap => ({ floorAt: () => surface, rugs });

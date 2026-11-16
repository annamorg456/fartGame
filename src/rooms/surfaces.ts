// Surface options (SPEC §9.3): paint and fabric swatches; textures come from the manifest (floor, wallpaper, wall
// finishes, fabric). SCN1 (SPEC §37.1): per-wall finishes (accent wall).
import type { RoomInstance, RoomSurfaces, WallFinish, WallSide } from '../document/types.ts';

export const WALL_SIDES: readonly WallSide[] = ['north', 'east', 'south', 'west'];

/** The finish one wall shows: its override (accent wall) or the shared finish. */
export function wallFinishFor(walls: RoomSurfaces['walls'], side: WallSide): WallFinish {
  const own = walls.overrides?.[side];
  if (own) return own;
  return { paint: walls.paint, wallpaperId: walls.wallpaperId, wallpaperColor: walls.wallpaperColor };
}

/**
 * HOUSE1 (SPEC §47.2): the surfaces one room of a house shows: its own floor and walls (`cellSurfaces`), else the
 * house default. `cellId` null (or a single room) = the default.
 */
export function surfacesForCell(room: Pick<RoomInstance, 'surfaces' | 'cellSurfaces'>, cellId: string | null): RoomSurfaces {
  const own = cellId ? room.cellSurfaces?.[cellId] : undefined;
  return { floor: own?.floor ?? room.surfaces.floor, walls: own?.walls ?? room.surfaces.walls };
}

/** Stable key of a finish, to group walls that look the same (one material each). */
export function wallFinishKey(finish: WallFinish): string {
  return finish.wallpaperId ? `${finish.wallpaperId}|${finish.wallpaperColor}` : `paint|${finish.paint}`;
}

/** Narrows a shell's wall side name ('north', …) to a WallSide. */
export function isWallSide(value: string): value is WallSide {
  return (WALL_SIDES as readonly string[]).includes(value);
}

/** Matte wall paints. */
export const PAINT_SWATCHES: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Warm white', color: '#e9e2d6' },
  { name: 'Greige', color: '#cfc5b4' },
  { name: 'Sage', color: '#b5c1a6' },
  { name: 'Sky', color: '#b8cbd8' },
  { name: 'Blush', color: '#e3c4bb' },
  { name: 'Butter', color: '#ecdca6' },
  { name: 'Terracotta', color: '#c98a6b' },
  { name: 'Charcoal', color: '#4a4d52' },
];

/** Couch and textile colors. */
export const FABRIC_SWATCHES: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Oatmeal', color: '#b9b1a3' },
  { name: 'Stone gray', color: '#8d8f91' },
  { name: 'Charcoal', color: '#45474b' },
  { name: 'Navy', color: '#2f3f5c' },
  { name: 'Forest', color: '#3f5a45' },
  { name: 'Mustard', color: '#c49a3a' },
  { name: 'Rust', color: '#a0522d' },
  { name: 'Blush', color: '#d8a7a0' },
];

/** Bed linen colors (SPEC §9.3, B4): duvet and pillows. */
export const LINEN_SWATCHES: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Ivory', color: '#e6e2da' },
  { name: 'Mist', color: '#d7dde4' },
  { name: 'Sage', color: '#c9d6c4' },
  { name: 'Dusty pink', color: '#dfc3bf' },
  { name: 'Sand', color: '#d6c4a4' },
  { name: 'Denim', color: '#7d93ad' },
  { name: 'Mustard', color: '#c9a24a' },
  { name: 'Charcoal', color: '#55585e' },
];

export const DEFAULT_WALLPAPER_COLOR = '#d9cdb8';

/** SPEC §34.1: walls and ceilings stay at or below this linear luminance (about 85% white, never pure white). */
export const MAX_WALL_ALBEDO = 0.88;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** Scales a too-bright wall color down to MAX_WALL_ALBEDO luminance (keeps the hue); darker colors pass unchanged. */
export function clampWallAlbedo(hex: string, max = MAX_WALL_ALBEDO): string {
  const v = hex.replace('#', '');
  const lin = [0, 2, 4].map((i) => srgbToLinear(parseInt(v.slice(i, i + 2), 16) / 255));
  const luminance = 0.2126 * (lin[0] ?? 0) + 0.7152 * (lin[1] ?? 0) + 0.0722 * (lin[2] ?? 0);
  if (luminance <= max) return hex.toLowerCase();
  const k = max / luminance;
  return `#${lin.map((c) => Math.round(Math.min(1, linearToSrgb(c * k)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

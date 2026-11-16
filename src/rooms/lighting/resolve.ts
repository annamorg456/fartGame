// Resolves a lighting preset plus the document's overrides (SPEC §9.4: intensity 0.2–2×, temperature shift
// ±2000 K, per-lamp toggles) into concrete light parameters for the viewport. Pure: no three.js objects.
import type { RoomInfo } from '../../assets/manifest.ts';
import type { LightingSettings, Vec3, WallSide } from '../../document/types.ts';
import { sideLine } from '../cells.ts';
import { kelvinToLinear, type Rgb, shiftKelvin } from './kelvin.ts';
import type { LightingPreset } from './preset.ts';

/** Candela of one unit of a lamp's manifest intensity (floor lamp = 1.0, table lamp = 0.7). */
export const LAMP_CANDELA = 8;
/** Shadow map size of the one shadowed lamp (SPEC §9.5). */
export const LAMP_SHADOW_MAP = 1024;

export interface ShadowCameraFit {
  position: Vec3;
  target: Vec3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
}

export interface ResolvedLighting {
  /** Tone mapping exposure multiplier (2^EV). */
  exposure: number;
  toneMapping: LightingPreset['toneMapping'];
  environment: { hdri: string; intensity: number; rotationRad: number };
  sun: { color: Rgb; intensity: number; shadow: NonNullable<LightingPreset['sun']>['shadow']; camera: ShadowCameraFit } | null;
  windowFill: { color: Rgb; intensity: number; position: Vec3; lookAt: Vec3; width: number; height: number } | null;
  key: { color: Rgb; intensity: number; position: Vec3; target: Vec3; angleRad: number; penumbra: number } | null;
  lamps: { defaultOn: boolean; scale: number; kelvinShift: number };
  backdrop: { tint: string; brightness: number };
  ao: { intensity: number; radius: number };
}

const DEG = Math.PI / 180;

/** Unit vector toward the sun: azimuth 0 = north (-Z), 90 = east (+X); elevation above the horizon. */
export function sunDirection(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Axis-aligned bounds of the room shell (walls and floor slab included). */
export function roomBounds(room: RoomInfo): { min: Vec3; max: Vec3 } {
  const { width, depth, height } = room.size;
  const t = room.wallThickness;
  return { min: [-width / 2 - t, -0.12, -depth / 2 - t], max: [width / 2 + t, height + 0.05, depth / 2 + t] };
}

/**
 * Orthographic shadow camera of a directional light that tightly covers `bounds` (SPEC §9.5: the sun's shadow
 * camera is fitted to the room). Same basis as three.js `lookAt` with +Y up.
 */
export function fitShadowCamera(direction: Vec3, bounds: { min: Vec3; max: Vec3 }, margin = 0.1): ShadowCameraFit {
  return fitShadowCameraTo(direction, bounds, null, margin);
}

const corner = (bounds: { min: Vec3; max: Vec3 }, i: number): Vec3 => [
  i & 1 ? bounds.max[0] : bounds.min[0], i & 2 ? bounds.max[1] : bounds.min[1], i & 4 ? bounds.max[2] : bounds.min[2],
];

/**
 * HOUSE3 (SPEC §47.4): the sun's shadow camera fitted to the rooms in view (`bounds`: its width and height, so the
 * map's resolution is a single room's) while its depth range covers `occluders` too (the whole house), so walls and
 * ceilings outside the fit still shadow the light that reaches the rooms in view. Without occluders this is
 * fitShadowCamera.
 */
export function fitShadowCameraTo(
  direction: Vec3, bounds: { min: Vec3; max: Vec3 }, occluders: { min: Vec3; max: Vec3 } | null, margin = 0.1,
): ShadowCameraFit {
  const center: Vec3 = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
  let radius = Math.hypot(bounds.max[0] - center[0], bounds.max[1] - center[1], bounds.max[2] - center[2]);
  if (occluders) for (let i = 0; i < 8; i++) radius = Math.max(radius, Math.hypot(...sub(corner(occluders, i), center)));
  const dir = normalize(direction);
  const distance = radius + 2;
  const position: Vec3 = [center[0] + dir[0] * distance, center[1] + dir[1] * distance, center[2] + dir[2] * distance];
  const forward: Vec3 = [-dir[0], -dir[1], -dir[2]];
  const up: Vec3 = Math.abs(forward[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
  const right = normalize(cross(forward, up));
  const camUp = cross(right, forward);
  let left = Infinity, rightE = -Infinity, bottom = Infinity, top = -Infinity, near = Infinity, far = -Infinity;
  for (let i = 0; i < 8; i++) {
    const rel = sub(corner(bounds, i), position);
    const x = dot(rel, right);
    const y = dot(rel, camUp);
    const z = dot(rel, forward);
    left = Math.min(left, x);
    rightE = Math.max(rightE, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
    near = Math.min(near, z);
    far = Math.max(far, z);
  }
  if (occluders) {
    for (let i = 0; i < 8; i++) {
      const z = dot(sub(corner(occluders, i), position), forward);
      near = Math.min(near, z);
      far = Math.max(far, z);
    }
  }
  return {
    position, target: center,
    left: left - margin, right: rightE + margin, bottom: bottom - margin, top: top + margin,
    near: Math.max(0.05, near - margin), far: far + margin,
  };
}

export interface WindowPlane {
  position: Vec3;
  lookAt: Vec3;
  width: number;
  height: number;
  /** HOUSE4: the room of a house the window belongs to (absent in single rooms). */
  cell?: string;
}

/** The window opening as a light plane: centered on the interior face, facing into the room. */
export function windowPlane(room: RoomInfo): WindowPlane {
  const plane = windowPlanes(room)[0];
  if (!plane) throw new Error('The room has no window');
  return plane;
}

/**
 * Every window of a room as a light plane (HOUSE1: a house has a window fill per window, each on the interior face of
 * its room's wall; a single room has its one window).
 */
export function windowPlanes(room: RoomInfo): WindowPlane[] {
  const inset = 0.01;
  const plane = (line: number, side: WallSide, win: { center: number; width: number; sill: number; top: number }): WindowPlane => {
    const y = (win.sill + win.top) / 2;
    let position: Vec3;
    let inward: Vec3;
    switch (side) {
      case 'west': position = [line + inset, y, win.center]; inward = [1, 0, 0]; break;
      case 'east': position = [line - inset, y, win.center]; inward = [-1, 0, 0]; break;
      case 'north': position = [win.center, y, line + inset]; inward = [0, 0, 1]; break;
      case 'south': position = [win.center, y, line - inset]; inward = [0, 0, -1]; break;
    }
    return {
      position, lookAt: [position[0] + inward[0], position[1] + inward[1], position[2] + inward[2]],
      width: win.width, height: win.top - win.sill,
    };
  };
  if (room.windows && room.cells) {
    const cells = new Map(room.cells.map((c) => [c.id, c]));
    return room.windows.flatMap((win) => {
      const cell = cells.get(win.cell);
      return cell ? [{ ...plane(sideLine(cell.rect, win.wall), win.wall, win), cell: cell.id }] : [];
    });
  }
  const win = room.window;
  if (!win) return [];
  const { width, depth } = room.size;
  const line = win.wall === 'west' ? -width / 2 : win.wall === 'east' ? width / 2 : win.wall === 'north' ? -depth / 2 : depth / 2;
  return [plane(line, win.wall, win)];
}

export function resolveLighting(preset: LightingPreset, settings: LightingSettings, room: RoomInfo): ResolvedLighting {
  const gain = settings.intensity;
  const shift = settings.temperatureShiftK;
  const color = (kelvin: number): Rgb => kelvinToLinear(shiftKelvin(kelvin, shift));
  const sun = preset.sun;
  const fill = preset.windowFill;
  const key = preset.key;
  // LGT2: a rig (TV glow, flashlight, party) sets the environment; the window backdrop dims with it.
  const override = settings.environmentOverride?.intensity;
  const envBase = override ?? preset.environment.intensity;
  const backdropScale = override === undefined ? 1 : Math.min(1, override / Math.max(preset.environment.intensity, 1e-3));
  return {
    exposure: 2 ** preset.exposure,
    toneMapping: preset.toneMapping,
    environment: {
      hdri: preset.environment.hdri,
      intensity: envBase * gain,
      rotationRad: preset.environment.rotationDeg * DEG,
    },
    sun: sun ? {
      color: color(sun.kelvin), intensity: sun.intensity * gain, shadow: sun.shadow,
      camera: fitShadowCamera(sunDirection(sun.dirDeg[0], sun.dirDeg[1]), roomBounds(room)),
    } : null,
    windowFill: fill && windowPlanes(room)[0] ? { color: color(fill.kelvin), intensity: fill.intensity * gain, ...windowPlane(room) } : null,
    key: key ? {
      color: color(key.kelvin), intensity: key.intensity * gain, position: key.position, target: key.target,
      angleRad: key.angleDeg * DEG, penumbra: key.penumbra,
    } : null,
    lamps: { defaultOn: preset.lampsOn, scale: preset.lampScale * gain, kelvinShift: shift },
    backdrop: { tint: preset.backdrop.tint, brightness: preset.backdrop.brightness * backdropScale },
    ao: preset.ao,
  };
}

export interface LampState {
  id: string;
  position: Vec3;
  on: boolean;
}

/** Whether a lamp prop is lit: the document's per-lamp toggle, else the preset default. */
export function lampOn(settings: LightingSettings, propId: string, presetDefault: boolean): boolean {
  return settings.lamps[propId] ?? presetDefault;
}

/** SPEC §9.4: at most one lamp per room casts a shadow, the lit lamp nearest the room center (stable, deterministic). */
export function shadowLamp(lamps: readonly LampState[], center: Vec3 = [0, 1, 0]): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const lamp of lamps) {
    if (!lamp.on) continue;
    const d = Math.hypot(lamp.position[0] - center[0], lamp.position[1] - center[1], lamp.position[2] - center[2]);
    if (d < bestDistance - 1e-9 || (Math.abs(d - bestDistance) <= 1e-9 && best !== null && lamp.id < best)) {
      best = lamp.id;
      bestDistance = d;
    }
  }
  return best;
}

// The anime key light's direction (ANIME2, SPEC §46.4). Camera mode (the default): azimuth and elevation relative to
// the shot camera, so the key stays put on screen when the shot changes; World: fixed in the scene (azimuth from +Z);
// Scene: toward the brightest light of the room's preset (Day/Night still drive it). Pure, React-free.
import type { KeyMode } from './settings.ts';

export type V3 = readonly [number, number, number];

const DEG = Math.PI / 180;

function normalize(v: V3, fallback: V3): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-6 && Number.isFinite(len) ? [v[0] / len, v[1] / len, v[2] / len] : [fallback[0], fallback[1], fallback[2]];
}

/** Rotates a horizontal direction around +Y by `deg` (positive = counter-clockwise seen from above). */
function yaw(v: V3, deg: number): [number, number, number] {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return [v[0] * c + v[2] * s, 0, -v[0] * s + v[2] * c];
}

/**
 * Pure: the unit direction from the scene toward the key light. `cameraForward` is the shot camera's view direction
 * (world), `sceneLight` the direction toward the brightest preset light (null when there is none).
 */
export function keyDirection(mode: KeyMode, azimuthDeg: number, elevationDeg: number, cameraForward: V3 | null,
  sceneLight: V3 | null): [number, number, number] {
  if (mode === 'scene' && sceneLight) return normalize(sceneLight, [0, 1, 0]);
  const back: V3 = mode === 'world' || !cameraForward ? [0, 0, 1] : normalize([-cameraForward[0], 0, -cameraForward[2]], [0, 0, 1]);
  const flat = yaw(back, azimuthDeg);
  const el = Math.max(-89, Math.min(89.9, elevationDeg)) * DEG;
  return normalize([flat[0] * Math.cos(el), Math.sin(el), flat[2] * Math.cos(el)], [0, 1, 0]);
}

/** Pure: the practical lights' intensity factor in Anime ('off' = 0). */
export function practicalFactor(mode: 'off' | 'fill' | 'banded', amount: number): number {
  return mode === 'off' ? 0 : Math.max(0, Number.isFinite(amount) ? amount : 0);
}

/**
 * Pure: the azimuth and elevation (degrees) that give a key direction `d` (unit, toward the light) in a mode: the
 * inverse of `keyDirection` for Camera and World (the key gizmo's drag). Scene mode has no angles (null).
 */
export function keyAngles(mode: KeyMode, d: V3, cameraForward: V3 | null): { azimuthDeg: number; elevationDeg: number } | null {
  if (mode === 'scene') return null;
  const n = normalize(d, [0, 1, 0]);
  const elevationDeg = Math.max(-10, Math.min(90, Math.asin(Math.max(-1, Math.min(1, n[1]))) / DEG));
  const back: V3 = mode === 'world' || !cameraForward ? [0, 0, 1] : normalize([-cameraForward[0], 0, -cameraForward[2]], [0, 0, 1]);
  const flatLen = Math.hypot(n[0], n[2]);
  if (flatLen < 1e-6) return { azimuthDeg: 0, elevationDeg };
  const fx = n[0] / flatLen;
  const fz = n[2] / flatLen;
  // yaw(back, a) = flat: a = atan2(cross·up, dot) with the yaw's sign convention.
  const cos = back[0] * fx + back[2] * fz;
  const sin = back[2] * fx - back[0] * fz;
  const azimuthDeg = Math.round(Math.atan2(sin, cos) / DEG * 10) / 10;
  return { azimuthDeg: azimuthDeg <= -180 ? 180 : azimuthDeg, elevationDeg: Math.round(elevationDeg * 10) / 10 };
}

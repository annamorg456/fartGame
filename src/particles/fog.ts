// Room fog (SPEC §22.3): animated scene fog whose density rises after the emitter starts, holds, and fades at the
// end of its window; the tint comes from the palette. Several fog emitters add up (capped). The viewport keeps a
// FogExp2 on the scene while any fog emitter exists (density 0 when idle), so switching never recompiles shaders.
// The window backdrop and the particles are excluded (their materials have fog off). Not volumetric (§17).
import type { EmitterSpec, Vec3 } from './params.ts';
import { fogColor, smoothstep } from './palettes.ts';
import { activeWindow } from './schedule.ts';

export const MAX_FOG_DENSITY = 0.5;

/** Fog density of one emitter at t. */
export function fogDensityAt(spec: EmitterSpec, t: number): number {
  const p = spec.params;
  if (p.effect !== 'fog' || p.fogDensity <= 0) return 0;
  const [a, b] = activeWindow(p, spec.mode, spec.start);
  const span = Math.max(0.1, b - a);
  const rampIn = Math.max(0.2, span * p.fadeIn);
  const rampOut = Math.max(0.2, span * p.fadeOut);
  const up = smoothstep(a, a + rampIn, t);
  const down = 1 - smoothstep(b - rampOut, b, t);
  return p.fogDensity * up * down;
}

export interface FogState {
  density: number;
  color: Vec3;
}

/** The combined fog of several emitters at t (density-weighted color). */
export function combinedFog(specs: readonly EmitterSpec[], t: number): FogState {
  let density = 0;
  const color: Vec3 = [0, 0, 0];
  for (const spec of specs) {
    const d = fogDensityAt(spec, t);
    if (d <= 0) continue;
    const c = fogColor(spec.params.palette);
    for (let k = 0; k < 3; k++) color[k] = (color[k] ?? 0) + (c[k] ?? 0) * d;
    density += d;
  }
  if (density > 0) for (let k = 0; k < 3; k++) color[k] = (color[k] ?? 0) / density;
  else color.splice(0, 3, 0.55, 0.55, 0.55);
  return { density: Math.min(MAX_FOG_DENSITY, density), color };
}

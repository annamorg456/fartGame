// Floor clamp of fart puffs (P6, SPEC §22.6): particles never go below the room floor. A puff that would sink through
// it sits on it (lifted by a share of its size) and is pushed sideways, away from where it came from, by the depth it
// would have sunk, so heavy gas spreads along the floor. A pure function of the particle's position, so it stays
// deterministic; `floorClamp` is the CPU mirror of `ssFloor` in the puff vertex shader.
import type { Vec3 } from './params.ts';

/** A puff rests this share of its size above the floor. */
export const FLOOR_LIFT = 0.25;
/** Sideways spread per meter it would have sunk. */
export const FLOOR_SPREAD = 0.8;

export const FLOOR_GLSL = /* glsl */ `
  uniform float uFloorOn;
  uniform float uFloor;
  vec3 ssFloor(vec3 p, vec3 origin, float size, float phase) {
    if (uFloorOn < 0.5) return p;
    float lift = uFloor + size * ${FLOOR_LIFT.toFixed(3)};
    if (p.y >= lift) return p;
    float sink = lift - p.y;
    vec2 d = p.xz - origin.xz;
    float l = length(d);
    vec2 dir = l > 1e-4 ? d / l : vec2(cos(phase), sin(phase));
    p.xz += dir * sink * ${FLOOR_SPREAD.toFixed(3)};
    p.y = lift;
    return p;
  }
`;

/** Clamps a puff position above the floor (in place) and returns it. `phase`: the particle's own angle (radians). */
export function floorClamp(p: Vec3, origin: Vec3, floor: number, size: number, phase: number): Vec3 {
  const lift = floor + size * FLOOR_LIFT;
  if (p[1] >= lift) return p;
  const sink = lift - p[1];
  const dx = p[0] - origin[0];
  const dz = p[2] - origin[2];
  const l = Math.hypot(dx, dz);
  const ux = l > 1e-4 ? dx / l : Math.cos(phase);
  const uz = l > 1e-4 ? dz / l : Math.sin(phase);
  p[0] += ux * sink * FLOOR_SPREAD;
  p[2] += uz * sink * FLOOR_SPREAD;
  p[1] = lift;
  return p;
}

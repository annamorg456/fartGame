// GLSL of the particle effects (SPEC §22.1). The puff vertex shader evaluates the same closed-form motion as
// engine.ts `particleAt` (keep them in sync); the fragment shader samples the procedural atlas, applies the palette
// and opacity curves, the self-lit tint (follow-up #42: exposure only, never the room light), the soft-particle depth
// fade and a filled box's wall cut, and writes premultiplied alpha. Follow-up #43: in a style with drawn effects every
// fragment shader draws the shape flat with an ink outline instead (`ssDrawn`).

import { BOX_CLIP_GLSL, CONFINE_GLSL } from './confine.ts';
import { FLOOR_GLSL } from './floor.ts';
import { REPULSOR_GLSL } from './repulsor.ts';

export const PARTICLE_COMMON_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uStops0[3];
  uniform vec3 uStops1[3];
  uniform float uOpacity;
  uniform float uFadeIn;
  uniform float uFadeOut;
  float ssSmooth(float e0, float e1, float x) {
    if (e1 <= e0) return x < e0 ? 0.0 : 1.0;
    float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }
  float ssOpacity(float u) {
    if (u < 0.0 || u > 1.0) return 0.0;
    float fin = uFadeIn > 0.0 ? ssSmooth(0.0, uFadeIn, u) : 1.0;
    float fout = uFadeOut > 0.0 ? 1.0 - ssSmooth(1.0 - uFadeOut, 1.0, u) : 1.0;
    return uOpacity * fin * fout;
  }
  vec3 ssPalette(float pick, float u) {
    float x = clamp(u, 0.0, 1.0);
    vec3 a = pick < 0.5 ? uStops0[0] : uStops1[0];
    vec3 b = pick < 0.5 ? uStops0[1] : uStops1[1];
    vec3 c = pick < 0.5 ? uStops0[2] : uStops1[2];
    return x < 0.5 ? mix(a, b, x / 0.5) : mix(b, c, (x - 0.5) / 0.5);
  }
`;

export const PUFF_VERTEX = /* glsl */ `
  ${PARTICLE_COMMON_GLSL}
  ${REPULSOR_GLSL}
  ${CONFINE_GLSL}
  ${FLOOR_GLSL}
  uniform float uDrag;
  uniform float uGravity;
  uniform float uTurbulence;
  uniform float uTurbulenceFreq;
  attribute float aSpawn;
  attribute float aLife;
  attribute vec3 aOrigin;
  attribute vec3 aVelocity;
  attribute vec2 aSize;
  attribute vec2 aSpin;
  attribute vec2 aLook;
  attribute vec3 aPhase;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vViewZ;
  varying vec3 vWorld;

  vec3 ssTurbulence(vec3 ph, vec3 o, float a) {
    float amp = uTurbulence * pow(a, 0.75) / 1.5;
    float w = 6.283185307 * uTurbulenceFreq * a;
    return amp * vec3(
      sin(w + ph.x) + 0.5 * sin(2.13 * w + ph.y * 1.7 + o.y * 1.3),
      sin(0.87 * w + ph.y) + 0.5 * sin(1.91 * w + ph.z * 1.3 + o.z * 1.1),
      sin(1.07 * w + ph.z) + 0.5 * sin(2.37 * w + ph.x * 1.9 + o.x * 1.2));
  }

  void main() {
    vec2 corner = position.xy;
    float a = uTime - aSpawn;
    if (a < 0.0 || a >= aLife) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = a / aLife;
    float travel = uDrag > 1e-4 ? (1.0 - exp(-uDrag * a)) / uDrag : a;
    vec3 p = aOrigin + aVelocity * travel + ssTurbulence(aPhase, aOrigin, a);
    p.y -= 0.5 * uGravity * a * a;
    p = ssRepulse(p);
    float x = clamp(u, 0.0, 1.0);
    float size = aSize.x + (aSize.y - aSize.x) * (1.0 - (1.0 - x) * (1.0 - x));
    // P6: never below the room floor (sinking gas spreads along it; floor.ts).
    p = ssFloor(p, aOrigin, size, aPhase.y);
    // BL3: trapped under a blanket (confine.ts); a no-op otherwise.
    float vis = 1.0;
    p = ssConfine(p, aOrigin, fract(aPhase * 0.15915494), a, size, vis);
    float angle = aSpin.x + aSpin.y * a;
    float c = cos(angle);
    float s = sin(angle);
    vec2 offset = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size * 0.5;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    mv.xy += offset;
    vViewZ = mv.z;
    // Follow-up #42: the corner in world space (the camera's right and up axes), for the filled box's wall cut.
    vWorld = p + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * offset.x
      + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * offset.y;
    gl_Position = projectionMatrix * mv;
    float variant = aLook.y;
    vUv = (corner * 0.5 + 0.5) * 0.5 + vec2(mod(variant, 2.0), floor(variant / 2.0)) * 0.5;
    vColor = ssPalette(aLook.x, u);
    vAlpha = ssOpacity(u) * vis;
  }
`;

export const PARTICLE_SOFT_GLSL = /* glsl */ `
  #include <packing>
  uniform sampler2D uAtlas;
  uniform vec3 uTint;
  uniform sampler2D uDepth;
  uniform float uSoft;
  uniform vec2 uResolution;
  uniform float uNear;
  uniform float uFar;
  uniform float uSoftDistance;
  uniform float uDrawn;
  // Follow-up #43: a drawn effect (a style with drawn effects, Anime): the soft blob a (0 at its edge, 1 in its core)
  // becomes a flat shape in two tones with an ink outline; fade (life, depth, box) thins it but never blurs its edge.
  vec4 ssDrawn(vec3 col, float a, float fade) {
    float shape = smoothstep(0.17, 0.22, a);
    float fill = smoothstep(0.27, 0.32, a);
    vec3 body = mix(col * 0.8, min(col * 1.12, vec3(4.0)), smoothstep(0.74, 0.79, a));
    return vec4(mix(col * 0.22, body, fill), shape * clamp(fade * 1.6, 0.0, 1.0));
  }
  float ssSoftFade(float viewZ) {
    if (uSoft < 0.5) return 1.0;
    vec2 st = gl_FragCoord.xy / uResolution;
    float d = texture2D(uDepth, st).x;
    if (d >= 1.0) return 1.0;
    float sceneZ = perspectiveDepthToViewZ(d, uNear, uFar);
    return clamp((viewZ - sceneZ) / uSoftDistance, 0.0, 1.0);
  }
`;

export const PUFF_FRAGMENT = /* glsl */ `
  ${PARTICLE_SOFT_GLSL}
  ${BOX_CLIP_GLSL}
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vViewZ;
  varying vec3 vWorld;
  void main() {
    float a = texture2D(uAtlas, vUv).a;
    float fade = vAlpha * ssSoftFade(vViewZ) * ssBoxClip(vWorld);
    vec4 c = uDrawn > 0.5 ? ssDrawn(vColor * uTint, a, fade) : vec4(vColor * uTint, a * fade);
    if (c.a < 0.002) discard;
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

/** Stink lines: a ribbon per instance; per-line state (foot offset, age, period, phase, opacity) in uniforms. */
export const LINE_VERTEX = /* glsl */ `
  ${PARTICLE_COMMON_GLSL}
  #define MAX_LINES 8
  uniform vec3 uOrigin;
  uniform vec4 uLineA[MAX_LINES];  // offset x, offset z, age, period
  uniform vec4 uLineB[MAX_LINES];  // phase, opacity, visible, -
  uniform float uWidth;
  uniform float uHeight;
  uniform float uRise;
  uniform float uWobble;
  uniform float uWobbleFreq;
  uniform float uPick;
  attribute float aLine;
  varying float vAcross;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vViewZ;
  void main() {
    vec2 strip = position.xy;  // along (0 bottom, 1 top), across (0 or 1)
    int i = int(aLine + 0.5);
    vec4 A = uLineA[i];
    vec4 B = uLineB[i];
    if (B.z < 0.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float age = A.z;
    float u = age / A.w;
    float grow = clamp(u / 0.3, 0.0, 1.0);
    float v = strip.x;
    float len = uHeight * (0.35 + 0.65 * grow);
    vec3 foot = uOrigin + vec3(A.x, 0.0, A.y);
    vec3 p = foot + vec3(0.0, uRise * age + v * len, 0.0);
    vec3 toCam = cameraPosition - p;
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(1e-5, 0.0, 0.0));
    vec3 depthDir = normalize(cross(right, vec3(0.0, 1.0, 0.0)));
    float phase = B.x + 6.283185307 * uWobbleFreq * age;
    float wob = uWobble * (0.4 + v) * sin(v * 9.0 + phase);
    p += right * wob + depthDir * 0.4 * uWobble * sin(v * 6.0 - phase * 0.7);
    p += right * (strip.y - 0.5) * uWidth;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    vViewZ = mv.z;
    gl_Position = projectionMatrix * mv;
    vAcross = strip.y;
    vAlpha = B.y * sin(3.14159265 * v) * (1.0 - 0.3 * v);
    vColor = ssPalette(uPick, 0.15 + 0.5 * u);
  }
`;

export const LINE_FRAGMENT = /* glsl */ `
  ${PARTICLE_SOFT_GLSL}
  varying float vAcross;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vViewZ;
  void main() {
    float d = abs(vAcross * 2.0 - 1.0);
    float a = pow(max(0.0, 1.0 - d * d), 1.5);
    float fade = vAlpha * ssSoftFade(vViewZ);
    vec4 c = uDrawn > 0.5 ? ssDrawn(vColor * uTint, a, fade) : vec4(vColor * uTint, a * fade);
    if (c.a < 0.002) discard;
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

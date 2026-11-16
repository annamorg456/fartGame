// GLSL of the lingering wisp (P5, SPEC §22.4d). The vertex shader mirrors `wispParticleAt` (presets/lingeringWisp.ts;
// keep them in sync): the particle's point in the source's frame (per-particle frame attributes, filled each frame by
// WispSystem from the path and the release lag), the buoyant rise and the coherent curl in world space, then an
// elongated quad along the column's tangent. Close-ups draw more particles: a stratified rank against the camera
// distance density. The fragment shader samples the strand texture (self-lit, follow-up #42: no key-light shading),
// applies the soft particle depth fade against the body and clothes, and writes premultiplied alpha.
import { CURL_HEIGHT, RANK_SOFT, WISP_ELONGATION } from './presets/lingeringWisp.ts';
import { PARTICLE_COMMON_GLSL, PARTICLE_SOFT_GLSL } from './shaders.ts';

const f = (v: number): string => v.toFixed(4);

export const WISP_VERTEX = /* glsl */ `
  ${PARTICLE_COMMON_GLSL}
  uniform float uDrag;
  uniform float uGravity;
  uniform float uTurbulence;
  uniform float uTurbulenceFreq;
  uniform vec4 uCurl;
  uniform float uDensity;
  uniform float uAlphaComp;
  uniform float uSizeComp;
  attribute float aSpawn;
  attribute float aLife;
  attribute vec3 aOrigin;
  attribute vec3 aVelocity;
  attribute vec2 aSize;
  attribute vec2 aLook;
  attribute vec3 aPhase;
  attribute float aEnv;
  attribute vec3 aFramePos;
  attribute vec4 aFrameQuat;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vViewZ;

  vec3 wispRotate(vec4 q, vec3 v) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
  }
  float wispRise(float a) {
    return -uGravity * a * (0.5 * a + 0.4);
  }
  vec2 wispCurl(float h, float t) {
    float hn = max(h, 0.0) / ${f(CURL_HEIGHT)};
    float amp = uTurbulence * pow(hn, 1.25);
    float w = 6.283185307 * uTurbulenceFreq;
    return amp * vec2(
      sin(uCurl.x * h - w * t + uCurl.z) + 0.35 * sin(uCurl.y * h - 1.7 * w * t + uCurl.w),
      cos(0.83 * uCurl.x * h - 0.9 * w * t + uCurl.w) + 0.35 * sin(1.1 * uCurl.y * h - 1.3 * w * t + uCurl.z));
  }

  void main() {
    vec2 corner = position.xy;
    float a = uTime - aSpawn;
    float vis = clamp((uDensity * (1.0 + ${f(RANK_SOFT)}) - aLook.y) / ${f(RANK_SOFT)}, 0.0, 1.0);
    if (a < 0.0 || a >= aLife || vis <= 0.0 || aEnv <= 0.001) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }
    float u = a / aLife;
    float travel = uDrag > 1e-4 ? (1.0 - exp(-uDrag * a)) / uDrag : a;
    vec3 local = aOrigin + aVelocity * travel;
    float h = wispRise(a);
    vec2 c = wispCurl(h, uTime);
    float width = (0.003 + 0.012 * max(h, 0.0) / ${f(CURL_HEIGHT)}) * aPhase.y;
    vec3 p = aFramePos + wispRotate(aFrameQuat, local) + vec3(c.x + cos(aPhase.x) * width, h, c.y + sin(aPhase.x) * width);
    // The strand lies along the column (same time, a little higher), so neighbours read as one thread.
    float dh = 0.02;
    vec2 c2 = wispCurl(h + dh, uTime);
    vec2 axis = (viewMatrix * vec4(c2.x - c.x, dh, c2.y - c.y, 0.0)).xy;
    float al = length(axis);
    axis = al > 1e-6 ? axis / al : vec2(0.0, 1.0);
    vec2 perp = vec2(-axis.y, axis.x);
    float x = clamp(u, 0.0, 1.0);
    float size = (aSize.x + (aSize.y - aSize.x) * (1.0 - (1.0 - x) * (1.0 - x))) * uSizeComp * (0.7 + 0.3 * aEnv);
    vec4 mv = viewMatrix * vec4(p, 1.0);
    mv.xy += (perp * corner.x + axis * corner.y * ${f(WISP_ELONGATION)}) * size * 0.5;
    vViewZ = mv.z;
    gl_Position = projectionMatrix * mv;
    vUv = corner * 0.5 + 0.5;
    vColor = ssPalette(aLook.x, 0.35 + 0.65 * u);
    vAlpha = ssOpacity(u) * aEnv * vis * uAlphaComp;
  }
`;

export const WISP_FRAGMENT = /* glsl */ `
  ${PARTICLE_SOFT_GLSL}
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vViewZ;
  void main() {
    float a = texture2D(uAtlas, vUv).a;
    float fade = vAlpha * ssSoftFade(vViewZ);
    // Follow-up #42: self-lit (no key-light shading); #43: drawn in a style with drawn effects.
    vec4 c = uDrawn > 0.5 ? ssDrawn(vColor * uTint, a, fade) : vec4(vColor * uTint, a * fade);
    if (c.a < 0.002) discard;
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

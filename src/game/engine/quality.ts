// Quality tiers of the lean runtime (docs/EFFICIENCY_PLAN.md §4.5), picked on the first start from a short GPU test
// (a fill-rate shader at the window's size, timed with gl.finish) and kept in localStorage; Settings can change it
// (Low / Medium / High), and `?tier=` overrides it (the perf gate measures Medium). Pure data plus the test.
import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, type WebGLRenderer } from 'three';

export type QualityTier = 'low' | 'medium' | 'high';

export interface TierSpec {
  renderScale: number;
  maxHeight: number;
  maxDpr: number;
  fxaa: boolean;
  fps: number;
}

export const TIERS: Readonly<Record<QualityTier, TierSpec>> = {
  low: { renderScale: 0.67, maxHeight: 1080, maxDpr: 1, fxaa: false, fps: 30 },
  medium: { renderScale: 1, maxHeight: 1080, maxDpr: 1, fxaa: true, fps: 60 },
  high: { renderScale: 1, maxHeight: 1440, maxDpr: 1.5, fxaa: true, fps: 120 },
};

const KEY = 'pass-out.lean-tier.1';

/** The tier from the URL, the saved choice, or null (run the GPU test). */
export function savedTier(): QualityTier | null {
  const url = new URLSearchParams(window.location.search).get('tier');
  if (url === 'low' || url === 'medium' || url === 'high') return url;
  const s = window.localStorage.getItem(KEY);
  return s === 'low' || s === 'medium' || s === 'high' ? s : null;
}

export function saveTier(tier: QualityTier): void {
  window.localStorage.setItem(KEY, tier);
}

/** Milliseconds a fill-rate test frame takes at the drawing buffer's size → the tier (about 2 s at most). */
export function gpuTest(gl: WebGLRenderer): QualityTier {
  const material = new ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: `varying vec2 vUv; uniform float t;
void main() { vec3 c = vec3( 0.0 ); for ( int i = 0; i < 24; i++ ) { float f = float( i ); c += sin( vec3( vUv * ( 3.0 + f ), t + f ) ) * 0.04; } gl_FragColor = vec4( c, 1.0 ); }`,
    uniforms: { t: { value: 0 } },
  });
  const scene = new Scene();
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const ctx = gl.getContext();
  gl.render(scene, camera);
  ctx.finish();
  const times: number[] = [];
  const until = performance.now() + 1500;
  while (performance.now() < until && times.length < 40) {
    const t0 = performance.now();
    for (let k = 0; k < 4; k++) {
      material.uniforms.t!.value = times.length + k;
      gl.render(scene, camera);
    }
    ctx.finish();
    times.push((performance.now() - t0) / 4);
  }
  material.dispose();
  quad.geometry.dispose();
  times.sort((a, b) => a - b);
  const ms = times[Math.floor(times.length / 2)] ?? 10;
  // The test frame is a heavy full-screen shader: under 3 ms a dedicated GPU, under 14 ms built-in graphics.
  return ms < 3 ? 'high' : ms < 14 ? 'medium' : 'low';
}

// Where the GPU timer's segments come from (PERF1, SPEC §45.1): wrappers around the renderer's shadow pass (one
// segment per light, named by the light; a shadow-render counter where a point lamp's cube counts 6 faces), around
// whole scene renders that no pass owns (Solid mode, extra scene renders) and around every composer pass (the main
// render, SKIN1 blur, N8AO, the merged effect passes, SMAA). The composer rebuilds passes when effects mount or the
// mode changes, so new passes are wrapped as they appear. Counters work whenever the perf probe runs; segments only
// while the timer times a frame. PERF4: triangles of the main pass (the largest main-scene render without its shadow
// maps) and of the shadow maps. React-free.
import type { Camera, Light, Object3D, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { EffectComposer, Pass } from 'postprocessing';
import { gpuTimer } from './gpuTimer.ts';


/** Per-frame render counters (reset by the probe each frame). */
export const renderCounters = {
  /** Shadow map renders (a point light's cube counts 6). */
  shadowRenders: 0,
  /** Renders of the main scene (main pass, transmission-aware AO, particle depth, crossfade, thumbnails). */
  sceneRenders: 0,
  /** PERF4: triangles of the largest main-scene render without its shadow maps (the main pass). */
  mainTriangles: 0,
  /** PERF4: triangles drawn into shadow maps. */
  shadowTriangles: 0,
  reset(): void {
    renderCounters.shadowRenders = 0;
    renderCounters.sceneRenders = 0;
    renderCounters.mainTriangles = 0;
    renderCounters.shadowTriangles = 0;
  },
};

/** Triangles drawn since `before` (the probe turns autoReset off; a reset in between counts from 0). */
const trianglesSince = (renderer: WebGLRenderer, before: number): number => {
  const now = renderer.info.render.triangles;
  return now >= before ? now - before : now;
};

const wrappedRenderers = new WeakSet<WebGLRenderer>();
/** True while a wrapped composer pass renders (its scene render belongs to the pass). */
let inPass = false;
const wrappedPasses = new WeakSet<Pass>();

type ShadowRender = WebGLRenderer['shadowMap']['render'];
type SetTarget = WebGLRenderer['setRenderTarget'];

/** Wraps the renderer once: shadow maps and scene renders. `mainScene` tells the editor's scene from fullscreen quads. */
export function instrumentRenderer(renderer: WebGLRenderer, mainScene: () => Scene): void {
  if (wrappedRenderers.has(renderer)) return;
  wrappedRenderers.add(renderer);

  const shadowRender: ShadowRender = renderer.shadowMap.render.bind(renderer.shadowMap);
  renderer.shadowMap.render = ((lights: Light[], scene: Object3D, camera: Camera) => {
    const before = renderer.getRenderTarget();
    const lightOf = new Map<WebGLRenderTarget, Light>();
    for (const light of lights) {
      const map = (light as Light & { shadow?: { map: WebGLRenderTarget | null } }).shadow?.map;
      if (map) lightOf.set(map, light);
    }
    const setTarget: SetTarget = renderer.setRenderTarget;
    renderer.setRenderTarget = ((target: WebGLRenderTarget | null, face?: number, mip?: number) => {
      if (target && target !== before) {
        renderCounters.shadowRenders++;
        const light = lightOf.get(target);
        gpuTimer.relabel(`shadow ${light ? light.name || light.type : 'map'}`);
      }
      return setTarget.call(renderer, target, face, mip);
    }) as SetTarget;
    gpuTimer.push('shadow');
    const triangles = renderer.info.render.triangles;
    try {
      shadowRender(lights, scene as Scene, camera);
    } finally {
      gpuTimer.pop();
      renderer.setRenderTarget = setTarget;
      renderCounters.shadowTriangles += trianglesSince(renderer, triangles);
    }
  }) as ShadowRender;

  const render = renderer.render.bind(renderer);
  renderer.render = ((scene: Object3D, camera: Camera) => {
    const main = scene === mainScene();
    if (main) renderCounters.sceneRenders++;
    // Solid mode (no composer) renders the frame itself: time it as the main pass.
    const own = main && !inPass && gpuTimer.depth === 0;
    if (own) gpuTimer.push('main');
    const triangles = renderer.info.render.triangles;
    const shadows = renderCounters.shadowTriangles;
    try {
      render(scene, camera);
    } finally {
      if (own) gpuTimer.pop();
      if (main) {
        const drawn = trianglesSince(renderer, triangles) - (renderCounters.shadowTriangles - shadows);
        renderCounters.mainTriangles = Math.max(renderCounters.mainTriangles, drawn);
      }
    }
  }) as WebGLRenderer['render'];
}

/** The segment name of a composer pass (class names are minified in builds; postprocessing names its passes). */
export function passLabel(pass: Pass): string {
  const named = pass as Pass & { configuration?: { aoRadius?: unknown }; effects?: Array<{ name: string }> };
  if (named.configuration && 'aoRadius' in named.configuration) return 'N8AO';
  if (pass.name === 'RenderPass') return 'main';
  if (pass.name === 'SubsurfacePass') return 'SKIN1 blur';
  if (named.effects && named.effects.length > 0) return named.effects.map((e) => e.name.replace(/Effect$/, '')).join('+');
  return pass.name || 'pass';
}

/** Wraps every composer pass not wrapped yet (cheap: call it every frame). */
export function instrumentComposer(composer: EffectComposer | null): void {
  if (!composer) return;
  for (const pass of composer.passes) {
    if (wrappedPasses.has(pass)) continue;
    wrappedPasses.add(pass);
    const render = pass.render.bind(pass);
    pass.render = ((...args: Parameters<Pass['render']>) => {
      const label = passLabel(pass);
      const outer = inPass;
      inPass = true;
      gpuTimer.push(label);
      try {
        render(...args);
      } finally {
        gpuTimer.pop();
        inPass = outer;
      }
    }) as Pass['render'];
  }
}

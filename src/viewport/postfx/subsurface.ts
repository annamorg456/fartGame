// Screen-space skin subsurface scattering (SPEC §39.1, SKIN1; §39.3: a blur, not real SSS). A separable, depth-aware
// blur over the skin mask, right after the scene render (before AO), at half resolution in Preview and full in Final:
// 1. the skin materials write their Softness into the frame's alpha (character/materials/skin.ts) while
//    SKIN_MASK_OUT is on, which this pass switches on around the composer's own scene render only;
// 2. horizontal then vertical blur with a per-channel skin profile (red scatters widest), the kernel width in metres
//    projected at each pixel's depth, samples off the skin or across a depth step falling back to the center;
// 3. composite: blurred skin over the frame (half resolution restores the full-resolution detail with the center
//    weight, so pores and highlights stay sharp), alpha back to 1 for the rest of the stack.
// No noise and no temporal accumulation (SPEC §34.7): the same frame always blurs the same way.
import { Pass } from 'postprocessing';
import {
  BasicDepthPacking, type Camera, HalfFloatType, LinearFilter, NoBlending, type Object3D, type OrthographicCamera, type PerspectiveCamera,
  RGBAFormat, type Scene, ShaderMaterial, type Texture, Uniform, Vector2, Vector3, Vector4, type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { SKIN_MASK_ALPHA, SKIN_MASK_OUT } from '../../character/materials/skin.ts';

/** Taps per direction (odd). */
export const SSS_TAPS = 13;
/** Kernel half-width (metres) at Softness 0.5; Softness scales it 0.35× … 1.6×. */
export const SSS_WIDTH_M = 0.008;
/**
 * Per-channel skin profile: a sharp core (the center tap) plus a share of a wide Gaussian tail (sigma in kernel
 * half-widths). Red scatters widest and most, blue least, after the measured skin profiles (d'Eon, Jimenez), so detail
 * stays sharp while light bleeds red under the surface.
 */
export const SKIN_PROFILE: ReadonlyArray<{ sigma: number; share: number }> = [
  { sigma: 0.45, share: 0.55 }, { sigma: 0.25, share: 0.15 }, { sigma: 0.18, share: 0.06 },
];

export interface SubsurfaceKernel {
  /** Per tap: rgb weights (each channel sums to 1) and the offset in kernel half-widths (−1 … 1). */
  taps: Array<[number, number, number, number]>;
  /** Per-channel weight of the center tap. */
  center: [number, number, number];
}

/**
 * The blur kernel (pure): offsets denser near the center; per channel (1 − share) on the center tap plus share × a
 * Gaussian (weights times the tap spacing, normalized).
 */
export function subsurfaceKernel(count: number = SSS_TAPS, profile: ReadonlyArray<{ sigma: number; share: number }> = SKIN_PROFILE): SubsurfaceKernel {
  const half = (count - 1) / 2;
  const offsets = Array.from({ length: count }, (_, i) => {
    const x = (i - half) / half;
    return Math.sign(x) * Math.abs(x) ** 1.5;
  });
  const spacing = offsets.map((o, i) => ((offsets[i + 1] ?? o) - (offsets[i - 1] ?? o)) / 2 || 1 / half);
  const channel = (c: number): number[] => {
    const { sigma, share } = profile[c]!;
    const g = offsets.map((o, i) => Math.exp(-(o * o) / (2 * sigma * sigma)) * spacing[i]!);
    const sum = g.reduce((a, b) => a + b, 0);
    return g.map((w, i) => share * (w / sum) + (i === half ? 1 - share : 0));
  };
  const [r, g, b] = [channel(0), channel(1), channel(2)];
  const taps = offsets.map((o, i): [number, number, number, number] => [r[i]!, g[i]!, b[i]!, o]);
  const mid = taps[half]!;
  return { taps, center: [mid[0], mid[1], mid[2]] };
}

const MASK_GLSL = /* glsl */ `
float ssIsSkin( float a ) { return step( ${(SKIN_MASK_ALPHA[0] - 0.04).toFixed(3)}, a ) * step( a, ${(SKIN_MASK_ALPHA[0] + SKIN_MASK_ALPHA[1] + 0.04).toFixed(3)} ); }
float ssSoftness( float a ) { return clamp( ( a - ${SKIN_MASK_ALPHA[0].toFixed(3)} ) / ${SKIN_MASK_ALPHA[1].toFixed(3)}, 0.0, 1.0 ); }
`;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4( position.xy, 1.0, 1.0 );
}
`;

const BLUR = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uDir;
uniform vec2 uProj;
uniform float uWidth;
uniform float cameraNear;
uniform float cameraFar;
uniform float uOrtho;
uniform vec4 uKernel[ ${SSS_TAPS} ];
varying vec2 vUv;
${MASK_GLSL}
float ssViewZ( vec2 uv ) {
  float d = texture2D( tDepth, uv ).x;
  return uOrtho > 0.5 ? - orthographicDepthToViewZ( d, cameraNear, cameraFar ) : - perspectiveDepthToViewZ( d, cameraNear, cameraFar );
}
void main() {
  vec4 c = texture2D( tColor, vUv );
  if ( ssIsSkin( c.a ) < 0.5 ) {
    gl_FragColor = c;
    return;
  }
  float width = uWidth * mix( 0.35, 1.6, ssSoftness( c.a ) );
  float z = max( ssViewZ( vUv ), 0.05 );
  vec2 span = uDir * min( uProj * width / ( uOrtho > 0.5 ? 1.0 : z ), vec2( 0.08 ) );
  vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < ${SSS_TAPS}; i ++ ) {
    vec4 k = uKernel[ i ];
    vec2 uv = vUv + span * k.a;
    vec4 s = texture2D( tColor, uv );
    float keep = ssIsSkin( s.a ) * ( 1.0 - clamp( abs( ssViewZ( uv ) - z ) / ( 2.0 * width ), 0.0, 1.0 ) );
    sum += mix( c.rgb, s.rgb, keep ) * k.rgb;
  }
  gl_FragColor = vec4( sum, c.a );
}
`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tBlur;
uniform vec3 uCenter;
uniform float uHalf;
uniform vec2 uTexel;
varying vec2 vUv;
${MASK_GLSL}
void main() {
  vec4 c = texture2D( tColor, vUv );
  vec3 color = c.rgb;
  if ( ssIsSkin( c.a ) > 0.5 ) {
    vec4 b = texture2D( tBlur, vUv );
    if ( ssIsSkin( b.a ) > 0.5 ) {
      vec3 low = texture2D( tColor, vUv + uTexel * 0.5 ).rgb;
      color = max( b.rgb + ( uHalf > 0.5 ? ( c.rgb - low ) * uCenter : vec3( 0.0 ) ), vec3( 0.0 ) );
    }
  }
  gl_FragColor = vec4( color, 1.0 );
}
`;

const target = (): WebGLRenderTarget => new WebGLRenderTarget(1, 1, {
  type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false,
});

type RenderHook = Object3D['onBeforeRender'];

export class SubsurfacePass extends Pass {
  private readonly a = target();
  private readonly b = target();
  private readonly blur: ShaderMaterial;
  private readonly composite: ShaderMaterial;
  private readonly kernel = subsurfaceKernel();
  private readonly frameTargets = new WeakSet<object>();
  private view: { scene: Scene; camera: Camera; before: RenderHook; after: RenderHook } | null = null;
  private width = 1;
  private height = 1;
  /** Resolution of the blur (0.5 in Preview, 1 in Final). */
  private scale = 0.5;

  constructor() {
    super('SubsurfacePass');
    this.needsSwap = true;
    this.needsDepthTexture = true;
    this.blur = new ShaderMaterial({
      name: 'SubsurfaceBlur', vertexShader: VERTEX, fragmentShader: BLUR, blending: NoBlending, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: new Uniform(null), tDepth: new Uniform(null), uDir: new Uniform(new Vector2(1, 0)), uProj: new Uniform(new Vector2(1, 1)),
        uWidth: new Uniform(SSS_WIDTH_M), cameraNear: new Uniform(0.1), cameraFar: new Uniform(100), uOrtho: new Uniform(0),
        uKernel: new Uniform(this.kernel.taps.map((t) => new Vector4(...t))),
      },
    });
    this.composite = new ShaderMaterial({
      name: 'SubsurfaceComposite', vertexShader: VERTEX, fragmentShader: COMPOSITE, blending: NoBlending, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: new Uniform(null), tBlur: new Uniform(null), uHalf: new Uniform(1), uTexel: new Uniform(new Vector2()),
        uCenter: new Uniform(new Vector3(...this.kernel.center.map((w) => w * w))),
      },
    });
    this.fullscreenMaterial = this.blur;
  }

  /** The scene and camera the composer renders: the skin mask is switched on around that render only. */
  setView(scene: Scene, camera: Camera): void {
    if (this.view?.scene !== scene) {
      this.releaseView();
      const before = scene.onBeforeRender;
      const after = scene.onAfterRender;
      scene.onBeforeRender = (renderer, s, cam, geometry, material, group) => {
        SKIN_MASK_OUT.value = this.enabled && renderer.getRenderTarget() !== null && this.frameTargets.has(renderer.getRenderTarget()!) ? 1 : 0;
        before.call(scene, renderer, s, cam, geometry, material, group);
      };
      scene.onAfterRender = (renderer, s, cam, geometry, material, group) => {
        SKIN_MASK_OUT.value = 0;
        after.call(scene, renderer, s, cam, geometry, material, group);
      };
      this.view = { scene, camera, before, after };
    }
    this.view.camera = camera;
  }

  setScale(scale: number): void {
    if (scale === this.scale) return;
    this.scale = scale;
    this.setSize(this.width, this.height);
  }

  override setDepthTexture(depthTexture: Texture, depthPacking = BasicDepthPacking): void {
    void depthPacking;
    this.blur.uniforms.tDepth!.value = depthTexture;
  }

  override setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const w = Math.max(1, Math.round(width * this.scale));
    const h = Math.max(1, Math.round(height * this.scale));
    this.a.setSize(w, h);
    this.b.setSize(w, h);
    (this.composite.uniforms.uTexel!.value as Vector2).set(1 / Math.max(1, width), 1 / Math.max(1, height));
    this.composite.uniforms.uHalf!.value = this.scale < 0.99 ? 1 : 0;
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget, outputBuffer: WebGLRenderTarget | null): void {
    // The composer renders the scene into its input buffer: from the next frame on, the skin writes its mask there.
    this.frameTargets.add(inputBuffer);
    const camera = this.view?.camera as (PerspectiveCamera & OrthographicCamera) | undefined;
    const u = this.blur.uniforms;
    if (camera) {
      const e = camera.projectionMatrix.elements;
      (u.uProj!.value as Vector2).set(0.5 * (e[0] ?? 1), 0.5 * (e[5] ?? 1));
      u.cameraNear!.value = camera.near;
      u.cameraFar!.value = camera.far;
      u.uOrtho!.value = camera.isOrthographicCamera ? 1 : 0;
    }
    this.fullscreenMaterial = this.blur;
    u.tColor!.value = inputBuffer.texture;
    (u.uDir!.value as Vector2).set(1, 0);
    renderer.setRenderTarget(this.a);
    renderer.render(this.scene, this.camera);
    u.tColor!.value = this.a.texture;
    (u.uDir!.value as Vector2).set(0, 1);
    renderer.setRenderTarget(this.b);
    renderer.render(this.scene, this.camera);
    this.fullscreenMaterial = this.composite;
    this.composite.uniforms.tColor!.value = inputBuffer.texture;
    this.composite.uniforms.tBlur!.value = this.b.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }

  override dispose(): void {
    this.releaseView();
    this.a.dispose();
    this.b.dispose();
    this.blur.dispose();
    this.composite.dispose();
    super.dispose();
  }

  private releaseView(): void {
    if (!this.view) return;
    this.view.scene.onBeforeRender = this.view.before;
    this.view.scene.onAfterRender = this.view.after;
    this.view = null;
    SKIN_MASK_OUT.value = 0;
  }
}

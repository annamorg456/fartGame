// The lean runtime's renderer (docs/EFFICIENCY_PLAN.md §4.2, §4.5): one WebGL2 canvas drawn by plain three.js, AgX
// tone mapping like the films, the quality tier's render scale, an FXAA pass (Medium and High) that also lays the
// clouds over the frame (drawn at half size in their own pass, against the scene's depth: clouds.ts), a frame cap, the
// adaptive step-down below 45 fps (render scale first), and the counters the perf gate reads. No React.
import {
  AgXToneMapping, HalfFloatType, Mesh, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, SkinnedMesh, SRGBColorSpace,
  Color, DepthTexture, Vector2, WebGLRenderer, WebGLRenderTarget, type Material, type Object3D, type Texture,
} from 'three';
import { CLOUD_FRAME } from './clouds.ts';
import { type QualityTier, TIERS } from './quality.ts';

const FXAA_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
/** The clouds: their light with their cover in alpha (premultiplied). */
uniform sampler2D tClouds;
uniform vec2 resolution;
varying vec2 vUv;
// FXAA 3.11 (console variant, after Timothy Lottes) on the linear frame: edges from a compressed luma, the blend in
// linear light, then the tone mapping and the output colour space once (three applies them only on the screen pass).
float luma( vec3 c ) { return dot( c / ( 1.0 + c ), vec3( 0.299, 0.587, 0.114 ) ); }
void main() {
	vec2 px = 1.0 / resolution;
	vec3 rgbM = texture2D( tDiffuse, vUv ).rgb;
	vec3 rgbNW = texture2D( tDiffuse, vUv + vec2( -1.0, -1.0 ) * px ).rgb;
	vec3 rgbNE = texture2D( tDiffuse, vUv + vec2( 1.0, -1.0 ) * px ).rgb;
	vec3 rgbSW = texture2D( tDiffuse, vUv + vec2( -1.0, 1.0 ) * px ).rgb;
	vec3 rgbSE = texture2D( tDiffuse, vUv + vec2( 1.0, 1.0 ) * px ).rgb;
	float lM = luma( rgbM ), lNW = luma( rgbNW ), lNE = luma( rgbNE ), lSW = luma( rgbSW ), lSE = luma( rgbSE );
	float lMin = min( lM, min( min( lNW, lNE ), min( lSW, lSE ) ) );
	float lMax = max( lM, max( max( lNW, lNE ), max( lSW, lSE ) ) );
	vec2 dir = vec2( -( ( lNW + lNE ) - ( lSW + lSE ) ), ( ( lNW + lSW ) - ( lNE + lSE ) ) );
	float reduce = max( ( lNW + lNE + lSW + lSE ) * 0.03125, 1.0 / 128.0 );
	float rcp = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + reduce );
	dir = clamp( dir * rcp, vec2( -8.0 ), vec2( 8.0 ) ) * px;
	vec3 a = 0.5 * ( texture2D( tDiffuse, vUv + dir * ( 1.0 / 3.0 - 0.5 ) ).rgb + texture2D( tDiffuse, vUv + dir * ( 2.0 / 3.0 - 0.5 ) ).rgb );
	vec3 b = a * 0.5 + 0.25 * ( texture2D( tDiffuse, vUv + dir * -0.5 ).rgb + texture2D( tDiffuse, vUv + dir * 0.5 ).rgb );
	float lB = luma( b );
	vec4 smoke = texture2D( tClouds, vUv );
	gl_FragColor = vec4( ( ( lB < lMin || lB > lMax ) ? a : b ) * ( 1.0 - smoke.a ) + smoke.rgb, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

const FXAA_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

export interface FrameStats {
  calls: number;
  triangles: number;
  programs: number;
  textureBytes: number;
  geometryBytes: number;
  frameMs: number;
}

export class Renderer {
  readonly gl: WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  camera = new PerspectiveCamera(55, 16 / 9, 0.05, 120);
  private target: WebGLRenderTarget | null = null;
  /** The clouds at half size (Medium, High). */
  private clouds: WebGLRenderTarget | null = null;
  private readonly cleared = new Color();
  private readonly post: { scene: Mesh; camera: OrthographicCamera; material: ShaderMaterial };
  private tier: QualityTier = 'medium';
  /** The adaptive step: render scale multiplier (1 = the tier's own). */
  private adapt = 1;
  private slowFrames = 0;
  private fastFrames = 0;
  private last = 0;
  private lastDrawn = 0;
  readonly stats: FrameStats = { calls: 0, triangles: 0, programs: 0, textureBytes: 0, geometryBytes: 0, frameMs: 0 };
  /** `?benchSync` (the perf gate): wait for the GPU after every frame, so headless frame times are CPU + GPU (no run-ahead). */
  private readonly sync = new URLSearchParams(window.location.search).has('benchSync');

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lean-canvas';
    parent.appendChild(this.canvas);
    this.gl = new WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.gl.toneMapping = AgXToneMapping;
    this.gl.toneMappingExposure = 1;
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.info.autoReset = false;
    // Programs compile in parallel off the main thread where the driver allows it (compileAsync polls this).
    this.gl.getContext().getExtension('KHR_parallel_shader_compile');
    const material = new ShaderMaterial({ name: 'fxaa', uniforms: { tDiffuse: { value: null }, tClouds: { value: null }, resolution: { value: new Vector2(1, 1) } }, vertexShader: FXAA_VERTEX, fragmentShader: FXAA_FRAGMENT, depthTest: false, depthWrite: false });
    const quad = new Mesh(new PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    this.post = { scene: quad, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  get quality(): QualityTier {
    return this.tier;
  }

  setTier(tier: QualityTier): void {
    this.tier = tier;
    this.adapt = 1;
    this.resize();
  }

  /** The drawing buffer at the tier's scale (Medium: native up to 1080p tall). */
  resize(): void {
    const w = Math.max(1, this.canvas.parentElement?.clientWidth ?? window.innerWidth);
    const h = Math.max(1, this.canvas.parentElement?.clientHeight ?? window.innerHeight);
    const t = TIERS[this.tier];
    const dpr = Math.min(window.devicePixelRatio || 1, t.maxDpr);
    const cap = Math.min(1, t.maxHeight / (h * dpr));
    const scale = t.renderScale * this.adapt * cap * dpr;
    this.gl.setPixelRatio(scale);
    this.gl.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const size = this.gl.getDrawingBufferSize(new Vector2());
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.clouds?.dispose();
    if (t.fxaa) {
      this.target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, depthBuffer: true, depthTexture: new DepthTexture(size.x, size.y) });
      this.clouds = new WebGLRenderTarget(Math.max(1, Math.ceil(size.x / 2)), Math.max(1, Math.ceil(size.y / 2)), { type: HalfFloatType, depthBuffer: false });
      this.post.material.uniforms.resolution!.value.set(size.x, size.y);
    } else {
      this.target = null;
      this.clouds = null;
    }
  }

  /** True when a frame should be drawn now (the tier's frame cap). */
  due(now: number): boolean {
    const cap = TIERS[this.tier].fps;
    return now - this.lastDrawn >= 1000 / cap - 2;
  }

  /** Draws the scene, the clouds over it (and the FXAA pass); counts the frame. */
  render(scene: Scene, now: number, smoke?: Scene): void {
    const info = this.gl.info;
    info.reset();
    CLOUD_FRAME.camera.value.set(this.camera.near, this.camera.far);
    if (this.target && this.clouds) {
      // The scene pass writes linear light (three tone-maps only on the screen); the FXAA pass tone-maps once.
      this.gl.setRenderTarget(this.target);
      this.gl.render(scene, this.camera);
      // The clouds, against the scene's depth: no hard edge where a flat sprite meets a body.
      CLOUD_FRAME.tDepth.value = this.target.depthTexture;
      CLOUD_FRAME.soft.value = 1;
      CLOUD_FRAME.res.value.set(this.clouds.width, this.clouds.height);
      this.gl.getClearColor(this.cleared);
      const alpha = this.gl.getClearAlpha();
      this.gl.setClearColor(0x000000, 0);
      this.gl.setRenderTarget(this.clouds);
      this.gl.clear();
      if (smoke) this.gl.render(smoke, this.camera);
      this.gl.setClearColor(this.cleared, alpha);
      this.gl.setRenderTarget(null);
      this.post.material.uniforms.tDiffuse!.value = this.target.texture;
      this.post.material.uniforms.tClouds!.value = this.clouds.texture;
      this.gl.render(this.post.scene, this.post.camera);
    } else {
      CLOUD_FRAME.soft.value = 0;
      this.gl.render(scene, this.camera);
      if (smoke) {
        this.gl.autoClear = false;
        this.gl.render(smoke, this.camera);
        this.gl.autoClear = true;
      }
    }
    if (this.sync) this.gl.getContext().finish();
    this.stats.calls = info.render.calls;
    this.stats.triangles = info.render.triangles;
    this.stats.programs = info.programs?.length ?? 0;
    const dt = this.last ? now - this.last : 16;
    this.last = now;
    this.lastDrawn = now;
    this.stats.frameMs = dt;
    this.adaptive(dt);
  }

  /** Below 45 fps for a while: lower the render scale (never under half); back up when there is room. */
  private adaptive(dt: number): void {
    const cap = TIERS[this.tier].fps;
    if (dt > 1000 / 45 && cap >= 60) {
      this.slowFrames++;
      this.fastFrames = 0;
    } else if (dt < 1000 / 58) {
      this.fastFrames++;
      this.slowFrames = 0;
    }
    if (this.slowFrames > 90 && this.adapt > 0.55) {
      this.adapt = Math.max(0.5, this.adapt - 0.15);
      this.slowFrames = 0;
      this.resize();
    } else if (this.fastFrames > 600 && this.adapt < 1) {
      this.adapt = Math.min(1, this.adapt + 0.15);
      this.fastFrames = 0;
      this.resize();
    }
  }

  /** Compiles every program the scene needs, off the main thread where possible (the loading screen's warm-up). */
  async warm(scene: Scene, extra: Object3D[] = [], smoke?: Scene): Promise<void> {
    for (const o of extra) scene.add(o);
    // Compiled for where frames are drawn (the FXAA target: linear output), else the program would compile twice.
    this.gl.setRenderTarget(this.target);
    await this.gl.compileAsync(scene, this.camera);
    if (smoke) await this.gl.compileAsync(smoke, this.camera);
    this.gl.setRenderTarget(null);
    await this.gl.compileAsync(this.post.scene, this.post.camera);
    // A frame behind the screen uploads the textures and geometry.
    this.render(scene, performance.now(), smoke);
    for (const o of extra) scene.remove(o);
  }

  /**
   * Puts skinned meshes' geometry (with their morph textures) on the GPU ahead of time, one a frame, while they are hidden
   * (E3C: a friend coming in was one 83 ms frame when her four parts were first drawn): each is drawn alone into a 1x1
   * target of the frame's own kind, so with the same program (with no FXAA, into one pixel of the canvas).
   */
  async upload(meshes: readonly SkinnedMesh[]): Promise<void> {
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true });
    for (const mesh of meshes) {
      await new Promise((r) => requestAnimationFrame(r));
      const alone = new Scene();
      const copy = new SkinnedMesh(mesh.geometry, mesh.material);
      copy.frustumCulled = false;
      copy.morphTargetInfluences = mesh.morphTargetInfluences?.slice();
      copy.morphTargetDictionary = mesh.morphTargetDictionary;
      copy.bind(mesh.skeleton, mesh.bindMatrix);
      alone.add(copy);
      if (this.target) {
        this.gl.setRenderTarget(target);
        this.gl.render(alone, this.camera);
        this.gl.setRenderTarget(null);
      } else {
        this.gl.autoClear = false;
        this.gl.setScissor(0, 0, 1, 1);
        this.gl.setScissorTest(true);
        this.gl.render(alone, this.camera);
        this.gl.setScissorTest(false);
        this.gl.autoClear = true;
      }
      alone.remove(copy);
    }
    target.dispose();
  }

  /** Texture and geometry bytes in the scene (an estimate: the perf gate's texture memory). */
  memory(scene: Scene): { textureBytes: number; geometryBytes: number } {
    const textures = new Set<Texture>();
    const geometries = new Set<{ attributes: Record<string, { array: ArrayLike<number> & { byteLength: number } }> }>();
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      geometries.add(mesh.geometry as unknown as { attributes: Record<string, { array: ArrayLike<number> & { byteLength: number } }> });
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats as Array<Material & { uniforms?: Record<string, { value: unknown }> }>) {
        for (const u of Object.values(m.uniforms ?? {})) if ((u.value as Texture | null)?.isTexture) textures.add(u.value as Texture);
        for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) textures.add(v as Texture);
      }
    });
    let tb = 0;
    for (const t of textures) {
      const mips = (t as Texture & { mipmaps?: Array<{ data: ArrayLike<number> & { byteLength: number } }> }).mipmaps;
      if (mips?.length) for (const m of mips) tb += m.data.byteLength;
      else {
        const img = t.image as { width?: number; height?: number } | undefined;
        tb += (img?.width ?? 1) * (img?.height ?? 1) * 4 * 1.33;
      }
    }
    let gb = 0;
    for (const g of geometries) for (const a of Object.values(g.attributes)) gb += a.array.byteLength;
    this.stats.textureBytes = tb;
    this.stats.geometryBytes = gb;
    return { textureBytes: tb, geometryBytes: gb };
  }
}

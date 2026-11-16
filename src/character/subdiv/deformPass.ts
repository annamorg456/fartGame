// Subdivide after deforming (SMOOTH1, SPEC §5.9), per character mesh. Each frame the skinned, morphed cage is drawn
// as points into a float texture (one texel per input vertex: position and normal, MRT), then one point pass per
// level sums the baked stencils of the previous level's texture (level 1 from the cage, level 2 from level 1). The
// level being blended in mixes its stencil result with the linear interpolation of its parents (geomorphing), so a
// new level starts exactly on the coarser surface. The visible mesh reads the last texture (subdivMaterial.ts).
// Because subdivision runs on the deformed cage, bends, squashes and dents come out as smooth curves.
// FLESH1 (SPEC §39.2): the soft-tissue offsets and contact dents run right after skinning here (position and normal);
// the points object carries the source's world matrix, so the shader's modelMatrix maps the cage to world.
// FLESH2 (SPEC §39.4): the DQS blend, flex and breathing run here too (living.ts), so the smooth levels match level 0.
// PERF2 (SPEC §45.2): the level-0 texture also feeds a hidden cage caster (cageCaster.ts) the editor's shadow maps draw
// instead of the view.
// PERF3 (SPEC §45.3): the deform pass draws the cage's vertices without its index (one point per vertex instead of one
// per triangle corner: the heavy skinning and morph shader ran about 5.4 times per vertex). Every invocation of a
// vertex wrote the same texel, so the textures are the same.
// PERF4 (SPEC §45.4): with `skipUnchanged` (the editor) a mesh whose pass inputs match the last run's (passInputs.ts)
// keeps its textures and runs no pass; the shown view draws a compact index without the hidden triangles
// (compactView.ts). The shaders live in passShaders.ts.
import {
  type Camera, FloatType, GLSL3, InstancedMesh, type Material, NearestFilter, NoBlending, type Object3D, OrthographicCamera, Points,
  RawShaderMaterial, RGBAFormat, Scene, ShaderMaterial, type SkinnedMesh, type Texture, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { BodyMask } from '../outfit/maskMaterial.ts';
import { CageCaster } from './cageCaster.ts';
import { CompactLevel, compactCull, type CompactMode } from './compactView.ts';
import { PassInputs } from './passInputs.ts';
import { DEFORM_VERTEX, OUT_FRAGMENT, STENCIL_VERTEX } from './passShaders.ts';
import { cloneForSubdiv, isStyleVariant, patchSubdiv, setSubdivTextures, subdivShadowMaterials } from './subdivMaterial.ts';
import { type GpuLevel, rowsFor, SUBDIV_TEX_WIDTH, type SubdivSource } from './subdivMesh.ts';

const W = SUBDIV_TEX_WIDTH;
const NO_VALUES: readonly number[] = [];

/** PERF4: how the passes run (the quality profile's subdivSkipUnchanged and compactIndex). */
export interface SmoothPassOptions {
  skipUnchanged: boolean;
  compact: CompactMode;
}

/** The exact path: every pass every frame, only image-identical compaction. */
export const EXACT_PASSES: Readonly<SmoothPassOptions> = { skipUnchanged: false, compact: 'masked' };

/** PERF4: what the passes did since the last reset (perf HUD). */
export const smoothPassStats = {
  /** Meshes whose passes ran. */
  ran: 0,
  /** Meshes that kept last frame's textures. */
  skipped: 0,
  /** Meshes drawn with an editor-only compact index ('all' mode; the render probe expects 0). */
  compactAll: 0,
  reset(): void {
    smoothPassStats.ran = 0;
    smoothPassStats.skipped = 0;
    smoothPassStats.compactAll = 0;
  },
};

/** Source meshes of a subdivided level move to this layer: not drawn (camera and shadow cameras miss it), still picked. */
export const SUBDIV_SOURCE_LAYER = 30;

/** The cage drawn as points with the source mesh's skeleton, morph influences and bind matrices (three.js skins it). */
class DeformPoints extends Points {
  readonly isSkinnedMesh = true;
  constructor(private readonly mesh: SkinnedMesh, material: Material) {
    super(mesh.geometry, material);
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
    this.syncMorphs();
  }
  get skeleton(): SkinnedMesh['skeleton'] {
    return this.mesh.skeleton;
  }
  get bindMatrix(): SkinnedMesh['bindMatrix'] {
    return this.mesh.bindMatrix;
  }
  get bindMatrixInverse(): SkinnedMesh['bindMatrixInverse'] {
    return this.mesh.bindMatrixInverse;
  }
  /** Follows geometry swaps and shares the influence array (writes to the source show up here). */
  syncMorphs(): void {
    if (this.geometry !== this.mesh.geometry) this.geometry = this.mesh.geometry;
    if (this.mesh.morphTargetInfluences) this.morphTargetInfluences = this.mesh.morphTargetInfluences;
    if (this.mesh.morphTargetDictionary) this.morphTargetDictionary = this.mesh.morphTargetDictionary;
  }
}

let deformMaterial: ShaderMaterial | null = null;
const passScene = new Scene();
const passCamera: Camera = new OrthographicCamera();
passScene.matrixWorldAutoUpdate = false;

function getDeformMaterial(): ShaderMaterial {
  deformMaterial ??= new ShaderMaterial({
    name: 'SubdivDeform', glslVersion: GLSL3, vertexShader: DEFORM_VERTEX, fragmentShader: OUT_FRAGMENT,
    uniforms: { uRows: { value: 1 } }, blending: NoBlending, depthTest: false, depthWrite: false, toneMapped: false,
  });
  return deformMaterial;
}

function stencilMaterial(level: GpuLevel): RawShaderMaterial {
  return new RawShaderMaterial({
    name: 'SubdivStencil', glslVersion: GLSL3, vertexShader: STENCIL_VERTEX, fragmentShader: OUT_FRAGMENT,
    blending: NoBlending, depthTest: false, depthWrite: false,
    uniforms: {
      uPrevPos: { value: null }, uPrevNrm: { value: null }, uOffsets: { value: level.offsets }, uEntries: { value: level.entries },
      uParents: { value: level.parents }, uMorph: { value: 1 }, uRows: { value: level.rows },
    },
  });
}

function target(rows: number): WebGLRenderTarget {
  return new WebGLRenderTarget(W, rows, {
    count: 2, type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false,
    generateMipmaps: false,
  });
}

function draw(renderer: WebGLRenderer, object: Points, rt: WebGLRenderTarget): void {
  passScene.add(object);
  renderer.setRenderTarget(rt);
  renderer.render(passScene, passCamera);
  passScene.remove(object);
}

/**
 * PERF3: draws the cage points non-indexed (each vertex once). The geometry is the source mesh's (shared attributes and
 * morph texture), so its index and draw range are swapped out around the draw and restored.
 */
function drawVertices(renderer: WebGLRenderer, object: Points, rt: WebGLRenderTarget): void {
  const geometry = object.geometry;
  const index = geometry.index;
  const { start, count } = geometry.drawRange;
  geometry.index = null;
  geometry.drawRange.start = 0;
  geometry.drawRange.count = Infinity;
  try {
    draw(renderer, object, rt);
  } finally {
    geometry.index = index;
    geometry.drawRange.start = start;
    geometry.drawRange.count = count;
  }
}

export interface MeshSubdivOptions {
  /** The source material belongs to this character only (the skin): patch it in place instead of cloning. */
  ownMaterial: boolean;
  /** Body mask for the shadow materials (hidden skin casts no shadow). */
  mask: BodyMask | null;
}

const active = new Set<MeshSubdiv>();
const owners = new WeakMap<Object3D, MeshSubdiv>();

/** PERF2: every live subdivided mesh (the shadow pass swaps their casters). */
export const subdivMeshes = (): ReadonlySet<MeshSubdiv> => active;

/** LGT3: the subdivided mesh a smooth-level view (an `InstancedMesh` with `userData.subdivView`) belongs to. */
export const subdivOfView = (object: Object3D): MeshSubdiv | undefined => owners.get(object);

/**
 * Runs `fn` with the skinned cages drawn instead of the subdivided copies (passes with a scene override material, e.g.
 * the soft-particle depth prepass, cannot run the subdivision read).
 */
export function withCages<T>(fn: () => T): T {
  const shown = [...active].filter((m) => m.level > 0);
  for (const m of shown) m.showCage(true);
  try {
    return fn();
  } finally {
    for (const m of shown) m.showCage(false);
  }
}

/** One subdivided mesh of one character (body, underlayer piece or garment). */
export class MeshSubdiv {
  private deform: DeformPoints | null = null;
  private readonly rts: [WebGLRenderTarget | null, WebGLRenderTarget | null, WebGLRenderTarget | null] = [null, null, null];
  private readonly passes: [null, Points | null, Points | null] = [null, null, null];
  private readonly views: [null, InstancedMesh | null, InstancedMesh | null] = [null, null, null];
  private material: Material | null = null;
  private materialFrom: Material | null = null;
  /** The view material of the source's own (non-style) material and what it was made from. */
  private base: { from: Material; material: Material } | null = null;
  /**
   * ANIME2: view materials of style variants (the style swap assigns a variant to the source every styled frame and
   * restores it after: both view materials are kept instead of cloned again each time).
   */
  private readonly styled = new Map<Material, Material>();
  private readonly shadow: ReturnType<typeof subdivShadowMaterials>;
  private cage: CageCaster | null = null;
  private shown = 0;
  private morph = 1;
  private readonly compacts: [null, CompactLevel | null, CompactLevel | null] = [null, null, null];
  private readonly inputs = new PassInputs();
  private readonly meta = new Float64Array(5);

  constructor(readonly source: SkinnedMesh, readonly data: SubdivSource, private readonly options: MeshSubdivOptions) {
    this.shadow = subdivShadowMaterials(options.mask);
    if (options.ownMaterial) patchSubdiv(source.material as Material);
    active.add(this);
  }

  /** Temporarily draws the skinned cage instead of the subdivided view (see withCages). */
  showCage(on: boolean): void {
    const view = this.views[this.shown as 1 | 2];
    if (view) view.visible = !on;
    this.source.layers.set(on || this.shown === 0 ? 0 : SUBDIV_SOURCE_LAYER);
  }

  /** The level drawn now (0 = the skinned source mesh). */
  get level(): number {
    return this.shown;
  }

  /** Shows `level` (capped by the tables that have arrived), blending in from the coarser level by `morph` (0–1). */
  setLevel(level: number, morph: number): void {
    const target = Math.min(level, this.data.maxLevel) as 0 | 1 | 2;
    this.morph = target === level ? morph : 1;
    if (target === this.shown) return;
    this.shown = target;
    for (let l = 1; l <= 2; l++) {
      const view = this.views[l as 1 | 2];
      if (view) view.visible = l === target;
    }
    if (target === 1 || target === 2) this.ensureView(target);
    this.source.layers.set(target > 0 ? SUBDIV_SOURCE_LAYER : 0);
  }

  /**
   * Runs the deform pass and the stencil passes of the shown level (call once per frame, before rendering). PERF4:
   * with `passes.skipUnchanged` the passes are skipped when their inputs equal the last complete run's.
   */
  render(renderer: WebGLRenderer, passes: Readonly<SmoothPassOptions> = EXACT_PASSES): void {
    const level = this.shown;
    if (level === 0) return;
    const view = this.ensureView(level as 1 | 2);
    if (!view) return;
    this.syncMaterial(view);
    this.applyCompact(level as 1 | 2, view, passes.compact);
    const deform = (this.deform ??= new DeformPoints(this.source, getDeformMaterial()));
    deform.syncMorphs();
    deform.matrixWorld.copy(this.source.matrixWorld);
    const rt0 = (this.rts[0] ??= target(rowsFor(this.data.inputCount)));
    this.cage ??= new CageCaster(this.source, this.options.mask, this.material!);
    this.cage.update(rt0.textures[0] ?? null, rt0.textures[1] ?? null, this.material!);
    if (!passes.skipUnchanged) this.inputs.reset();
    else if (!this.inputsChanged(level)) {
      smoothPassStats.skipped++;
      const shown = this.rts[level as 1 | 2]!;
      setSubdivTextures([this.material!, this.shadow.depth, this.shadow.distance], shown.textures[0] ?? null, shown.textures[1] ?? null);
      return;
    }
    smoothPassStats.ran++;
    getDeformMaterial().uniforms.uRows!.value = rt0.height;
    drawVertices(renderer, deform, rt0);
    let prev = rt0;
    for (let l = 1; l <= level; l++) {
      const gpu = this.data.level(l as 1 | 2);
      if (!gpu) {
        this.inputs.reset(); // incomplete: run again next frame
        return;
      }
      const pass = (this.passes[l as 1 | 2] ??= new Points(gpu.points, stencilMaterial(gpu)));
      pass.frustumCulled = false;
      const u = (pass.material as RawShaderMaterial).uniforms;
      u.uPrevPos!.value = prev.textures[0];
      u.uPrevNrm!.value = prev.textures[1];
      u.uMorph!.value = l === level ? this.morph : 1;
      const rt = (this.rts[l] ??= target(gpu.rows));
      draw(renderer, pass, rt);
      prev = rt;
    }
    const pos: Texture | null = prev.textures[0] ?? null;
    const nrm: Texture | null = prev.textures[1] ?? null;
    setSubdivTextures([this.material!, this.shadow.depth, this.shadow.distance], pos, nrm);
  }

  /**
   * LGT3: the shown level's deformed positions and normals (mesh space, RGBA float texels indexed by the level
   * geometry's `ssRef`) as drawn by the last `render`, read back from the GPU. Null at level 0 or before a pass.
   */
  readback(renderer: WebGLRenderer): { positions: Float32Array; normals: Float32Array } | null {
    const rt = this.shown > 0 ? this.rts[this.shown as 1 | 2] : null;
    if (!rt) return null;
    const positions = new Float32Array(rt.width * rt.height * 4);
    const normals = new Float32Array(rt.width * rt.height * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, positions, undefined, 0);
    renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, normals, undefined, 1);
    return { positions, normals };
  }

  /**
   * PERF2, shadow pass only: the level-0 cage casts instead of the smooth view (on), or the view casts again (off).
   * False when this mesh has no cage to cast from (level 0 draws the skinned source itself).
   */
  castFromCage(on: boolean): boolean {
    const view = this.shown > 0 ? this.views[this.shown as 1 | 2] : null;
    if (!view || !this.cage) return false;
    const cast = this.cage.show(on);
    view.castShadow = cast ? false : this.source.castShadow;
    return cast;
  }

  /** Triangles drawn at the shown level (PERF4: without the ones its compact index leaves out). */
  get triangles(): number {
    return this.data.triangles(this.shown) - (this.shown > 0 ? (this.compacts[this.shown as 1 | 2]?.removed ?? 0) : 0);
  }

  /**
   * PERF11 (SPEC §45.11): the objects the shown level will draw with, created now so a staged swap can compile
   * them ahead (the instanced view is a child of the source; the deform and stencil passes are returned).
   */
  stageObjects(): Object3D[] {
    const level = this.shown;
    if (level === 0 || !this.ensureView(level as 1 | 2)) return [];
    this.currentMaterial();
    const out: Object3D[] = [(this.deform ??= new DeformPoints(this.source, getDeformMaterial()))];
    for (let l = 1; l <= level; l++) {
      const gpu = this.data.level(l as 1 | 2);
      if (!gpu) break;
      const pass = (this.passes[l as 1 | 2] ??= new Points(gpu.points, stencilMaterial(gpu)));
      pass.frustumCulled = false;
      out.push(pass);
    }
    return out;
  }

  dispose(): void {
    active.delete(this);
    this.source.layers.set(0);
    for (const view of this.views) view?.removeFromParent();
    for (const compact of this.compacts) compact?.dispose();
    for (const rt of this.rts) rt?.dispose();
    for (const pass of this.passes) (pass?.material as Material | undefined)?.dispose();
    this.disposeMaterials();
    this.shadow.depth.dispose();
    this.shadow.distance.dispose();
    this.cage?.dispose();
  }

  private ensureView(level: 1 | 2): InstancedMesh | null {
    const existing = this.views[level];
    if (existing) return existing;
    const gpu = this.data.level(level);
    if (!gpu) return null;
    const material = this.currentMaterial();
    const view = new InstancedMesh(gpu.geometry, material, 1);
    view.name = `${this.source.name}:smooth${level}`;
    view.frustumCulled = false;
    view.castShadow = this.source.castShadow;
    view.receiveShadow = this.source.receiveShadow;
    view.renderOrder = this.source.renderOrder;
    view.customDepthMaterial = this.shadow.depth;
    view.customDistanceMaterial = this.shadow.distance;
    view.userData = { ...this.source.userData, subdivView: true };
    view.raycast = () => undefined; // picking hits the skinned source (it stays on a raycast layer)
    view.onBeforeRender = (...args) => this.source.onBeforeRender(...args);
    view.visible = level === this.shown;
    this.source.add(view);
    view.updateWorldMatrix(false, false); // PERF4: culling bounds this frame are converted with it
    this.views[level] = view;
    owners.set(view, this);
    return view;
  }

  private currentMaterial(): Material {
    const from = this.source.material as Material;
    if (this.materialFrom !== from || !this.material) {
      this.material = isStyleVariant(from) ? this.styledMaterial(from) : this.baseMaterial(from);
      this.materialFrom = from;
    }
    return this.material;
  }

  private viewMaterialOf(from: Material): Material {
    return this.options.ownMaterial ? (patchSubdiv(from), from) : cloneForSubdiv(from);
  }

  /** The source's own material (a garment look swap replaces it: the old view materials go). */
  private baseMaterial(from: Material): Material {
    if (this.base?.from === from) return this.base.material;
    this.disposeMaterials();
    const material = this.viewMaterialOf(from);
    this.base = { from, material };
    return material;
  }

  private styledMaterial(from: Material): Material {
    let material = this.styled.get(from);
    if (!material) {
      material = this.viewMaterialOf(from);
      this.styled.set(from, material);
    }
    return material;
  }

  private disposeMaterials(): void {
    if (!this.options.ownMaterial) {
      this.base?.material.dispose();
      for (const material of this.styled.values()) material.dispose();
    }
    this.base = null;
    this.styled.clear();
  }

  /**
   * PERF4: true when this frame's pass inputs differ from the last run's (bone texture with the soft-tissue tail,
   * morph influences, world and bind matrices, level, blend and the cage geometry), or nothing complete was drawn yet.
   * Updates the skeleton's bone matrices first, as the deform pass itself would.
   */
  private inputsChanged(level: number): boolean {
    const source = this.source;
    if (!this.rts[level as 1 | 2]) {
      this.inputs.reset();
      return true;
    }
    source.skeleton.update();
    const geometry = source.geometry;
    const meta = this.meta;
    meta[0] = level;
    meta[1] = this.morph;
    meta[2] = geometry.id;
    const position = geometry.getAttribute('position');
    meta[3] = 'version' in position ? position.version : position.data.version;
    meta[4] = this.data.maxLevel;
    return this.inputs.changed([
      source.skeleton.boneMatrices ?? NO_VALUES, source.morphTargetInfluences ?? NO_VALUES, source.matrixWorld.elements,
      source.bindMatrix.elements, meta,
    ]);
  }

  /** PERF4: the shown view draws its compact index (the profile decides what may leave it). */
  private applyCompact(level: 1 | 2, view: InstancedMesh, mode: CompactMode): void {
    const gpu = this.data.level(level);
    if (!gpu) return;
    const compact = (this.compacts[level] ??= new CompactLevel(gpu.geometry));
    if (mode === 'all') smoothPassStats.compactAll++;
    const geometry = compact.geometry(compactCull(mode, this.material!, [this.shadow.depth, this.shadow.distance]));
    if (view.geometry !== geometry) view.geometry = geometry;
  }

  /** Garment looks swap the source's material: follow it. */
  private syncMaterial(view: InstancedMesh): void {
    const material = this.currentMaterial();
    for (const v of this.views) if (v && v.material !== material) v.material = material;
    if (view.castShadow !== this.source.castShadow) view.castShadow = this.source.castShadow;
    if (view.renderOrder !== this.source.renderOrder) view.renderOrder = this.source.renderOrder;
  }
}

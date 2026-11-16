// Inverted-hull outlines (ANIME4, SPEC §46.5): one hull per drawn outlined mesh, sharing its geometry (the SMOOTH1
// view's compact index included), skeleton, bind matrices, morph influences and instance matrices, drawn with an
// outline variant of its material (back faces, extruded in clip space, outlineShader.ts). Hulls exist only inside a
// styled frame: `applyHulls` adds them as children of their meshes after SubdivDriver (0.85: views and their
// materials are this frame's) and `restoreHulls` takes them out again after the composer, so picking, bounds, the
// character part lists, culling sets and caster tracking never see them (they also cast and receive no shadow and
// have no raycast). Culling follows the mesh: its frustum flag and its culling sphere. A hull is created on first use
// and disposed once its mesh has left the scene. In Standard nothing runs. Pure three.js, no React.
import {
  BackSide, BufferAttribute, type BufferGeometry, DynamicDrawUsage, InstancedMesh, type Material, Mesh, MeshBasicMaterial, type Object3D, type Scene,
  type SkinnedMesh, type Sphere,
} from 'three';
import { addShaderPatch, patchesOf, patchRoleOf, type ShaderPatch } from '../../character/materials/shaderPatch.ts';
import { subdivOfView, SUBDIV_SOURCE_LAYER } from '../../character/subdiv/deformPass.ts';
import { shareSubdivUniforms } from '../../character/subdiv/subdivMaterial.ts';
import type { Entity, Id } from '../../document/types.ts';
import type { AnimeSettings } from '../../style/anime/settings.ts';
import { type OutlineScope, resolveOutline } from '../../style/outline.ts';
import { UNSTYLED_ROLES } from '../../style/registry.ts';
import { computeOutlineNormals, OUTLINE_NORMAL_ATTRIBUTE } from '../../style/outlineNormals.ts';
import {
  createOutlineMaterialUniforms, OUTLINE_ATTRIBUTE_DEFINE, type OutlineMaterialUniforms, outlinePatchFor, setOutlineView,
} from './outlineShader.ts';
import { styleRoleOf } from './roles.ts';
import { setScopeStencil } from './scopeStencil.ts';
import { cloneBare, keepsPatch, toonCapable, variantSource, variantSignature } from './variants.ts';

/** userData flag of a hull (never styled, never outlined itself). */
export const HULL = 'ssHull';

/** A hull of a skinned mesh: drawn with the source's skeleton and bind matrices (three skins it like the source). */
class SkinnedHull extends Mesh {
  readonly isSkinnedMesh = true;
  declare boundingSphere: Sphere | undefined;
  constructor(private readonly source: SkinnedMesh) {
    super(source.geometry, NONE);
  }
  get skeleton(): SkinnedMesh['skeleton'] {
    return this.source.skeleton;
  }
  get bindMatrix(): SkinnedMesh['bindMatrix'] {
    return this.source.bindMatrix;
  }
  get bindMatrixInverse(): SkinnedMesh['bindMatrixInverse'] {
    return this.source.bindMatrixInverse;
  }
}

/** Stands in for array slots that cannot be outlined (and for a hull's material before its first sync). */
const NONE = new MeshBasicMaterial({ visible: false });

interface OutlineMaterial {
  material: Material;
  own: OutlineMaterialUniforms;
  signature: string;
  /** Frame it was last drawn in (unused ones are disposed by the sweep). */
  used: number;
}

interface HullEntry {
  hull: Mesh;
  /** Outline materials per patch source (the mesh's material, or the SMOOTH1 view's). */
  materials: Map<Material, OutlineMaterial>;
  seen: number;
}

const entries = new Map<Mesh, HullEntry>();
const attached: Mesh[] = [];
let frame = 0;

/** What the last styled frame drew (render probe, perf HUD): the scope applied (null = no hulls) and the hull count. */
export const hullState = { scope: null as OutlineScope | null, hulls: 0, built: 0 };

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true && (o as { isBatchedMesh?: boolean }).isBatchedMesh !== true;
const isSkinned = (o: Object3D): o is SkinnedMesh => (o as SkinnedMesh).isSkinnedMesh === true;
const isInstanced = (o: Object3D): o is InstancedMesh => (o as InstancedMesh).isInstancedMesh === true;

/** The document entity a scene object belongs to (its nearest `userData.entityId`). */
function entityIdOf(object: Object3D): Id | null {
  for (let o: Object3D | null = object; o; o = o.parent) {
    const id: unknown = o.userData.entityId;
    if (typeof id === 'string') return id;
  }
  return null;
}

const plainAttribute = (a: unknown, size: number): a is BufferAttribute =>
  (a as BufferAttribute | undefined)?.isBufferAttribute === true && (a as BufferAttribute).itemSize === size;

/** True when the geometry's outline normals can be precomputed (static positions; the blanket's move every frame). */
function staticPositions(geometry: BufferGeometry): boolean {
  const position: unknown = geometry.getAttribute('position');
  return plainAttribute(position, 3) && position.usage !== DynamicDrawUsage;
}

/**
 * Makes sure the geometry has its `ssOutlineNormal` (computed once and kept on the geometry). False for geometries
 * that use their own normals instead (dynamic positions such as the blanket's cloth).
 */
export function ensureOutlineNormals(geometry: BufferGeometry): boolean {
  if (geometry.getAttribute(OUTLINE_NORMAL_ATTRIBUTE)) return true;
  if (!staticPositions(geometry)) return false;
  const position = geometry.getAttribute('position') as BufferAttribute;
  const normal: unknown = geometry.getAttribute('normal');
  const normals = computeOutlineNormals(position.array, plainAttribute(normal, 3) ? normal.array : null, position.count,
    geometry.index ? geometry.index.array : null);
  geometry.setAttribute(OUTLINE_NORMAL_ATTRIBUTE, new BufferAttribute(normals, 3));
  return true;
}

/** Whether a mesh reads outline normals from an attribute (not the SMOOTH1 views: their stencil normals are smooth). */
const usesAttribute = (mesh: Mesh): boolean => subdivOfView(mesh) === undefined;

/**
 * Behind the loading screen (§20.2): the outline normals of every mesh the style may outline, time-sliced (a new
 * slice after ~8 ms) so the screen keeps drawing.
 */
export async function prepareOutlineNormals(scene: Scene): Promise<void> {
  const pending = new Set<BufferGeometry>();
  scene.traverse((o) => {
    if (!isMesh(o) || o.userData[HULL] || !usesAttribute(o)) return;
    const material = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!material || !toonCapable(material) || UNSTYLED_ROLES.has(styleRoleOf(o, material))) return;
    if (!o.geometry.getAttribute(OUTLINE_NORMAL_ATTRIBUTE) && staticPositions(o.geometry)) pending.add(o.geometry);
  });
  let start = performance.now();
  for (const geometry of pending) {
    ensureOutlineNormals(geometry);
    if (performance.now() - start > 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
  }
}

function createHull(mesh: Mesh): Mesh {
  let hull: Mesh;
  if (isSkinned(mesh)) hull = new SkinnedHull(mesh);
  else if (isInstanced(mesh)) {
    const instanced = new InstancedMesh(mesh.geometry, NONE, mesh.count);
    instanced.instanceMatrix = mesh.instanceMatrix;
    instanced.instanceColor = mesh.instanceColor;
    hull = instanced;
  } else hull = new Mesh(mesh.geometry, NONE);
  hull.name = `${mesh.name}:outline`;
  hull.userData = { [HULL]: true, noPick: true };
  hull.castShadow = false;
  hull.receiveShadow = false;
  hull.raycast = () => undefined;
  hull.matrixAutoUpdate = false;
  return hull;
}

/** The outline variant of `patchSource` for one hull: the vertex and cull patches, then `ss-outline`. */
function buildOutline(patchSource: Material, attribute: boolean, own: OutlineMaterialUniforms): Material {
  const variant = cloneBare(patchSource) as Material & Record<string, unknown>;
  variant.userData = { ssStyleVariant: true, [HULL]: true };
  variant.name = `${patchSource.name || patchSource.type}:outline`;
  const defines: Record<string, unknown> = {};
  for (const [key, value] of Object.entries((patchSource as { defines?: Record<string, unknown> }).defines ?? {})) {
    if (!key.startsWith('SS_TOON')) defines[key] = value;
  }
  if (attribute) defines[OUTLINE_ATTRIBUTE_DEFINE] = '';
  (variant as { defines?: Record<string, unknown> }).defines = defines;
  for (const [key, patch] of patchesOf(patchSource)) {
    if (keepsPatch('outline', patchRoleOf(key, patch), false)) addShaderPatch(variant, key, patch);
  }
  shareSubdivUniforms(variant, patchSource);
  for (const key of ['envMap', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'lightMap', 'emissiveMap', 'specularMap']) {
    if (key in variant) variant[key] = null;
  }
  for (const key of ['clearcoat', 'sheen', 'iridescence', 'anisotropy', 'transmission']) if (typeof variant[key] === 'number') variant[key] = 0;
  variant.side = BackSide;
  // ANIME5: a hull line is never room (the edge pass's room scope draws no second line beside it).
  setScopeStencil(variant, false);
  variant.polygonOffset = true;
  variant.polygonOffsetFactor = 1;
  variant.polygonOffsetUnits = 1;
  addShaderPatch(variant, 'ss-outline', outlinePatchFor(own), undefined, 'lighting');
  hullState.built++;
  return variant;
}

type Fields = Material & {
  color?: { copy(c: unknown): unknown }; map?: unknown; alphaMap?: unknown; vertexColors?: boolean;
};

/** The per-frame sync of what the line shows from the source (colour and maps for coloured lines, cutouts, alpha). */
function syncOutline(v: Fields, s: Fields): void {
  if (v.color && s.color) v.color.copy(s.color);
  for (const key of ['map', 'alphaMap'] as const) {
    if (!(key in s) || v[key] === s[key]) continue;
    if ((v[key] ?? null) === null || (s[key] ?? null) === null) v.needsUpdate = true;
    v[key] = s[key] ?? null;
  }
  if ((v.alphaTest > 0) !== (s.alphaTest > 0)) v.needsUpdate = true;
  v.alphaTest = s.alphaTest;
  if (v.alphaToCoverage !== s.alphaToCoverage) {
    v.alphaToCoverage = s.alphaToCoverage;
    v.needsUpdate = true;
  }
  if (v.vertexColors !== undefined && s.vertexColors !== undefined && v.vertexColors !== s.vertexColors) {
    v.vertexColors = s.vertexColors;
    v.needsUpdate = true;
  }
  v.visible = s.visible;
  v.transparent = s.transparent;
  v.opacity = s.opacity;
  v.depthWrite = s.depthWrite;
  v.depthTest = s.depthTest;
  v.colorWrite = s.colorWrite;
}

function outlineMaterial(entry: HullEntry, patchSource: Material, fieldSource: Material, attribute: boolean,
  thicknessPx: number, color: string | null): Material {
  if (!toonCapable(patchSource)) return NONE;
  const patches = [...patchesOf(patchSource)].map(([key, patch]) => [key, patchIdOf(patch)] as const);
  const signature = variantSignature('outline', attribute ? 'a' : 'n', patches, (patchSource as { defines?: unknown }).defines, false);
  let known = entry.materials.get(patchSource);
  if (known?.signature !== signature) {
    known?.material.dispose();
    const own = known?.own ?? createOutlineMaterialUniforms();
    known = { material: buildOutline(patchSource, attribute, own), own, signature, used: frame };
    entry.materials.set(patchSource, known);
  }
  known.used = frame;
  syncOutline(known.material as Fields, fieldSource as Fields);
  known.own.ssOutlineMat.value.x = thicknessPx;
  known.own.ssOutlineMat.value.y = color === null ? 1 : 0;
  if (color !== null) known.own.ssOutlineInk.value.set(color);
  return known.material;
}

const patchIds = new WeakMap<ShaderPatch, number>();
let nextPatchId = 1;
function patchIdOf(patch: ShaderPatch): number {
  let id = patchIds.get(patch);
  if (id === undefined) patchIds.set(patch, (id = nextPatchId++));
  return id;
}

/** The material whose fields the line follows: the real source behind a toon variant (or a SMOOTH1 view's source). */
function fieldSourceOf(mesh: Mesh, material: Material, slot: number): Material {
  const own = variantSource(material);
  if (own) return own;
  const subdiv = subdivOfView(mesh);
  if (subdiv) {
    const source = subdiv.source.material;
    const m = Array.isArray(source) ? source[slot] : source;
    if (m) return variantSource(m) ?? m;
  }
  return material;
}

export interface HullInputs {
  outline: AnimeSettings['outline'];
  scope: OutlineScope;
  entities: Readonly<Record<Id, Entity>>;
}

function syncHull(entry: HullEntry, mesh: Mesh): void {
  const hull = entry.hull;
  if (hull.geometry !== mesh.geometry) hull.geometry = mesh.geometry;
  hull.layers.mask = mesh.layers.mask;
  hull.renderOrder = mesh.renderOrder;
  hull.visible = true;
  if (mesh.morphTargetInfluences) hull.morphTargetInfluences = mesh.morphTargetInfluences;
  if (mesh.morphTargetDictionary) hull.morphTargetDictionary = mesh.morphTargetDictionary;
  const bounded = mesh as Mesh & { boundingSphere?: Sphere | null };
  if (isInstanced(hull) && isInstanced(mesh)) {
    hull.instanceMatrix = mesh.instanceMatrix;
    hull.instanceColor = mesh.instanceColor;
    hull.count = mesh.count;
    hull.boundingSphere = mesh.boundingSphere;
    hull.frustumCulled = mesh.frustumCulled;
  } else if (hull instanceof SkinnedHull) {
    hull.boundingSphere = bounded.boundingSphere ?? undefined;
    hull.frustumCulled = mesh.frustumCulled && bounded.boundingSphere != null;
  } else hull.frustumCulled = mesh.frustumCulled;
}

/** Adds this frame's hulls (call after SubdivDriver, before the composer; `restoreHulls` after it). */
export function applyHulls(scene: Scene, inputs: HullInputs): void {
  if (attached.length > 0) restoreHulls();
  frame++;
  hullState.scope = inputs.scope;
  setOutlineView(inputs.outline.scaleWithDistance, inputs.outline.refDistance);
  if (inputs.scope === 'off') {
    hullState.hulls = 0;
    return;
  }
  const meshes: Mesh[] = [];
  scene.traverseVisible((o) => {
    if (isMesh(o) && !o.userData[HULL] && o.layers.mask !== 1 << SUBDIV_SOURCE_LAYER) meshes.push(o);
  });
  for (const mesh of meshes) attachHull(mesh, inputs);
  hullState.hulls = attached.length;
  if (frame % 300 === 0) sweep();
}

function attachHull(mesh: Mesh, inputs: HullInputs): void {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const first = materials[0];
  if (!first) return;
  const role = styleRoleOf(mesh, variantSource(first) ?? first);
  if (UNSTYLED_ROLES.has(role)) return;
  const id = entityIdOf(mesh);
  const entity = id ? inputs.entities[id] : undefined;
  const override = entity && (entity.kind === 'character' || entity.kind === 'prop' || entity.kind === 'blanket')
    ? entity.styleOverrides?.outline : undefined;
  const resolved = resolveOutline(role, inputs.outline, override, inputs.scope, entity?.kind === 'character');
  if (!resolved) return;
  if (!materials.some((m) => toonCapable(variantSource(m) ?? m))) return;
  const attribute = usesAttribute(mesh) && ensureOutlineNormals(mesh.geometry);
  let entry = entries.get(mesh);
  if (!entry) {
    entry = { hull: createHull(mesh), materials: new Map(), seen: frame };
    entries.set(mesh, entry);
  }
  entry.seen = frame;
  const e = entry;
  const next = materials.map((m, slot) => outlineMaterial(e, m, fieldSourceOf(mesh, m, slot), attribute,
    resolved.thicknessPx, resolved.color));
  e.hull.material = Array.isArray(mesh.material) ? next : next[0]!;
  syncHull(e, mesh);
  mesh.add(e.hull);
  e.hull.updateWorldMatrix(false, false);
  attached.push(e.hull);
}

/** Takes this frame's hulls out of the scene (idempotent). */
export function restoreHulls(): void {
  for (let i = attached.length - 1; i >= 0; i--) attached[i]!.removeFromParent();
  attached.length = 0;
}

/** Disposes the hulls of meshes that left the scene or were not outlined for a while. */
function sweep(): void {
  for (const [mesh, entry] of entries) {
    const gone = mesh.parent === null || frame - entry.seen >= 600;
    for (const [source, outline] of entry.materials) {
      if (!gone && frame - outline.used < 600) continue;
      outline.material.dispose();
      entry.materials.delete(source);
    }
    if (gone) entries.delete(mesh);
  }
}


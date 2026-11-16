// The blanket's three.js mesh (SPEC §28.1, BL1): a (96 × 64)-segment cloth grid whose positions and normals are the
// shape function (shape.ts) evaluated on the CPU, in bed space. It re-evaluates only when the params, the support, the
// body capsules or the fart bumps change, so a still scene costs nothing; a breathing body costs one heightfield and
// one grid pass. three.js only, no React.
// BLQ1 (SPEC §44.1): where the cloth is baked, showCloth() draws the baked particle grid instead (resampled onto the
// same grid, so UVs and the material are unchanged); the heightfield keeps updating for the trapped-gas volume.
// BLQ2 (§44.2): `object` holds the cloth, its hem binding and the optional top sheet (blanketExtras.ts); fold
// occlusion goes into the vertex colors whenever the grid changes; setLook() applies the fabric preset's parts.
// PERF6 (§45.6): when only the field changed, only the grid points reading a changed field cell are refilled (then
// their normals and fold occlusion), with partial uploads; the result is the same as a full fill. The body signature
// is pooled; `tolerance` (1e-5; the editor's 2 mm) decides when the field is rebuilt.
// §49.2 (follow-up #45): setCut() applies the cutaway (cutaway.ts) to the cloth, its hem and the top sheet, and while
// it is on gives them shadow materials with the same cut (off: no custom shadow materials, as before).
//   const blanket = new BlanketMesh(support);
//   blanket.update(params, capsules, bumps);   // per frame; returns true when it re-evaluated
import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, type MeshDepthMaterial, type MeshDistanceMaterial,
  type MeshPhysicalMaterial, Sphere, Box3, Vector3,
} from 'three';
import {
  addBlanketCut, type BlanketCutUniforms, blanketCutOf, createBlanketCutShadows, createBlanketCutUniforms, createBlanketMaterial,
  setBlanketCut,
} from './BlanketMaterial.ts';
import type { CutPlane } from './cutaway.ts';
import { foldOcclusion, HemBinding, SheetLayer } from './blanketExtras.ts';
import type { FabricLook } from './fabrics.ts';
import { GridUpsampler } from './cloth/upsample.ts';
import { pressFromAbove } from './contactsAbove.ts';
import { type FieldCapsule, Heightfield, MAX_FIELD_CAPSULES, pillowCapsules } from './heightfield.ts';
import { BodySignature, changedBases, dilateGrid, type DirtyRange, dirtyVertices } from './incremental.ts';
import { type BedSupport, clothSize } from './model.ts';
import {
  fillGrid, GRID_ACROSS, GRID_ALONG, gridNoise, gridNormals, prepareShape, type ShapeConsts, type ShapeInput,
} from './shape.ts';

/** A fart bump under the blanket (§28.1 item 7), bed space. */
export interface BlanketBump {
  x: number;
  z: number;
  sigma: number;
  height: number;
}

const NA = GRID_ALONG;
const NW = GRID_ACROSS;
const NO_CAPSULES: FieldCapsule[] = [];

function gridIndices(): Uint32Array {
  const row = NW + 1;
  const out = new Uint32Array(NA * NW * 6);
  let o = 0;
  for (let i = 0; i < NA; i++) {
    for (let j = 0; j < NW; j++) {
      const v = i * row + j;
      // Counter-clockwise seen from above for the base layer (its normals face up).
      out[o++] = v;
      out[o++] = v + row;
      out[o++] = v + 1;
      out[o++] = v + row;
      out[o++] = v + row + 1;
      out[o++] = v + 1;
    }
  }
  return out;
}

/** PERF6: an attribute's next upload, whole or the marked vertex ranges (a pending whole upload wins). */
class Upload {
  private whole = false;

  constructor(private readonly attribute: BufferAttribute) {
    attribute.onUpload(() => {
      this.whole = false;
    });
  }

  all(): void {
    this.whole = true;
    this.attribute.clearUpdateRanges();
    this.attribute.needsUpdate = true;
  }

  range(r: DirtyRange): void {
    if (r.count === 0) return;
    if (!this.whole) this.attribute.addUpdateRange(r.min * this.attribute.itemSize, (r.max - r.min + 1) * this.attribute.itemSize);
    this.attribute.needsUpdate = true;
  }
}

export class BlanketMesh {
  /** BLQ2: the cloth with its hem binding and top sheet (add this to the scene). */
  readonly object: Group;
  readonly mesh: Mesh;
  readonly hem: HemBinding;
  readonly sheet: SheetLayer;
  private readonly colors: Float32Array;
  private occlusion = 0.5;
  private sheetGap = 0.012;
  readonly geometry: BufferGeometry;
  readonly material: MeshPhysicalMaterial;
  readonly field: Heightfield;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly uvs: Float32Array;
  private support: BedSupport;
  private consts: ShapeConsts | null = null;
  private paramsKey = '';
  /** PERF6: the signature of the last field build, and this frame's (pooled). */
  private readonly bodyKey = new BodySignature();
  private readonly bodyNow = new BodySignature();
  /** PERF6: how far a signature value may drift before the field is rebuilt (BL1's 1e-5; the editor sets 2 mm). */
  tolerance = 1e-5;
  private fieldVersion = -1;
  /** PERF6: per grid vertex the field cells it samples, the field the grid was filled from, scratch masks. */
  private readonly cells: Int32Array;
  private prevField: Float32Array;
  private prevAny = false;
  private bases: Uint8Array;
  private readonly dirty: Uint8Array;
  private readonly grown: Uint8Array;
  private readonly uploads: { position: Upload; normal: Upload; color: Upload };
  private pillows: { support: BedSupport; list: FieldCapsule[] } | null = null;
  private noise: Float32Array | null = null;
  private noiseSeed = Number.NaN;
  /** BLQ1: the baked cloth is on the grid (the next shape update must refill it). */
  private showingCloth = false;
  private upsampler: GridUpsampler | null = null;
  private fixedBox = new Box3();
  /** §49.2: the cutaway's uniforms (shared by every part) and its shadow materials (made on first use). */
  private readonly cut: BlanketCutUniforms;
  private cutShadows: { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } | null = null;

  constructor(support: BedSupport) {
    this.support = support;
    const count = (NA + 1) * (NW + 1);
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.uvs = new Float32Array(count * 2);
    this.colors = new Float32Array(count * 3).fill(1);
    this.cells = new Int32Array(count * 2).fill(-1);
    this.dirty = new Uint8Array(count);
    this.grown = new Uint8Array(count);
    this.geometry = new BufferGeometry();
    const position = new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage);
    const normal = new BufferAttribute(this.normals, 3).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('position', position);
    this.geometry.setAttribute('normal', normal);
    const uv = new BufferAttribute(this.uvs, 2);
    this.geometry.setAttribute('uv', uv);
    const color = new BufferAttribute(this.colors, 3).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('color', color);
    this.uploads = { position: new Upload(position), normal: new Upload(normal), color: new Upload(color) };
    const index = new BufferAttribute(gridIndices(), 1);
    this.geometry.setIndex(index);
    this.material = createBlanketMaterial();
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'blanket';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.hem = new HemBinding(NA, NW, this.material);
    this.sheet = new SheetLayer(NA, NW, index, uv);
    this.sheet.mesh.visible = false;
    this.cut = blanketCutOf(this.material) ?? createBlanketCutUniforms();
    addBlanketCut(this.sheet.material, this.cut);
    this.object = new Group();
    this.object.name = 'blanket-cloth';
    this.object.add(this.mesh, this.hem.mesh, this.sheet.mesh);
    this.field = new Heightfield(support);
    this.prevField = new Float32Array(this.field.data.length);
    this.bases = new Uint8Array(this.field.data.length);
    this.setSupport(support);
  }

  /** BLQ2: the fabric preset's hem, fold occlusion and the top sheet (on or off). */
  setLook(fabric: FabricLook, sheet: boolean, thickness: number): void {
    const gap = Math.max(0.006, thickness * 0.4);
    if (this.hem.radius === fabric.hem && this.occlusion === fabric.occlusion && this.sheetGap === gap && this.sheet.mesh.visible === sheet) return;
    this.hem.radius = fabric.hem;
    this.occlusion = fabric.occlusion;
    this.sheetGap = gap;
    this.sheet.mesh.visible = sheet;
    this.refreshExtras();
  }

  /** Fold occlusion, hem and sheet from the current grid (PERF6: fold occlusion only where `mask` is set). */
  private refreshExtras(mask: Uint8Array | null = null, range: DirtyRange | null = null): void {
    foldOcclusion(this.positions, this.normals, NA, NW, this.occlusion, this.colors, mask ?? undefined);
    if (mask && range) this.uploads.color.range(range);
    else this.uploads.color.all();
    this.hem.update(this.positions, this.normals);
    if (this.sheet.mesh.visible) this.sheet.update(this.positions, this.normals, clothSize(this.support).length, this.sheetGap);
  }

  /** The current shape constants (after the last update). */
  get shape(): ShapeConsts | null {
    return this.consts;
  }

  /** BLQ1: the baked cloth is what the grid shows now. */
  get showsCloth(): boolean {
    return this.showingCloth;
  }

  setSupport(support: BedSupport): void {
    this.support = support;
    this.field.setSupport(support);
    this.paramsKey = '';
    this.fieldVersion = -1;
    this.noise = null;
    const c = prepareShape({ cover: 1, fold: 0, sideLiftL: 0, sideLiftR: 0, wrinkle: 0, seed: 1 }, support);
    // UVs in cloth meters (linen textures tile in meters).
    let o = 0;
    for (let i = 0; i <= NA; i++) {
      for (let j = 0; j <= NW; j++) {
        this.uvs[o++] = (j / NW) * c.clothWidth;
        this.uvs[o++] = (i / NA) * c.clothLength;
      }
    }
    (this.geometry.getAttribute('uv') as BufferAttribute).needsUpdate = true;
    // Fixed bounds (the cloth never leaves the bed's box plus a lifted side), so culling and picking need no recompute.
    const half = c.clothWidth / 2 + 0.3;
    const footZ = support.centerZ + support.length / 2;
    // BL3: cover past 1 slides the cloth over the pillows (up to ~0.5 m toward the head).
    const box = new Box3(new Vector3(-half, 0, support.coverHeadZ - 0.75), new Vector3(half, support.top + 1.2, footZ + support.hang + 0.6));
    this.fixedBox.copy(box);
    this.geometry.boundingBox = box.clone();
    this.geometry.boundingSphere = box.getBoundingSphere(new Sphere());
  }

  /**
   * Re-evaluates the cloth when anything it depends on changed. `capsules` are bed-space body proxies (capped at 72),
   * `bumps` the active fart bumps, `above` the bed-space capsules of the bodies lying or sitting on top of the blanket
   * (CLIP2: they press it onto the bodies underneath). Returns true when the grid was rebuilt.
   */
  update(params: ShapeInput, capsules: readonly FieldCapsule[], bumps: readonly BlanketBump[] = [], above: readonly FieldCapsule[] = []): boolean {
    this.updateField(params, capsules, bumps, above);
    if (this.showingCloth) {
      // Back from the baked cloth: refill the grid and restore the fixed bounds.
      this.showingCloth = false;
      this.paramsKey = '';
      this.geometry.boundingBox?.copy(this.fixedBox);
      this.geometry.boundingSphere = this.fixedBox.getBoundingSphere(new Sphere());
    }
    const key = `${params.cover}|${params.fold}|${params.sideLiftL}|${params.sideLiftR}|${params.wrinkle}|${params.seed}`;
    if (key === this.paramsKey && this.field.version === this.fieldVersion) return false;
    this.fieldVersion = this.field.version;
    if (key === this.paramsKey && this.consts) return this.refillChanged(this.consts);
    this.paramsKey = key;
    this.consts = prepareShape(params, this.support);
    if (!this.noise || this.noiseSeed !== params.seed) {
      this.noise = gridNoise(this.consts, NA, NW);
      this.noiseSeed = params.seed;
    }
    this.fillAll(this.consts);
    return true;
  }

  /** The whole grid, its normals and extras; remembers the field cells every point samples. */
  private fillAll(c: ShapeConsts): void {
    fillGrid(c, this.field, this.positions, NA, NW, this.noise ?? undefined, this.cells);
    gridNormals(this.positions, this.normals, NA, NW);
    this.uploads.position.all();
    this.uploads.normal.all();
    this.refreshExtras();
    this.keepField();
  }

  /**
   * PERF6: only the field changed since the last fill. Refills the points that sample a changed cell (the same math
   * as a full fill), then the normals and fold occlusion around them. True when anything moved.
   */
  private refillChanged(c: ShapeConsts): boolean {
    const field = this.field;
    // With nothing in the field no point samples it, before or now.
    if (!field.any && !this.prevAny) return false;
    if (field.any !== this.prevAny) {
      this.fillAll(c);
      return true;
    }
    if (!changedBases(field.data, this.prevField, field.nx, field.nz, this.bases)) return false;
    const moved = dirtyVertices(this.cells, this.bases, this.dirty);
    this.keepField();
    if (moved.count === 0) return false;
    fillGrid(c, field, this.positions, NA, NW, this.noise ?? undefined, null, this.dirty);
    const around = dilateGrid(this.dirty, NA, NW, this.grown);
    gridNormals(this.positions, this.normals, NA, NW, this.grown);
    this.uploads.position.range(moved);
    this.uploads.normal.range(around);
    this.refreshExtras(this.grown, around);
    return true;
  }

  private keepField(): void {
    if (this.prevField.length !== this.field.data.length) {
      this.prevField = new Float32Array(this.field.data.length);
      this.bases = new Uint8Array(this.field.data.length);
    }
    this.prevField.set(this.field.data);
    this.prevAny = this.field.any;
  }

  /** The heightfield part of update() (bodies, bumps, bodies on top); also kept current while the cloth shows. */
  updateField(params: ShapeInput, capsules: readonly FieldCapsule[], bumps: readonly BlanketBump[] = [], above: readonly FieldCapsule[] = []): void {
    // BL3: over the pillows (cover past 1) the pillows join the field so the cloth rests on them.
    const pillows = params.cover > 1 ? this.pillowList() : NO_CAPSULES;
    this.bodyNow.write(capsules, bumps, pillows.length, above);
    const bodyChanged = !this.bodyNow.same(this.bodyKey, this.tolerance);
    if (bodyChanged || this.fieldVersion < 0) {
      this.field.build(pillows.length ? [...pillows, ...capsules.slice(0, MAX_FIELD_CAPSULES - pillows.length)] : capsules);
      for (const b of bumps) this.field.addBump(b.x, b.z, b.sigma, b.height);
      pressFromAbove(this.field, above.length > MAX_FIELD_CAPSULES ? above.slice(0, MAX_FIELD_CAPSULES) : above);
      this.bodyKey.copyFrom(this.bodyNow);
    }
  }

  /** The support's pillow capsules (BL3), computed once per support. */
  private pillowList(): FieldCapsule[] {
    if (this.pillows?.support !== this.support) this.pillows = { support: this.support, list: pillowCapsules(this.support) };
    return this.pillows.list;
  }

  /**
   * BLQ1: draws the baked cloth (a particle grid of na × nw segments in bed space, its normals and the frame bounds
   * [min x, y, z, max x, y, z]) on the mesh. Call updateField() as well so the trapped-gas volume stays current.
   */
  showCloth(na: number, nw: number, positions: Float32Array, normals: Float32Array, bounds: readonly number[]): void {
    if (!this.upsampler || this.upsampler.srcNa !== na || this.upsampler.srcNw !== nw) this.upsampler = new GridUpsampler(na, nw, NA, NW);
    this.upsampler.apply(positions, this.positions);
    this.upsampler.apply(normals, this.normals, true);
    this.uploads.position.all();
    this.uploads.normal.all();
    const box = this.geometry.boundingBox ?? new Box3();
    box.min.set(bounds[0]! - 0.05, bounds[1]! - 0.05, bounds[2]! - 0.05);
    box.max.set(bounds[3]! + 0.05, bounds[4]! + 0.05, bounds[5]! + 0.05);
    this.geometry.boundingBox = box;
    this.geometry.boundingSphere = box.getBoundingSphere(this.geometry.boundingSphere ?? new Sphere());
    this.showingCloth = true;
    this.refreshExtras();
  }

  /**
   * §49.2: the cutaway plane (bed space; null = off, nothing is discarded). While on, the cloth, hem and sheet cast
   * shadows through shadow materials with the same cut; off, they use three's default shadow materials again.
   */
  setCut(plane: CutPlane | null): void {
    if (!setBlanketCut(this.cut, plane)) return;
    if (plane && !this.cutShadows) this.cutShadows = createBlanketCutShadows(this.cut);
    for (const mesh of [this.mesh, this.hem.mesh, this.sheet.mesh]) {
      if (plane && this.cutShadows) {
        mesh.customDepthMaterial = this.cutShadows.depth;
        mesh.customDistanceMaterial = this.cutShadows.distance;
      } else {
        delete mesh.customDepthMaterial;
        delete mesh.customDistanceMaterial;
      }
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.hem.dispose();
    this.sheet.dispose();
    this.cutShadows?.depth.dispose();
    this.cutShadows?.distance.dispose();
  }
}

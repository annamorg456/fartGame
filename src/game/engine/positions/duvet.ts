// The dutch oven's duvet on the lean runtime (W4): the studio's blanket baked over the two of them (game-pack anims,
// tools/gamePack/duvetBake.ts: a cloth grid in house space with its fold shade, and its hem binding), drawn with the
// characters' cloth program (a skinned mesh without morphs, as the clothes: no new GPU program) on a two-bone skeleton:
// the root holds it still, the second bone under her hips lifts it when she farts (the studio's fart bump,
// src/blanket/fartBump.ts: up in 0.3 s, held, down in 1.5 s); the trapped gas leaks out at the hems nearest her hips as
// small clouds. While it shows, the bedroom's own baked duvet is hidden (the studio does the same: a blanket replaces
// the bed's duvet). Under it (the user, 2026-11-30: "a camera INSIDE the blankets, pointing at him"): while the lens on
// air (the stage's cameras under the duvet, or his eyes) is below the cloth, the cloth is darker (a thick cover from
// inside) and the gas trapped with them shows (its own clouds, drawn only then: from outside the puffs would stand out past
// the cloth's edge). No React.
import {
  Bone, BufferAttribute, BufferGeometry, Color, DataTexture, Group, LinearFilter, type Mesh, type Object3D, RGBAFormat, type ShaderMaterial,
  Skeleton, SkinnedMesh, UnsignedByteType, Vector3,
} from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BUMP_LIFE, bumpEnvelope } from '../../../blanket/fartBump.ts';
import { loadGlb, loadPack } from '../assets.ts';
import { CLOUD_FRAME, Clouds, type FillBox } from '../clouds.ts';
import { charMaterial } from '../materials.ts';
import type { LeanWorld } from '../world.ts';

export interface DuvetMeta {
  glb: string;
  /** The cloth grid (along, across): (along + 1) × (across + 1) points, row by row. */
  grid: [number, number];
  /** Her hips (house space): the fart bump's centre. */
  bump: [number, number, number];
  height: number;
  sigma: number;
  /** Hem points nearest her hips: x, y, z, then the outward direction (x, z). */
  hems: number[][];
  hemShade: number;
}

/** The bedroom duvet's colour (its baked material) when the room's own cannot be read. */
export const DUVET_COLOR = new Color(0.738, 0.776, 0.807);

/** The mattress, baked in the dark under the bed's own duvet: at the room's light while that one is away. */
export const MATTRESS = 'bedroom:sheet';

/** How far its depth comes toward the lens (m): over his clothes (E3Z: a knee of his jeans showed through it). */
export const OVER = 0.02;

/** Her farts' bump sizes (the studio's event size: big ones swell more) and the leaks after them. */
const BIG = new Set(['deadly', 'long', 'brown']);

/** Under the duvet: the cloth's share of its colour (a thick cover from inside), their skin as bright as in the room (dimmed whole, he read brown). */
export const UNDER_CLOTH = 0.62;
/** The room under the cloth round his face that the trapped gas fills (half sizes, m), and how far above the line from her hips to his eyes. */
const GAS_HALF: readonly [number, number, number] = [0.3, 0.18, 0.26];
const GAS_UP = 0.06;
/** The trapped puffs' opacity: thinner and many (the room's clouds' left hard contours on his shirt this close). */
const GAS_OPACITY = 0.22;
const GAS_TONE: readonly [number, number, number] = [1, 1.04, 0.8];
/** How long a fart's gas counts (s), and how many may hang there: past them no more is added (he stays readable). */
const GAS_HANGS = 10;
const GAS_FULL = 3;
/** The puffs' worth of the brown one that fills the blanket at bedtime. */
const BROWN_FILLS = 6;

/** How many puffs' worth a fart adds under the duvet (fills), by how much already hangs there. */
export function gasFills(hanging: number, big: boolean): number {
  if (hanging >= GAS_FULL) return 0;
  return big && hanging < 2 ? 2 : 1;
}

/** The cloth's height over a floor point: the highest grid point within `reach` of it (m), or null off the cloth. */
export function clothTop(positions: ArrayLike<number>, x: number, z: number, reach = 0.09): number | null {
  let top: number | null = null;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (Math.abs(positions[i]! - x) > reach || Math.abs(positions[i + 2]! - z) > reach) continue;
    const y = positions[i + 1]!;
    if (top === null || y > top) top = y;
  }
  return top;
}

/** Whether a point is under the cloth (below it, on the bed's side of it). */
export function underCloth(positions: ArrayLike<number>, p: { x: number; y: number; z: number }): boolean {
  const top = clothTop(positions, p.x, p.z);
  return top !== null && p.y < top - 0.005;
}

/** The bump bone's share of each point: a Gaussian round her hips on the floor plan (the studio's bump shape). */
export function bumpWeights(positions: ArrayLike<number>, at: readonly [number, number, number], sigma: number): Float32Array {
  const n = positions.length / 3;
  const out = new Float32Array(n);
  const inv = 1 / (2 * sigma * sigma);
  for (let i = 0; i < n; i++) {
    const dx = positions[i * 3]! - at[0];
    const dz = positions[i * 3 + 2]! - at[2];
    const w = Math.exp(-(dx * dx + dz * dz) * inv);
    out[i] = w < 0.002 ? 0 : w;
  }
  return out;
}

/** How high the bump stands now: every fart's envelope (seconds since it, its size). */
export function bumpLift(farts: ReadonlyArray<{ age: number; size: number }>, height: number): number {
  let lift = 0;
  for (const f of farts) lift += height * Math.sqrt(Math.min(4, Math.max(0.25, f.size))) * bumpEnvelope(f.age);
  return Math.min(lift, height * 2.2);
}

/** The bedroom's own baked duvet surface (its glTF material `bedroom:duvet`), found through the loader's associations. */
export async function roomDuvet(world: LeanWorld): Promise<Mesh[]> {
  const pack = await loadPack();
  const glb = pack.house?.day?.rooms.bedroom?.glb;
  const room = world.house?.rooms.get('bedroom')?.object;
  if (!glb || !room) return [];
  const gltf: GLTF = await loadGlb(glb);
  const json = gltf.parser.json as { meshes?: Array<{ primitives: Array<{ material?: number }> }>; materials?: Array<{ name?: string }> };
  const out: Mesh[] = [];
  room.traverse((o: Object3D) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const ref = gltf.parser.associations.get(mesh) as { meshes?: number; primitives?: number } | undefined;
    if (ref?.meshes === undefined || ref.primitives === undefined) return;
    const mat = json.meshes?.[ref.meshes]?.primitives[ref.primitives]?.material;
    const name = mat === undefined ? '' : (json.materials?.[mat]?.name ?? '');
    if (/(^|:)duvet$/.test(name)) out.push(mesh);
  });
  return out;
}

/** A baked mesh's name (the loader numbers a name it meets twice: the node's and the mesh's). */
export const plainName = (m: Object3D): string => m.name.replace(/_\d+$/, '');

/** The duvets shown over the bed now (a scene's and the session's that follows it may overlap). */
let covers = 0;

/**
 * The bedroom's own duvet hidden while another is over the bed, and the mattress under it at the room's light (it is black
 * in the bake: it lies in that duvet's shadow); both back when the last one is gone.
 */
export function coverBed(world: LeanWorld, own: readonly Mesh[], on: boolean): void {
  covers = Math.max(0, covers + (on ? 1 : -1));
  for (const m of own) m.visible = covers === 0;
  world.house?.liftBaked(MATTRESS, covers > 0);
}

/** The fold shade (the studio's curvature occlusion) as a small texture on the grid, one texel per point, and its uvs. */
export function shadeOf(mesh: Mesh, [na, nw]: readonly [number, number]): { uv: Float32Array; tex: DataTexture } {
  const count = mesh.geometry.getAttribute('position').count;
  const row = nw + 1;
  const shade = mesh.geometry.getAttribute('color');
  const uv = new Float32Array(count * 2);
  const texel = new Uint8Array(row * (na + 1) * 4).fill(255);
  for (let k = 0; k < count; k++) {
    uv[k * 2] = ((k % row) + 0.5) / row;
    uv[k * 2 + 1] = (Math.floor(k / row) + 0.5) / (na + 1);
    const s = shade ? Math.round(shade.getX(k) * 255) : 255;
    texel.set([s, s, s, 255], k * 4);
  }
  const tex = new DataTexture(texel, row, na + 1, RGBAFormat, UnsignedByteType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return { uv, tex };
}

/** A skinned copy of a baked mesh on the duvet's skeleton (weights: the bump's share). */
export function skinned(src: Mesh, weights: Float32Array, material: ShaderMaterial, skeleton: Skeleton, uv: Float32Array | null): SkinnedMesh {
  const g = new BufferGeometry();
  const pos = src.geometry.getAttribute('position');
  g.setAttribute('position', pos);
  g.setAttribute('normal', src.geometry.getAttribute('normal'));
  // Both windings: his eyes are under it (E3B; a double-sided material would be one more GPU program).
  const order = src.geometry.index ? Array.from(src.geometry.index.array as ArrayLike<number>) : Array.from({ length: pos.count }, (_, i) => i);
  const inside: number[] = [];
  for (let i = 0; i + 2 < order.length; i += 3) inside.push(order[i]!, order[i + 2]!, order[i + 1]!);
  g.setIndex([...order, ...inside]);
  const n = pos.count;
  g.setAttribute('uv', new BufferAttribute(uv ?? new Float32Array(n * 2), 2));
  const idx = new Uint16Array(n * 4);
  const wts = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    idx[i * 4 + 1] = 1;
    wts[i * 4] = 1 - weights[i]!;
    wts[i * 4 + 1] = weights[i]!;
  }
  g.setAttribute('skinIndex', new BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new BufferAttribute(wts, 4));
  const mesh = new SkinnedMesh(g, material);
  mesh.frustumCulled = false;
  mesh.bind(skeleton);
  return mesh;
}

export class Duvet {
  readonly group = new Group();
  private readonly root = new Bone();
  private readonly bump = new Bone();
  private readonly farts: Array<{ age: number; size: number }> = [];
  private readonly timers: number[] = [];
  private hidden: Mesh[] = [];
  private readonly textures: DataTexture[] = [];
  private leakAt = 0;
  /** The cloth's points (house space; the tent's, where the lenses under it are), and the gas under it. */
  private cloth: ArrayLike<number> = [];
  /** Seen from outside, and (baked with one) from under it: the cloth standing clear of the lenses. */
  private readonly outside = new Group();
  private readonly tent = new Group();
  private readonly gas = new Clouds(GAS_TONE);
  /** The fills hanging under it (their ages, s). */
  private readonly fills: number[] = [];
  private under = false;
  private readonly tints: Array<{ value: Color; base: Color }> = [];

  private constructor(private readonly world: LeanWorld, readonly meta: DuvetMeta) {
    this.group.name = 'duvet';
  }

  /** Loads the baked duvet, hides the bedroom's own and shows this one over them. */
  static async show(world: LeanWorld, meta: DuvetMeta): Promise<Duvet> {
    const d = new Duvet(world, meta);
    const [gltf, own] = await Promise.all([loadGlb(meta.glb), roomDuvet(world)]);
    const color = ((own[0]?.material as ShaderMaterial | undefined)?.uniforms?.color?.value as Color | undefined)?.clone() ?? DUVET_COLOR.clone();
    const meshes: Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
    const named = (name: string): Mesh | undefined => meshes.find((m) => plainName(m) === name);
    const cloth = named('duvet');
    if (!cloth) throw new Error(`${meta.glb}: no duvet mesh`);
    d.root.add(d.bump);
    d.bump.position.set(...meta.bump);
    d.group.add(d.root);
    d.group.updateMatrixWorld(true);
    const skeleton = new Skeleton([d.root, d.bump]);
    const add = (into: Group, mesh: Mesh, hem: Mesh | undefined): void => {
      const { uv, tex } = shadeOf(mesh, meta.grid);
      d.textures.push(tex);
      const weights = bumpWeights(mesh.geometry.getAttribute('position').array, meta.bump, meta.sigma);
      const main = skinned(mesh, weights, charMaterial('cloth', tex, { tint: color, pull: OVER }), skeleton, uv);
      main.name = 'duvet-cloth';
      into.add(main);
      if (!hem) return;
      const hw = bumpWeights(hem.geometry.getAttribute('position').array, meta.bump, meta.sigma);
      const hm = skinned(hem, hw, charMaterial('cloth', null, { tint: color.clone().multiplyScalar(meta.hemShade), pull: OVER }), skeleton, null);
      hm.name = 'duvet-hem';
      into.add(hm);
    };
    add(d.outside, cloth, named('duvet-hem'));
    const tent = named('duvet-tent');
    if (tent) add(d.tent, tent, named('duvet-tent-hem'));
    d.tent.visible = false;
    d.group.add(d.outside, d.tent);
    d.cloth = (tent ?? cloth).geometry.getAttribute('position').array;
    d.hidden = own;
    coverBed(world, own, true);
    d.gas.mesh.visible = false;
    const gas = d.gas.mesh.material as ShaderMaterial;
    gas.uniforms.opacity!.value = GAS_OPACITY;
    // A haze over everything in there: cut by their bodies' depth, each flat puff left its outline on his shirt.
    gas.depthTest = false;
    gas.uniforms.flatHaze!.value = 1;
    d.group.traverse((o) => {
      const tint = ((o as SkinnedMesh).material as ShaderMaterial | undefined)?.uniforms?.tint as { value: Color } | undefined;
      if (tint) d.tints.push({ value: tint.value, base: tint.value.clone() });
    });
    world.scene.add(d.group);
    world.smoke.add(d.gas.mesh);
    return d;
  }

  /** Her fart under it: the bump swells, the gas fills the room round his face, then leaks at the hems nearest her hips. */
  fart(kind: string, size: number): void {
    const big = BIG.has(kind);
    this.farts.push({ age: 0, size: size * (big ? 1.2 : 0.85) });
    const eyes = this.world.him?.eyePosition(new Vector3());
    if (eyes) {
      const [x, y, z] = this.meta.bump;
      const box: FillBox = { at: [(x + eyes.x) / 2, (y + eyes.y) / 2 + GAS_UP, (z + eyes.z) / 2], half: GAS_HALF, yaw: 0 };
      // Out of her seat at once, a big one again a moment later; it thickens fart by fart up to a full haze.
      // The brown one fills the blanket, whatever hangs there.
      const n = kind === 'brown' ? BROWN_FILLS : gasFills(this.fills.length, big);
      for (let k = 0; k < n; k++) {
        this.gas.fill(new Vector3(x, y, z), box, kind, big ? 1.7 : 1.4, k * (kind === 'brown' ? 0.35 : 0.7));
        this.fills.push(-k * 0.7);
      }
      // In his own view it comes at his eyes.
      if (CLOUD_FRAME.pov.value > 0 && this.under) this.gas.atLens(new Vector3(x, y, z), this.world.camera, kind, big ? 1.2 : 0.9, 0.15);
    }
    const hems = this.meta.hems;
    if (!hems.length) return;
    const n = big ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const h = hems[(this.leakAt++) % hems.length]!;
      const delay = 0.55 + k * 0.7;
      this.timers.push(window.setTimeout(() => {
        const at = new Vector3(h[0]!, h[1]! + 0.03, h[2]!);
        const out = new Vector3(h[3] ?? 0, 0.35, h[4] ?? 0).normalize();
        this.world.clouds.burst(at, out, kind === 'silent' ? 'silent' : kind, big ? 0.95 : 0.7, 0);
      }, delay * 1000));
    }
  }

  frame(dt: number): void {
    for (const f of this.farts) f.age += dt;
    for (let i = 0; i < this.fills.length; i++) this.fills[i] = this.fills[i]! + dt;
    while (this.fills.length && this.fills[0]! > GAS_HANGS) this.fills.shift();
    while (this.farts.length && this.farts[0]!.age > BUMP_LIFE) this.farts.shift();
    this.bump.position.y = this.meta.bump[1] + bumpLift(this.farts, this.meta.height);
    const under = underCloth(this.cloth, this.world.camera.position);
    if (under !== this.under) {
      this.under = under;
      for (const t of this.tints) t.value.copy(t.base).multiplyScalar(under ? UNDER_CLOTH : 1);
      this.gas.mesh.visible = under;
      this.world.clouds.mesh.visible = !under;
      if (this.tent.children.length) {
        this.tent.visible = under;
        this.outside.visible = !under;
      }
    }
    this.gas.setBodies(this.world.camera, this.world.heads());
    this.gas.update(dt);
  }

  /** Back to the bedroom's own duvet. */
  remove(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.length = 0;
    this.world.scene.remove(this.group);
    this.world.smoke.remove(this.gas.mesh);
    this.gas.mesh.geometry.dispose();
    (this.gas.mesh.material as ShaderMaterial).dispose();
    this.world.clouds.mesh.visible = true;
    this.under = false;
    coverBed(this.world, this.hidden, false);
    this.hidden = [];
    this.group.traverse((o) => {
      const m = o as SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
      m.skeleton.dispose();
    });
    for (const t of this.textures) t.dispose();
  }
}

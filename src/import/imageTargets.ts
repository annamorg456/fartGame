// Imported images on props (SPEC §12, B16): a TV's screen (material 'screen') and a picture frame's artwork (material
// '…artwork…') can show an imported image. The mesh gets planar UVs computed from its own bounds (the shipped UVs may
// point into an atlas), so any image fills the screen or frame upright, cropped to fill ('cover') or letterboxed in
// black ('contain'). A screen glows (emissive, bounded per SPEC §34.7); artwork is matte paper. The swap is per prop
// instance and survives material overrides (it replaces the mesh's base material); clearing restores the asset's
// own material and geometry.
import {
  type BufferGeometry, CanvasTexture, Float32BufferAttribute, type Material, type Mesh, MeshStandardMaterial, type Object3D, SRGBColorSpace,
  type Texture,
} from 'three';
import { replaceBaseMaterial } from '../assets/materialOverrides.ts';
import type { PropImage } from '../document/types.ts';

/** Asset tags of props that take an image (TVs and screens, wall art). */
export function acceptsImage(tags: readonly string[]): boolean {
  return tags.includes('screen') || tags.includes('tv') || tags.includes('art');
}

export function isImageTargetMaterial(name: string): boolean {
  return name === 'screen' || /artwork/i.test(name);
}

/**
 * Planar UVs for a flat mesh: projected on the plane of its two largest extents, upright (v = 0 at the top: the image
 * textures follow the glTF convention), left to right as seen from the side its normals face. `imageAspect` is the
 * image's width / height; with `crop` the UVs cover the centre of the image that matches the plane's shape.
 */
export function planarUvs(positions: ArrayLike<number>, normals: ArrayLike<number> | null, imageAspect: number, crop: boolean): Float32Array {
  const count = Math.floor(positions.length / 3);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const facing = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i * 3 + a] ?? 0;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
      if (normals) facing[a]! += normals[i * 3 + a] ?? 0;
    }
  }
  const extent = [0, 1, 2].map((a) => Math.max(1e-9, max[a]! - min[a]!));
  // The thinnest axis is the plane's normal.
  const n = extent.indexOf(Math.min(...extent));
  const sign = (facing[n] ?? 0) < 0 ? -1 : 1;
  // u axis (flipped to read left to right from the facing side), v axis (from the top). A horizontal plane (a table
  // top): u along X, v along Z.
  const u = n === 0 ? 2 : 0;
  const uFlip = n === 2 ? sign < 0 : n === 0 ? sign > 0 : false;
  const v = n === 1 ? 2 : 1;
  const vTop = n !== 1;
  const planeAspect = extent[u]! / extent[v]!;
  let su = 1;
  let sv = 1;
  if (crop && Number.isFinite(imageAspect) && imageAspect > 0) {
    if (imageAspect > planeAspect) su = planeAspect / imageAspect;
    else sv = imageAspect / planeAspect;
  }
  const out = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    let un = ((positions[i * 3 + u] ?? 0) - min[u]!) / extent[u]!;
    if (uFlip) un = 1 - un;
    let vn = ((positions[i * 3 + v] ?? 0) - min[v]!) / extent[v]!;
    if (vTop) vn = 1 - vn;
    out[i * 2] = 0.5 + (un - 0.5) * su;
    out[i * 2 + 1] = 0.5 + (vn - 0.5) * sv;
  }
  return out;
}

/** Width / height of a flat mesh's plane (for letterboxing). */
function planeAspectOf(geometry: BufferGeometry): number {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return 1;
  const e = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z].map((x) => Math.max(1e-9, x));
  const n = e.indexOf(Math.min(...e));
  return n === 1 ? e[0]! / e[2]! : (n === 2 ? e[0]! : e[2]!) / e[1]!;
}

const letterboxed = new Map<string, CanvasTexture>();

/** The image centred on black at the plane's aspect (cached per image and aspect). */
function letterbox(texture: Texture, key: string, planeAspect: number): Texture {
  const id = `${key}|${planeAspect.toFixed(3)}`;
  const hit = letterboxed.get(id);
  if (hit) return hit;
  const source = texture.image as CanvasImageSource & { width: number; height: number };
  const width = 1024;
  const height = Math.max(1, Math.round(width / planeAspect));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    const fit = Math.min(width / source.width, height / source.height);
    const w = source.width * fit;
    const h = source.height * fit;
    ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
  }
  const out = new CanvasTexture(canvas);
  out.colorSpace = SRGBColorSpace;
  out.flipY = false;
  out.anisotropy = 8;
  letterboxed.set(id, out);
  return out;
}

interface Saved {
  material: Material | Material[];
  geometry: BufferGeometry;
}

const SAVED = 'ssImageOriginal';

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

function targetMeshes(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if (!isMesh(object)) return;
    const saved = object.userData[SAVED] as Saved | undefined;
    const material = saved?.material ?? object.material;
    const list = Array.isArray(material) ? material : [material];
    if (list.some((m) => isImageTargetMaterial(m.name))) meshes.push(object);
  });
  return meshes;
}

/** Restores the asset's own material and geometry on every image target. */
function restore(mesh: Mesh): void {
  const saved = mesh.userData[SAVED] as Saved | undefined;
  if (!saved) return;
  const current = mesh.material;
  if (mesh.geometry !== saved.geometry) mesh.geometry.dispose();
  mesh.geometry = saved.geometry;
  mesh.material = saved.material;
  if (!Array.isArray(current) && !Array.isArray(saved.material)) {
    replaceBaseMaterial(mesh, current, saved.material);
    current.dispose();
  }
  delete mesh.userData[SAVED];
}

/**
 * Shows `loaded` (the decoded image: texture and height / width) on the prop's screen or artwork, or restores the
 * asset's own look when it is null. `key` identifies the image (letterbox cache).
 */
export function applyPropImage(root: Object3D, loaded: { texture: Texture; aspect: number } | null, image: PropImage | null): void {
  for (const mesh of targetMeshes(root)) {
    restore(mesh);
    if (!loaded || !image) continue;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!material) continue;
    const screen = material.name === 'screen';
    const geometry = mesh.geometry.clone();
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const crop = image.fit === 'cover';
    const imageAspect = 1 / Math.max(1e-6, loaded.aspect);
    geometry.setAttribute('uv', new Float32BufferAttribute(planarUvs(positions.array, normals?.array ?? null, imageAspect, crop), 2));
    const map = crop ? loaded.texture : letterbox(loaded.texture, image.importId, planeAspectOf(geometry));
    const shown = new MeshStandardMaterial({
      name: material.name, map, roughness: screen ? 0.3 : 0.75, metalness: 0,
      color: screen ? '#2a2a2a' : '#f2f2f2',
      ...(screen ? { emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.85 } : {}),
    });
    mesh.userData[SAVED] = { material: mesh.material, geometry: mesh.geometry } satisfies Saved;
    mesh.geometry = geometry;
    mesh.material = shown;
    replaceBaseMaterial(mesh, material, shown);
  }
}

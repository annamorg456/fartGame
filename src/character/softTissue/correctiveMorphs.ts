// Pose-space corrective shapes as morph targets (FLESH2, SPEC §39.4). The body's shapes load with the body asset and
// become relative morph targets of its shared split geometry (matched by rest position: the split duplicates seam
// vertices), before SMOOTH1 fits the cage. Garments and underlayer pieces get the same shapes from the nearest body
// vertex (fading out for loose cloth further than 3 cm from the skin). Each mesh then gets influence slots for them;
// LivingBody writes the radial-basis weights every frame. three.js only, no React.
import { type BufferGeometry, Float32BufferAttribute, type Mesh } from 'three';
import { type CorrectiveFile, type CorrectiveGroup, decodeCorrectives, matchPositions } from './correctives.ts';
import { nearestIndices } from './livingRegions.ts';

export interface BodyCorrectives {
  groups: CorrectiveGroup[];
  /** Morph target names, in the order they were added. */
  names: string[];
  /** Vertices of the body geometry that matched the bake (diagnostics). */
  matched: number;
}

function readPositions(geometry: BufferGeometry): Float32Array {
  const attr = geometry.getAttribute('position');
  const out = new Float32Array(attr.count * 3);
  for (let i = 0; i < attr.count; i++) {
    out[i * 3] = attr.getX(i);
    out[i * 3 + 1] = attr.getY(i);
    out[i * 3 + 2] = attr.getZ(i);
  }
  return out;
}

/**
 * Appends position morphs (and normal morphs when the geometry has them: `normals[i]`, or zero) under `names`.
 * BARE1 passes normal deltas; FLESH2's correctives use zero normals.
 */
export function appendMorphs(geometry: BufferGeometry, names: readonly string[], deltas: readonly Float32Array[], normals?: readonly Float32Array[]): void {
  const morphs = geometry.morphAttributes;
  morphs.position ??= [];
  const hasNormals = Array.isArray(morphs.normal) && morphs.normal.length > 0;
  const zero = hasNormals ? new Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3), 3) : null;
  // Geometries with absolute morph targets keep them absolute: the shapes become base + delta.
  const absolute = morphs.position.length > 0 && !geometry.morphTargetsRelative ? readPositions(geometry) : null;
  names.forEach((name, i) => {
    const values = deltas[i]!;
    if (absolute) for (let k = 0; k < values.length; k++) values[k]! += absolute[k]!;
    const attr = new Float32BufferAttribute(values, 3);
    attr.name = name;
    morphs.position!.push(attr);
    const normal = hasNormals && normals?.[i] ? new Float32BufferAttribute(normals[i]!, 3) : zero;
    if (normal && morphs.normal) morphs.normal.push(normal);
  });
  if (!absolute) geometry.morphTargetsRelative = true;
}

/** Fetches characters/<sex>/correctives.{json,bin} and adds the shapes to the body geometry (null when absent). */
export async function loadBodyCorrectives(jsonUrl: string, binUrl: string, geometry: BufferGeometry): Promise<BodyCorrectives | null> {
  const [json, bin] = await Promise.all([fetch(jsonUrl), fetch(binUrl)]);
  if (!json.ok || !bin.ok) throw new Error(`Corrective shapes: HTTP ${json.status}/${bin.status}`);
  const file = (await json.json()) as CorrectiveFile;
  if (file.version !== 1 || !Array.isArray(file.groups)) throw new Error('Corrective shapes: unknown format');
  const { positions, shapes } = decodeCorrectives(file, await bin.arrayBuffer());
  const count = geometry.getAttribute('position').count;
  const matches = matchPositions(positions, readPositions(geometry));
  const matched = matches.reduce((n, m) => n + (m.length > 0 ? 1 : 0), 0);
  if (matched < file.vertexCount * 0.9) console.warn(`Corrective shapes: only ${matched} of ${file.vertexCount} vertices matched the body`);
  const deltas = shapes.map((shape) => {
    const out = new Float32Array(count * 3);
    for (let e = 0; e < shape.vertices.length; e++) {
      for (const v of matches[shape.vertices[e]!] ?? []) {
        out[v * 3] = shape.deltas[e * 3]!;
        out[v * 3 + 1] = shape.deltas[e * 3 + 1]!;
        out[v * 3 + 2] = shape.deltas[e * 3 + 2]!;
      }
    }
    return out;
  });
  const names = shapes.map((s) => s.name);
  appendMorphs(geometry, names, deltas);
  return { groups: file.groups, names, matched };
}

const done = new WeakSet<BufferGeometry>();

/** Shapes whose transferred delta is exactly zero on a garment (shoes and hats skip most): kept out of its morphs. */
export const transferStats = { kept: 0, skipped: 0 };

const allZero = (values: Float32Array): boolean => {
  for (let i = 0; i < values.length; i++) if (values[i] !== 0) return false;
  return true;
};

/**
 * Gives a garment geometry the body's corrective shapes from the nearest body vertex (once per geometry). PERF11
 * (SPEC §45.11): a shape that moves no vertex of the garment is not added (a zero target adds exactly nothing, so
 * this is lossless; geometries with absolute targets keep every shape). morphSlots() reports −1 for the skipped ones.
 */
export function transferCorrectives(body: BufferGeometry, correctives: BodyCorrectives, target: BufferGeometry): void {
  if (done.has(target) || correctives.names.length === 0) return;
  done.add(target);
  const existing = new Set((target.morphAttributes.position ?? []).map((a) => a.name));
  if (correctives.names.every((n) => existing.has(n))) return;
  const sources = new Map((body.morphAttributes.position ?? []).map((a) => [a.name, a]));
  const near = nearestIndices(readPositions(body), readPositions(target), 0.12);
  const deltas = correctives.names.map((name) => {
    const src = sources.get(name);
    const out = new Float32Array(near.index.length * 3);
    if (!src) return out;
    for (let v = 0; v < near.index.length; v++) {
      const b = near.index[v]!;
      if (b < 0) continue;
      const d = near.distance[v]!;
      const fade = d <= 0.03 ? 1 : Math.max(0, 1 - (d - 0.03) / 0.09);
      out[v * 3] = src.getX(b) * fade;
      out[v * 3 + 1] = src.getY(b) * fade;
      out[v * 3 + 2] = src.getZ(b) * fade;
    }
    return out;
  });
  const absolute = (target.morphAttributes.position?.length ?? 0) > 0 && !target.morphTargetsRelative;
  const keep = correctives.names.map((_, i) => absolute || !allZero(deltas[i]!));
  const kept = keep.reduce((n, k) => n + (k ? 1 : 0), 0);
  transferStats.kept += kept;
  transferStats.skipped += keep.length - kept;
  if (kept === 0) return;
  appendMorphs(target, correctives.names.filter((_, i) => keep[i]), deltas.filter((_, i) => keep[i]));
}

/**
 * Influence slots of a mesh for morph targets added after it was created (in place: SMOOTH1's deform pass shares the
 * arrays). Returns the slot of every name (−1 when the geometry lacks it).
 */
export function morphSlots(mesh: Mesh, names: readonly string[]): Int16Array {
  const list = mesh.geometry.morphAttributes.position ?? [];
  mesh.morphTargetInfluences ??= [];
  mesh.morphTargetDictionary ??= {};
  const influences = mesh.morphTargetInfluences;
  const dict = mesh.morphTargetDictionary;
  while (influences.length < list.length) influences.push(0);
  const slots = new Int16Array(names.length).fill(-1);
  names.forEach((name, i) => {
    const index = list.findIndex((a) => a.name === name);
    if (index < 0) return;
    dict[name] = index;
    slots[i] = index;
  });
  return slots;
}

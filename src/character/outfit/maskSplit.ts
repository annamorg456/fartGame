// Body masking, strategy B (SPEC §6.4 primary): split vertices along cell borders so all three vertices of a
// triangle carry that triangle's cell. A vertex shader can then cull whole triangles per cell, and the body
// geometry (with its large morph texture) stays shared by every character.
import { BufferAttribute, BufferGeometry, type InterleavedBufferAttribute } from 'three';
import { triangleCells } from './maskIndex.ts';

type AnyAttribute = BufferAttribute | InterleavedBufferAttribute;

function gather(attribute: AnyAttribute, remap: Uint32Array): BufferAttribute {
  const source = 'isInterleavedBufferAttribute' in attribute ? (attribute as InterleavedBufferAttribute).clone() : attribute;
  const { array, itemSize, normalized } = source as BufferAttribute;
  const Ctor = array.constructor as new (length: number) => typeof array;
  const out = new Ctor(remap.length * itemSize);
  for (let i = 0; i < remap.length; i++) {
    const from = remap[i]! * itemSize;
    for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = array[from + k]!;
  }
  return new BufferAttribute(out, itemSize, normalized);
}

/**
 * Returns a new geometry whose `maskCell` attribute is constant per triangle. Morph attributes are carried over.
 * `perTriangle` overrides the triangle cells (B7: intersections of the vertices' garment sets, see cells.ts); by
 * default a triangle takes its vertices' common cell, or 0 on borders.
 */
export function splitByTriangleCell(geometry: BufferGeometry, cellAttribute: string, perTriangle?: ArrayLike<number>): BufferGeometry {
  const index = geometry.getIndex();
  const cells = geometry.getAttribute(cellAttribute);
  if (!index || !cells) throw new Error(`splitByTriangleCell needs an indexed geometry with "${cellAttribute}"`);
  const perVertex = Array.from({ length: cells.count }, (_, i) => cells.getX(i));
  const triCells = perTriangle ?? triangleCells(index.array, perVertex);

  const lookup = new Map<number, number>();
  const remap: number[] = [];
  const newCells: number[] = [];
  const newIndex = new Uint32Array(index.count);
  for (let i = 0; i < index.count; i++) {
    const vertex = index.getX(i);
    const cell = triCells[Math.floor(i / 3)]!;
    const key = vertex * 1048576 + cell;
    let target = lookup.get(key);
    if (target === undefined) {
      target = remap.length;
      lookup.set(key, target);
      remap.push(vertex);
      newCells.push(cell);
    }
    newIndex[i] = target;
  }

  const remapArray = Uint32Array.from(remap);
  const out = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (name !== cellAttribute) out.setAttribute(name, gather(attribute, remapArray));
  }
  for (const name of Object.keys(geometry.morphAttributes) as Array<keyof BufferGeometry['morphAttributes']>) {
    const list = geometry.morphAttributes[name];
    if (list) out.morphAttributes[name] = list.map((attribute) => gather(attribute, remapArray));
  }
  out.morphTargetsRelative = geometry.morphTargetsRelative;
  out.setAttribute('maskCell', new BufferAttribute(Float32Array.from(newCells), 1));
  out.setIndex(new BufferAttribute(newIndex, 1));
  for (const group of geometry.groups) out.addGroup(group.start, group.count, group.materialIndex);
  out.boundingBox = geometry.boundingBox?.clone() ?? null;
  out.boundingSphere = geometry.boundingSphere?.clone() ?? null;
  let maxCell = 0;
  for (const cell of newCells) if (cell > maxCell) maxCell = cell;
  out.userData = { ...geometry.userData, maskCellCount: maxCell + 1 };
  return out;
}

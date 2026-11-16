// Follow-up #44: bed actions rest the body by its skin (bedRest.ts) instead of the rounder torso capsules (bedAdapt.ts).
import { Bone, BufferGeometry, Float32BufferAttribute, Matrix4, MeshBasicMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { describe, expect, it } from 'vitest';
import type { Capsule } from '../character/proxy/capsules.ts';
import { bedAdaptation, edgeDrop, MATTRESS_SINK, REST_SINK, restingHeight } from './bedAdapt.ts';
import { bedRestPoints, restVertexIndices } from './bedRest.ts';
import { bedSupport } from './model.ts';

describe('bed rest points (skin, not capsules)', () => {
  const support = bedSupport('furniture.bed_double');
  const cap = (id: string, y: number, radius: number): Capsule => ({ id, a: [0.3, y, -0.1], b: [0.46, y, -0.1], radius });
  // Torso capsules reaching 6 cm under a back whose skin lies at 0.62.
  const capsules = [cap('pelvis', 0.68, 0.12), cap('spine', 0.68, 0.12), cap('chest', 0.69, 0.13)];
  const back = (y: number): Array<[number, number, number]> => [[0.38, y, 0.05], [0.38, y + 0.01, -0.2], [0.4, y + 0.03, -0.45]];

  it('rests the lowest trunk skin point REST_SINK into the mattress, whatever the capsules say', () => {
    const r = bedAdaptation({ capsules, rest: back(0.62), support, weights: { pelvis: 1, pillow: 0 } });
    expect(0.62 + r.lift).toBeCloseTo(support.top - REST_SINK, 6);
    // The capsule rule leaves this skin 5.5 cm above that (the float of follow-up #44).
    const old = bedAdaptation({ capsules, support, weights: { pelvis: 1, pillow: 0 } });
    expect(0.62 + old.lift - (support.top - REST_SINK)).toBeCloseTo(0.055, 6);
  });

  it('ignores skin off the mattress and falls back to the capsules without any over it', () => {
    const off: Array<[number, number, number]> = [[support.width / 2 + 0.05, 0.3, 0], [0, 0.2, support.length / 2 + 0.1]];
    const fallback = restingHeight({ capsules, rest: off, support });
    expect(fallback?.y).toBeCloseTo(0.56, 9);
    expect(fallback?.sink).toBe(MATTRESS_SINK);
    expect(restingHeight({ capsules, rest: [...off, ...back(0.6)], support })).toEqual({ y: 0.6, sink: REST_SINK });
    expect(restingHeight({ capsules: [], rest: off, support })).toBe(null);
  });

  it('lets skin over the rounded edge rest lower, by the edge profile', () => {
    const r = support.edgeRadius;
    expect(edgeDrop(support, 0, 0)).toBe(0);
    expect(edgeDrop(support, support.width / 2 - r - 0.01, 0)).toBe(0);
    expect(edgeDrop(support, support.width / 2, 0)).toBeCloseTo(r, 6);
    expect(edgeDrop(support, support.width / 2 + 0.001, 0)).toBe(null);
    const mid = edgeDrop(support, support.width / 2 - r / 2, 0) ?? -1;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(r / 2);
    // Buttocks on the flat top at 0.6, a thigh dipping over the edge to 0.58 1 cm from it: the buttocks carry the body.
    const edgeX = support.width / 2 - 0.01;
    const low = restingHeight({ capsules: [], rest: [[0.4, 0.6, 0], [edgeX, 0.58, 0]], support });
    expect(low?.y).toBeCloseTo(0.6, 6);
  });
});

describe('bed rest vertices', () => {
  /** A strip of vertices: x = i × 1 cm, all on y = 0; the first half skinned to the pelvis, the rest to the thigh. */
  function body(count: number): SkinnedMesh {
    const geometry = new BufferGeometry();
    const pos: number[] = [];
    const index: number[] = [];
    const weight: number[] = [];
    for (let i = 0; i < count; i++) {
      pos.push(i * 0.01, (i % 7) * 0.001, 0);
      index.push(i < count / 2 ? 0 : 1, 0, 0, 0);
      weight.push(1, 0, 0, 0);
    }
    pos.push(0, 1.8, 0); // a far vertex (thigh) so the extent is 1.8 m: cells of 4.5 cm
    index.push(1, 0, 0, 0);
    weight.push(1, 0, 0, 0);
    geometry.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
    const pelvis = new Bone();
    pelvis.name = 'pelvis';
    const thigh = new Bone();
    thigh.name = 'thigh_l';
    pelvis.add(thigh);
    const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
    mesh.add(pelvis);
    mesh.bind(new Skeleton([pelvis, thigh]));
    return mesh;
  }

  it('takes one trunk vertex per ~4.5 cm cell, never a thigh vertex, cached per geometry', () => {
    const mesh = body(60);
    const indices = restVertexIndices(mesh.geometry, (i) => mesh.skeleton.bones[i]?.name ?? '');
    // 30 trunk vertices over 29 cm: 7 cells.
    expect(indices.length).toBe(7);
    for (const i of indices) expect(i).toBeLessThan(30);
    expect(restVertexIndices(mesh.geometry, () => 'pelvis')).toBe(indices);
  });

  it('follows the posed skeleton into the target space', () => {
    const mesh = body(60);
    mesh.skeleton.bones[0]!.position.set(0, 0.5, 0);
    mesh.updateMatrixWorld(true);
    const points = bedRestPoints(mesh, new Matrix4().makeTranslation(0, -0.1, 0));
    expect(points.length).toBeGreaterThan(4);
    for (const p of points) expect(p[1]).toBeCloseTo(0.4, 1);
  });
});

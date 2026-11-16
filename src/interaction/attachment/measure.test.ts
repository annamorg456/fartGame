import { Bone, BoxGeometry, Float32BufferAttribute, Group, MeshBasicMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { measureSeatInputs } from './measure.ts';

/**
 * A 1 m tall slab skinned to a two-bone chain: the upper half to `spine_01` (trunk), the lower half to `thigh_l`
 * (a limb) hinged at 0.5 m, with a `neck_01` joint on top. Turning the thigh swings the lower half up or down.
 */
function rig(): { root: Group; body: SkinnedMesh; skeleton: Skeleton; thigh: Bone } {
  const geometry = new BoxGeometry(0.4, 1, 0.2, 10, 40, 6);
  geometry.translate(0, 0.5, 0);
  const position = geometry.getAttribute('position');
  const index: number[] = [];
  const weight: number[] = [];
  for (let i = 0; i < position.count; i++) {
    index.push(position.getY(i) >= 0.5 ? 0 : 1, 0, 0, 0);
    weight.push(1, 0, 0, 0);
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
  const spine = new Bone();
  spine.name = 'spine_01';
  spine.position.set(0, 0.5, 0);
  const thigh = new Bone();
  thigh.name = 'thigh_l';
  const neck = new Bone();
  neck.name = 'neck_01';
  neck.position.set(0, 0.5, 0);
  spine.add(thigh, neck);
  const body = new SkinnedMesh(geometry, new MeshBasicMaterial());
  body.add(spine);
  const skeleton = new Skeleton([spine, thigh, neck]);
  const root = new Group();
  root.add(body);
  root.updateMatrixWorld(true);
  body.bind(skeleton);
  return { root, body, skeleton, thigh };
}

/** Lowest skinned vertex over every vertex (optionally only the trunk half). */
function bruteLowest(body: SkinnedMesh, trunkOnly: boolean): number {
  const v = new Vector3();
  const index = body.geometry.getAttribute('skinIndex');
  let y = Infinity;
  for (let i = 0; i < body.geometry.getAttribute('position').count; i++) {
    if (trunkOnly && index.getX(i) !== 0) continue;
    y = Math.min(y, body.getVertexPosition(i, v).applyMatrix4(body.matrixWorld).y);
  }
  return y;
}

describe('seat inputs: lowest points (follow-up #44)', () => {
  it('finds the exact lowest point of the body and of the trunk, and the neck joint', () => {
    const { root, body, skeleton, thigh } = rig();
    for (const angle of [0, 0.6, -1.2, 2.4]) {
      thigh.rotation.set(0, 0, angle);
      root.position.set(0.3, 0.2, -0.1);
      root.updateMatrixWorld(true);
      const inputs = measureSeatInputs({ root, body, skeleton, markers: [] });
      // Results are in the root's parent space: the root's own offset is kept.
      expect(inputs.lowest?.[1]).toBeCloseTo(bruteLowest(body, false), 5);
      expect(inputs.trunkLowest?.[1]).toBeCloseTo(bruteLowest(body, true), 5);
      expect(inputs.neck?.[1]).toBeCloseTo(1.2, 5);
    }
  });

  it('a limb swung below the trunk is the lowest point of the body but not of the trunk', () => {
    const { root, body, skeleton, thigh } = rig();
    thigh.rotation.set(0, 0, 0);
    root.updateMatrixWorld(true);
    const straight = measureSeatInputs({ root, body, skeleton, markers: [] });
    expect(straight.lowest?.[1]).toBeCloseTo(0, 5);
    expect(straight.trunkLowest?.[1]).toBeCloseTo(0.5, 5);
    // Folded up over the trunk: the trunk's bottom edge is now the lowest point of the body.
    thigh.rotation.set(0, 0, Math.PI);
    root.updateMatrixWorld(true);
    const folded = measureSeatInputs({ root, body, skeleton, markers: [] });
    expect(folded.lowest?.[1]).toBeCloseTo(0.5, 5);
    expect(folded.trunkLowest?.[1]).toBeCloseTo(0.5, 5);
  });
});

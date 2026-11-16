// What a rope rests on in the viewport (SPEC §23.8 hose, §49.4 leash): the furniture (visible props that are not
// pranks: support heights under the rope and solid meshes it stays out of) and the body capsules near it. The three
// helpers are the gas mask runtime's (maskRuntime.ts), shared here; `RopeWorld` caches each furniture root's world box
// so a rope tests only the pieces its reach meets. That never changes the result: the solid pusher skips pieces out of
// the reach anyway, and a support ray from a rope point can only hit pieces below the reach. three.js only.
import { Box3, type Object3D, Raycaster, Vector3 } from 'three';
import type { Id, SceneDoc } from '../../document/types.ts';
import type { PushCapsule } from '../../interaction/contacts/hairPush.ts';
import { proxiesOf } from '../contacts/liveProxies.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { type SolidPush, solidPusher } from './hoseSolids.ts';

const ray = new Raycaster();
const DOWN = new Vector3(0, -1, 0);
const tmp = new Vector3();

/** The furniture a rope rests on and stays out of: visible props that are not pranks. */
export function furnitureRoots(doc: SceneDoc, exclude: ReadonlySet<Id>): Object3D[] {
  const targets: Object3D[] = [];
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'prop' || !e.visible || exclude.has(e.id) || e.prank) continue;
    const root = rootOf(e.id);
    if (root) targets.push(root);
  }
  return targets;
}

/** Furniture support heights under a rope (props only; the floor is the solver's own). Reads `targets` live. */
export function supportSampler(targets: readonly Object3D[]): (x: number, z: number, y: number) => number {
  return (x, z, y) => {
    if (!targets.length) return 0;
    ray.set(tmp.set(x, y, z), DOWN);
    ray.near = 0;
    ray.far = y + 0.01;
    ray.firstHitOnly = true;
    const hit = ray.intersectObjects(targets as Object3D[], true).find((h) => !h.object.userData.noPick);
    return hit ? hit.point.y : 0;
  };
}

/** Skips a body capsule (`proxyId` of character `characterId`) the rope may pass through. */
export type CapsuleSkip = (characterId: Id, proxyId: string) => boolean;

/** Body capsules of the visible characters whose root is within `reach` + 1.2 m of `near`, minus the skipped ones. */
export function bodyCapsules(doc: SceneDoc, near: Vector3, reach: number, skip: CapsuleSkip): PushCapsule[] {
  const out: PushCapsule[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    const runtime = characterRuntimes.get(id);
    if (e?.kind !== 'character' || !runtime || !e.visible) continue;
    const root = rootOf(id);
    if (!root || root.getWorldPosition(tmp).distanceTo(near) > reach + 1.2) continue;
    for (const p of proxiesOf(e, runtime)) {
      if (skip(id, p.id)) continue;
      out.push({ id: `${id}:${p.id}`, a: p.a, b: p.b, radius: p.radius });
    }
  }
  return out;
}

interface Piece {
  box: Box3;
  /** The root's world matrix and first child (the loaded model) when `box` was measured. */
  matrix: Float64Array;
  model: Object3D | undefined;
  children: number;
}

const sameMatrix = (a: Float64Array, b: ArrayLike<number>): boolean => {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
};

/**
 * The furniture around one rope: the pieces whose box meets the rope's reach (solids) and the pieces under it
 * (support), in document order. Each piece's world box is cached and re-measured only when its world matrix changes
 * (keyed furniture) or its model loads; the per-frame pass reuses its arrays.
 */
export class RopeWorld {
  private readonly pieces = new WeakMap<Object3D, Piece>();
  /** Pieces whose box meets the reach (solid furniture). */
  readonly near: Object3D[] = [];
  /** Pieces whose box meets the column from the floor up to the reach's top (support rays start inside the reach). */
  readonly below: Object3D[] = [];
  readonly support = supportSampler(this.below);
  private readonly column = new Box3();

  /** Picks the furniture of `doc` that `reach` (world) meets: as furnitureRoots, minus the pieces out of reach. */
  update(doc: SceneDoc, reach: Box3): void {
    this.near.length = 0;
    this.below.length = 0;
    this.column.copy(reach);
    this.column.min.y = -Infinity;
    for (const id in doc.entities) {
      const e = doc.entities[id];
      if (e?.kind !== 'prop' || !e.visible || e.prank) continue;
      const root = rootOf(id);
      if (!root) continue;
      let piece = this.pieces.get(root);
      if (!piece) {
        piece = { box: new Box3(), matrix: new Float64Array(16).fill(Number.NaN), model: undefined, children: -1 };
        this.pieces.set(root, piece);
      }
      root.updateWorldMatrix(true, false);
      const m = root.matrixWorld.elements;
      if (!sameMatrix(piece.matrix, m) || piece.children !== root.children.length || piece.model !== root.children[0]) {
        piece.box.setFromObject(root);
        piece.matrix.set(m);
        piece.children = root.children.length;
        piece.model = root.children[0];
      }
      if (piece.box.isEmpty()) continue;
      if (piece.box.intersectsBox(reach)) this.near.push(root);
      if (piece.box.intersectsBox(this.column)) this.below.push(root);
    }
  }

  /** The solid pusher over the near pieces (the hose's, follow-up #32), or undefined when none is near. */
  solids(reach: Box3): SolidPush | undefined {
    return this.near.length ? solidPusher(this.near, reach) ?? undefined : undefined;
  }
}

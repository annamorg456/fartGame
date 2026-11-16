// The leash's wrist cuffs as meshes (SPEC §49.4): a strap band (a lathe ring, 35 mm wide and 5 mm thick, rounded
// edges) with a metal D-ring on the side facing the other wrist. Built once and rebuilt only when the wearer's cuff
// radius changes; placed each frame from a centre, the forearm axis and the ring side (no allocations). three.js only.
import {
  BufferGeometry, Group, LatheGeometry, Matrix4, Mesh, type MeshStandardMaterial, TorusGeometry, Vector2, type Vector3,
} from 'three';
import type { Vec3 } from '../../interaction/pranks/gasMask/model.ts';
import { CUFF_THICK, CUFF_WIDTH, RING_RADIUS, RING_WIRE } from '../../interaction/pranks/leash/rope.ts';

/** The band's cross-section (radius, height), closed, with 40 % rounded outer corners. */
function bandProfile(r: number): Vector2[] {
  const h = CUFF_WIDTH / 2;
  const t = CUFF_THICK;
  return [
    new Vector2(r, -h), new Vector2(r + t * 0.6, -h), new Vector2(r + t, -h + t * 0.4), new Vector2(r + t, h - t * 0.4),
    new Vector2(r + t * 0.6, h), new Vector2(r, h), new Vector2(r, -h),
  ];
}

const basis = new Matrix4();
const ax = { x: 0, y: 0, z: 0 };

/** One cuff: band and D-ring in a group whose +Y is the forearm axis and +X the ring side. */
export class LeashCuff {
  readonly group = new Group();
  private readonly band: Mesh;
  private readonly ring: Mesh;
  private radius = 0;

  constructor(strap: MeshStandardMaterial, metal: MeshStandardMaterial, name: string) {
    this.band = new Mesh(new BufferGeometry(), strap);
    this.ring = new Mesh(new TorusGeometry(RING_RADIUS, RING_WIRE, 6, 16), metal);
    for (const mesh of [this.band, this.ring]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.noPick = true;
      this.group.add(mesh);
    }
    this.group.name = name;
    this.group.userData.noPick = true;
    this.group.visible = false;
  }

  /** Rebuilds the band for an inner radius (m) when it changed by more than 0.2 mm. */
  setRadius(radius: number): void {
    if (Math.abs(radius - this.radius) < 0.0002) return;
    this.radius = radius;
    this.band.geometry.dispose();
    this.band.geometry = new LatheGeometry(bandProfile(radius), 24);
    // The D-ring stands out of the band, its plane holding the forearm axis.
    this.ring.position.set(radius + CUFF_THICK + RING_RADIUS * 0.8, 0, 0);
  }

  /** Places the cuff: centre, forearm axis (unit) and ring side (unit, across the axis). */
  place(center: Vec3, axis: Vec3, side: Vec3): void {
    // z = side × axis keeps the basis right-handed (x = side, y = axis).
    ax.x = side[1] * axis[2] - side[2] * axis[1];
    ax.y = side[2] * axis[0] - side[0] * axis[2];
    ax.z = side[0] * axis[1] - side[1] * axis[0];
    basis.set(
      side[0], axis[0], ax.x, 0,
      side[1], axis[1], ax.y, 0,
      side[2], axis[2], ax.z, 0,
      0, 0, 0, 1,
    );
    this.group.quaternion.setFromRotationMatrix(basis);
    this.group.position.set(center[0], center[1], center[2]);
  }

  dispose(): void {
    this.band.geometry.dispose();
    this.ring.geometry.dispose();
  }
}

/** Copies a three.js vector into a tuple (no allocation). */
export function toVec3(v: Vector3, out: Vec3): Vec3 {
  out[0] = v.x; out[1] = v.y; out[2] = v.z;
  return out;
}

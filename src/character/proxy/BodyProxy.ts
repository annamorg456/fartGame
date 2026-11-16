// The live body proxy of one character (SPEC §28.3): capsules.ts radii (recomputed on body change) on the posed bones
// (read every call, so they follow every pose). three.js only, no React.
//   const proxy = new BodyProxy((name) => runtime.boneWorld(name));
//   proxy.setBody(entity.body, sex);
//   proxy.capsules();   // world-space capsules
import { type Object3D, Vector3 } from 'three';
import type { BodyParams, Sex } from '../body/params.ts';
import { CAPSULES, type Capsule, capsuleEnd, capsuleRadii } from './capsules.ts';

type Vec3 = [number, number, number];

export class BodyProxy {
  private radii: Record<string, number> = {};
  private readonly v = new Vector3();

  constructor(private readonly bone: (name: string) => Object3D | undefined) {}

  setBody(body: BodyParams, sex: Sex): void {
    this.radii = capsuleRadii(body, sex);
  }

  /** B17: radii measured on an imported mesh (capsule id → m) instead of the body sliders. */
  setRadii(radii: Readonly<Record<string, number>>): void {
    this.radii = { ...radii };
  }

  /** S1: one capsule's radius for the current body (stack compensation), or undefined. */
  radius(id: string): number | undefined {
    return this.radii[id];
  }

  /** World-space capsules of the current pose (bones missing from the rig are skipped). */
  capsules(): Capsule[] {
    const cache = new Map<string, Vec3 | null>();
    const joint = (name: string): Vec3 | null => {
      if (cache.has(name)) return cache.get(name) ?? null;
      const node = this.bone(name);
      const p: Vec3 | null = node ? (node.getWorldPosition(this.v), [this.v.x, this.v.y, this.v.z]) : null;
      cache.set(name, p);
      return p;
    };
    const out: Capsule[] = [];
    for (const def of CAPSULES) {
      const a = capsuleEnd(def.a, joint);
      const b = capsuleEnd(def.b, joint);
      const radius = this.radii[def.id];
      if (a && b && radius !== undefined) out.push({ id: def.id, a, b, radius });
    }
    return out;
  }
}

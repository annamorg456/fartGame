// Hollow-prop gas volumes (SPEC §37.3): the confinement source of a fart contained in a hollow prop (box space = the
// prop's local space), refreshed from the prop's world matrix whenever EventEmitters asks for it. The lid is flat (a
// constant field height) and the wisps leak out of the openings. three.js only, no React.
import { Matrix4, Vector2, Vector3, Vector4 } from 'three';
import type { Id } from '../../document/types.ts';
import { CONTAINER_LEAK, type ContainerVolume } from '../../interaction/attachment/containerGas.ts';
import type { ConfineSource } from '../../particles/systems.ts';
import { rootOf } from '../objects.ts';

const sources = new Map<Id, ConfineSource>();

/**
 * The confinement source of a hollow prop for this frame, or null while its object is not in the scene. `leak`: the
 * share that leaks out of the openings (follow-up #37: less when the farter's seat plugs the hole). `fill`
 * (follow-up #42): the gas fills the whole box and is cut at its walls.
 */
export function containerSource(propId: Id, volume: ContainerVolume, leak = CONTAINER_LEAK, fill = false): ConfineSource | null {
  const root = rootOf(propId);
  if (!root) {
    sources.delete(propId);
    return null;
  }
  let s = sources.get(propId);
  if (!s) {
    s = {
      bedFromWorld: new Matrix4(), worldFromBed: new Matrix4(), texture: null, fieldRect: new Vector4(0, 0, 1, 1),
      fieldSize: new Vector2(2, 2), fieldOn: 0, box: new Vector4(), info: new Vector3(), leakA: new Vector4(), leakB: new Vector4(),
    };
    sources.set(propId, s);
  }
  root.updateWorldMatrix(true, false);
  s.worldFromBed.copy(root.matrixWorld);
  s.bedFromWorld.copy(root.matrixWorld).invert();
  s.box.set(volume.minX, volume.maxX, volume.minZ, volume.maxZ);
  s.info.set(volume.floor, 0, leak);
  s.fieldConst = volume.ceiling;
  s.fill = fill;
  const [a, b] = volume.leaks;
  s.leakA?.set(a?.[0] ?? 0, a?.[1] ?? 0, a?.[2] ?? 0, a ? 1 : 0);
  s.leakB?.set(b?.[0] ?? 0, b?.[1] ?? 0, b?.[2] ?? 0, b ? 1 : 0);
  return s;
}

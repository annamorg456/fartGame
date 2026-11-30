// The baked lenses and the fit (engine/contactFit.ts): a part's lenses were baked with the bodies where the clips have them.
// His eyes' lens goes with the girl who is moved onto him (what he sees of her stays as it was framed, and the lens out of
// her), and a film lens that looks at him turns to where his head is now. Pure.
import { Quaternion, Vector3 } from 'three';

const ahead = new Vector3();
const was = new Vector3();
const now = new Vector3();
const turn = new Quaternion();
const none = new Quaternion();

/** How much a lens is about a point `off` degrees off its middle: all of it inside the frame, none of it well outside. */
export function aboutIt(off: number, fov: number): number {
  const x = Math.max(0, Math.min(1, (off - fov * 0.5) / (fov * 0.5)));
  return 1 - x * x * (3 - 2 * x);
}

/** Turns a lens at `eye` (its quaternion, changed) so that what it saw at `from` is seen where `to` is. */
export function turnTo(q: Quaternion, eye: Vector3, fov: number, from: Vector3, to: Vector3): void {
  was.copy(from).sub(eye);
  now.copy(to).sub(eye);
  if (was.lengthSq() < 0.01 || now.lengthSq() < 0.01) return;
  const off = (ahead.set(0, 0, -1).applyQuaternion(q).angleTo(was) * 180) / Math.PI;
  const k = aboutIt(off, fov);
  if (k <= 0) return;
  turn.setFromUnitVectors(was.normalize(), now.normalize());
  q.premultiply(none.identity().slerp(turn, k));
}

// The 0.3 s settle after a stack re-snap (SPEC §29.2, S2): a transient editor ease. When characters are re-snapped
// (removal, reorder, "Convert top to lying"), their roots blend from where they were to the new resolution over
// SETTLE_SECONDS; AttachmentSync applies it before anything above them resolves, so the whole pile settles. No React.
import type { Object3D, Quaternion, Vector3 } from 'three';
import type { Id } from '../document/types.ts';
import { settleWeight } from '../stacking/reorder.ts';
import { rootOf } from './objects.ts';
import { requestFrame } from './frames/activity.ts';

interface Settle {
  position: Vector3;
  quaternion: Quaternion;
  start: number;
}

const settles = new Map<Id, Settle>();
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

/** Captures where the characters are now; call right before dispatching the re-snap. */
export function beginStackSettle(ids: Iterable<Id>): void {
  const start = now();
  for (const id of ids) {
    const root = rootOf(id);
    if (!root) continue;
    settles.set(id, { position: root.position.clone(), quaternion: root.quaternion.clone(), start });
  }
}

/** Blends a freshly resolved root toward its settle start (no-op when none runs). */
export function applyStackSettle(id: Id, root: Object3D): void {
  const s = settles.get(id);
  if (!s) return;
  const w = settleWeight(now() - s.start);
  if (w >= 1) {
    settles.delete(id);
    return;
  }
  // PERF5: the ease runs on the wall clock: the demand loop keeps drawing until it ends.
  requestFrame();
  root.position.lerpVectors(s.position, root.position, w);
  root.quaternion.slerpQuaternions(s.quaternion, root.quaternion.clone(), w);
}

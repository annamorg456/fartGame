// W3: dinner behind her chair at the table's end (she sits sideways on the end chair, his face behind it). Its set's
// meta names where free roam picks up.
import type { LeanPosition } from './types.ts';

export const behindChair: LeanPosition = {
  id: 'behind_chair',
  set: (look) => `session-behind_chair-${look.body}`,
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'cook' },
};

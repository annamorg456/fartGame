// W3: the couch real sit (movie night): her full weight on his head on the couch. Its set's meta names where free roam
// picks up; the throw pillows under her are hidden and the fabric's baked light lifted while it plays.
import { bakedPieces } from './baked.ts';
import type { LeanPosition } from './types.ts';

export const couchSit: LeanPosition = {
  id: 'couch_sit',
  set: (look) => `session-couch_sit-${look.body}`,
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' },
  enter: bakedPieces(['living:throw_pillows_01'], ['living:fabric']),
};

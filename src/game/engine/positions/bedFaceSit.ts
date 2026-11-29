// The bed face-sit (W4; scene/stages/bed.ts bedStage, the films' "Three on his face" and the sleepovers): he lies on
// his back on the bed's north half, his face on the pillow, she sits on his face facing his feet. Its beat library
// `session-bed-<body>` (tools/gamePack/positionSets.ts); free roam picks up beside the bed (the set's meta).
import type { LeanPosition } from './types.ts';

export const bedFaceSit: LeanPosition = {
  id: 'bed_facesit',
  set: (look) => `session-bed-${look.body}`,
  after: { at: { x: 0.9, z: 1.6, yaw: -90 }, activity: 'phone' },
};

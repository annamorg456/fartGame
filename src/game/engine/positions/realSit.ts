// The real sit on the bed (E2B; scene/stages/realSit.ts BED, the films' "Face-sit challenge"): he lies across the bed at
// 35 degrees, his head at its north edge, she sits on his face the way she would sit on a seat, her feet flat on the
// floor, facing north. Its beat library `session-real_sit-<body>` (tools/gamePack/animsSeated.ts); the bed's baked duvet
// is hidden while it plays (it went through him: tools/seatedProbe.ts --position real_sit measures without it).
import { bakedPieces } from './baked.ts';
import type { LeanPosition } from './types.ts';

export const realSit: LeanPosition = {
  id: 'real_sit',
  set: (look) => `session-real_sit-${look.body}`,
  after: { at: { x: 1.1, z: 1.5, yaw: -90 }, activity: 'phone' },
  enter: bakedPieces(['bedroom:duvet'], ['bedroom:sheet', 'bedroom:frame']),
};

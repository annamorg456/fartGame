// The hip sniff (E3A; scene/stages/standing.ts, the films' standing hips-back pose): on the living room's open floor she
// stands with her hips back, facing the window, he kneels behind her with his face at her hips. Its beat library
// `session-hip-<body>` (tools/gamePack/positionSets.ts); core/stink.ts hipSniff.
import type { LeanPosition } from './types.ts';

export const hipSniff: LeanPosition = {
  id: 'hip_sniff',
  set: (look) => `session-hip-${look.body}`,
  after: { at: { x: -2.6, z: 2.9, yaw: -90 }, activity: 'tv' },
};

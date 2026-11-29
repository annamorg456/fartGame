// Hide and seek's closet (W5): she found him in the bedroom closet and kneels over him on all fours (the approved "kneel
// on all 4 farting": scene/stages/closet.ts, baked as session-closet-<body>); all fours (core/stink.ts allFours: 1.2).
// Plays all fours anywhere but the floor face-sit's rooms (there she goes on all fours on the floor). Pure.
import type { LeanPosition } from './types.ts';

export const closetPosition: LeanPosition = {
  id: 'all_fours',
  set: (look) => `session-closet-${look.body}`,
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' },
  startLine: { key: 'hide_found', fallback: 'Found you. Don\'t move.' },
};

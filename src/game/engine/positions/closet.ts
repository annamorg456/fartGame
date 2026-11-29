// Hide and seek's closet (W5): she found him in the bedroom closet and kneels over him on all fours (the approved "kneel
// on all 4 farting": scene/stages/closet.ts, baked as session-closet-<body>); all fours (core/stink.ts allFours: 1.2).
// Plays all fours anywhere but the floor face-sit's rooms (there she goes on all fours on the floor). Pure.
import type { LeanPosition } from './types.ts';
import { FOURS_ROOMS } from './floorFours.ts';

export const closetPosition: LeanPosition = {
  id: 'closet',
  position: 'all_fours',
  plays: (req) => req.position === 'all_fours' && !FOURS_ROOMS.includes(req.room ?? ''),
  set: (look) => `session-closet-${look.body}`,
  startLine: { key: 'hide_found', fallback: 'Found you. Don\'t move.' },
};

// The floor face-sit on the living room rug (E1's session, scene/stages/floor.ts): its beat library `session-<body>`;
// free roam picks up beside the rug, Sophie on the couch. The coffee table goes aside for it (engine/flow.ts, as E1).
import { himSets } from '../cast.ts';
import type { LeanPosition } from './types.ts';

export const floorFaceSit: LeanPosition = {
  id: 'floor_facesit',
  set: (look) => himSets(look).session,
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' },
};

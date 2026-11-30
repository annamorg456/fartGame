// Bedtime, both lying flat on their stomachs (the user, 2026-11-30; scene/stages/bedProne.ts): her butt as his pillow, his
// face flat on it, no duvet; and the same under the duvet, the gas trapped with him ("I guess you'll stay here all night
// then"). Their beat libraries `session-pillow-<body>` and `session-dutchflat-<body>` (tools/gamePack/positionSets.ts); the
// night's scenes before them are engine/bedScene.ts.
import { underDuvet } from './dutchOven.ts';
import type { LeanPosition } from './types.ts';

const AFTER: LeanPosition['after'] = { at: { x: 0.9, z: 1.6, yaw: -90 }, activity: 'phone' };

export const bedPillow: LeanPosition = { id: 'bed_pillow', set: (look) => `session-pillow-${look.body}`, after: AFTER };

export const dutchFlat: LeanPosition = { id: 'dutch_flat', set: (look) => `session-dutchflat-${look.body}`, after: AFTER, enter: underDuvet };

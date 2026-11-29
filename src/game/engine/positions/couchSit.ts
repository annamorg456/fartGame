// Movie night: the real sit on him on the couch (docs/work/W3-seated.md; GAME_PLAN §5): his head on the seat by its
// west end, her full weight on his face, her feet on the floor, facing the TV (the stink model's real sit, 1.7). Staged
// by scene/stages/realSit.ts, baked by `game-pack anims --only seated:couch_sit`. The couch's throw pillows are hidden
// while it plays (the old stage and the films took them away; under him they went 12 cm into his arm), and the couch's
// light lifted where their baked shadow was.
import type { LeanPosition } from './types.ts';

export const couchSit: LeanPosition = {
  id: 'couch_sit', set: 'session-couch_sit', label: 'Real sit on the couch', hide: ['living:throw_pillows_01'], lift: ['living:fabric'],
};

// Dinner behind her chair (docs/work/W3-seated.md; GAME_PLAN §5, the films' "Dinner judges"): she sits sideways on the
// chair at the table's end, eating, he is on all fours behind her, his face at her seat (the stink model's behind the
// chair, 1.0 with a low build-up). Staged by scene/stages/tableEnd.ts, baked by
// `game-pack anims --only seated:behind_chair`.
import type { LeanPosition } from './types.ts';

export const behindChair: LeanPosition = { id: 'behind_chair', set: 'session-behind_chair', label: 'Behind her chair at dinner' };

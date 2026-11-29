// The lie-down cut scene before a floor face-sit (docs/work/W6-session-place-and-bare.md §3; scene/lieDownScene.ts):
// her line while the camera is on her, before he lies down. Sophie always says the user's own line (INTRO_LINE_BY_GIRL);
// the pools carry variants per personality for the girls who come later. Smirks, never mean.
import type { FartGirlId } from '../../core/contracts.ts';
import type { LinePools } from './types.ts';

/** A girl's own intro line (the user's words for Sophie: "lay down, i've got a few for you"), before any pool. */
export const INTRO_LINE_BY_GIRL: Partial<Record<FartGirlId, string>> = {
  sophie: 'Lay down, I\'ve got a few for you.',
};

export const INTRO_LINES: LinePools = {
  lie_down: {
    teaser: [
      'Lay down, I\'ve got a few for you.',
      'Lie down for me. I saved a few.',
      'On the floor, you. I\'ve got a few lined up.',
    ],
    chaotic: [
      'Floor. Now. I\'ve got a whole storm for you.',
      'Lie down, lie down! I\'ve been saving these.',
      'Down you go. Don\'t ask questions.',
    ],
    competitive: [
      'Lay down. Let\'s see how long you last.',
      'On your back. I\'ve got a few, and I\'m not going easy.',
      'Lie down. I\'ve got a few, and you won\'t beat them.',
    ],
    shy: [
      'Um... could you lay down? I\'ve got a few for you.',
      'Lie down? I... saved a few. For you.',
      'If you lay down... I have a few. Is that okay?',
    ],
  },
};

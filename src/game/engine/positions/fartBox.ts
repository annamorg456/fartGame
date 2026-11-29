// The fart box (W5): his head in the glass box in the bedroom, her on its lid (scene/stages/box.ts, baked as
// session-box-<body>); weak farts that build up in the box (core/stink.ts fartBox: 0.6, build-up 0.6). Pure.
import type { LeanPosition } from './types.ts';

export const fartBoxPosition: LeanPosition = {
  id: 'fart_box',
  set: (look) => `session-box-${look.body}`,
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' },
  startLine: { key: 'box_start', fallback: 'Head in. I\'ll sit on the lid.' },
};

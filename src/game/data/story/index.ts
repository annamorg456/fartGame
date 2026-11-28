// Every story beat in story order (chapters 1 to 5). core/story/story.ts plays the first ready one of the chapter.
import { BEATS_1_2 } from './beats1.ts';
import { BEATS_3_5 } from './beats2.ts';
import type { Beat } from './types.ts';

export const BEATS: readonly Beat[] = [...BEATS_1_2, ...BEATS_3_5];

export const beatById = (id: string): Beat | undefined => BEATS.find((b) => b.id === id);

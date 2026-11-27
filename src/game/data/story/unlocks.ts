// What each chapter opens (docs/GAME_PLAN.md §5 "positions unlock with mood and the story", §9): flags the director's
// cards check ('sit:<situation>', 'pos:<position>', 'req:<request>', 'girl:<id>', 'guy:<id>'). The story grants a
// chapter's list when the chapter opens (core/story). Pure data.
import type { ChapterId } from '../../core/contracts.ts';

export const CHAPTER_UNLOCKS: Readonly<Record<Exclude<ChapterId, 'free'>, readonly string[]>> = {
  1: ['sit:want_more', 'sit:floor_rest', 'pos:floor_facesit', 'pos:hip_sniff', 'sit:passing_fart', 'sit:dinner', 'pos:behind_chair', 'sit:bedtime',
    'pos:bed_facesit', 'req:guess_food'],
  2: ['girl:kiki', 'girl:elena', 'girl:maya', 'sit:movie_night', 'pos:couch_sit', 'sit:seat_war', 'sit:trio', 'pos:dutch_oven', 'sit:dare',
    'sit:hide_seek', 'pos:all_fours', 'req:sniff_challenge', 'req:laundry_roulette', 'req:hide_seek', 'req:truth_dare', 'phone'],
  3: ['sit:gaming', 'pos:seat_box', 'sit:board_game', 'pos:fart_box', 'pos:real_sit', 'req:box_roulette', 'guy:luca'],
  4: ['req:contest_training', 'req:smell_clinic', 'sit:contest', 'sit:clinic', 'sit:duel', 'guy:marco'],
  5: ['pos:gas_mask', 'sit:finale'],
};

/** Every flag of the chapters up to `chapter` (free play: all of them). */
export function unlocksUpTo(chapter: ChapterId): string[] {
  const n = chapter === 'free' ? 5 : chapter;
  const out: string[] = [];
  for (let i = 1; i <= n; i++) out.push(...CHAPTER_UNLOCKS[i as 1 | 2 | 3 | 4 | 5]);
  return out;
}

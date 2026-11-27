// The five chapters and their goals (docs/GAME_PLAN.md §9): a chapter moves on when its goals are met and its closing
// beat has played, not on a fixed day. Counters count from the chapter's start (core/progress.ts).
import type { Chapter } from './types.ts';

export const CHAPTERS: readonly Chapter[] = [
  {
    id: 1, title: 'Home', blurb: 'You, Sophie, and your sister Chiara who just moved in "for a while".',
    goals: [
      { id: 'pov', label: 'Look through his eyes (V)', check: { count: 'pov', at: 1 } },
      { id: 'feed', label: 'Feed Sophie', check: { count: 'fed:sophie', at: 1 } },
      { id: 'sniff', label: 'Sniff one of Sophie\'s', check: { count: 'sniff', at: 1 } },
      { id: 'faint', label: 'Pass out for the first time', check: { count: 'faint', at: 1 } },
      { id: 'walk_in', label: 'Get caught by Chiara', check: { flag: 'ch1_walk_in' } },
    ],
  },
  {
    id: 2, title: 'Chiara\'s friends', blurb: 'Kiki, Elena and Maya come over. Then the sleepover.',
    goals: [
      { id: 'meet_kiki', label: 'Meet Kiki', check: { flag: 'met:kiki' } },
      { id: 'meet_elena', label: 'Meet Elena', check: { flag: 'met:elena' } },
      { id: 'meet_maya', label: 'Meet Maya', check: { flag: 'met:maya' } },
      { id: 'friend_session', label: 'A session with one of the friends', check: { count: 'session_friend', at: 1 } },
      { id: 'sleepover', label: 'Survive the sleepover (you won\'t)', check: { flag: 'ch2_sleepover' } },
    ],
  },
  {
    id: 3, title: 'Game night', blurb: 'The gaming chair, the seat box, the board game on faces, and Luca.',
    goals: [
      { id: 'seat_box', label: 'Spend a match in the seat box', check: { count: 'session:seat_box', at: 1 } },
      { id: 'board_game', label: 'Board game night with Luca', check: { flag: 'ch3_board_game' } },
      { id: 'fart_box', label: 'Try the fart box', check: { count: 'session:fart_box', at: 1 } },
      { id: 'faints', label: 'Pass out three times', check: { count: 'faint', at: 3 } },
    ],
  },
  {
    id: 4, title: 'The trials', blurb: 'Contest training, the smell clinic, a tolerance duel, the contest.',
    goals: [
      { id: 'training', label: 'Help with contest training', check: { count: 'req:contest_training', at: 1 } },
      { id: 'clinic', label: 'Visit the smell clinic', check: { count: 'req:smell_clinic', at: 1 } },
      { id: 'duel', label: 'Win or lose a tolerance duel', check: { flag: 'ch4_duel' } },
      { id: 'contest', label: 'Judge the contest', check: { flag: 'ch4_contest' } },
    ],
  },
  {
    id: 5, title: 'The championship', blurb: 'Everyone, every position, and the gas mask with the hose.',
    goals: [
      { id: 'faints', label: 'Pass out four times', check: { count: 'faint', at: 4 } },
      { id: 'every_girl', label: 'A session with each of the four', check: { each: ['session_with:sophie', 'session_with:kiki', 'session_with:elena', 'session_with:maya'], at: 1 } },
      { id: 'finale', label: 'The finale', check: { flag: 'ch5_finale' } },
    ],
  },
];

export const chapterById = (id: number): Chapter | undefined => CHAPTERS.find((c) => c.id === id);

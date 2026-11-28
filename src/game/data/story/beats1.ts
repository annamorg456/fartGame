// The story beats of chapters 1 and 2 (docs/GAME_PLAN.md §9): talk scenes with when they play, what they start and what
// they change. Chiara connects the story and leaves when anything starts; she never takes part.
import type { Beat } from './types.ts';

const YES_NO = [{ id: 'yes', label: 'Yes.' }, { id: 'no', label: 'Not now.' }] as const;

export const BEATS_1_2: readonly Beat[] = [
  // ---- Chapter 1: Home ----
  {
    id: 'ch1_intro', chapter: 1, needs: {}, room: 'kitchen',
    lines: [
      { who: 'sophie', text: 'So. Your sister is staying with us for a while.' },
      { who: 'chiara', text: 'Two weeks. Maybe three. My flat has a "water situation". Don\'t make it weird.' },
      { who: 'sophie', text: 'Me? Make it weird? Never.' },
      { who: 'chiara', text: 'I mean it. I\'ve heard things through the walls before. At the old place.' },
      { who: 'sophie', text: 'Then get good headphones. Babe, I\'m starving. Feed me and maybe I\'ll be nice to you later.' },
    ],
    flags: ['sit:want_more', 'pos:floor_facesit', 'sit:passing_fart', 'pos:hip_sniff'],
  },
  {
    id: 'ch1_walk_in', chapter: 1, needs: { counts: { faint: 1 } }, room: 'living',
    lines: [
      { who: 'chiara', text: 'Hey, have either of you seen my char... oh.' },
      { who: 'chiara', text: '...I\'m going to pretend I didn\'t see this.' },
      { who: 'sophie', text: 'Hi, Chiara.' },
      { who: 'chiara', text: 'Don\'t "hi Chiara" me. He\'s asleep on the rug with a smile. Ugh. I\'m out.' },
      { who: 'sophie', text: 'She\'ll get used to it. You\'re waking up, good. Dinner later? I\'m cooking. You\'re kneeling.' },
    ],
    flags: ['ch1_walk_in', 'sit:floor_rest', 'sit:dinner', 'pos:behind_chair', 'sit:bedtime', 'pos:bed_facesit', 'req:guess_food'],
  },
  {
    id: 'ch1_dinner', chapter: 1, needs: { after: ['ch1_walk_in'], hours: [18, 21.5], home: ['sophie'] }, room: 'kitchen',
    lines: [
      { who: 'sophie', text: 'Dinner\'s ready. I made a huge curry and I ate most of it.' },
      { who: 'sophie', text: 'You eat later. Now you kneel behind my chair. Deal?' },
    ],
    choices: YES_NO,
    then: { ask: true, session: { situation: 'dinner', position: 'behind_chair', girls: ['sophie'] } },
  },
  {
    id: 'ch1_end', chapter: 1, needs: { allGoals: true, hours: [17, 23], home: ['chiara'] }, room: 'living',
    lines: [
      { who: 'chiara', text: 'Okay. Announcement. My friends are coming over. Kiki, Elena and Maya.' },
      { who: 'chiara', text: 'Be normal. Please. Don\'t pass out in the hallway. Don\'t sniff anyone.' },
      { who: 'sophie', text: 'Your friends? The ones from the gym? Oh, this will be fun.' },
      { who: 'chiara', text: 'It will NOT be fun. It will be a normal evening. I\'m already regretting this.' },
    ],
    advance: 2,
  },
  // ---- Chapter 2: Chiara's friends ----
  {
    id: 'ch2_friends', chapter: 2, needs: { hours: [16, 21], home: ['chiara'] }, room: 'entrance',
    lines: [
      { who: 'chiara', text: 'They\'re here. Remember: normal.' },
      { who: 'kiki', text: 'HI. Okay. Nice house. Where\'s the fridge? I\'m opening the fridge.' },
      { who: 'elena', text: 'So you\'re the one Sophie talks about. You don\'t look that tough.' },
      { who: 'maya', text: 'Hi... sorry. Hi. Nice to meet you.' },
      { who: 'sophie', text: 'Girls, this is my boyfriend. He has a... talent. Ask him about it.' },
      { who: 'chiara', text: 'Do NOT ask him about it. I\'ll be in my room.' },
    ],
    then: { visit: ['kiki', 'elena', 'maya'] },
    flags: ['met:kiki', 'met:elena', 'met:maya'],
  },
  {
    id: 'ch2_kiki', chapter: 2, needs: { after: ['ch2_friends'], hours: [12, 23], home: ['kiki'] }, room: 'living',
    lines: [
      { who: 'kiki', text: 'Sophie told me you sniff. Like, on purpose. Is that true?' },
      { who: 'kiki', text: 'Prove it. Right now. Hip. Go.' },
    ],
    choices: YES_NO,
    then: { ask: true, session: { situation: 'passing_fart', position: 'hip_sniff', girls: ['kiki'] } },
  },
  {
    id: 'ch2_sleepover', chapter: 2, needs: { goals: ['friend_session'], hours: [21, 2] }, room: 'bedroom',
    lines: [
      { who: 'chiara', text: 'Sleepover tonight. My friends, my rules. You sleep wherever they put you.' },
      { who: 'chiara', text: 'I\'ll be in the far room. Far, far room. With earplugs. Goodnight forever.' },
      { who: 'elena', text: 'Rules: whoever falls asleep first gets sat on.' },
      { who: 'maya', text: 'He\'s... already lying down.' },
      { who: 'kiki', text: 'Scoot over. No, the other way. Face up. Ready?' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki', 'elena', 'maya'], ask: true, session: { situation: 'bedtime', position: 'bed_facesit', girls: ['kiki', 'elena', 'maya'] } },
    flags: ['ch2_sleepover'],
  },
  {
    id: 'ch2_end', chapter: 2, needs: { allGoals: true, hours: [9, 21] }, room: 'living',
    lines: [
      { who: 'kiki', text: 'That sleepover was legendary. My back hurts. Your face must hurt more.' },
      { who: 'kiki', text: 'Game night next week. Here. I\'m bringing Luca. He thinks he\'s tough. He is not.' },
      { who: 'sophie', text: 'A second victim? I like it.' },
    ],
    advance: 3,
  },
];

// The story beats of chapters 3 to 5 (docs/GAME_PLAN.md §9): game night and Luca, the trials and Marco, the
// championship and the gas mask. The guys never fart; they take them or judge them.
import type { Beat } from './types.ts';

const YES_NO = [{ id: 'yes', label: 'Yes.' }, { id: 'no', label: 'Not now.' }] as const;

export const BEATS_3_5: readonly Beat[] = [
  // ---- Chapter 3: Game night ----
  {
    id: 'ch3_gaming', chapter: 3, needs: { hours: [14, 23] }, room: 'gameroom',
    lines: [
      { who: 'kiki', text: 'I brought my gaming chair. The one with the hole in the seat. Don\'t ask.' },
      { who: 'kiki', text: 'There\'s a box under it. Your head goes in the box. I play ranked for an hour.' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki'], ask: true, session: { situation: 'gaming', position: 'seat_box', girls: ['kiki'] } },
  },
  {
    id: 'ch3_board_game', chapter: 3, needs: { after: ['ch3_gaming'], hours: [17, 23] }, room: 'living',
    lines: [
      { who: 'kiki', text: 'This is Luca. Luca, this is the other table.' },
      { who: 'luca', text: 'I\'ve heard about you. Honestly? I can take more than you.' },
      { who: 'elena', text: 'We\'ll see about that. Board game night: the board goes on your faces. Both of you. On the floor.' },
      { who: 'sophie', text: 'Every time someone loses a turn, someone sits. Rules are rules.' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki', 'elena'], ask: true, session: { situation: 'board_game', position: 'floor_facesit', girls: ['kiki', 'elena'], guys: ['luca'] } },
    flags: ['ch3_board_game'],
  },
  {
    id: 'ch3_fart_box', chapter: 3, needs: { after: ['ch3_gaming'], hours: [11, 22] }, room: 'living',
    lines: [
      { who: 'elena', text: 'I built something. A box. Your head goes in, I sit on top. It keeps all of it in.' },
      { who: 'elena', text: 'Physics. Or chemistry. Either way, you lose.' },
    ],
    choices: YES_NO,
    then: { visit: ['elena'], ask: true, session: { situation: 'floor_rest', position: 'fart_box', girls: ['elena'] } },
  },
  {
    id: 'ch3_end', chapter: 3, needs: { allGoals: true, hours: [10, 22] }, room: 'living',
    lines: [
      { who: 'elena', text: 'So. There\'s a contest. A real one. Whoever does the stinkiest fart wins.' },
      { who: 'elena', text: 'We need to train. And a guy to judge. And a guy to train on. That\'s you.' },
      { who: 'chiara', text: 'I am not involved. I am not involved in any way. I\'m just the one who told them about it.' },
    ],
    advance: 4,
  },
  // ---- Chapter 4: The trials ----
  {
    id: 'ch4_intro', chapter: 4, needs: { hours: [11, 21] }, room: 'living',
    lines: [
      { who: 'chiara', text: 'They need training for the contest. Apparently you\'re the equipment. I\'m leaving.' },
      { who: 'elena', text: 'My cousin Marco will judge the real thing. He owns a clipboard. He\'s very serious.' },
      { who: 'elena', text: 'So there is this game where who does the stinkiest fart wins, and we need training before doing it on the judge. Can you help?' },
    ],
    choices: YES_NO,
    then: { visit: ['elena', 'kiki'], ask: true, request: 'contest_training' },
  },
  {
    id: 'ch4_clinic', chapter: 4, needs: { after: ['ch4_intro'], hours: [10, 20] }, room: 'bedroom',
    lines: [
      { who: 'maya', text: 'I\'m doing a nursing course. Kind of. Can I practise on you?' },
      { who: 'maya', text: 'It\'s a smell clinic. Tolerance tests. It\'ll make your nose stronger. Probably.' },
    ],
    choices: YES_NO,
    then: { visit: ['maya', 'elena'], ask: true, request: 'smell_clinic' },
  },
  {
    id: 'ch4_duel', chapter: 4, needs: { after: ['ch4_intro'], hours: [15, 23] }, room: 'living',
    lines: [
      { who: 'luca', text: 'You and me. Side by side on the floor. Whoever passes out first loses.' },
      { who: 'kiki', text: 'I\'m on Luca. Sophie\'s on you. Same farts, same time. Fair fight.' },
      { who: 'sophie', text: 'Don\'t let me down, babe.' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki'], ask: true, session: { situation: 'duel', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'], mode: 'duel' } },
    flags: ['ch4_duel'],
  },
  {
    id: 'ch4_contest', chapter: 4, needs: { goals: ['training', 'clinic'], hours: [17, 23] }, room: 'living',
    lines: [
      { who: 'marco', text: 'Contestants. I will be fair. Harsh, but fair. The subject will lie on the floor.' },
      { who: 'marco', text: 'You rate each one. I rate each one. We compare. Begin.' },
      { who: 'elena', text: 'I\'ve been eating eggs for two days. Nobody stands a chance.' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki', 'elena', 'maya'], ask: true, session: { situation: 'contest', position: 'floor_facesit', girls: ['kiki', 'elena', 'maya'], guys: ['marco'], mode: 'rate' } },
    flags: ['ch4_contest'],
  },
  {
    id: 'ch4_end', chapter: 4, needs: { allGoals: true, hours: [10, 22] }, room: 'kitchen',
    lines: [
      { who: 'chiara', text: 'The girls want a championship now. Everyone. Every position. A whole weekend.' },
      { who: 'chiara', text: 'I\'ll be at a friend\'s place. In another city. Possibly another country.' },
      { who: 'sophie', text: 'Championship week. Eat well, sleep well, smell well.' },
    ],
    advance: 5,
  },
  // ---- Chapter 5: The championship ----
  {
    id: 'ch5_intro', chapter: 5, needs: { hours: [9, 20] }, room: 'living',
    lines: [
      { who: 'elena', text: 'Rules of the championship: every one of us gets a session with you. Every position is fair game.' },
      { who: 'maya', text: 'And at the end... the mask. With the hose. I made it myself.' },
      { who: 'kiki', text: 'Feed us well, champ.' },
    ],
  },
  {
    id: 'ch5_finale', chapter: 5, needs: { goals: ['faints', 'every_girl'], hours: [19, 24] }, room: 'living',
    lines: [
      { who: 'sophie', text: 'This is it. The finale. Mask on, babe.' },
      { who: 'maya', text: 'The hose goes from the mask to... the seat. We take turns on the seat.' },
      { who: 'elena', text: 'All four of us. One mask. Breathe deep.' },
      { who: 'kiki', text: 'For the championship!' },
    ],
    choices: YES_NO,
    then: { visit: ['kiki', 'elena', 'maya'], ask: true, session: { situation: 'finale', position: 'gas_mask', girls: ['sophie', 'kiki', 'elena', 'maya'] } },
    flags: ['ch5_finale'],
  },
  {
    id: 'ch5_end', chapter: 5, needs: { allGoals: true }, room: 'living',
    lines: [
      { who: 'sophie', text: 'You did it. You passed out for all of us. I\'m weirdly proud.' },
      { who: 'chiara', text: 'I\'m back. Is it over? Please tell me it\'s over.' },
      { who: 'kiki', text: 'Over? It\'s never over. Same time tomorrow?' },
      { who: 'sophie', text: 'Same time tomorrow.' },
    ],
    advance: 'free',
  },
];

// The sister's lines (docs/GAME_PLAN.md §2, §9): she connects the story (invites friends, sets up the sleepover and
// the contest, comments) and leaves the room when something starts. She never takes part. Deadpan.
import type { LinePools } from './types.ts';

export const SISTER_LINES: LinePools = {
  greet: { sister: ['Morning. Don\'t talk to me before coffee.', 'Oh, it\'s you. Hi.', 'Hey. Have you seen my charger?', 'You look tired. Weird night?'] },
  talk: {
    sister: [
      'I\'m only here until my flat is fixed. Two weeks. Maybe three.', 'Sophie is way too nice to you, you know that?',
      'Kiki keeps asking if she can come over. I said maybe. Don\'t make it weird.', 'The walls in this house are very thin. Just saying.',
      'I am not cleaning the living room rug. Whatever happens on it.',
    ],
  },
  fed: { sister: ['Oh. Thanks. Weirdly thoughtful of you.', 'Food? For me? Who are you and what did you do with my brother?', 'Thanks. Don\'t expect a hug.'] },
  fed_favourite: { sister: ['{food}! Okay, you\'re forgiven for everything this week.', 'You remembered. Fine. You\'re a good brother. Today.', 'My favourite. I\'ll tell my friends you\'re not that bad.'] },
  refused: { sister: ['{food}? I\'m not eating that. Ever.', 'You know I hate {food}. Since we were kids.', 'Nice try. No.'] },
  sister_out: {
    sister: ['Ugh. I\'m out. Don\'t call me.', 'Nope. Nope nope nope. I\'m leaving.', 'I did NOT need to see that. Bye.', 'I\'ll be in my room. With headphones. Forever.', 'Every time. Every single time. Out.'],
  },
  walk_in: { sister: ['...I\'m going to pretend I didn\'t see this.', 'Is he asleep? Is he... okay, I don\'t want to know.', 'Unbelievable. I\'m getting a lock for my door.'] },
  invite: {
    sister: ['I invited Kiki, Elena and Maya over. Be normal. Please.', 'My friends are coming. If anything weird happens, I wasn\'t here.', 'The girls are dropping by later. Try not to pass out in the hallway.'],
  },
  invite_more: { sister: ['I\'m in a good mood, so I asked one more friend. You\'re welcome. I think.', 'I told Maya to come too. She\'s shy. Be nice.'] },
  sleepover: { sister: ['Sleepover tonight. My friends, my rules. You sleep wherever they put you.', 'The girls are staying the night. I\'ll be in the far room. Far, far room.'] },
  contest: { sister: ['So my friends want to do a contest. A smell contest. And they want a judge. I\'m not judging.', 'They need training for the contest. Apparently you\'re the equipment. I\'m leaving.'] },
  comment_faint: { sister: ['I heard a thud. Was that you again?', 'You\'re very pale. Drink some water.', 'You fainted again, didn\'t you? Sophie told me. Proudly.'] },
  phone: { sister: ['I put the delivery app on your phone. Order stuff. It\'s free, it\'s Sophie\'s account.', 'Order food on the app if the fridge is empty. Don\'t say I never help.'] },
};

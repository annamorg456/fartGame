// Going bare in a session (core/bareAsk.ts; docs/GAME_FEEDBACK.md 7): the girl on him asks whether her underwear (or
// what she wears) comes off once his meter passes 40 ("bare_ask"), once more around 80 if he kept them on
// ("bare_ask_again"), and answers his choice ("bare_off", "bare_keep"). Smirks, never mean. Per personality.
import type { LinePools } from './types.ts';

export const BARE_LINES: LinePools = {
  bare_ask: {
    teaser: [
      'Getting warm down there... should these come off?',
      'These are kind of in the way. Want them off?',
      'You\'re doing so well. Should I take these off?',
    ],
    chaotic: [
      'Okay, hot take: these should come off. On or off? Quick!',
      'It\'s a sauna down there. These: on or off?',
      'New rule. Wait, no, you decide. These stay or go?',
    ],
    competitive: [
      'You\'re holding up. Let\'s see how long you last without these. Off?',
      'Bet you can\'t handle it with these off. Want to find out?',
      'Round two is harder. Keep these on, or do you want the real thing?',
    ],
    shy: [
      'Um... it\'s getting warm. Should I... take these off?',
      'Would it be okay if these came off? Only if you want.',
      'I could take these off. If you want. Or not. Your call.',
    ],
  },
  bare_ask_again: {
    teaser: ['Still sure about these? Last chance.', 'You\'re almost gone. One more time: should these come off?', 'They\'re still on. Want to change your mind?'],
    chaotic: ['Asking again because I\'m impatient: off?', 'Final offer! These, off? Say off.', 'Okay okay okay. Second ask. Off?'],
    competitive: ['Last chance to go all in. On or off?', 'You\'re nearly out. Want to go out with these off?', 'Final round. Do these stay, or are you brave?'],
    shy: ['Um... I\'ll ask once more. Should these come off?', 'Sorry... last time, I promise. Off?', 'Is it okay now? Should these... come off?'],
  },
  bare_off: {
    teaser: ['Good answer.', 'Mm. I hoped you\'d say that.', 'Hold still, then.'],
    chaotic: ['Freedom!', 'Yes! Off they go.', 'Gone. Bye-bye, these.'],
    competitive: ['Now it\'s a real fight.', 'Brave. We\'ll see.', 'Okay. No holding back now.'],
    shy: ['Okay... hold still.', 'Okay. Here goes.', 'Okay... just a second.'],
  },
  bare_keep: {
    teaser: ['Suit yourself. They stay. For now.', 'Fine. They stay on.', 'Okay, okay. On they stay.'],
    chaotic: ['Boo. Fine. They stay.', 'Your loss. Or your win. They stay.', 'Sensible. Boring, but sensible.'],
    competitive: ['Playing it safe? Okay.', 'Fine. Still winning.', 'Cautious. Noted.'],
    shy: ['Okay. That\'s fine. Really.', 'Okay, they stay on.', 'Okay. I like them on too.'],
  },
};

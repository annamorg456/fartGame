// What she says round a fart in free roam (core/roamFartPlan.ts): before it (a "sorry", or her tummy first), after a
// sneaky one or a lifted leg, and as she gets up from her seat for his nose.
import type { LinePools } from './types.ts';

export const ROAM_FART_LINES: LinePools = {
  fart_sorry: {
    teaser: ['Sorry, I need to let one go.', 'Hold on. This one\'s not staying in.', 'Don\'t mind me... I have to.', 'You might want to come closer. Or run.', 'Excuse me in advance.'],
    chaotic: ['Sorry! Need to let one go. Right now.', 'Nobody panic. I\'m about to.', 'Okay it\'s happening. It\'s happening!', 'Clear the area. Or don\'t!'],
    competitive: ['Sorry. Can\'t hold this one.', 'Heads up. Big one.', 'Time it.', 'This one needs to get out. Pay attention.'],
    shy: ['Sorry... I need to let one go.', 'Um, don\'t listen for a second.', 'I can\'t hold it... sorry.', 'Please pretend you didn\'t hear this.'],
  },
  fart_tummy: {
    teaser: ['Mm. My tummy hurts...', 'Those beans are talking to me.', 'My stomach is so tight right now.', 'Ugh, I\'m so bloated. Guess who that\'s bad news for.'],
    chaotic: ['My tummy hurts. It\'s making whale noises.', 'Something is moving in there. I can feel it moving.', 'My stomach hurts, I ate like an animal.'],
    competitive: ['My stomach\'s cramping. Too much protein.', 'Ow. There\'s a lot of pressure in there.', 'My tummy hurts. Good sign for me. Bad sign for you.'],
    shy: ['My tummy hurts a little...', 'Ow... I think I need to... never mind.', 'My stomach feels really full.'],
  },
  /** After a sneaky one. */
  fart_innocent: {
    teaser: ['What? I didn\'t say anything.', 'Why are you looking at me like that?', 'Must have been the couch.'],
    chaotic: ['What? Nothing. Who said something?', 'That was the couch. The couch is gross.', 'I deny everything.'],
    competitive: ['Silent. Doesn\'t mean weak.', 'You\'ll notice in three, two...', 'Nothing happened. Yet.'],
    shy: ['I didn\'t do anything...', 'Um. It\'s warm in here, isn\'t it?', 'Please don\'t come closer.'],
  },
  /** After a lifted leg or a pushed-out one. */
  fart_proud: {
    teaser: ['Ahh. Much better.', 'That one had your name on it.', 'Come and get it before it\'s gone.'],
    chaotic: ['WOO. Did you hear that?', 'Leg up for extra power. Science.', 'Ten out of ten, no notes.'],
    competitive: ['Textbook.', 'Clean release. Come check.', 'That\'s a podium one.'],
    shy: ['Oh wow. That was... a lot.', 'Sorry! It just came out.', 'That felt... better, actually.'],
  },
  /** She farted in her seat and he comes to smell: she gets up with it still on her. */
  sniff_rise: {
    teaser: ['Oh, you want it fresh? It\'s all still on me. Come here.', 'Here, I\'ll get up for you. Don\'t waste it.', 'It\'s still warm. Nose out.'],
    chaotic: ['You\'re really doing it! Okay, okay, standing up!', 'Fresh from the couch. Dig in!', 'It\'s all stuck to my butt, go!'],
    competitive: ['Up I get. Let\'s see if you can take it.', 'It soaked right in. Your problem now.', 'Good. Score it up close.'],
    shy: ['You want to... okay. I\'ll stand up.', 'It\'s still on me. I\'m so sorry.', 'Um, here. Be quick?'],
  },
};

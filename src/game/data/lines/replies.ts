// His replies in a talk (docs/GAME_FEEDBACK.md 2 and 8): a set per kind of line she just said, so the choices fit it
// (a greeting gets greeting replies, "I'm starving" gets food replies, a gassy teaser gets gas replies, the storm
// warning gets the user's "Don't worry, I won't get mad at a bit of gas" and the like). Each reply says where the talk
// goes next. core/talk.ts picks three from a set (the first `keep` always among them), so they vary from talk to talk.
import type { ReplySet } from '../../core/talk.ts';

export const REPLIES: Readonly<Record<string, ReplySet>> = {
  // She greeted him.
  greet: {
    keep: 0,
    options: [
      { label: 'How\'s your day going?', next: 'day' },
      { label: 'You look good today.', next: 'compliment' },
      { label: 'Missed you, you know.', next: 'compliment' },
      { label: 'Up to no good, I see.', next: 'tease' },
      { label: 'Hungry? I could get you something.', next: 'food' },
    ],
  },
  // She is hungry.
  hungry: {
    keep: 0,
    options: [
      { label: 'I\'ll get you something from the fridge.', next: 'food' },
      { label: 'What are you craving?', next: 'food' },
      { label: 'You\'re always hungry.', next: 'tease' },
      { label: 'Feeding you is a dangerous game.', next: 'tease' },
      { label: 'How was your day, apart from starving?', next: 'day' },
    ],
  },
  // She is in a good mood.
  happy: {
    keep: 0,
    options: [
      { label: 'You look really good today.', next: 'compliment' },
      { label: 'What\'s got you smiling?', next: 'day' },
      { label: 'Careful, I could get used to this.', next: 'tease' },
      { label: 'That smile is suspicious.', next: 'tease' },
      { label: 'Want me to get you a snack?', next: 'food' },
    ],
  },
  // She hinted that gas is coming (the talk goes straight to the storm).
  gassy: {
    keep: 0,
    options: [
      { label: 'Uh oh. Should I be worried?', next: 'storm' },
      { label: 'Is that a warning or an invitation?', next: 'storm' },
      { label: 'Bring it on.', next: 'storm' },
      { label: 'Something you want to tell me?', next: 'storm' },
      { label: 'I\'m not going anywhere.', next: 'storm' },
      { label: 'Let\'s talk about something else.', next: 'day' },
      { label: 'Maybe eat something lighter next time.', next: 'tease' },
    ],
  },
  // The sister (never about gas, never about her looks).
  sister: {
    keep: 0,
    options: [
      { label: 'How\'s the flat hunt going?', next: 'day' },
      { label: 'Glad you\'re staying with us.', next: 'compliment' },
      { label: 'Need anything? Food?', next: 'food' },
      { label: 'You\'ve taken over the bathroom, you know.', next: 'tease' },
    ],
  },
  // Her storm warning: the user's line always among the replies.
  storm: {
    keep: 1,
    options: [
      { label: 'Don\'t worry, I won\'t get mad at a bit of gas.', next: 'storm_ok' },
      { label: 'Let it out, I don\'t mind.', next: 'storm_ok' },
      { label: 'Go ahead, I\'m ready.', next: 'storm_ok' },
      { label: 'It\'s fine, it\'s natural. Let it go.', next: 'storm_ok' },
      { label: 'Do your worst.', next: 'storm_dare' },
      { label: 'Wait, right here? ...Okay, fine.', next: 'storm_ok' },
      { label: 'Can you hold it for later?', next: 'storm_hold' },
      { label: 'Not now, I just ate.', next: 'storm_hold' },
    ],
  },
  // After her second line with no storm: how he ends the talk.
  close: {
    keep: 0,
    options: [
      { label: 'I\'ll let you get back to it.', next: 'bye' },
      { label: 'Later.', next: 'bye' },
      { label: 'Catch you in a bit.', next: 'bye' },
      { label: 'I\'ll be around.', next: 'bye' },
    ],
  },
};

// The talk cycle's lines (docs/GAME_FEEDBACK.md 2 and 8, the user, 2026-11-29): what she answers to each kind of reply
// he gives, the "storm coming" warning before she gets up and farts, and her last word right before it. Per
// personality, several lines each (core/director/lines.ts never repeats one back to back). {food} is her favourites.
// Deadpan, teasing, never mean. The sister has her own (she never farts, so she has no storm lines).
import type { LinePools } from './types.ts';

export const TALK_LINES: LinePools = {
  /** He asked about her day / what has her smiling. */
  talk_day: {
    teaser: ['Slow. I\'ve been saving my energy. For later. For you.', 'Lazy, warm, a little gassy. The usual.', 'Better now that you\'re here to suffer with me.', 'I\'ve been thinking about what to cook. And what it\'ll do to you.'],
    chaotic: ['I reorganised the spice rack by vibes. Then I ate half of it.', 'Amazing. I\'ve had three snacks and a nap. And another snack.', 'Chaotic. Productive. Mostly snacks.'],
    competitive: ['Leg day. Big breakfast. You do the maths.', 'Good. I\'m on a streak. Don\'t break it.', 'Trained, ate, won an argument. Solid day.'],
    shy: ['Quiet. Nice, actually. I read a bit.', 'It\'s been okay... better now. Hi.', 'Kind of boring until you showed up. Sorry, that sounded weird.'],
    sister: ['The landlord says two more weeks. He said that two weeks ago.', 'Fine. I\'m living out of a suitcase in your house. Peak adulthood.', 'I found a flat. Then someone else found it first. So, great.'],
  },
  /** He teased her back. */
  talk_tease_back: {
    teaser: ['Careful. I remember everything. Especially at dinner.', 'Keep that up and you know what happens.', 'Cute. You\'ll pay for that one. With your nose.'],
    chaotic: ['Rude. Accurate. But rude.', 'Wow. Okay. Noted. Revenge is coming.', 'That\'s it. I\'m eating beans out of spite.'],
    competitive: ['Big talk for someone who faints in five.', 'Say that again when you\'re lying down.', 'Oh, you want to go? We can go.'],
    shy: ['Hey! ...Okay, that was a bit true.', 'Mean. Funny. But mean.', 'I\'ll get you back for that. Somehow.'],
    sister: ['Says the one who sleeps till noon.', 'Wow. Mum would be so proud of you.', 'I can always move in with Kiki instead. Joking. Mostly.'],
  },
  /** He offered to get her food or asked what she wants ({food}: her favourites). */
  talk_food: {
    teaser: ['{food}. And you know exactly what that leads to.', 'Something with {food}. You\'ll regret it. I won\'t.', 'Bring me {food} and we\'ll see how brave you are.'],
    chaotic: ['{food}! Or anything. But {food}.', 'Feed me {food} and nobody gets hurt. Except you. Later.', '{food}. Immediately. This is an emergency.'],
    competitive: ['{food}. Fuel for a record.', 'Get me {food}. You\'ll want to be lying down after.', '{food}. That\'s how champions are made.'],
    shy: ['Maybe... {food}? If there is any.', 'I really like {food}. Just saying. Quietly.', '{food} would be really nice. Thank you.'],
    sister: ['Whatever\'s in there. I\'m not picky. Except about {food}: I love {food}.', '{food}, if you\'re offering. You\'re not usually offering.', 'Surprise me. With {food}.'],
  },
  /** The warning: a talk with gas ends with her getting up to fart. */
  storm: {
    teaser: ['I have a storm coming. Don\'t say I didn\'t warn you.', 'Don\'t hate me for what\'s about to happen.', 'Something\'s brewing... and you\'re standing right where it\'s going.', 'Okay. Hold that thought. Actually, hold your breath.'],
    chaotic: ['Code red. My stomach just declared war.', 'Oh no. Oh yes. It\'s happening.', 'Incoming! I\'m not even sorry.', 'My body is about to do a crime.'],
    competitive: ['Brace yourself. This one\'s a contender.', 'Stand right there. I want to test something.', 'Feel that pressure? That\'s a record coming.', 'Don\'t move. I\'ve been saving this one.'],
    shy: ['Um... I have a storm coming. Sorry in advance.', 'Oh no. I have to... sorry. Don\'t hate me.', 'Can you... not stand right there? Or do. I can\'t hold it.', 'This is so embarrassing. It\'s coming.'],
  },
  /** Her last word after he said it's fine (then she gets up and farts). */
  storm_ok: {
    teaser: ['Good. Because it was coming either way.', 'Such a gentleman. Come closer, then.', 'I knew you\'d say that. Breathe in.'],
    chaotic: ['Perfect. Front row seat. Enjoy.', 'You\'re the best. Brace.', 'Okay! Releasing the beast!'],
    competitive: ['Good. Score it honestly.', 'Respect. Now take it like a man.', 'We\'ll see how calm you are in five seconds.'],
    shy: ['Really? Okay... here goes.', 'You\'re sweet. I\'m so sorry.', 'Okay. Don\'t look at me.'],
  },
  /** Her last word after he teased her or asked for her worst. */
  storm_dare: {
    teaser: ['My worst? Oh, sweetheart.', 'You asked for it. Remember that.', 'Bold. Let\'s see how bold.'],
    chaotic: ['WORST? You don\'t know what you just unleashed.', 'Challenge accepted. Rest in peace.', 'Ha! Okay. Goodbye, nose.'],
    competitive: ['My worst is everyone else\'s best.', 'You\'ll regret that sentence.', 'Done. Clock it.'],
    shy: ['My worst...? Okay. You asked.', 'Don\'t say I didn\'t try to be polite.', 'Um. Okay. Brace yourself, I guess.'],
  },
  /** He asked her to hold it: she does (no fart now; it is still in her). */
  storm_hold: {
    teaser: ['Fine. But it\'s coming back for you later. With interest.', 'Okay. I\'ll save it. For a special occasion.', 'Coward. Cute coward.'],
    chaotic: ['Holding it. HOLDING IT. This is a sacrifice.', 'Fine! But I can\'t promise anything.', 'Okay, but if I explode it\'s on you.'],
    competitive: ['Fine. It\'ll only get stronger.', 'Your loss. Or your win. We\'ll see later.', 'Saving it for when you\'re lying down.'],
    shy: ['Oh. Okay. I\'ll try...', 'Sorry. I\'ll wait. Probably.', 'Okay... later, then.'],
  },
  /** The talk ends with no gas in her yet. */
  talk_low: {
    teaser: ['I\'m running on empty. Feed me and we\'ll talk properly.', 'Nothing in the tank yet. You know where the fridge is.', 'Give it a few hours. And a snack. Then come back.'],
    chaotic: ['I\'m empty. EMPTY. Fix that.', 'Zero fuel. Zero chaos. Unacceptable.', 'I need snacks to function. And to... you know.'],
    competitive: ['Out of ammo. Bring fuel and I\'ll show you something.', 'Nothing yet. Feed me and stand back. Or don\'t.', 'Empty. Give me two hours and some beans.'],
    shy: ['I\'m kind of empty right now... maybe later?', 'Nothing to... um. Yet. Maybe after dinner.', 'Not right now. Sorry. Later, maybe.'],
  },
  /** The sister closes a talk (she never farts). */
  talk_bye: {
    sister: ['Okay. I\'m going back to my room. Knock first. Always.', 'Right. Bye. Don\'t do anything weird in the kitchen.', 'Cool. Talk later. Or don\'t.'],
  },
};

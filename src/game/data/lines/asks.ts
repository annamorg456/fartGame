// How a girl opens a situation or a request (docs/GAME_PLAN.md §5, §8): "ask_<situation>" and "req_<request>" pools.
// {friend} is another girl in it, {him} his name. The answer choices are the world director's (yes / not now).
import type { LinePools } from './types.ts';

export const ASK_LINES: LinePools = {
  ask_passing_fart: {
    teaser: ['That one was loud. Go on, come and sniff it. I know you want to.', 'Come here. Closer. Smell my hip.'],
    chaotic: ['Did you smell that?! Come smell that! Right now!', 'Free sample at my hip. Limited time offer.'],
    competitive: ['Come rate that one. Up close. Nose on the hip.', 'You\'re not going to sniff that? Coward.'],
    shy: ['Um... you can come closer. If you want to. It\'s... still there.', 'I think you should smell it. For science.'],
  },
  ask_floor_rest: {
    any: ['You look tired. Lie down on the rug. I\'ll keep you company.', 'Lie down for a bit. On your back. Trust me.', 'Floor. Now. Face up. Don\'t ask questions.'],
  },
  ask_dinner: {
    any: ['Dinner\'s ready. You eat later. You kneel behind my chair.', 'I made a lot. And I ate a lot. Behind the chair, please.', 'Sit... no, not there. Behind me. On the floor.'],
  },
  ask_movie_night: {
    any: ['Movie night. I get the comfy seat. You are the comfy seat.', 'Lie on the couch. I\'ll sit. The movie is two hours. Good luck.', 'Popcorn, blanket, your face. Movie night.'],
  },
  ask_seat_war: {
    any: ['{friend} and I both want the couch. You\'re the couch. Settle it.', 'There\'s one spot left and two of us. Lie down.', 'Seat war. You\'re the seat.'],
  },
  ask_gaming: {
    any: ['I\'m gaming for an hour. There\'s a box under my chair. Get in.', 'My gaming chair has a hole and a box under it. Coincidence? No.', 'Ranked match. You\'re in the box. Don\'t distract me.'],
  },
  ask_bedtime: {
    any: ['Bed? Already? Mind if I join... on your face?', 'Lights out. Blanket over your head. I\'ll handle the rest.', 'Sleep tight. I\'ll sit tight.'],
  },
  ask_trio: {
    any: ['There\'s three of us and one of your face. We\'ll make it work.', 'Sleepover rules: whoever falls asleep first gets sat on. You fell asleep first.', 'Scoot over. No, the other way. Face up.'],
  },
  ask_hide_seek: {
    any: ['Hide and seek! You hide. I\'ll find you. You know what happens then.', 'Go hide. Closet\'s a bad spot, just saying. Go.', 'Count to thirty? Nah. Ten. Run.'],
  },
  ask_board_game: {
    any: ['Board game night. The board goes on your faces. Both of you.', 'Luca\'s here, you\'re here, we need two tables. Lie down, boys.', 'New game. You two are the table.'],
  },
  ask_dare: {
    any: ['Truth or dare? Dare. Obviously dare. Lie down.', 'I dare you to stay there for ten farts.', 'Your dare: don\'t move. Mine: everything else.'],
  },
  ask_fart_box: {
    any: ['I built a box. Your head goes in, I sit on top. Science.', 'Fart box time. It keeps all of it in. All of it.', 'Box on, head in. You\'ll love it. Probably.'],
  },
  ask_gas_mask: {
    any: ['This mask has a hose. Guess where the other end goes.', 'Mask on. Breathe deep. I\'m connected.', 'The finale. Mask, hose, me. Ready?'],
  },
  req_contest_training: {
    any: ['So there is this game where who does the stinkiest fart wins, and we need training before doing it on the judge. Can you help?', 'We need a training nose for the contest. You rate, we fart. Deal?'],
  },
  req_guess_food: { any: ['Guess what I ate. Sniff and tell me.', 'Game: I fart, you guess my lunch. Ready?', 'Bet you can\'t tell what I had today. Sniff.'] },
  req_sniff_challenge: { any: ['Blindfold on. One of us farts. Who was it?', 'Sniff challenge! Guess which one of us it was.', 'Close your eyes. No peeking. Who did it?'] },
  req_smell_clinic: { any: ['The smell clinic is open. Today\'s patient: you. Lie down, please.', 'Doctor\'s orders: a tolerance test. Breathe normally.', 'Clinic time. We\'re going to make that nose stronger.'] },
  req_box_roulette: { any: ['Box roulette. Three boxes, one of them is... loaded. Pick one.', 'Pick a box. Any box. One has a surprise in it.', 'Roulette! Head in a box, fingers crossed.'] },
  req_laundry_roulette: { any: ['Laundry roulette: one of these is fresh. The others are... not.', 'Sniff the laundry. Find the clean one. Good luck.', 'Clean pile or my gym shorts? Guess.'] },
  req_hide_seek: { any: ['Hide and seek. If I find you, I sit on you. Go!', 'Hide. I\'m counting. Badly.', 'Run and hide. I can smell fear. And you can smell me.'] },
  req_truth_dare: { any: ['Truth or dare time. Pick carefully.', 'Truth or dare? Everyone plays. Even you.', 'Okay, truth or dare. You first.'] },
};

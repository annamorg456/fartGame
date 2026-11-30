// W5's lines (docs/work/W5-box-and-closet.md): her "Want me on all fours?" in the floor session and her reply
// (core/foursAsk.ts), her idea of the fart box after a Sniff and her line as he gets in, hide and seek offered in free
// roam and her line when she finds him in the closet, and her shrug at a "not now". Smirks and soft smiles, never mean.
// Per personality (the fart girls).
import type { LinePools } from './types.ts';

export const POSITION_LINES: LinePools = {
  fours_ask: {
    teaser: ['Want me on all fours?', 'I could get on all fours for you. Want me to?', 'How about all fours? Your face right under me.'],
    chaotic: ['All fours! Yes? Say yes.', 'Plot twist: all fours. Want it?', 'New position. All fours. In or out?'],
    competitive: ['Think you can take me on all fours?', 'Let\'s raise the stakes. All fours?', 'All fours is harder to survive. Want to try?'],
    shy: ['Um... do you want me on all fours?', 'Would all fours be okay?', 'I could... go on all fours. If you want.'],
  },
  fours_yes: {
    teaser: ['Stay right there.', 'Mm. Don\'t move.', 'Good. Eyes up.'],
    chaotic: ['Here I come!', 'All fours, activate.', 'Okay, okay, hold still!'],
    competitive: ['Your funeral.', 'Brave. Let\'s go.', 'Now it gets serious.'],
    shy: ['Okay... hold still.', 'Okay. Here.', 'Okay... like this?'],
  },
  // The cut scene into all fours: him half sitting against the couch (the rug) or the wall (the kitchen).
  fours_couch: {
    teaser: ['Back against the couch. I\'m coming to you.', 'Comfy there? Good. Hold still, I\'ll back up.', 'Head back on the couch. I\'ll do the rest.'],
    chaotic: ['Couch. Sit. Incoming!', 'Don\'t move. Reversing. Beep, beep.', 'Lean back! This is going right in your face.'],
    competitive: ['Back against the couch. Nowhere to go now.', 'No room to back off. Let\'s see you take it.', 'Couch behind you, me in front. Good luck.'],
    shy: ['Um... lean back on the couch? I\'ll turn around.', 'Okay... don\'t look yet. I\'m coming closer.', 'Is it okay like this? I\'ll back up slowly.'],
  },
  fours_wall: {
    teaser: ['Back against the wall. I\'m coming to you.', 'Head on the wall. Good. Now hold still.', 'Nowhere to go, is there? I\'ll back up.'],
    chaotic: ['Wall. Sit. Incoming!', 'You\'re cornered. Reversing. Beep, beep.', 'Head on the wall! Here it comes.'],
    competitive: ['Back against the wall. Literally.', 'Wall behind you, me in front. Good luck.', 'No way out. Let\'s see you take it.'],
    shy: ['Um... lean on the wall? I\'ll turn around.', 'Okay... I\'m coming closer.', 'Is it okay here? I\'ll back up slowly.'],
  },
  fours_no: {
    teaser: ['Fine. I like it here anyway.', 'Suit yourself.', 'Comfy where I am.'],
    chaotic: ['Boo. Fine.', 'Your loss.', 'Okay, staying put!'],
    competitive: ['Playing it safe. Okay.', 'Fine. Still winning.', 'Cautious. Noted.'],
    shy: ['Okay. That\'s fine.', 'Okay, I\'ll stay.', 'Okay. I like this too.'],
  },
  box_offer: {
    teaser: ['I\'ve got a better idea. The glass box in the bedroom. Your head in it, me on the lid.', 'Ever tried the glass box? Your head goes in. I sit on top.', 'Let\'s use the box. It keeps everything in. Want to?'],
    chaotic: ['Box time! Your head, the glass box, me on the lid. Go!', 'Idea! The glass box. You know you want to.', 'Head. In. Box. Now. Please?'],
    competitive: ['The box is the real test. Weak farts, but they build up. Dare you.', 'Bet you can\'t last in the glass box.', 'Want a challenge? The glass box.'],
    shy: ['Um... there\'s the glass box in the bedroom. Want to try it?', 'Would you... put your head in the box? I\'d sit on the lid.', 'Maybe the box? Only if you want.'],
  },
  box_start: {
    teaser: ['Head in. I\'ll sit on the lid.', 'In you go. Get comfy.', 'Head in. Nice and snug.'],
    chaotic: ['In! In! Okay, sitting down.', 'Box locked. Me on top.', 'Welcome to the box.'],
    competitive: ['Let\'s see how long you last in there.', 'Clock\'s running.', 'No way out now.'],
    shy: ['Okay... head in. I\'ll sit gently.', 'Is it okay in there?', 'Okay... I\'m sitting down now.'],
  },
  hide_offer: {
    teaser: ['Hide and seek? You hide. If I find you... you know what happens.', 'Let\'s play hide and seek. I count to twenty.', 'Hide and seek. Winner sits on the loser.'],
    chaotic: ['HIDE AND SEEK. You hide. Twenty seconds. Go go go!', 'Game time: hide and seek! I seek, you hide.', 'Hide and seek! Loser gets... a surprise.'],
    competitive: ['Hide and seek. I always win. Want to try?', 'Twenty seconds to hide. I\'ll find you.', 'Hide and seek. The loser takes the punishment.'],
    shy: ['Um... want to play hide and seek? I\'ll count.', 'Hide and seek? I\'ll close my eyes.', 'Would you hide? I\'ll try to find you.'],
  },
  hide_found: {
    teaser: ['Found you. Don\'t move.', 'There you are. Stay right there.', 'Gotcha. Now hold still.'],
    chaotic: ['FOUND YOU! Okay, scoot. I\'m coming in.', 'Ha! Closet! Classic.', 'Found you! Don\'t you dare move.'],
    competitive: ['Told you I always win. Now pay up.', 'Found you. Loser\'s punishment.', 'Too easy. Hold still.'],
    shy: ['Um... found you. Can I... come in?', 'Oh! There you are. Stay there.', 'Found you... hold still?'],
  },
  // E3A: her line as she comes to him before the position (engine/positions/walkIn.ts).
  couch_in: {
    teaser: ['Comfy? Good. You\'re my cushion now.', 'Scoot down. This seat\'s taken. By me.', 'Movie\'s on. Hold still, cushion.'],
    chaotic: ['Best seat in the house! Incoming!', 'Couch cushion, meet... me.', 'Nobody move. I\'m sitting.'],
    competitive: ['Whole movie. No tapping out early.', 'Let\'s see how long a cushion lasts.', 'You said you could take it. Prove it.'],
    shy: ['Um... I\'ll sit down now. Okay?', 'Is it okay if I... get comfortable?', 'Tell me if I\'m heavy.'],
  },
  dinner_in: {
    teaser: ['Stay right there behind me. Dinner time.', 'Knees down, nose up. I\'m eating.', 'You get dessert first. Lucky you.'],
    chaotic: ['Dinner and a show! You\'re behind the scenes.', 'I eat, you breathe. Simple.', 'Table for one and a half!'],
    competitive: ['I finish my plate before you finish yours.', 'Judge\'s seat. Behind mine.', 'Don\'t you dare back off before I\'m done.'],
    shy: ['Um... I\'ll just sit and eat, okay?', 'Are you okay down there? I\'m sitting.', 'I ate a lot... sorry in advance.'],
  },
  real_in: {
    teaser: ['Full weight this time. Ready?', 'No hovering today. All of me.', 'Deep breath. I\'m sitting all the way down.'],
    chaotic: ['Cannonball! Kidding. Mostly.', 'Full sit! No takebacks!', 'Timber!'],
    competitive: ['Full weight. Nobody lasts under this.', 'No squatting. No mercy.', 'This is the hard one. Ready?'],
    shy: ['I\'ll sit all the way... is that okay?', 'Um. Full weight. Tell me if it\'s too much.', 'Okay... I\'m really sitting now.'],
  },
  seat_in: {
    teaser: ['Game on. You\'re the seat.', 'One match. Maybe five. Hold still.', 'Best gaming chair I ever had.'],
    chaotic: ['Player one, sitting down!', 'Queue\'s popping! Head in, hold on!', 'New chair, who dis?'],
    competitive: ['Ranked match. I don\'t stand up until I win.', 'You last one match. I bet you don\'t.', 'Don\'t distract me down there.'],
    shy: ['Um... I\'m just going to play a bit. On you.', 'Is your head okay in there? I\'m sitting.', 'One quick match. I promise.'],
  },
  mask_in: {
    teaser: ['Mask on? Breathe deep.', 'The hose goes right here. Isn\'t that cute.', 'No leaks this time. It all goes to you.'],
    chaotic: ['Houston, we have a hose!', 'Direct delivery! Straight to the face!', 'Pressure test in three, two...'],
    competitive: ['The final boss. Mask on.', 'Nobody has ever beaten the hose.', 'Every bit of it goes to you. Survive that.'],
    shy: ['Um... is the mask on tight? Okay.', 'I\'ll stand here... the hose is on.', 'Breathe slowly, okay?'],
  },
  hip_in: {
    teaser: ['On your knees. Closer.', 'Right there. Nose to the hip.', 'You asked for it. Come here.'],
    chaotic: ['Sniff station is open!', 'Come closer, come closer... perfect.', 'Front row seat!'],
    competitive: ['Show me how close you dare.', 'Don\'t flinch. I\'ll know.', 'Closer than that. Scared?'],
    shy: ['Um... you can come closer.', 'Right behind me? Okay...', 'Don\'t laugh, okay?'],
  },
  offer_no: {
    teaser: ['Your loss.', 'Later, then.', 'Maybe next time.'],
    chaotic: ['Boo! Fine.', 'Okay, okay. Another time!', 'Rain check!'],
    competitive: ['Scared? Okay.', 'Another time, then.', 'Fine. I\'ll win later.'],
    shy: ['Okay. That\'s fine.', 'Okay, maybe later.', 'Okay.'],
  },
};

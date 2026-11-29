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
  offer_no: {
    teaser: ['Your loss.', 'Later, then.', 'Maybe next time.'],
    chaotic: ['Boo! Fine.', 'Okay, okay. Another time!', 'Rain check!'],
    competitive: ['Scared? Okay.', 'Another time, then.', 'Fine. I\'ll win later.'],
    shy: ['Okay. That\'s fine.', 'Okay, maybe later.', 'Okay.'],
  },
};

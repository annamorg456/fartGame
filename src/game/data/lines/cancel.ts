// He stops a session (C; engine/sessionCancel.ts): she asks whether he is sure, and her word when he is.
import type { LinePools } from './types.ts';

export const CANCEL_LINES: LinePools = {
  session_cancel_ask: {
    teaser: ['Stopping already? Are you sure?', 'You want me off? Really?', 'Had enough, {him}? Say it.'],
    chaotic: ['Wait, stop? Like, stop stop?', 'Nooo. Are you sure?', 'You\'re tapping out on ME?'],
    competitive: ['Giving up? Sure about that?', 'You know that counts as quitting. Stop?', 'Done? Say it out loud.'],
    shy: ['Oh. Do you want to stop?', 'Should I get off? Are you sure?', 'Was it too much? We can stop.'],
  },
  session_cancelled: {
    teaser: ['Fine. Feed me first next time.', 'Okay, okay. To be continued.', 'Your loss. I\'ll save the rest.'],
    chaotic: ['Boo. Fine. Snack break!', 'Okay! I wasn\'t even warmed up.', 'Alright, alright, getting up!'],
    competitive: ['Noted. You quit.', 'Fine. Rematch when I\'m loaded.', 'Okay. I\'ll count that as a win.'],
    shy: ['Okay. Sorry if it was a lot.', 'Alright... maybe later.', 'Okay. Thank you for saying so.'],
  },
};

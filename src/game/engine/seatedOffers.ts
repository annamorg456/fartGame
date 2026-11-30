// Her seated offers on the lean runtime (core/seatedOffers.ts; docs/work/W3-seated.md item 4): every frame of free roam
// it looks whether one is due (she is at the stove at dinner time or on the couch watching TV in the evening, she has
// gas, and he has come to her); then she asks in the dialog box, and yes starts the session (flow.ts startSession plays
// the position's baked set), no brings it back later. Once a game day each (world/offerLedger.ts: the
// director's sit_dinner and sit_movie are the same offers). Not in the tutorial, not over a dialog, the fridge or her Sniff
// prompt.
import type { SessionRequest } from '../core/contracts.ts';
import { afterOffer, dueOffer, freshOffers, offerLine, type OfferState, SEATED_OFFERS } from '../core/seatedOffers.ts';
import { mayStart } from '../world/attention.ts';
import { clearOffers, noteOffer, offeredToday } from '../world/offerLedger.ts';
import { game } from '../world/store.ts';
import type { LeanRoam } from './roam.ts';

/** How close he comes to her for her to ask (m: talking distance, as roam.ts NEAR_HER). */
const NEAR = 1.7;

let state: OfferState = freshOffers();
let asked = 0;

/** One frame: her offer when one is due (`start`: the session on yes). */
export function offerFrame(roam: LeanRoam | null, start: (req: SessionRequest) => void): void {
  const g = game.get();
  const save = g.save;
  if (!roam?.active || !save || g.phase !== 'roam' || g.paused || g.tutorial || !!g.dialog || g.fridgeOpen || g.prompt?.kind === 'sniff' || !mayStart()) return;
  const her = roam.sophie;
  const p = roam.player;
  const girl = save.girls.sophie;
  const id = dueOffer({
    time: save.time, activity: her.activity, doing: her.mode === 'doing', gas: girl.gas, mood: girl.mood,
    near: Math.hypot(p.x - her.x, p.z - her.z) < NEAR,
  }, state);
  // (Once a day, whoever asked: the director's dinner and movie night cards count too.)
  if (!id || offeredToday(id, save.time)) return;
  noteOffer(id, save.time);
  const o = SEATED_OFFERS[id];
  const time = save.time;
  state = afterOffer(state, id, time, false);
  game.set({
    prompt: null,
    dialog: {
      speaker: 'Sophie', text: offerLine(id, asked++),
      choices: [{ id: 'yes', label: o.yes }, { id: 'no', label: o.no }],
      onPick: (pick) => {
        if (pick !== 'yes') return;
        state = afterOffer(state, id, time, true);
        start({ situation: o.situation, position: o.position, girls: ['sophie'] });
      },
    },
  });
}

/** A fresh world (a new game, Continue, free play): she asks again from scratch. */
export function resetOffers(): void {
  state = freshOffers();
  clearOffers();
  asked = 0;
}

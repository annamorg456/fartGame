// The story's way into W5's sessions on the lean runtime (docs/work/W5-box-and-closet.md §4), until the director runs
// there (E2; core/director/cards.ts already has sit_fart_box and sit_hide_seek): after a Sniff, when she wants more,
// sometimes her idea is the fart box instead of the floor (her line in the dialog box, "Yes. The box." or "Not now.");
// in free roam, hide and seek offered in the dialog box between 11:00 and 21:00 when she has gas, at most once a game
// day: "I'll hide", a dip to black while he squeezes into the bedroom closet, and she finds him there (the closet
// session, her on all fours). Never in the tutorial or in free play (its screen starts these scenarios). No React.
import { hourOf } from '../core/clock.ts';
import type { SessionRequest } from '../core/contracts.ts';
import { mayStart } from '../world/attention.ts';
import { clearOffers, noteOffer, offeredToday } from '../world/offerLedger.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { say } from './bareQuestion.ts';
import { fadeTo } from './fade.ts';
import type { LeanRoam } from './roam.ts';
import type { LeanWorld } from './world.ts';

/** How often her idea after a Sniff is the box (when she wants more), and hide and seek's chance per game minute while it fits (the smoke check raises both). */
export const OFFER_CHANCE = { boxIdea: 0.35, hidePerMinute: 1 / 40 };
/** Hide and seek: the hours she offers it and the gas she needs. */
export const HIDE = { from: 11, to: 21, gas: 60 };

export const BOX_REQUEST: SessionRequest = { situation: 'want_more', position: 'fart_box', girls: ['sophie'], room: 'bedroom' };
export const HIDE_REQUEST: SessionRequest = { situation: 'hide_seek', position: 'all_fours', girls: ['sophie'], room: 'bedroom' };

const story = (): boolean => !game.get().tutorial && !game.get().freePlay;

/** A dip to black, `start` (a session), and back once the session is on screen (or after a few seconds). */
async function underBlack(start: () => void): Promise<void> {
  await fadeTo(1, 0.45);
  start();
  const t0 = performance.now();
  await new Promise<void>((done) => {
    const tick = (): void => {
      const phase = game.get().phase;
      if (phase === 'session' || phase === 'cutscene' || phase === 'result' || performance.now() - t0 > 8000) done();
      else window.setTimeout(tick, 100);
    };
    tick();
  });
  await fadeTo(0, 0.45);
}

/**
 * After a Sniff that leaves her wanting more: sometimes (OFFER_CHANCE.boxIdea) her idea is the fart box. Returns true when
 * she offered it (the dialog box is hers; `no` resumes free roam), false to leave the floor's "want more?".
 */
export function offerBoxAfterSniff(o: { start: (req: SessionRequest) => void; no: () => void; r?: () => number }): boolean {
  if (!story() || (o.r ?? Math.random)() >= OFFER_CHANCE.boxIdea) return false;
  game.set({
    dialog: {
      speaker: 'Sophie',
      text: lineFor('box_offer', 'sophie', 'I\'ve got a better idea. The glass box in the bedroom. Your head in it, me on the lid.'),
      choices: [{ id: 'box', label: 'Yes. The box.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'box') void underBlack(() => o.start(BOX_REQUEST));
        else {
          say('Sophie', lineFor('offer_no', 'sophie', 'Later, then.'), 2);
          o.no();
        }
      },
    },
  });
  return true;
}

/** Whether hide and seek fits now (pure: the hour of the game clock, her gas, the day it was last offered). */
export function hideFits(time: number, gas: number, offeredDay: number | null): boolean {
  const h = hourOf(time);
  return h >= HIDE.from && h < HIDE.to && gas >= HIDE.gas && offeredDay !== Math.floor(time / 1440);
}

let installed = false;
let offeredDay: number | null = null;
let carry = 0;

/** The smoke check: whether hide and seek was already offered today (once a game day), and a fresh day for its own step. */
export const hideOfferDay = (): number | null => offeredDay;
export function forgetHideOffer(): void {
  offeredDay = null;
  clearOffers();
}

/** Hide and seek in free roam (installed once: a frame hook on the world that only acts while free roam is quiet). */
export function installRoamOffers(w: LeanWorld, o: { roam: () => LeanRoam | null; start: (req: SessionRequest) => void }): void {
  if (installed) return;
  installed = true;
  w.hooks.add((dt) => {
    const g = game.get();
    const roam = o.roam();
    const save = g.save;
    if (!roam?.active || !save || g.phase !== 'roam' || g.paused || g.dialog || g.fridgeOpen || g.prompt?.kind === 'sniff' || roam.calm || roam.stairs.busy) return;
    if (!story() || roam.level !== 0 || roam.sophie.mode !== 'doing' || !mayStart()) return;
    carry += dt;
    if (carry < 1) return;
    carry -= 1;
    if (!hideFits(save.time, save.girls.sophie.gas, offeredDay) || offeredToday('hide_seek', save.time) || Math.random() >= OFFER_CHANCE.hidePerMinute) return;
    offeredDay = Math.floor(save.time / 1440);
    noteOffer('hide_seek', save.time);
    game.set({
      dialog: {
        speaker: 'Sophie',
        text: lineFor('hide_offer', 'sophie', 'Hide and seek? You hide. If I find you... you know what happens.'),
        choices: [{ id: 'hide', label: 'I\'ll hide.' }, { id: 'no', label: 'Not now.' }],
        onPick: (id) => {
          if (id === 'hide') {
            game.toast('You squeeze into the bedroom closet. She counts to twenty...', 3);
            void underBlack(() => o.start(HIDE_REQUEST));
          } else say('Sophie', lineFor('offer_no', 'sophie', 'Later, then.'), 2);
        },
      },
    });
  });
}

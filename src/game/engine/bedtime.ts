// Bedtime in free roam on the lean runtime (W4; core/bedtime.ts): at the bed at night ("Go to bed") E starts bedtime's
// scenes (engine/bedScene.ts); on a lazy morning ("Stay in bed a little longer") it brings Sophie's offer in the dialog
// box (her line from the pools): the duvet; without the gas she says so. A pick starts that session (engine/flow.ts startSession, situation 'bedtime'). The director's bedtime card takes this over
// once the director runs on the lean runtime (game-runner/notes/W4.md, For the merge). No React.
import { bedOffer, bedPrompt, bedReady } from '../core/bedtime.ts';
import type { PositionId } from '../core/contracts.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { sleepNight } from './dayEnd.ts';

export type BedStart = (position: Extract<PositionId, 'bed_facesit' | 'dutch_oven'>) => void;

/**
 * Free roam's E spot at the bed (engine/roam.ts `spots`): its label by the hour; at night bedtime's scene (`night`:
 * engine/bedScene.ts, she asks whether he comes to bed), in the morning her offer on E.
 */
export function bedSpot(start: BedStart, night: () => void): (at: { x: number; z: number }, time: number) => { label: string; use: () => void } | null {
  return (at, time) => {
    const prompt = bedPrompt(at.x, at.z, time);
    if (!prompt) return null;
    return { label: prompt.label, use: () => (prompt.moment === 'night' ? night() : offerBed(prompt.moment, start)) };
  };
}

/** Her offer at the bed (the dialog box); a position starts its session, anything else closes it. */
export function offerBed(moment: 'night' | 'morning', start: BedStart): void {
  const save = game.get().save;
  if (!save) return;
  const offer = bedOffer(moment, bedReady(save.girls.sophie));
  game.set({
    prompt: null,
    dialog: {
      speaker: 'Sophie',
      text: lineFor(offer.line, 'sophie', offer.fallback),
      choices: offer.choices.map((c) => ({ id: c.id, label: c.label })),
      onPick: (id) => {
        if (id === 'bed_facesit' || id === 'dutch_oven') start(id);
        else if (moment === 'night') {
          // E2A: no session tonight: they sleep (the night passes, the morning comes: engine/dayEnd.ts).
          game.toast('Sophie: "Night, then."', 2.5);
          void sleepNight();
        }
      },
    },
  });
}

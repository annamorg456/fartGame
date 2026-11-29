// Going bare in a session on the lean runtime (docs/GAME_FEEDBACK.md 7; docs/work/W6-session-place-and-bare.md §2):
// the girl on him asks between beats once his meter passes 40 (core/bareAsk.ts: once a session, once more around 80
// after "keep them on"; never when the session is already Bare, the setting is off, her Bare outfit or the position's
// Bare camera coverage is not baked, or a faint is on its way), in the dialog box (data/lines/bare.ts, by her
// personality), then her reply. "Take them off": a dip to black, her Bare parts, POV off (the session refuses V while
// she is Bare); the session switches its cameras to the Bare coverage. Her outfit comes back when the session ends
// (flow.ts endSession sets the free roam parts). No React.
import { answerBare, BARE_CHOICES, type BareAskDue, bareAskDue, bareAskKey, type BareAskState, type BareChoice, bareReplyKey, freshBareAsk } from '../core/bareAsk.ts';
import type { FartGirlId } from '../core/contracts.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { playSettings } from '../world/playSettings.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { loadGlb, loadPack } from './assets.ts';
import { sophieParts } from './cast.ts';
import { fadeTo } from './fade.ts';
import { leanWorld } from './world.ts';

const ASK_FALLBACK: Record<Exclude<BareAskDue, null>, string> = {
  first: 'Getting warm down there... should these come off?',
  again: 'Still sure about these? Last chance.',
};
const REPLY_FALLBACK: Record<BareChoice, string> = { off: 'Mm. Good answer.', keep: 'Fine. They stay on.' };
/** How long her reply stays in the dialog box (s), and the dip to black each way. */
const REPLY_SECONDS = 1.8;
const DIP = 0.35;

export class BareQuestion {
  private s: BareAskState;

  /** `bareFromStart`: the dress level is Bare; `canBare`: her Bare outfit and the position's Bare coverage are baked. */
  constructor(bareFromStart: boolean, private readonly canBare: boolean, private readonly girl: FartGirlId) {
    this.s = freshBareAsk(bareFromStart);
  }

  /** She is Bare now (the dress level, or she took them off). */
  get bare(): boolean {
    return this.s.bare;
  }

  /** Whether she asks now (between beats), and which time. */
  due(meter: number, farts: number, fainting: boolean): BareAskDue {
    return bareAskDue(this.s, { meter, farts, enabled: playSettings().askBare, canBare: this.canBare, fainting });
  }

  /** Her question in the dialog box; resolves with his answer (her reply follows in the box). */
  ask(due: Exclude<BareAskDue, null>, farts: number): Promise<BareChoice> {
    const name = GIRL_LOOKS[this.girl].name;
    return new Promise((resolve) => {
      game.set({
        dialog: {
          speaker: name,
          text: lineFor(bareAskKey(due), this.girl, ASK_FALLBACK[due]),
          choices: BARE_CHOICES.map((c) => ({ id: c.id, label: c.label })),
          onPick: (id) => {
            const choice: BareChoice = id === 'off' ? 'off' : 'keep';
            this.s = answerBare(this.s, choice, farts);
            say(name, lineFor(bareReplyKey(choice), this.girl, REPLY_FALLBACK[choice]), REPLY_SECONDS);
            resolve(choice);
          },
        },
      });
    });
  }
}

/** A line of hers in the dialog box for `seconds`, with nothing to pick (it goes by itself). */
export function say(speaker: string, text: string, seconds: number): void {
  const dialog = { speaker, text, choices: [], onPick: () => undefined };
  game.set({ dialog });
  globalThis.setTimeout(() => {
    if (game.get().dialog === dialog) game.set({ dialog: null });
  }, seconds * 1000);
}

/** Her Bare outfit loaded ahead (the switch then happens within the dip). */
export async function preloadBare(): Promise<void> {
  const pack = await loadPack();
  await loadGlb(sophieParts(pack, 'bare', 'session').clothes);
}

/** "Take them off": a dip to black, her Bare parts under it, `under()` (the session's camera switch), back. */
export async function goBare(under: () => void): Promise<void> {
  const w = leanWorld();
  if (!w?.sophie) return;
  const pack = await loadPack();
  await fadeTo(1, DIP);
  try {
    await w.sophie.setParts(sophieParts(pack, 'bare', 'session'));
    under();
  } finally {
    await fadeTo(0, DIP);
  }
}

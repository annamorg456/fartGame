// Her on all fours in the floor session on the lean runtime (W5, docs/work/W5-box-and-closet.md: "also make her go on
// all fours"): between beats, once (core/foursAsk.ts), the girl on him asks "Want me on all fours?" in the dialog box
// (data/lines/positions.ts, by her personality) and answers his choice. Yes: a dip to black and the session goes on with
// the place's all-fours library (engine/positions/floorFours.ts: her on all fours over his face, the all-fours stink
// strength); no: she stays as she is. Asked only once the library has loaded (in the background as the session starts).
// No React.
import type { FartGirlId } from '../core/contracts.ts';
import { FOURS_ASK_KEY, FOURS_CHOICES, foursAskDue, type FoursChoice, foursReplyKey } from '../core/foursAsk.ts';
import type { HisLook } from '../core/types.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { say } from './bareQuestion.ts';
import { type ClipSet, clipSet } from './clips.ts';
import { fadeTo } from './fade.ts';
import { foursSet } from './positions/floorFours.ts';

const ASK_FALLBACK = 'Want me on all fours?';
const REPLY_FALLBACK: Record<FoursChoice, string> = { fours: 'Stay right there.', stay: 'Fine. I like it here anyway.' };
const REPLY_SECONDS = 1.8;
const DIP = 0.35;

export class FoursQuestion {
  /** The place's all-fours library, once loaded (null until then, or when it is not baked). */
  set: ClipSet | null = null;
  private asked = false;

  private constructor(private readonly girl: FartGirlId) {}

  /** The question for a floor session at `place` (rug, kitchen); its library loads in the background. */
  static forPlace(look: HisLook, place: string, girl: FartGirlId): FoursQuestion {
    const q = new FoursQuestion(girl);
    void clipSet(foursSet(look, place)).then((s) => {
      q.set = s;
    }, () => undefined);
    return q;
  }

  /** Whether she asks now (between beats). */
  due(meter: number, farts: number, fainting: boolean): boolean {
    return foursAskDue({ farts, meter, asked: this.asked, canSwitch: !!this.set, fainting });
  }

  /** Her question in the dialog box; resolves with his answer (her reply follows in the box). */
  ask(): Promise<FoursChoice> {
    this.asked = true;
    const name = GIRL_LOOKS[this.girl].name;
    return new Promise((resolve) => {
      game.set({
        dialog: {
          speaker: name,
          text: lineFor(FOURS_ASK_KEY, this.girl, ASK_FALLBACK),
          choices: FOURS_CHOICES.map((c) => ({ id: c.id, label: c.label })),
          onPick: (id) => {
            const choice: FoursChoice = id === 'fours' ? 'fours' : 'stay';
            say(name, lineFor(foursReplyKey(choice), this.girl, REPLY_FALLBACK[choice]), REPLY_SECONDS);
            resolve(choice);
          },
        },
      });
    });
  }

  /** Asks; on "all fours" switches under a dip to black (`toFours`, the session's switch); resolves when it is over. */
  async run(toFours: (set: ClipSet) => void): Promise<void> {
    const choice = await this.ask();
    const set = this.set;
    if (choice === 'fours' && set) await this.change(() => toFours(set));
  }

  /** "All fours": a dip to black, `under()` (the session's switch), back. */
  async change(under: () => void): Promise<void> {
    await fadeTo(1, DIP);
    try {
      under();
    } finally {
      await fadeTo(0, DIP);
    }
  }
}

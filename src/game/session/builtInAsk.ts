// The questions a girl asks inside a session (docs/GAME_PLAN.md §5 "Escalation inside a session"), lane LB's built-in
// stand-in until lane LA's escalation (core/escalation.ts, through SessionHooks.ask) merges: "fart box or keep
// face-sitting?", "can my friend try?", "bed or floor?", "want a break?". Each at most once a session, between farts,
// from the third fart on. Pure: the session view, the friends who could join, a random draw.
import type { EscalationQuestion, FartGirlId, SessionView } from '../core/contracts.ts';
import { FACE_SITS } from '../core/positions.ts';

/** The first question comes after this many farts; then one every few farts at most. */
export const ASK_FROM = 3;
const ASK_EVERY = 3;

const NAMES: Readonly<Record<FartGirlId, string>> = { sophie: 'Sophie', kiki: 'Kiki', elena: 'Elena', maya: 'Maya' };

/**
 * The next question for a session (null: none now). `friends`: girls in the house who are not in the session (one of
 * them can join). `lastAskAt`: the fart count of the last question.
 */
export function builtInAsk(view: SessionView, friends: readonly FartGirlId[], lastAskAt: number, r: () => number): EscalationQuestion | null {
  if (view.farts < ASK_FROM || view.farts - lastAskAt < ASK_EVERY || view.mode !== 'faint') return null;
  const speaker = view.girls[0]?.id ?? 'sophie';
  const asked = new Set(view.asked);
  const options: EscalationQuestion[] = [];
  if (view.meter >= 65 && !asked.has('break')) {
    options.push({
      id: 'break', speaker, text: 'You look a little green. Want a break?',
      choices: [
        { id: 'yes', label: 'Yes. Air. Please.', change: { kind: 'break', seconds: 12 } },
        { id: 'no', label: 'Never. Keep going.', change: null, mood: 6 },
      ],
    });
  }
  if (FACE_SITS.includes(view.position) && !asked.has('box')) {
    options.push({
      id: 'box', speaker, text: 'Should we use the fart box, or do I keep sitting on you?',
      choices: [
        { id: 'box', label: 'The fart box.', change: { kind: 'position', to: 'fart_box' } },
        { id: 'keep', label: 'Keep sitting.', change: null, mood: 4 },
      ],
    });
  }
  const friend = friends.find((f) => !view.girls.some((g) => g.id === f));
  if (friend && view.girls.length < 3 && !asked.has('friend')) {
    options.push({
      id: 'friend', speaker, text: `${NAMES[friend]} is watching. Can she try?`,
      choices: [
        { id: 'yes', label: `Sure. Come here, ${NAMES[friend]}.`, change: { kind: 'join', girl: friend }, mood: 5 },
        { id: 'no', label: 'Just you.', change: null, mood: 3 },
      ],
    });
  }
  if (view.situation === 'bedtime' && !asked.has('bed')) {
    options.push({
      id: 'bed', speaker, text: 'Bed or floor?',
      choices: [
        { id: 'bed', label: 'The bed.', change: view.position === 'bed_facesit' ? null : { kind: 'position', to: 'bed_facesit' } },
        { id: 'floor', label: 'The floor.', change: { kind: 'position', to: 'floor_facesit' } },
      ],
    });
  }
  if (!options.length) return null;
  // A break comes first when he needs one; else a random one.
  return options[0]!.id === 'break' ? options[0]! : options[Math.floor(r() * options.length)]!;
}

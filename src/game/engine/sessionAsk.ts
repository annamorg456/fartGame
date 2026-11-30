// The escalation questions in the lean session (E3A; docs/GAME_PLAN.md §5 "Escalation inside a session"): between beats
// the session's hooks (lane LA's core/escalation.ts through SessionHooks.ask) may have a girl ask him something; the
// dialog box shows it while the bar waits, the choice's mood goes to the girl who asked, its change to the session
// (engine/session.ts applies a break and the turns itself; a girl joining, another position or room are the world's:
// engine/sessionChange.ts). A question whose change the lean runtime cannot play is not asked. No React.
import type { EscalationChoice, EscalationQuestion, SessionChange, SessionHooks, SessionView } from '../core/contracts.ts';
import { withGirl } from '../core/gas.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { game } from '../world/store.ts';

/** A break's length here (s): his meter drains a bit, not back to nothing. */
export const BREAK_SECONDS = 8;

export class EscalationAsk {
  readonly asked: string[] = [];

  constructor(private readonly hooks: SessionHooks, private readonly can: (change: SessionChange) => boolean) {}

  /** The question to ask now, or null. */
  next(view: Omit<SessionView, 'asked'>): EscalationQuestion | null {
    const q = this.hooks.ask?.({ ...view, asked: [...this.asked] }) ?? null;
    if (!q || !q.choices.some((c) => c.change) || q.choices.some((c) => c.change && !this.can(c.change))) return null;
    return q;
  }

  /** Asks it in the dialog box; resolves with his choice (the mood is already hers). */
  ask(q: EscalationQuestion): Promise<EscalationChoice> {
    this.asked.push(q.id);
    return new Promise((resolve) => {
      game.set({
        dialog: {
          speaker: GIRL_LOOKS[q.speaker].name,
          text: q.text,
          choices: q.choices.map((c) => ({ id: c.id, label: c.label })),
          onPick: (id) => {
            const choice = q.choices.find((c) => c.id === id) ?? q.choices[0]!;
            if (choice.mood) game.patchSave((s) => withGirl(s, q.speaker, (g) => ({ ...g, mood: Math.max(0, Math.min(100, g.mood + choice.mood!)) })));
            resolve(choice);
          },
        },
      });
    });
  }
}

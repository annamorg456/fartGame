// Questions inside a session (docs/GAME_PLAN.md §5 "Escalation"): between farts the logic (SessionHooks.ask, lane LA's
// escalation) or, until it merges, the built-in questions (session/builtInAsk.ts) may ask him something; the dialog box
// shows it, the bar waits, and his answer applies its change: a break, turns, a girl joining (her own gas), another
// position or room (the stage is built again). The girl who asked gets the choice's mood.
import type { EscalationQuestion, FartGirlId, SessionChange, SessionHooks, SessionRequest, SessionView } from '../core/contracts.ts';
import { withGirl } from '../core/gas.ts';
import type { Rand } from '../core/random.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { builtInAsk } from '../session/builtInAsk.ts';
import { game } from './store.ts';

/** What the session run gives the questions. */
export interface SessionTalkHost {
  req: SessionRequest;
  readonly hooks: SessionHooks;
  readonly girls: ReadonlyArray<{ id: FartGirlId; gas: number }>;
  readonly asked: string[];
  lastAskAt: number;
  turns: boolean;
  readonly farts: number;
  readonly meterNow: number;
  readonly seconds: number;
  readonly rng: Rand;
  friends(): FartGirlId[];
  toAim(): void;
  takeBreak(seconds: number): void;
  relive(req: SessionRequest): void;
}

export function viewOf(h: SessionTalkHost): SessionView {
  const save = game.get().save;
  return {
    situation: h.req.situation, position: h.req.position, mode: h.req.mode ?? 'faint',
    girls: h.girls.map((g) => ({ id: g.id, gas: g.gas, mood: save?.girls[g.id].mood ?? 50 })),
    meter: h.meterNow, farts: h.farts, seconds: h.seconds, asked: [...h.asked],
  };
}

/** Asks the next question if there is one now (true: the dialog is up and the bar waits). */
export function askBetweenFarts(h: SessionTalkHost): boolean {
  const view = viewOf(h);
  const q = h.hooks.ask ? h.hooks.ask(view) : builtInAsk(view, h.friends(), h.lastAskAt, h.rng);
  if (!q) return false;
  h.asked.push(q.id);
  h.lastAskAt = h.farts;
  game.set({
    dialog: {
      speaker: GIRL_LOOKS[q.speaker].name,
      text: q.text,
      choices: q.choices.map((c) => ({ id: c.id, label: c.label })),
      onPick: (id) => answer(h, q, id),
    },
  });
  return true;
}

function answer(h: SessionTalkHost, q: EscalationQuestion, id: string): void {
  const choice = q.choices.find((c) => c.id === id) ?? q.choices[0];
  if (choice?.mood) game.patchSave((s) => withGirl(s, q.speaker, (g) => ({ ...g, mood: Math.max(0, Math.min(100, g.mood + choice.mood!)) })));
  apply(h, choice?.change ?? null);
}

/** Applies a change to the running session (also the scene host's way in). */
export function apply(h: SessionTalkHost, change: SessionChange | null): void {
  if (!change) {
    h.toAim();
    return;
  }
  switch (change.kind) {
    case 'break':
      h.takeBreak(change.seconds);
      return;
    case 'turns':
      h.turns = true;
      h.toAim();
      return;
    case 'join':
      if (h.req.girls.includes(change.girl)) {
        h.toAim();
        return;
      }
      game.toast(`${GIRL_LOOKS[change.girl].name} joins in.`);
      h.relive({ ...h.req, girls: [...h.req.girls, change.girl] });
      return;
    case 'position':
      h.relive({ ...h.req, position: change.to });
      return;
    case 'room':
      h.relive({ ...h.req, room: change.to, position: change.position });
      return;
  }
}

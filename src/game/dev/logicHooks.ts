// Lane LA's dev hooks (window.passOutLogic; dev server only): the story, the director, the request screens, the menus,
// for the UI smoke check (tools/gameSmokeUi.mjs) and console poking.
import type { ChapterId, FartGirlId, GameEvent, RequestId } from '../core/contracts.ts';
import { askNow } from '../core/escalation.ts';
import { distinctCards, simulateDays } from '../core/sim/days.ts';
import { enterChapter } from '../core/story/story.ts';
import { rand } from '../core/random.ts';
import { game } from '../world/store.ts';
import { logicDirector, logicHost } from '../ui/logic/runtime.ts';
import { holdWorld, setPaused } from '../ui/logic/pause.ts';
import { askInSession, logic } from '../ui/logic/store.ts';
import { runRequest } from '../ui/requests/run.ts';
import { type ScreenSetup, showRequestScreen, useRequest } from '../ui/requests/requestStore.ts';

export function installLogicHooks(): void {
  const api = {
    logic,
    request: useRequest,
    director: () => logicDirector(),
    /** The director's events so far (newest last). */
    log: () => logic.get().events.map((e) => ({ time: e.time, card: e.event.card, kind: e.event.kind })),
    /** Draws the next hour's events now (they play when the host is free). */
    drawNow: () => logicDirector()?.drawNow() ?? [],
    /** Plays one event now. */
    play: (ev: GameEvent) => {
      const d = logicDirector();
      const h = logicHost();
      return d && h ? d.play(ev, h.view()) : Promise.resolve();
    },
    runRequest: (id: RequestId, girl: FartGirlId = 'sophie') => {
      const h = logicHost();
      return h ? runRequest(id, girl, h.view(), h) : Promise.resolve();
    },
    /** Opens a request screen directly (the UI lab, screenshots). */
    showScreen: (setup: ScreenSetup, girl: FartGirlId = 'sophie') => showRequestScreen(setup, girl),
    closeScreen: () => useRequest.getState().screen?.done({ won: false, score: 0, mood: 0 }),
    setChapter: (c: ChapterId) => logic.patchProgress((p) => enterChapter(p, c)),
    addFlags: (...flags: string[]) => logic.patchProgress((p) => ({ ...p, flags: [...new Set([...p.flags, ...flags])] })),
    pause: (on: boolean) => setPaused(on),
    hold: (on: boolean) => holdWorld(on),
    overlay: (o: ReturnType<typeof logic.get>['overlay']) => logic.set({ overlay: o }),
    /** An escalation question on screen (as a session would ask it). */
    ask: () => {
      const q = askNow(
        { situation: 'floor_rest', position: 'floor_facesit', mode: 'faint', girls: [{ id: 'sophie', gas: 60, mood: 70 }], meter: 40, farts: 3, seconds: 30, asked: [] },
        { available: ['kiki'], unlocked: () => true }, null, rand(3), 1,
      );
      return q ? askInSession(q) : null;
    },
    /** The variety simulation (pure): what the director picks over `days` days. */
    simulate: (days = 1, chapter: ChapterId = 2, seed = game.get().save?.seed ?? 7) => {
      const hours = simulateDays({ days, seed, chapter });
      return {
        distinct: [...distinctCards(hours, 1, days)],
        hours: hours.map((h) => ({ hour: (h.time % 1440) / 60, day: h.day, fitting: h.fitting, events: h.events.map((e) => e.card) })),
      };
    },
  };
  (window as unknown as { passOutLogic: typeof api }).passOutLogic = api;
}

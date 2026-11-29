// The SceneHost (src/game/core/contracts.ts) on the lean runtime: what the director, the story and the requests call.
// E1 covered the core loop (the world view, busy, her roam fart, the floor face-sit session). E2A: the whole household in
// the view (Sophie, the sister, the friends at their activities), the story's chapter and flags (lane LA's progress, the
// bridge's StoryState), any fart girl's roam fart, a session with any girl, visits through the front door (the director
// drives them once it runs: `driveVisits`). Talk scenes play their lines in the dialog box (no 3D staging yet).
import type { FartGirlId, GirlId, GirlView, SessionHooks, SessionOutcome, SessionRequest, TalkScene, WorldView } from '../core/contracts.ts';
import { GIRL_IDS } from '../core/contracts.ts';
import { dayOf, timeOfDay } from '../core/clock.ts';
import { GIRLS } from '../data/girls.ts';
import { GUYS } from '../data/guys.ts';
import type { GameSceneHost, StoryState } from '../world/bridge.ts';
import { useDayEnd } from '../world/dayEndUi.ts';
import { emitWorld } from '../world/events.ts';
import { game } from '../world/store.ts';
import { roamNow, scenePlayer, sessionNow, startSession } from './flow.ts';
import { leanWorld } from './world.ts';

const ROOM_OF: Record<string, GirlView['room']> = { cook: 'kitchen', fridge: 'kitchen', tv: 'living', phone: 'living' };

/** A talk scene is up (playTalk): the director waits for it. */
let talking = false;

/** The lean host with the story's chapter and flags (lane LA's runtime makes it through the bridge). */
export function createLeanHost(story: StoryState = { chapter: () => 1, flags: () => [] }): GameSceneHost {
  let directorVisits = false;
  return {
    driveVisits(on: boolean): void {
      directorVisits = on;
      const r = roamNow();
      if (r) r.girls.household.autoVisits = !on;
    },
    view(): WorldView {
      const save = game.get().save;
      const time = save?.time ?? 0;
      const r = roamNow();
      // A new game's world starts with the local plan on: the director's choice holds for it too.
      if (r && directorVisits && r.girls.household.autoVisits) r.girls.household.autoVisits = false;
      const room = r ? leanWorld()?.house?.roomAt(r.player.x, r.player.z, r.level)?.id ?? null : null;
      return {
        time, day: dayOf(time), weekday: (dayOf(time) - 1) % 7, timeOfDay: timeOfDay(time), chapter: story.chapter(), flags: story.flags(),
        // Sophie from her own day, the sister and the friends from the household.
        girls: GIRL_IDS.map((id) => {
          if (id === 'sophie') {
            return {
              id, home: true, activity: r?.sophie.activity ?? null, room: ROOM_OF[r?.sophie.activity ?? ''] ?? null,
              gas: save?.girls[id].gas ?? 0, mood: save?.girls[id].mood ?? 50, flavour: save?.girls[id].flavour ?? null,
            };
          }
          const g = r?.girls.here(id) ?? null;
          return {
            id, home: !!g, activity: g?.activity ?? null, room: g ? leanWorld()?.house?.roomAt(g.x, g.z, 0)?.id ?? null : null,
            gas: save?.girls[id].gas ?? 0, mood: save?.girls[id].mood ?? 50, flavour: save?.girls[id].flavour ?? null,
          };
        }),
        him: { room, meter: save?.meter ?? 0, asleep: useDayEnd.getState().sleeping },
      };
    },
    busy(): boolean {
      const g = game.get();
      // W1: the stairs' fade too (a scene started behind it would be put on the other floor when he arrives).
      return g.phase !== 'roam' || g.paused || !!g.dialog || g.fridgeOpen || g.prompt?.kind === 'sniff' || !!scenePlayer() || !!sessionNow()
        || !!roamNow()?.stairs.busy || talking || useDayEnd.getState().sleeping;
    },
    roamFart(girl: FartGirlId = 'sophie'): void {
      const r = roamNow();
      if (!r || game.get().phase !== 'roam') return;
      if (girl === 'sophie') {
        r.fartNow('strong');
        return;
      }
      const g = r.girls.here(girl);
      if (g && g.mode === 'doing') r.fartGirl(g, 'strong');
    },
    startSession(req: SessionRequest, hooks?: SessionHooks): Promise<SessionOutcome> {
      return startSession(req, hooks);
    },
    playTalk(scene: TalkScene): Promise<string | null> {
      talking = true;
      return new Promise<string | null>((resolve) => {
        const lines = [...scene.lines];
        const next = (): void => {
          const line = lines.shift();
          if (!line) {
            resolve(null);
            return;
          }
          const name = line.who === 'him' ? (game.get().save?.him.name ?? 'You') : line.who in GIRLS ? GIRLS[line.who as keyof typeof GIRLS].name : GUYS[line.who as keyof typeof GUYS]?.name ?? '';
          const last = lines.length === 0;
          game.set({
            dialog: {
              speaker: name, text: line.text,
              choices: last && scene.choices?.length ? scene.choices : [{ id: 'next', label: 'Next' }],
              onPick: (id) => {
                game.set({ dialog: null });
                if (last) resolve(scene.choices?.length ? id : null);
                else next();
              },
            },
          });
        };
        next();
      }).finally(() => {
        talking = false;
      });
    },
    async visit(girl: GirlId, arrive: boolean): Promise<void> {
      const r = roamNow();
      if (!r || girl === 'sophie') return;
      // The director drives the visits from now on (the local plan would send them home again).
      if (!directorVisits) {
        directorVisits = true;
        r.girls.household.autoVisits = false;
      }
      if (arrive) game.toast(`${GIRLS[girl].name} is here.`);
      await r.girls.household.visit(girl, arrive);
      if (arrive) emitWorld({ kind: 'visit', girl });
    },
  };
}

/** A plain host (the dev hooks, checks without the story). */
export const leanHost: GameSceneHost = createLeanHost();

// The scene side of the game (the contract's SceneHost; docs/GAME_LANES.md): what lane LA's director sees of the live
// world (`view`) and what it can ask the scenes to do: a girl's fart during her activity (the Sniff prompt and its cut
// scene follow), a session on a position's stage (the result card included), a talk or story scene, a girl arriving at
// the front door or leaving through it. `busy` while a cut scene, a session, a talk scene, the sleep fade or a dialog
// holds the screen (the director waits). While the director runs (`driveVisits`), or from its first `visit`, the
// friends come and go only when it says (the local visit plan is off).
import { dayOf, timeOfDay } from '../core/clock.ts';
import type { ChapterId, FartGirlId, GirlId, RoomId, SceneHost, SessionHooks, SessionOutcome, SessionRequest, TalkScene, WorldView } from '../core/contracts.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { sniffRunning } from './cutscene.ts';
import { useDayEnd } from './dayEnd.ts';
import { cellAt } from './lightPlan.ts';
import { roamWorld } from './roam.ts';
import { sessionRunning, startSession } from './sessionFlow.ts';
import { emitWorld } from './events.ts';
import { game } from './store.ts';
import { playTalk, talkRunning } from './talkScene.ts';

/** What the scene host cannot know (lane LA's progress): the chapter and the story flags. */
export interface StoryState {
  chapter: () => ChapterId;
  flags: () => readonly string[];
}

/** The game's host: the contract's SceneHost plus who drives the friends' visits. */
export interface GameSceneHost extends SceneHost {
  /** On: the director brings and sends the friends (the local visit plan stays off); off: the local plan runs. */
  driveVisits(on: boolean): void;
}

const ROOMS: readonly RoomId[] = ['living', 'kitchen', 'bedroom', 'bathroom', 'gameroom', 'corridor', 'entrance'];

/** The room of a floor point in the house (null outside every room). */
export function roomOf(x: number, z: number): RoomId | null {
  const w = roamWorld();
  const room = w?.registry.get('room.house')?.room;
  const cell = cellAt((room?.cells ?? []).map((c) => ({ id: c.id, rect: c.rect })), x, z);
  return cell && (ROOMS as readonly string[]).includes(cell) ? (cell as RoomId) : null;
}

export function createSceneHost(story: StoryState = { chapter: () => 1, flags: () => [] }): GameSceneHost {
  let directorVisits = false;
  return {
    driveVisits(on: boolean): void {
      directorVisits = on;
      const w = roamWorld();
      if (w) w.household.autoVisits = !on;
    },
    view(): WorldView {
      const save = game.get().save;
      const w = roamWorld();
      // A new game's world starts with the local plan on: the director's choice holds for it too.
      if (w && directorVisits && w.household.autoVisits) w.household.autoVisits = false;
      const time = save?.time ?? 0;
      return {
        time,
        day: dayOf(time),
        weekday: (dayOf(time) - 1) % 7,
        timeOfDay: timeOfDay(time),
        chapter: story.chapter(),
        girls: w && save ? w.household.views(save, roomOf) : [],
        him: { room: w ? roomOf(w.player.x, w.player.z) : null, meter: save?.meter ?? 0, asleep: useDayEnd.getState().sleeping },
        flags: story.flags(),
      };
    },
    busy(): boolean {
      const g = game.get();
      // The Sniff prompt is the player's moment too: nothing starts over it (it took the sniff away).
      return g.phase !== 'roam' || g.paused || !!g.dialog || g.fridgeOpen || g.prompt?.kind === 'sniff' || sniffRunning() || sessionRunning() || talkRunning() || useDayEnd.getState().sleeping;
    },
    roamFart(girl: FartGirlId): void {
      const w = roamWorld();
      if (!w || game.get().phase !== 'roam') return;
      const g = w.household.get(girl);
      if (g.present && g.mode === 'doing') w.day.fart(girl);
    },
    startSession(req: SessionRequest, hooks?: SessionHooks): Promise<SessionOutcome> {
      return startSession(req, hooks);
    },
    playTalk(scene: TalkScene): Promise<string | null> {
      return playTalk(scene);
    },
    async visit(girl: GirlId, arrive: boolean): Promise<void> {
      const w = roamWorld();
      if (!w) return;
      // The director drives the visits from now on (the local plan would send them home again).
      if (!directorVisits) {
        directorVisits = true;
        w.household.autoVisits = false;
      }
      if (arrive) game.toast(`${GIRL_LOOKS[girl].name} is here.`);
      await w.household.visit(girl, arrive);
      if (arrive) emitWorld({ kind: 'visit', girl });
    },
  };
}

/** A plain host (dev hooks, checks without the story); the running game's is made by ui/logic/runtime.ts. */
export const sceneHost: SceneHost = createSceneHost();

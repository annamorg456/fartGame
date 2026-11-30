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
import { claimAttention, type Held, settled } from '../world/attention.ts';
import type { GameSceneHost, StoryState } from '../world/bridge.ts';
import { useDayEnd } from '../world/dayEndUi.ts';
import { emitWorld } from '../world/events.ts';
import { noteSpoke } from '../world/spoke.ts';
import { type Dialog, game } from '../world/store.ts';
import { roamNow, scenePlayer, sessionNow, startSession } from './flow.ts';
import { leanWorld } from './world.ts';

const ROOM_OF: Record<string, GirlView['room']> = { cook: 'kitchen', fridge: 'kitchen', tv: 'living', phone: 'living' };

/** A talk scene is up (playTalk): the director waits for it. */
let talking = false;

/**
 * Something holds the screen: a scene, a session (while it loads too: free roam is not active then), a dialog, the fridge,
 * his Sniff prompt, the stairs, the night; or is about to: a girl about to fart, Sophie on her way to him.
 */
export function heldNow(): Held {
  const g = game.get();
  const r = roamNow();
  if (!r || g.phase === 'title' || g.phase === 'creator' || g.phase === 'boot' || g.phase === 'loading') return 'away';
  // W1: the stairs' fade too (a scene started behind it would be put on the other floor when he arrives).
  if (g.phase !== 'roam' || !r.active || !!scenePlayer() || !!sessionNow() || useDayEnd.getState().sleeping) return 'big';
  if (g.paused || g.dialog || g.fridgeOpen || r.stairs.busy || r.sophie.called) return 'small';
  return g.prompt?.kind === 'sniff' || r.farting ? 'passing' : null;
}

const held = (): boolean => heldNow() !== null;

const gone = (): boolean => !roamNow() || game.get().phase === 'title' || game.get().phase === 'creator';
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * E3A: waits until free roam is free (a friend takes a minute to walk in and he may have started something else
 * meanwhile: a story's lines never come over a session), and with `calm` until he is settled (no errand, a moment to
 * himself); false when the game was left, another one began, or `seconds` passed first.
 */
async function whenFree(calm = false, seconds = Infinity): Promise<boolean> {
  const r = roamNow();
  const until = performance.now() + seconds * 1000;
  while (held() || (calm && !settled())) {
    if (gone() || roamNow() !== r || performance.now() > until) return false;
    await pause(150);
  }
  return !gone() && roamNow() === r;
}

/** A talk scene this soon after another (ms) goes on from it: the sister's line after a yes, a request's own question. */
const GOES_ON = 1500;
let lastTalkEnd = -Infinity;

/** How long a girl has to get somewhere her fart can be staged (ms). */
const FART_WAIT = 45_000;

/**
 * E3A: the director's fart: at once when she is at an activity whose Sniff is staged; asleep, walking or at a spot with
 * no staging, she gets to one first (the kitchen sink: "a midnight snack") and farts there.
 */
async function fartWhenStaged(girl: FartGirlId): Promise<void> {
  // Nothing else starts by itself until she has (or it is too late).
  const done = claimAttention();
  try {
    await stagedFart(girl);
  } finally {
    done();
  }
}

async function stagedFart(girl: FartGirlId): Promise<void> {
  const until = performance.now() + FART_WAIT;
  let sent = false;
  while (performance.now() < until && !gone()) {
    const r = roamNow()!;
    const world = leanWorld();
    if (settled(2) && r.level === 0) {
      if (girl === 'sophie') {
        if (r.sophie.mode === 'doing') {
          r.fartNow('strong');
          return;
        }
      } else {
        const g = r.girls.here(girl);
        if (!g) return;
        if (g.sniffable && g.activity !== 'sleep') {
          r.fartGirl(g, 'strong');
          return;
        }
        if (g.mode === 'doing' && !sent && world) {
          sent = true;
          g.goTo('wash_up', r.girls.household.world());
        }
      }
    }
    await pause(400);
  }
}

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
              id, home: true, activity: r?.sophie.activity ?? null,
              room: (r ? leanWorld()?.house?.roomAt(r.sophie.x, r.sophie.z, 0)?.id : null) ?? ROOM_OF[r?.sophie.activity ?? ''] ?? null,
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
      return talking || held();
    },
    settled(seconds?: number): Promise<boolean> {
      return whenFree(true, seconds);
    },
    roamFart(girl: FartGirlId = 'sophie'): void {
      if (!roamNow() || game.get().phase !== 'roam') return;
      void fartWhenStaged(girl);
    },
    startSession(req: SessionRequest, hooks?: SessionHooks): Promise<SessionOutcome> {
      return whenFree().then((free) => (free ? startSession(req, hooks) : {
        outcome: 'done' as const, farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position,
      }));
    },
    playTalk(scene: TalkScene): Promise<string | null> {
      talking = true;
      return whenFree(performance.now() - lastTalkEnd > GOES_ON).then((free) => new Promise<string | null>((resolve) => {
        if (!free) {
          resolve(null);
          return;
        }
        const lines = [...scene.lines];
        const next = (): void => {
          const line = lines.shift();
          if (!line) {
            resolve(null);
            return;
          }
          const name = line.who === 'him' ? (game.get().save?.him.name ?? 'You') : line.who in GIRLS ? GIRLS[line.who as keyof typeof GIRLS].name : GUYS[line.who as keyof typeof GUYS]?.name ?? '';
          const last = lines.length === 0;
          noteSpoke(line.who);
          let picked = false;
          const dialog: Dialog = {
            speaker: name, text: line.text,
            choices: last && scene.choices?.length ? scene.choices : [{ id: 'next', label: 'Next' }],
            onPick: (id) => {
              picked = true;
              game.set({ dialog: null });
              if (last) resolve(scene.choices?.length ? id : null);
              else next();
            },
          };
          // Something else took the dialog box: it comes back when that is over (its answer is waited for).
          const keep = window.setInterval(() => {
            if (picked || gone()) window.clearInterval(keep);
            else if (!held()) game.set({ dialog });
          }, 400);
          game.set({ dialog });
        };
        next();
      })).finally(() => {
        talking = false;
        lastTalkEnd = performance.now();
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

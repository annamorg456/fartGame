// The SceneHost (src/game/core/contracts.ts) on the lean runtime: what the director, the story and the requests call.
// E1 covers the core loop: the world view (the clock, Sophie, him), busy, her roam fart, the floor face-sit session;
// talk scenes play their lines in the dialog box (no 3D staging yet) and visits are acknowledged (E2 stages both).
import type { GirlView, SceneHost, SessionHooks, SessionOutcome, SessionRequest, TalkScene, WorldView } from '../core/contracts.ts';
import { GIRL_IDS } from '../core/contracts.ts';
import { timeOfDay } from '../core/clock.ts';
import { GIRLS } from '../data/girls.ts';
import { GUYS } from '../data/guys.ts';
import { game } from '../world/store.ts';
import { roamNow, scenePlayer, sessionNow, startSession } from './flow.ts';
import { leanWorld } from './world.ts';

const ROOM_OF: Record<string, GirlView['room']> = { cook: 'kitchen', fridge: 'kitchen', tv: 'living', phone: 'living' };

export const leanHost: SceneHost = {
  view(): WorldView {
    const save = game.get().save;
    const time = save?.time ?? 0;
    const r = roamNow();
    const room = r ? leanWorld()?.house?.roomAt(r.player.x, r.player.z, r.level)?.id ?? null : null;
    return {
      time, day: Math.floor(time / 1440) + 1, weekday: Math.floor(time / 1440) % 7, timeOfDay: timeOfDay(time), chapter: 1, flags: [],
      // E2A: Sophie from her own day, the sister and the friends from the household.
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
      him: { room, meter: save?.meter ?? 0, asleep: false },
    };
  },
  busy(): boolean {
    const g = game.get();
    // W1: the stairs' fade too (a scene started behind it would be put on the other floor when he arrives).
    return g.phase !== 'roam' || g.paused || !!g.dialog || g.fridgeOpen || g.prompt?.kind === 'sniff' || !!scenePlayer() || !!sessionNow()
      || !!roamNow()?.stairs.busy;
  },
  roamFart(): void {
    roamNow()?.fart('strong');
  },
  startSession(req: SessionRequest, hooks?: SessionHooks): Promise<SessionOutcome> {
    return startSession(req, hooks);
  },
  playTalk(scene: TalkScene): Promise<string | null> {
    return new Promise((resolve) => {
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
    });
  },
  visit(): Promise<void> {
    return Promise.resolve();
  },
};

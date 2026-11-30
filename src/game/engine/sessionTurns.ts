// Two girls taking turns in a session on the lean runtime (E2A; free play's "two girls", the director's sessions with
// two girls): one is on him, the other watches from the couch (her own roam clip at a free seat, free roam's dress);
// when the session run says it is the next girl's turn (engine/session.ts onTurn), a dip to black swaps them: the next
// girl takes the same baked part in the session's dress (Bare if the session went Bare), the other sits down to watch.
// Every rider plays the set's baked part (D6 in game-runner/notes/E2A.md). No React.
import type { FartGirlId, GirlId, PositionId } from '../core/contracts.ts';
import type { DressLevel } from '../core/types.ts';
import { GIRLS } from '../data/girls.ts';
import { game } from '../world/store.ts';
import type { GamePack } from './assets.ts';
import { setBareRider } from './bareQuestion.ts';
import { girlParts } from './cast.ts';
import type { LeanCharacter } from './character.ts';
import { fadeTo } from './fade.ts';
import type { LeanRoam } from './roam.ts';
import type { ScenePlayer } from './scenePlayer.ts';
import { RIDER_KEYS, togetherGirls } from './together.ts';

const DIP = 0.35;

/** Whether the couch is free and in the shot's room to watch from (the floor's positions; elsewhere the watcher is out of the shot). */
export const couchFree = (p: PositionId): boolean => p === 'floor_facesit' || p === 'all_fours' || p === 'hip_sniff' || p === 'passing';

interface Bencher {
  id: FartGirlId;
  c: LeanCharacter;
  /** Down on the couch to watch (free roam's dress, her own clip). */
  watch: () => Promise<void>;
}

export interface Bench {
  /** The girl on him now. */
  rider: FartGirlId;
  /** The next girl's turn (the session run's onTurn). */
  turn: (id: FartGirlId) => Promise<void>;
  /** E3A: the session moved to another position: the watchers come back to the couch or leave the shot. */
  moved: (position: PositionId) => void;
  /** One frame: the watching girls' clips. */
  tick: (dt: number) => void;
  /** All of them on him at once (engine/together.ts): the others in the session's dress, in the scene player's cast; who, in order. */
  together: () => Promise<FartGirlId[]>;
  /** No longer all at once: the cast is empty (`end`: the session is over, free roam's dress back; else `moved` follows). */
  apart: (end: boolean) => void;
  /** The others on him take their underwear off too. */
  goBare: () => Promise<void>;
  /** The rider when she is not Sophie (the flow puts her outfit back after), else null. */
  riderOther: () => { id: GirlId; c: LeanCharacter } | null;
}

/**
 * The bench for a session's girls (the first rides first). Null with one girl, or when a girl is not in the house (she
 * is loaded and settled by the household first: `roam.girls.household.ensure`).
 */
export async function makeBench(o: {
  girls: readonly FartGirlId[]; roam: LeanRoam; sophie: LeanCharacter; pack: GamePack; dress: DressLevel; time: number;
  player: ScenePlayer; bare: () => boolean;
  /** E3A: the position playing (the watchers sit on the couch only for the living room floor's). */
  position?: () => PositionId;
}): Promise<Bench | null> {
  if (o.girls.length < 2) return null;
  const seats = new Map<FartGirlId, Bencher>();
  const couch = (): boolean => couchFree(o.position?.() ?? 'floor_facesit');
  for (const id of o.girls) {
    if (id === 'sophie') {
      seats.set(id, {
        id, c: o.sophie,
        watch: async () => {
          await o.sophie.setParts(girlParts(o.pack, 'sophie', o.dress, 'roam'));
          o.roam.sophie.place(couch() ? 'tv' : 'cook', game.get().save?.time ?? o.time, 60);
          o.sophie.setVisible(couch());
        },
      });
      continue;
    }
    const g = await o.roam.girls.household.ensure(id);
    if (!g) return null;
    seats.set(id, {
      id, c: g.c,
      watch: async () => {
        await g.c.setParts(girlParts(o.pack, id, o.dress, 'roam'));
        if (!g.settle(o.roam.girls.household.world(), 'tv', (game.get().save?.time ?? o.time) + 120)) g.settle(o.roam.girls.household.world(), 'phone', o.time + 120);
        g.c.setVisible(couch());
      },
    });
  }
  let rider = o.girls[0]!;
  let on: FartGirlId[] = [];
  // The others watch from the couch from the start.
  await Promise.all(o.girls.slice(1).map((id) => seats.get(id)!.watch()));
  const bench: Bench = {
    get rider() {
      return rider;
    },
    set rider(v: FartGirlId) {
      rider = v;
    },
    async turn(id: FartGirlId): Promise<void> {
      const next = seats.get(id);
      const prev = seats.get(rider);
      if (!next || !prev || id === rider) return;
      await fadeTo(1, DIP);
      try {
        await next.c.setParts(girlParts(o.pack, id, o.bare() ? 'bare' : o.dress, 'session'));
        o.player.setHer(next.c);
        next.c.setVisible(true);
        rider = id;
        setBareRider(id === 'sophie' ? null : { id, c: next.c });
        await prev.watch();
        game.toast(`${GIRLS[id].name}'s turn.`, 2.2);
      } finally {
        await fadeTo(0, DIP);
      }
    },
    moved(): void {
      for (const s of seats.values()) if (s.id !== rider && !on.includes(s.id)) void s.watch();
    },
    tick(dt: number): void {
      for (const s of seats.values()) if (s.id !== rider && !on.includes(s.id)) s.c.update(dt);
    },
    async together(): Promise<FartGirlId[]> {
      const all = togetherGirls(rider, o.girls);
      o.player.cast.clear();
      on = all.slice(1);
      await Promise.all(on.map(async (id, i) => {
        const s = seats.get(id)!;
        await s.c.setParts(girlParts(o.pack, id, o.bare() ? 'bare' : o.dress, 'session'));
        s.c.clearFaces();
        s.c.setVisible(true);
        o.player.cast.set(RIDER_KEYS[i + 1]!, s.c);
      }));
      return all;
    },
    apart(end: boolean): void {
      const were = on;
      on = [];
      o.player.cast.clear();
      for (const id of were) {
        const s = seats.get(id)!;
        s.c.shift.set(0, 0, 0);
        // (Sophie's own outfit and place are the flow's at the session's end.)
        if (end && id !== 'sophie') void s.c.setParts(girlParts(o.pack, id, o.dress, 'roam'));
      }
    },
    async goBare(): Promise<void> {
      await Promise.all(on.map((id) => seats.get(id)!.c.setParts(girlParts(o.pack, id, 'bare', 'session'))));
    },
    riderOther: () => (rider === 'sophie' ? null : { id: rider, c: seats.get(rider)!.c }),
  };
  return bench;
}

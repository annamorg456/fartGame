import { beforeEach, describe, expect, it } from 'vitest';
import type { GameEvent, SceneHost, SessionOutcome, SessionRequest, TalkScene, WorldView } from '../core/contracts.ts';
import { WorldDirector } from './director.ts';
import { clearOffers, noteOffer, offeredToday, offerKind } from './offerLedger.ts';

class Host implements SceneHost {
  time = 19 * 60;
  talks: TalkScene[] = [];
  sessions: SessionRequest[] = [];
  view(): WorldView {
    return {
      time: this.time, day: Math.floor(this.time / 1440) + 1, weekday: 0, timeOfDay: 'evening', chapter: 2,
      girls: [{ id: 'sophie', home: true, activity: 'tv', room: 'living', gas: 70, mood: 70, flavour: null }], him: { room: 'living', meter: 0, asleep: false }, flags: [],
    };
  }
  busy(): boolean {
    return false;
  }
  roamFart(): void {}
  async startSession(req: SessionRequest): Promise<SessionOutcome> {
    this.sessions.push(req);
    return { outcome: 'fainted', farts: 1, deadly: 0, longestRun: 1, seconds: 1, girls: req.girls, position: req.position };
  }
  async playTalk(scene: TalkScene): Promise<string | null> {
    this.talks.push(scene);
    return scene.choices ? 'no' : null;
  }
  async visit(): Promise<void> {}
}

const movie: GameEvent = { card: 'sit_movie', kind: 'situation', ask: true, request: { situation: 'movie_night', position: 'couch_sit', girls: ['sophie'] } };

describe('no double offer of the same thing the same day', () => {
  beforeEach(() => clearOffers());

  it('keeps the kinds by day', () => {
    expect(offerKind('dinner')).toBe('dinner');
    expect(offerKind('hide_seek')).toBe('hide_seek');
    expect(offerKind('floor_rest')).toBeNull();
    noteOffer('dinner', 600);
    expect(offeredToday('dinner', 1200)).toBe(true);
    expect(offeredToday('movie_night', 1200)).toBe(false);
    expect(offeredToday('dinner', 1500)).toBe(false);
    expect(offeredToday(null, 600)).toBe(false);
  });

  it('the director skips what she already offered today, and asks again tomorrow', async () => {
    const host = new Host();
    const d = new WorldDirector({ host, seed: () => 1, him: () => 'Theo' });
    noteOffer('movie_night', host.time);
    await d.play(movie, host.view());
    expect(host.talks).toHaveLength(0);
    host.time += 1440;
    await d.play(movie, host.view());
    expect(host.talks).toHaveLength(1);
    await d.play(movie, host.view());
    expect(host.talks).toHaveLength(1);
  });

  it('a hide and seek request counts as the same offer', async () => {
    const host = new Host();
    const asked: string[] = [];
    const d = new WorldDirector({ host, seed: () => 1, him: () => 'Theo', runRequest: async (r) => void asked.push(r) });
    const ev: GameEvent = { card: 'req_hide_seek', kind: 'request', request: 'hide_seek', girl: 'sophie' };
    await d.play(ev, host.view());
    await d.play(ev, host.view());
    expect(asked).toEqual(['hide_seek']);
    expect(offeredToday('hide_seek', host.time)).toBe(true);
  });
});

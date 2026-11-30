// The world director against a fake SceneHost: it waits while the host is busy, draws once per game hour, asks before a
// situation, sends the sister out first, plays story beats first.
import { describe, expect, it } from 'vitest';
import { GIRL_IDS, type GameEvent, type SceneHost, type SessionOutcome, type SessionRequest, type TalkScene, type WorldView } from '../core/contracts.ts';
import { resetAttention, startErrand, tickAttention, watchAttention } from './attention.ts';
import { stillFits, WorldDirector } from './director.ts';
import { clearOffers } from './offerLedger.ts';

class FakeHost implements SceneHost {
  time = 19 * 60;
  isBusy = false;
  talks: TalkScene[] = [];
  sessions: SessionRequest[] = [];
  farts: string[] = [];
  answer: string | null = 'yes';
  view(): WorldView {
    return {
      time: this.time, day: 1, weekday: 0, timeOfDay: 'evening', chapter: 2,
      girls: GIRL_IDS.map((id) => ({ id, home: id === 'sophie' || id === 'chiara', activity: 'tv', room: 'living', gas: 70, mood: 70, flavour: null })),
      him: { room: 'living', meter: 0, asleep: false }, flags: [],
    };
  }
  busy(): boolean {
    return this.isBusy;
  }
  roamFart(girl: 'sophie' | 'kiki' | 'elena' | 'maya'): void {
    this.farts.push(girl);
  }
  async startSession(req: SessionRequest): Promise<SessionOutcome> {
    this.sessions.push(req);
    return { outcome: 'fainted', farts: 5, deadly: 1, longestRun: 2, seconds: 60, girls: req.girls, position: req.position };
  }
  async playTalk(scene: TalkScene): Promise<string | null> {
    this.talks.push(scene);
    return scene.choices ? this.answer : null;
  }
  async visit(): Promise<void> {}
}

const situation: GameEvent = { card: 'sit_movie', kind: 'situation', ask: true, request: { situation: 'movie_night', position: 'couch_sit', girls: ['sophie'] } };

describe('the world director', () => {
  it('asks first, sends the sister out, then runs the session with hooks', async () => {
    const host = new FakeHost();
    const outcomes: SessionOutcome[] = [];
    const d = new WorldDirector({ host, seed: () => 1, him: () => 'Theo', hooksFor: () => ({ ask: () => null }), onOutcome: (_r, o) => outcomes.push(o) });
    await d.play(situation, host.view());
    expect(host.talks[0]!.choices?.map((c) => c.id)).toEqual(['yes', 'no']);
    expect(host.talks[1]!.lines[0]!.who).toBe('chiara');
    expect(host.sessions).toHaveLength(1);
    expect(outcomes).toHaveLength(1);
  });

  it('does nothing more on "not now"', async () => {
    const host = new FakeHost();
    host.answer = 'no';
    const d = new WorldDirector({ host, seed: () => 1, him: () => 'Theo' });
    await d.play(situation, host.view());
    expect(host.sessions).toHaveLength(0);
  });

  it('waits while busy and draws once per hour', async () => {
    const host = new FakeHost();
    const d = new WorldDirector({ host, seed: () => 3, him: () => 'Theo' });
    d.drawOnStart = false;
    let draws = 0;
    const draw = d.drawNow.bind(d);
    d.drawNow = (v) => {
      draws++;
      return draw(v);
    };
    host.isBusy = true;
    host.time += 60;
    await d.tick();
    expect(draws).toBe(0);
    host.isBusy = false;
    await d.tick();
    expect(draws).toBe(0);
    host.time += 60;
    for (let i = 0; i < 5; i++) await d.tick();
    expect(draws).toBe(1);
    host.time += 60;
    await d.tick();
    expect(draws).toBe(2);
  });

  it('never over an errand or right after a talk (the user: "it\'s overlapping"), and drops what no longer fits', async () => {
    const host = new FakeHost();
    const d = new WorldDirector({ host, seed: () => 3, him: () => 'Theo' });
    let held: 'small' | null = null;
    clearOffers();
    watchAttention({ held: () => held, carrying: () => false });
    resetAttention();
    let draws = 0;
    d.drawNow = (v) => {
      draws++;
      (d as unknown as { queue: unknown[] }).queue.push({ event: situation, at: v!.time });
      return [situation];
    };
    try {
      // Just out of a talk with Kiki, who wants beans.
      held = 'small';
      tickAttention(0.1);
      held = null;
      startErrand('kiki');
      tickAttention(12);
      await d.tick();
      expect(draws).toBe(0);
      expect(host.talks).toHaveLength(0);
      // The errand over, a moment later it may ask.
      tickAttention(60);
      tickAttention(1);
      await d.tick();
      expect(draws).toBe(1);
      expect(host.talks[0]!.lines[0]!.who).toBe('sophie');
    } finally {
      watchAttention(null);
    }
    // An event whose girl has gone home, or fallen asleep, is dropped; a beat that is not due any more too.
    const view = host.view();
    const kiki: GameEvent = { ...situation, request: { situation: 'movie_night', position: 'couch_sit', girls: ['kiki'] } } as GameEvent;
    expect(stillFits(situation, view, null)).toBe(true);
    expect(stillFits(kiki, view, null)).toBe(false);
    expect(stillFits({ card: 'story_x', kind: 'story', beat: 'ch2_sleepover' }, view, null)).toBe(false);
    expect(stillFits({ card: 'story_x', kind: 'story', beat: 'ch2_sleepover' }, view, 'ch2_sleepover')).toBe(true);
    expect(stillFits({ card: 'visit_arrive_kiki', kind: 'visit', girl: 'kiki', arrive: false }, view, null)).toBe(false);
  });

  it('plays a due story beat before anything else', async () => {
    const host = new FakeHost();
    const played: string[] = [];
    const d = new WorldDirector({ host, seed: () => 1, him: () => 'Theo', storyBeat: () => 'ch2_friends', playStory: async (b) => void played.push(b) });
    const events = d.drawNow();
    expect(events.at(-1)).toMatchObject({ kind: 'story', beat: 'ch2_friends' });
    await d.play(events.at(-1)!, host.view());
    expect(played).toEqual(['ch2_friends']);
  });
});

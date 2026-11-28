import { describe, expect, it } from 'vitest';
import { GIRL_IDS, type GirlView, type WorldView } from '../contracts.ts';
import { newProgress, parseProgress, type Progress } from '../progress.ts';
import { BEATS } from '../../data/story/index.ts';
import { CHAPTERS } from '../../data/story/chapters.ts';
import { beatPlayed, chapterGoals, dueBeat, noteStory, type StoryEvent } from './story.ts';
import { HINTS, nextHint } from './tutorial.ts';

const view = (hour: number, home: readonly string[] = GIRL_IDS): WorldView => ({
  time: 1440 * 3 + hour * 60, day: 4, weekday: 3, timeOfDay: 'evening', chapter: 1,
  girls: GIRL_IDS.map((id): GirlView => ({ id, home: home.includes(id), activity: home.includes(id) ? 'tv' : 'away', room: 'living', gas: 50, mood: 60, flavour: null })),
  him: { room: 'living', meter: 0, asleep: false }, flags: [],
});

/** Plays every due beat (saying yes) and the events its session or request would bring. */
function playDue(p: Progress, hour: number, seen?: Array<string | number>, max = 20): Progress {
  for (let guard = 0; guard < max; guard++) {
    const b = dueBeat(p, view(hour));
    if (!b) return p;
    for (const g of b.then?.visit ?? []) p = noteStory(p, { kind: 'visit', girl: g });
    if (b.then?.session) {
      const s = b.then.session;
      p = noteStory(p, { kind: 'session', outcome: 'fainted', situation: s.situation, position: s.position, girls: s.girls });
    }
    if (b.then?.request) p = noteStory(p, { kind: 'request', request: b.then.request, won: true });
    p = beatPlayed(p, b, true, view(hour).time);
    if (seen && seen.at(-1) !== p.chapter) seen.push(p.chapter);
  }
  return p;
}

describe('the story', () => {
  it('has the sister in no session, and every session girl is a fart girl', () => {
    for (const b of BEATS) {
      expect(b.then?.session?.girls ?? []).not.toContain('chiara');
      for (const l of b.lines) expect(typeof l.text).toBe('string');
    }
  });

  it('plays from chapter 1 to free play through its beats and the game\'s events', () => {
    let p = newProgress(9);
    const chaptersSeen: Array<string | number> = [p.chapter];
    const ev = (e: StoryEvent): void => {
      p = noteStory(p, e);
    };
    for (let round = 0; round < 12 && p.chapter !== 'free'; round++) {
      // What the player does in a round: look in POV, feed, sniff, a session that faints him with every girl.
      ev({ kind: 'pov' });
      ev({ kind: 'fed', girl: 'sophie' });
      ev({ kind: 'sniff' });
      for (const g of ['sophie', 'kiki', 'elena', 'maya'] as const) {
        ev({ kind: 'session', outcome: 'fainted', situation: 'floor_rest', position: 'floor_facesit', girls: [g] });
      }
      for (const hour of [10, 13, 15, 18, 20, 22]) p = playDue(p, hour, chaptersSeen);
    }
    expect(chaptersSeen).toEqual([1, 2, 3, 4, 5, 'free']);
    expect(p.flags).toContain('free_play');
    expect(p.flags).toContain('pos:gas_mask');
    expect(BEATS.every((b) => p.beats.includes(b.id))).toBe(true);
  });

  it('does not end chapter 1 before its goals', () => {
    let p = newProgress(1);
    p = playDue(p, 20);
    expect(p.beats).toEqual(['ch1_intro']);
    expect(p.chapter).toBe(1);
    expect(chapterGoals(p).filter((g) => g.done)).toHaveLength(0);
    p = noteStory(p, { kind: 'session', outcome: 'fainted', situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] });
    expect(dueBeat(p, view(20))?.id).toBe('ch1_walk_in');
  });

  it('waits for the beat\'s hours and the girls it needs, and snoozes a "not now"', () => {
    let p = newProgress(1);
    p = { ...p, chapter: 2, beats: ['ch1_intro', 'ch1_walk_in', 'ch1_end'] };
    expect(dueBeat(p, view(10))).toBeNull();
    expect(dueBeat(p, view(18, ['sophie']))).toBeNull();
    const b = dueBeat(p, view(18))!;
    expect(b.id).toBe('ch2_friends');
    p = playDue(p, 18, undefined, 1);
    const kiki = dueBeat(p, view(14))!;
    expect(kiki.id).toBe('ch2_kiki');
    const snoozed = beatPlayed(p, kiki, false, view(14).time);
    expect(dueBeat(snoozed, view(14))?.id).not.toBe('ch2_kiki');
    expect(dueBeat(snoozed, { ...view(18), time: view(14).time + 200 })?.id).toBe('ch2_kiki');
  });

  it('counts goals from the chapter start', () => {
    let p = newProgress(1);
    p = noteStory(p, { kind: 'session', outcome: 'fainted', situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] });
    p = { ...p, chapter: 3, chapterStart: { ...p.counts } };
    expect(chapterGoals(p).find((g) => g.goal.id === 'faints')!.done).toBe(false);
  });

  it('keeps every chapter\'s goal ids unique', () => {
    for (const c of CHAPTERS) expect(new Set(c.goals.map((g) => g.id)).size).toBe(c.goals.length);
  });
});

describe('progress slot data', () => {
  it('belongs to its save', () => {
    const p = newProgress(77);
    expect(parseProgress(JSON.parse(JSON.stringify(p)), 77)).toEqual(p);
    expect(parseProgress(p, 78)).toBeNull();
    expect(parseProgress({ version: 1 }, 77)).toBeNull();
  });
});

describe('tutorial hints', () => {
  const w = { phase: 'roam', chapter: 1 as const, counts: {}, flags: [], carrying: false, sniffPrompt: false };
  it('teach in order and skip what is done or seen', () => {
    expect(nextHint(w, [])!.id).toBe('look');
    expect(nextHint(w, ['look'])!.id).toBe('pov');
    expect(nextHint({ ...w, counts: { pov: 1 } }, ['look'])!.id).toBe('fridge');
    expect(nextHint({ ...w, counts: { pov: 1 }, carrying: true }, ['look'])!.id).toBe('give');
    expect(nextHint({ ...w, sniffPrompt: true }, [])!.id).toBe('sniff');
    expect(nextHint({ ...w, phase: 'session' }, [])!.id).toBe('bar');
    expect(nextHint(w, HINTS.map((h) => h.id))).toBeNull();
  });
});

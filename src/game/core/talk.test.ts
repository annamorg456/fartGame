import { describe, expect, it } from 'vitest';
import { linesFor } from './director/lines.ts';
import { rand } from './random.ts';
import { endsInStorm, GASSY_GAS, openerKey, pickReplies, STORM_COOLDOWN, STORM_GAS, topicFor, type TalkTopic } from './talk.ts';
import { LINES } from '../data/lines/index.ts';
import { REPLIES } from '../data/lines/replies.ts';

const FART_PERSONALITIES = ['teaser', 'chaotic', 'competitive', 'shy'] as const;

describe('the talk cycle (docs/GAME_FEEDBACK.md 2 and 8)', () => {
  it('opens with a topic that fits her gas and mood; the sister has her own', () => {
    expect(topicFor('chiara', 90, 90)).toBe('sister');
    expect(topicFor('sophie', GASSY_GAS, 50)).toBe('gassy');
    expect(topicFor('sophie', 10, 90)).toBe('hungry');
    expect(topicFor('sophie', 30, 75)).toBe('happy');
    expect(topicFor('kiki', 30, 50)).toBe('greet');
  });

  it('ends in the storm only now and then: with gas, by chance, never right after the last one, never the sister', () => {
    expect(endsInStorm('sophie', STORM_GAS - 1, 9999, 0)).toBe(false);
    expect(endsInStorm('sophie', STORM_GAS, 9999, 0.1)).toBe(true);
    expect(endsInStorm('sophie', STORM_GAS, 9999, 0.5)).toBe(false);
    expect(endsInStorm('sophie', 100, 9999, 0.7)).toBe(true);
    expect(endsInStorm('sophie', 100, STORM_COOLDOWN - 1, 0)).toBe(false);
    expect(endsInStorm('chiara', 100, 9999, 0)).toBe(false);
    // Over many talks at a full tank, about three in four end in a storm; at the threshold, fewer than one in three.
    const share = (gas: number): number => Array.from({ length: 1000 }, (_, i) => endsInStorm('sophie', gas, 9999, i / 1000)).filter(Boolean).length / 1000;
    expect(share(100)).toBeCloseTo(0.75, 2);
    expect(share(STORM_GAS)).toBeCloseTo(0.3, 2);
  });

  it('has an opener line for every topic and personality', () => {
    const cases: Array<[TalkTopic, readonly string[]]> = [
      ['greet', FART_PERSONALITIES], ['hungry', FART_PERSONALITIES], ['happy', FART_PERSONALITIES], ['gassy', FART_PERSONALITIES],
      ['sister', ['sister']],
    ];
    for (const [topic, personalities] of cases) {
      for (const p of personalities) {
        for (const mood of [40, 80]) expect(linesFor(openerKey(topic, mood), p as never).length, `${topic} ${p}`).toBeGreaterThan(0);
      }
    }
  });

  it('offers replies that fit the line: a set per topic, never the old fixed three', () => {
    for (const set of Object.values(REPLIES)) {
      for (const o of set.options) {
        expect(o.label).not.toBe('What do you feel like eating?');
        expect(o.label).not.toBe('You look nice today.');
      }
    }
    expect(REPLIES.hungry!.options.filter((o) => o.next === 'food').length).toBeGreaterThanOrEqual(2);
    // A gassy hint mostly leads to the storm, but he can change the subject; her warning always has a way out.
    expect(REPLIES.gassy!.options.some((o) => o.next === 'storm')).toBe(true);
    expect(REPLIES.gassy!.options.some((o) => o.next !== 'storm')).toBe(true);
    expect(REPLIES.storm!.options.some((o) => o.next === 'storm_hold')).toBe(true);
    expect(REPLIES.sister!.options.some((o) => o.next === 'storm')).toBe(false);
    // The user's own line is always among the replies to her storm warning.
    expect(REPLIES.storm!.options[0]!.label).toBe('Don\'t worry, I won\'t get mad at a bit of gas.');
    expect(REPLIES.storm!.keep).toBeGreaterThanOrEqual(1);
  });

  it('picks three different replies, the kept ones first, and varies them from talk to talk', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 40; seed++) {
      const picked = pickReplies(REPLIES.storm!, rand(seed));
      expect(picked).toHaveLength(3);
      expect(new Set(picked.map((o) => o.label)).size).toBe(3);
      expect(picked[0]!.label).toBe('Don\'t worry, I won\'t get mad at a bit of gas.');
      seen.add(picked.map((o) => o.label).join('|'));
    }
    expect(seen.size).toBeGreaterThan(3);
    expect(pickReplies(REPLIES.close!, rand(3), 2)).toHaveLength(2);
  });

  it('has her answers for every personality (the storm lines only for the girls who fart)', () => {
    for (const key of ['talk_day', 'talk_tease_back', 'talk_food', 'storm', 'storm_ok', 'storm_dare', 'storm_hold', 'talk_low']) {
      for (const p of FART_PERSONALITIES) expect(linesFor(key, p).length, `${key} ${p}`).toBeGreaterThan(0);
    }
    for (const key of ['talk_day', 'talk_tease_back', 'talk_food', 'talk_bye']) expect(linesFor(key, 'sister').length, key).toBeGreaterThan(0);
    for (const key of ['storm', 'storm_ok', 'storm_dare', 'storm_hold']) expect(LINES[key]!.sister).toBeUndefined();
  });
});

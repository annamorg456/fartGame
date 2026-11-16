import { describe, expect, it } from 'vitest';
import type { Posture } from '../assets/manifest.ts';
import { CHAOS_ACTIONS, type ChaosCharacter, freeSpans, MIN_CHAOS_BLOCK, planChaos } from './chaos.ts';
import { DELAY_RANGE, NEIGHBOUR_DELAY_RANGE, type NearbyCandidate, planNearbyReactions } from './reactions/nearby.ts';

const ids = (): (() => string) => {
  let n = 0;
  return () => `b${n++}`;
};
const people = (postures: Array<Posture | null>): ChaosCharacter[] =>
  postures.map((p, i) => ({ id: `c${i}`, postureAt: () => p }));
const six = people(['stand', 'stand', 'sit', 'sit', 'stacked', 'stacked']);
const opts = { start: 0, end: 8, seed: 1234 };
const sig = (seed: number): string =>
  planChaos(six, { ...opts, seed, newId: ids() }).map((e) => `${e.characterId}:${e.layer}:${e.block.clipId}@${e.block.start}`).join();

describe('chaos helper (L2, §30.5)', () => {
  it('is deterministic for a seed and different for another', () => {
    expect(sig(1234)).toBe(sig(1234));
    expect(sig(1235)).not.toBe(sig(1234));
  });

  it('fills only the upper, head, additive and face rows, inside the range', () => {
    const plan = planChaos(six, { ...opts, newId: ids() });
    expect(plan.length).toBeGreaterThan(6 * 3);
    for (const e of plan) {
      expect(['upper', 'head', 'additive', 'face']).toContain(e.layer);
      expect(e.block.start).toBeGreaterThanOrEqual(0);
      expect(e.block.start + e.block.length).toBeLessThanOrEqual(8 + 1e-6);
      expect(e.block.length).toBeGreaterThanOrEqual(MIN_CHAOS_BLOCK - 1e-6);
      expect(e.block.speed).toBeGreaterThanOrEqual(0.25);
      expect(e.block.speed).toBeLessThanOrEqual(2);
      expect(e.block.chaos).toEqual({ seed: 1234 });
    }
    for (const c of six) {
      for (const layer of ['upper', 'head', 'additive'] as const) {
        expect(plan.some((e) => e.characterId === c.id && e.layer === layer)).toBe(true);
      }
    }
  });

  it('never overlaps blocks on the same row of a character and never repeats an action back to back', () => {
    const plan = planChaos(six, { ...opts, newId: ids() });
    for (const c of six) {
      for (const layer of ['upper', 'head', 'additive', 'face'] as const) {
        const row = plan.filter((e) => e.characterId === c.id && e.layer === layer).sort((a, b) => a.block.start - b.block.start);
        for (let i = 1; i < row.length; i++) {
          const prev = row[i - 1];
          const cur = row[i];
          if (!prev || !cur) continue;
          expect(cur.block.start).toBeGreaterThanOrEqual(prev.block.start + prev.block.length - 1e-6);
          if (layer !== 'face') expect(cur.actionId).not.toBe(prev.actionId);
        }
      }
    }
  });

  it('keeps characters out of sync', () => {
    const plan = planChaos(six, { ...opts, newId: ids() });
    for (const layer of ['upper', 'head', 'additive'] as const) {
      const firsts = six.map((c) => plan.find((e) => e.characterId === c.id && e.layer === layer)?.block.start ?? -1);
      for (let i = 0; i < firsts.length; i++) {
        for (let j = i + 1; j < firsts.length; j++) expect(Math.abs((firsts[i] ?? 0) - (firsts[j] ?? 0))).toBeGreaterThan(0.02);
      }
    }
    // No two characters start the same clip at (nearly) the same time.
    const starts = plan.filter((e) => e.layer !== 'face');
    for (const a of starts) {
      for (const b of starts) {
        if (a === b || a.characterId === b.characterId || a.block.clipId !== b.block.clipId) continue;
        const sync = Math.abs(a.block.start - b.block.start) < 0.05 && Math.abs(a.block.speed - b.block.speed) < 0.02 && a.block.offset === b.block.offset;
        expect(sync).toBe(false);
      }
    }
  });

  it('picks actions that suit the posture', () => {
    const plan = planChaos(people(['lie_front']), { ...opts, newId: ids() });
    for (const e of plan) {
      if (e.layer === 'face') continue;
      const action = CHAOS_ACTIONS.find((a) => a.id === e.actionId);
      expect(action?.bases).toContain('lie_front');
    }
    expect(plan.some((e) => e.layer === 'upper')).toBe(false);
    const meta = planChaos(people(['sit']), {
      ...opts, newId: ids(), clipInfo: (clipId) => ({ duration: 2, compatibleBases: clipId === 'clip.laughing' ? ['sit'] : ['stand'] }),
    });
    for (const e of meta.filter((x) => x.layer !== 'face')) expect(e.block.clipId).toBe('clip.laughing');
  });

  it('keeps arms and faces out of boxes and heads still in head boxes; only installed clips (the head nod)', () => {
    const long = { start: 0, end: 60, seed: 77 };
    const inBox = planChaos([{ id: 'a', postureAt: () => 'kneel', enclosureAt: () => 'body' }], { ...long, newId: ids() });
    expect(inBox.some((e) => e.layer === 'head')).toBe(true);
    for (const e of inBox.filter((x) => x.layer !== 'face')) expect(CHAOS_ACTIONS.find((a) => a.id === e.actionId)?.reach).toBeUndefined();
    const headBox = planChaos([{ id: 'a', postureAt: () => 'lie_back', enclosureAt: () => 'head' }], { ...long, newId: ids() });
    expect(headBox.length).toBeGreaterThan(0);
    expect(headBox.some((e) => e.layer === 'head' || e.actionId === 'flail_face' || e.actionId === 'laugh_point')).toBe(false);
    // Standing-authored face reactions stay off lying bodies (the pool's own bases).
    const lying = planChaos(people(['lie_back', 'lie_side']), { ...long, newId: ids() });
    expect(lying.some((e) => e.actionId === 'flail_face' || e.actionId === 'laugh_point' || e.actionId === 'nod')).toBe(false);
    // The nod plays its own clip, and only once the library has it.
    const info = (installed: boolean) => (clipId: string) => (clipId === 'clip.nod' && !installed ? null : { duration: 1.6, compatibleBases: ['stand' as const] });
    const heads = (installed: boolean) => planChaos(people(['stand']), { ...long, newId: ids(), clipInfo: info(installed) }).filter((e) => e.layer === 'head');
    expect(heads(false).some((e) => e.actionId === 'nod')).toBe(false);
    expect(heads(true).filter((e) => e.actionId === 'nod').every((e) => e.block.clipId === 'clip.nod')).toBe(true);
    expect(heads(true).some((e) => e.actionId === 'nod')).toBe(true);
  });

  it('fills around the user\'s own blocks and honours the row switches', () => {
    const busy = { upper: [{ start: 2, length: 3 }] };
    const plan = planChaos([{ id: 'a', postureAt: () => 'stand', busy }], { ...opts, newId: ids() });
    for (const e of plan.filter((x) => x.layer === 'upper')) {
      expect(e.block.start + e.block.length <= 2 + 1e-6 || e.block.start >= 5 - 1e-6).toBe(true);
    }
    const noHead = planChaos(six, { ...opts, newId: ids(), layers: { head: false, face: false } });
    expect(noHead.some((e) => e.layer === 'head' || e.layer === 'face')).toBe(false);
    expect(noHead.some((e) => e.layer === 'upper')).toBe(true);
    expect(planChaos(six, { start: 3, end: 3.2, seed: 1, newId: ids() })).toEqual([]);
  });

  it('free spans skip busy time and short gaps', () => {
    expect(freeSpans(0, 8, [{ start: 2, length: 1 }, { start: 3.2, length: 1 }])).toEqual([[0, 2], [4.2, 8]]);
    expect(freeSpans(0, 8)).toEqual([[0, 8]]);
  });
});

describe('stack-neighbour reactions (L2, §23.5)', () => {
  const at = (x: number): [number, number, number] => [x, 0, 0];
  const candidates: NearbyCandidate[] = [
    { id: 'near', position: at(0.5), posture: 'stand' },
    { id: 'above', position: at(0.1), posture: 'stacked', stackRank: 1, stackNeighbour: true },
    { id: 'below', position: at(0.1), posture: 'stacked', stackRank: 1, stackNeighbour: true },
    { id: 'top', position: at(0.1), posture: 'stacked', stackRank: 2 },
    { id: 'far', position: at(2), posture: 'stand' },
  ];
  const o = { sourceId: 'src', source: at(0), t: 1, seed: 9 };

  it('direct neighbours first, then the rest of the stack, then the others', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planNearbyReactions(candidates, { ...o, seed });
      expect(plan.map((p) => p.characterId).slice(0, 3)).toEqual(['above', 'below', 'top']);
      const delay = (id: string): number => plan.find((p) => p.characterId === id)?.delay ?? NaN;
      const firstWave = Math.max(delay('above'), delay('below'));
      expect(firstWave).toBeLessThanOrEqual(NEIGHBOUR_DELAY_RANGE[1]);
      for (const id of ['top', 'near', 'far']) expect(delay(id)).toBeGreaterThan(firstWave);
    }
  });

  it('keeps the usual delays without a stack', () => {
    const plain = candidates.filter((c) => c.stackRank === undefined);
    for (const p of planNearbyReactions(plain, o)) {
      expect(p.delay).toBeGreaterThanOrEqual(DELAY_RANGE[0]);
      expect(p.delay).toBeLessThanOrEqual(DELAY_RANGE[1]);
    }
  });
});

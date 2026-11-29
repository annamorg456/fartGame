import { describe, expect, it, vi } from 'vitest';
import { AnimationClip, Group, VectorKeyframeTrack } from 'three';
import type { GirlId } from '../core/contracts.ts';
import { ACTIVITIES } from '../data/activities.ts';
import type { LeanCharacter } from './character.ts';
import type { ClipSet } from './clips.ts';
import { LeanHousehold, OTHER_GIRLS } from './household.ts';
import { visitsFor } from '../world/householdRules.ts';

/** A stand-in character: the girl's logic only needs play, visibility, the group and the clip's state. */
function fakeChar(): LeanCharacter {
  let clip: AnimationClip | null = null;
  let t = 0;
  const c = {
    group: new Group(), shadow: new Group(), visible: true,
    play(next: AnimationClip) {
      clip = next;
      t = 0;
    },
    update(dt: number) {
      t += dt;
    },
    setVisible(on: boolean) {
      c.visible = on;
    },
    get placed() {
      return !!clip?.tracks.some((k) => k.name.startsWith('__group.'));
    },
    get finished() {
      return !!clip && t >= clip.duration;
    },
    hipsPosition: (out: never) => out,
    addFaces: () => undefined,
  };
  return c as unknown as LeanCharacter;
}

/** A clip set with every staged spot's loop, sit and rise (placed), and the free clips. */
function fakeSet(id: GirlId): ClipSet {
  const clips = new Map<string, AnimationClip>();
  const placed = (n: string, d = 1): void => {
    clips.set(n, new AnimationClip(n, d, [new VectorKeyframeTrack('__group.position', [0], [0, 0, 0])]));
  };
  for (const n of ['idle', 'walk', 'turn', 'eat']) clips.set(n, new AnimationClip(n, 1, []));
  for (const [a, def] of Object.entries(ACTIVITIES)) {
    if (a === 'fridge' || a === 'away') continue;
    if (id === 'chiara' && (a === 'sleep' || a === 'bed_phone')) continue;
    for (const s of def.spots) {
      placed(`act:${a}@${s.key}`);
      if (s.seat) {
        placed(`sit:${a}@${s.key}`, 1.5);
        placed(`rise:${a}@${s.key}`, 1.3);
      }
    }
  }
  return { name: `roam-${id}`, clips, meta: { walk: { duration: 1, speed: 1.5 } } };
}

function makeHousehold(seed: number, time: { now: number }, sophieSpot: string | null = 'stove'): LeanHousehold {
  return new LeanHousehold({
    time: () => time.now,
    nav: () => null,
    him: () => ({ x: -3.3, z: 1.7 }),
    sophie: () => ({ x: -6.74, z: -4.3, spot: sophieSpot }),
    load: (id) => Promise.resolve({ c: fakeChar(), set: fakeSet(id) }),
  }, seed);
}

describe('the lean household (E2A)', () => {
  it('a friend whose visit is on is settled at her own spot; two girls never share one, nor take Sophie\'s', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    // A day with at least two friends over, at a minute both are in.
    let found: { day: number; minute: number; seed: number } | null = null;
    for (let seed = 1; seed < 400 && !found; seed++) {
      for (let day = 1; day <= 7 && !found; day++) {
        const v = visitsFor(day, seed);
        for (let m = 600; m < 1400 && !found; m += 15) if (v.filter((x) => m >= x.arrive && m < x.leave).length >= 2) found = { day, minute: m, seed };
      }
    }
    expect(found).not.toBeNull();
    const { day, minute, seed } = found!;
    const time = { now: (day - 1) * 1440 + minute };
    const h = makeHousehold(seed, time, 'couch:seat_middle');
    await h.settleAll(time.now);
    const here = h.present();
    expect(here.filter((g) => g.id !== 'chiara').length).toBeGreaterThanOrEqual(2);
    const keys = here.map((g) => g.spot?.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('couch:seat_middle');
    for (const g of here) expect(g.activity).not.toBe('fridge');
  });

  it('the sister is away at night (her own room upstairs) and never in their bed', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    for (let seed = 1; seed <= 20; seed++) {
      const time = { now: 3 * 60 };
      const h = makeHousehold(seed, time);
      await h.settleAll(time.now);
      expect(h.get('chiara')?.present ?? false).toBe(false);
      // Over a day, whenever she is home, she is never in the bed.
      for (let m = 8 * 60; m < 23 * 60; m += 20) {
        time.now = m;
        h.tick(0.1, () => false);
        const g = h.get('chiara');
        if (g?.present) expect(['sleep', 'bed_phone']).not.toContain(g.activity);
      }
    }
  });

  it('the director drives visits: a friend comes in and walks to her activity, then leaves through the door', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const time = { now: 2 * 1440 + 17 * 60 };
    const h = makeHousehold(7, time);
    h.autoVisits = false;
    await h.settleAll(time.now);
    const arrived = h.visit('maya', true);
    for (let i = 0; i < 400; i++) {
      await Promise.resolve();
      h.tick(0.1, () => false);
    }
    await arrived;
    const maya = h.get('maya')!;
    expect(maya.present).toBe(true);
    expect(OTHER_GIRLS).toContain('maya');
    const gone = h.visit('maya', false);
    for (let i = 0; i < 600 && maya.present; i++) {
      await Promise.resolve();
      h.tick(0.1, () => false);
    }
    await gone;
    expect(maya.present).toBe(false);
  });

  it('a scene freezes everyone (hidden but the cast) and the thaw puts them back', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const time = { now: 2 * 1440 + 17 * 60 };
    const h = makeHousehold(7, time);
    h.autoVisits = false;
    await h.settleAll(time.now);
    await Promise.all([h.ensure('kiki'), h.ensure('elena')]);
    const w = h.world();
    h.get('kiki')!.settle(w, 'tv', time.now + 60);
    h.get('elena')!.settle(w, 'read', time.now + 60);
    h.freeze(['kiki']);
    const vis = (id: GirlId): boolean => (h.get(id)!.c as unknown as { visible: boolean }).visible;
    expect(vis('kiki')).toBe(true);
    expect(vis('elena')).toBe(false);
    h.thaw();
    expect(vis('elena')).toBe(true);
    expect(h.get('elena')!.mode).toBe('doing');
  });
});

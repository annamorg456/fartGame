import { BoxGeometry, DataTexture, Group, Mesh, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import {
  type Evictable, forgetEvictable, type InUse, referencedStrings, registerEvictable, resourcesOf, sceneUse, sweepAssets, usesAny,
} from './eviction.ts';

function fake(key: string, ids: string[], bytes: number, used: () => boolean): Evictable & { evicted: boolean } {
  const item = {
    key, kind: 'garment' as const, ids, evicted: false,
    inUse: () => used(),
    bytes: () => bytes,
    evict: () => {
      item.evicted = true;
    },
  };
  return item;
}

const empty: InUse = { geometries: new Set(), sources: new Set() };

describe('asset eviction (PERF11)', () => {
  it('keeps what the scene or the document uses and evicts the rest after the idle time', () => {
    let worn = true;
    const a = fake('a', ['garment.a'], 10, () => worn);
    const b = fake('b', ['garment.b'], 10, () => false);
    const c = fake('c', ['garment.c'], 10, () => false);
    for (const item of [a, b, c]) registerEvictable(item);
    const referenced = new Set(['garment.c']);
    const t0 = performance.now();
    expect(sweepAssets({ use: empty, referenced, now: t0 + 1000, idleMs: 30_000 })).toEqual([]);
    worn = false;
    expect(sweepAssets({ use: empty, referenced, now: t0 + 30_500, idleMs: 30_000 })).toEqual(['b']);
    expect(b.evicted).toBe(true);
    // `a` was in use at the first sweep: its idle time starts there.
    expect(sweepAssets({ use: empty, referenced, now: t0 + 31_500, idleMs: 30_000 })).toEqual(['a']);
    expect(c.evicted).toBe(false); // a keyed outfit later in the timeline names it
    forgetEvictable('c');
  });

  it('evicts the oldest unused entries first when they exceed the budget', () => {
    const t0 = performance.now();
    const old = fake('old', [], 100, () => false);
    registerEvictable(old);
    const recent = fake('recent', [], 100, () => false);
    registerEvictable(recent);
    const evicted = sweepAssets({ use: empty, referenced: new Set(), now: t0 + 6_000, idleMs: 60_000, unusedBudget: 150, minIdleMs: 5_000 });
    expect(evicted).toEqual(['old']);
    forgetEvictable('recent');
  });

  it('finds the geometries and texture sources a scene uses (clones share the source)', () => {
    const map = new DataTexture(new Uint8Array(4), 1, 1);
    const cached = new Group();
    const geometry = new BoxGeometry();
    cached.add(new Mesh(geometry, new MeshStandardMaterial({ map })));
    const scene = new Group();
    scene.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: map.clone() })));
    expect(usesAny(sceneUse([scene]), resourcesOf(cached))).toBe(true);
    expect(usesAny(sceneUse([new Group()]), resourcesOf(cached))).toBe(false);
  });

  it('collects every string of the document, map keys included', () => {
    const ids = referencedStrings({ entities: { e1: { outfit: { items: [{ assetId: 'garment.tshirt' }] } } }, files: { imp1: {} } });
    expect(ids.has('garment.tshirt')).toBe(true);
    expect(ids.has('imp1')).toBe(true);
  });
});

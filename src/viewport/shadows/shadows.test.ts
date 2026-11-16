import { BoxGeometry, DirectionalLight, Group, Mesh, MeshStandardMaterial, PointLight, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { allocateShadows, shadowCost } from '../../rooms/lighting/lightEntity.ts';
import { BONE_BOUNDS_PADDING, boundsOfPoints } from './bounds.ts';
import { shadowRenders, stableUnion, totalShadowRenders } from './budget.ts';
import { SETTLE_FRAMES, ShadowCacheState, type ShadowFrame, type ShadowLightState } from './cache.ts';
import { CasterTracker, lightVersion, SHADOW_TOLERANCE } from './signature.ts';

const all = (): boolean => true;

describe('shadow budget (PERF2)', () => {
  it('a cube map is 6 shadow renders, any other map 1', () => {
    expect(shadowRenders('point')).toBe(6);
    expect(shadowRenders('practical')).toBe(6);
    expect(shadowRenders('sun')).toBe(1);
    expect(shadowRenders('spot')).toBe(1);
    expect(totalShadowRenders(['sun', 'spot', 'practical'])).toBe(8);
  });

  it('the editor counts a cube as 6 against a budget of renders; renders keep LGT1\'s 2 maps', () => {
    expect(shadowCost('point')).toBe(2);
    expect(shadowCost('point', 6)).toBe(6);
    const lights = [{ id: 'sun', type: 'sun' as const }, { id: 'key', type: 'spot' as const }, { id: 'lamp', type: 'practical' as const },
      { id: 'bulb', type: 'point' as const }];
    expect(allocateShadows(lights, 8, 6)).toEqual({ shadowed: ['sun', 'key', 'lamp'], over: ['bulb'] });
    expect(allocateShadows(lights, 4)).toEqual({ shadowed: ['sun', 'key', 'lamp'], over: ['bulb'] });
    expect(allocateShadows(lights, 8)).toEqual({ shadowed: ['sun', 'key', 'lamp', 'bulb'], over: [] });
    expect(allocateShadows(lights, 2, 6).shadowed).toEqual(['sun', 'key']);
  });

  it('the stable union only grows, keeps allocated lights and never cycles with its seed', () => {
    let union = stableUnion([], ['sun'], all, ['sun', 'lamp']);
    expect(union).toEqual(['sun', 'lamp']);
    // The lamp switches off: it stays (shadow intensity 0 instead of a recompile).
    union = stableUnion(union, ['sun'], all, ['sun', 'lamp']);
    expect(union).toEqual(['sun', 'lamp']);
    // A full union: a new allocated light evicts the oldest member not allocated now.
    union = stableUnion(['a', 'b', 'c', 'd'], ['b', 'e'], all, ['a', 'b', 'c', 'd']);
    expect(union).toEqual(['b', 'c', 'd', 'e']);
    // The seed only fills free places: the next frame keeps the same union.
    expect(stableUnion(union, ['b', 'e'], all, ['a', 'b', 'c', 'd'])).toEqual(union);
    // Deleted lights leave.
    expect(stableUnion(['a', 'b'], [], (id) => id !== 'a')).toEqual(['b']);
  });
});

const frame = (n: number, casters = 1, playing = false): ShadowFrame => ({ frame: n, casters, playing, cubeEvery: 2 });
const light = (key: string, signature = 1, more: Partial<ShadowLightState<string>> = {}): ShadowLightState<string> => ({
  key, signature, cube: false, hasMap: true, on: true, ...more,
});
/** Runs frames until the settle tail of the first plan is over. */
function settle(cache: ShadowCacheState<string>, lights: ShadowLightState<string>[], from: number, casters = 1): number {
  let n = from;
  for (; n <= from + SETTLE_FRAMES + 1; n++) cache.plan(lights, frame(n, casters));
  return n;
}

describe('shadow cache dirty tracking (PERF2)', () => {
  it('renders every map once, then none while nothing moves (camera-only frames)', () => {
    const cache = new ShadowCacheState<string>();
    const lights = [light('sun'), light('lamp', 1, { cube: true })];
    expect(cache.plan(lights, frame(0))).toEqual(['sun', 'lamp']);
    const n = settle(cache, lights, 1);
    expect(cache.plan(lights, frame(n))).toEqual([]);
    expect(cache.plan(lights, frame(n + 1))).toEqual([]);
  });

  it('a moved light re-renders only its own map; a moved caster re-renders every shown map', () => {
    const cache = new ShadowCacheState<string>();
    const lights = [light('sun'), light('key')];
    cache.plan(lights, frame(0));
    let n = settle(cache, lights, 1);
    expect(cache.plan([light('sun'), light('key', 2)], frame(n))).toEqual(['key']);
    n = settle(cache, [light('sun'), light('key', 2)], n + 1);
    expect(cache.plan([light('sun'), light('key', 2)], frame(n, 7))).toEqual(['sun', 'key']);
  });

  it('keeps rendering for the settle tail after a change, then stops', () => {
    const cache = new ShadowCacheState<string>();
    const lights = [light('sun')];
    cache.plan(lights, frame(0));
    expect(cache.plan(lights, frame(SETTLE_FRAMES))).toEqual(['sun']);
    expect(cache.plan(lights, frame(SETTLE_FRAMES + 1))).toEqual([]);
  });

  it('a light whose shadow is off keeps its map frozen and renders when it is on again', () => {
    const cache = new ShadowCacheState<string>();
    cache.plan([light('lamp')], frame(0));
    const n = settle(cache, [light('lamp')], 1);
    expect(cache.plan([light('lamp', 1, { on: false })], frame(n, 5))).toEqual([]);
    expect(cache.plan([light('lamp', 2, { on: true })], frame(n + 1, 5))).toEqual(['lamp']);
  });

  it('a missing map always renders (three allocates it), even with the shadow off', () => {
    const cache = new ShadowCacheState<string>();
    expect(cache.plan([light('lamp', 1, { hasMap: false, on: false })], frame(0))).toEqual(['lamp']);
  });

  it('while playing a cube map renders at most every other frame; other maps every frame', () => {
    const cache = new ShadowCacheState<string>();
    const out: string[][] = [];
    for (let n = 0; n < 4; n++) out.push(cache.plan([light('sun'), light('lamp', 1, { cube: true })], frame(n, n, true)));
    expect(out).toEqual([['sun', 'lamp'], ['sun'], ['sun', 'lamp'], ['sun']]);
  });
});

describe('shadow change tracking (PERF2)', () => {
  it('a caster move bumps the casters version; an unchanged scene keeps it', () => {
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    mesh.castShadow = true;
    root.add(mesh);
    root.updateMatrixWorld(true);
    const tracker = new CasterTracker();
    const a = tracker.update(root, 1);
    expect(tracker.update(root, 1)).toBe(a);
    mesh.position.x = 0.5;
    root.updateMatrixWorld(true);
    const b = tracker.update(root, 1);
    expect(b).not.toBe(a);
    // Hidden casters and the camera layers count; a material version bump (three's double-sided passes) does not.
    (mesh.material as MeshStandardMaterial).needsUpdate = true;
    expect(tracker.update(root, 1)).toBe(b);
    mesh.visible = false;
    const hidden = tracker.update(root, 1);
    expect(hidden).not.toBe(b);
    expect(tracker.update(root, 3)).not.toBe(hidden);
  });

  it('slow drift adds up: no change below the tolerance, one change once it is passed', () => {
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    mesh.castShadow = true;
    root.add(mesh);
    const tracker = new CasterTracker();
    root.updateMatrixWorld(true);
    const start = tracker.update(root, 1);
    const versions = new Set<number>();
    for (let i = 1; i <= 12; i++) {
      mesh.position.x = (i * SHADOW_TOLERANCE) / 10;
      root.updateMatrixWorld(true);
      versions.add(tracker.update(root, 1));
    }
    expect([...versions]).toEqual([start, start + 1]);
  });

  it('the light version follows position, map size and the shadow switching on', () => {
    const sun = new DirectionalLight();
    sun.updateMatrixWorld(true);
    sun.target.updateMatrixWorld(true);
    const a = lightVersion(sun);
    expect(lightVersion(sun)).toBe(a);
    sun.shadow.mapSize.set(1024, 1024);
    const b = lightVersion(sun);
    expect(b).not.toBe(a);
    sun.shadow.intensity = 0;
    expect(lightVersion(sun)).not.toBe(b);
    const lamp = new PointLight();
    lamp.updateMatrixWorld(true);
    const c = lightVersion(lamp);
    lamp.position.set(1, 0, 0);
    lamp.updateMatrixWorld(true);
    expect(lightVersion(lamp)).not.toBe(c);
  });
});

describe('character bone bounds (PERF2)', () => {
  it('a sphere around the posed bones, padded', () => {
    const bones = [new Vector3(0, 0, 0), new Vector3(0, 1.7, 0), new Vector3(0.8, 1.4, 0), new Vector3(9, 9, 9)];
    const sphere = boundsOfPoints(bones, 3, BONE_BOUNDS_PADDING);
    expect(sphere.center.y).toBeCloseTo(0.85);
    for (const bone of bones.slice(0, 3)) expect(sphere.distanceToPoint(bone)).toBeLessThanOrEqual(-BONE_BOUNDS_PADDING + 1e-9);
    expect(boundsOfPoints([], 0, 0.4).isEmpty()).toBe(true);
  });
});

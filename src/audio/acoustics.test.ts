import { describe, expect, it } from 'vitest';
import {
  furnitureAbsorption, impulseResponse, isNeutralSpace, itemSpace, listenerPlacement, MIN_DISTANCE_GAIN, panGains, roomAcoustics,
  wallKindOf,
} from './acoustics.ts';

// The two rooms of acceptance 3: the empty large concrete room and the furnished bedroom.
const concrete = roomAcoustics({ width: 7, depth: 6, height: 3, floor: 'concrete', walls: ['paint', 'paint', 'paint', 'paint'], furniture: 0, people: 1 });
const bedroom = roomAcoustics({
  width: 4.2, depth: 3.8, height: 2.7, floor: 'wood', walls: ['paint', 'paint', 'paint', 'paint'],
  furniture: furnitureAbsorption(['bed']) + furnitureAbsorption(['wardrobe']) + furnitureAbsorption(['curtain']) + furnitureAbsorption(['rug'], [2.4, 0.01, 1.7]),
  people: 1,
});

describe('room acoustics (QR10)', () => {
  it('an empty concrete room rings, a furnished bedroom stays dry', () => {
    expect(concrete.rt60).toBeGreaterThan(1.5);
    expect(bedroom.rt60).toBeLessThan(0.8);
    expect(concrete.wet).toBeGreaterThan(bedroom.wet);
    expect(concrete.predelay).toBeGreaterThan(bedroom.predelay);
    expect(concrete.damping).toBeGreaterThan(bedroom.damping);
  });

  it('carpet and soft furniture shorten the reverb', () => {
    const base = { width: 5, depth: 4, height: 2.7, walls: ['paint'] as const, people: 0 };
    const wood = roomAcoustics({ ...base, floor: 'wood', furniture: 0 });
    const carpet = roomAcoustics({ ...base, floor: 'carpet', furniture: 0 });
    const couch = roomAcoustics({ ...base, floor: 'wood', furniture: furnitureAbsorption(['couch', 'sofa', 'seat']) });
    expect(carpet.rt60).toBeLessThan(wood.rt60);
    expect(couch.rt60).toBeLessThan(wood.rt60);
  });

  it('wall finishes by texture id', () => {
    expect(wallKindOf(null)).toBe('paint');
    expect(wallKindOf('texture.wall_tiles_white')).toBe('tiles');
    expect(wallKindOf('texture.wall_brick')).toBe('brick');
    expect(wallKindOf('texture.wallpaper_floral')).toBe('wallpaper');
  });

  it('the impulse response is deterministic, finite and longer in the concrete room', () => {
    const a = impulseResponse(concrete, 1, 8000);
    const b = impulseResponse(concrete, 1, 8000);
    expect(Array.from(a[0].slice(0, 400))).toEqual(Array.from(b[0].slice(0, 400)));
    expect(a[0].every((v) => Number.isFinite(v))).toBe(true);
    expect(a[0].length).toBeGreaterThan(impulseResponse(bedroom, 1, 8000)[0].length);
    // Unit energy times the wet level per channel.
    const energy = a[0].reduce((s, v) => s + v * v, 0);
    expect(Math.sqrt(energy)).toBeCloseTo(concrete.wet, 4);
    // The two channels are decorrelated.
    expect(Array.from(a[0].slice(1000, 1010))).not.toEqual(Array.from(a[1].slice(1000, 1010)));
  });
});

describe('enclosures and placement (QR10)', () => {
  it('a box muffles, quietens and keeps less of the room than the open air', () => {
    const open = itemSpace({ enclosure: 'open', reverb: 1, room: 'r' });
    const box = itemSpace({ enclosure: 'box', reverb: 1, room: 'r' });
    const blanket = itemSpace({ enclosure: 'blanket', reverb: 1, room: 'r' });
    expect(box.cutoff).toBeGreaterThan(0);
    expect(box.gain).toBeLessThan(open.gain);
    expect(box.send).toBeLessThan(open.send);
    expect(blanket.cutoff).toBeGreaterThan(box.cutoff);
    expect(isNeutralSpace(itemSpace({ enclosure: 'open', reverb: 1 }))).toBe(true);
  });

  it('equal-power panning law', () => {
    const [l, r] = panGains(0);
    expect(l).toBeCloseTo(Math.SQRT1_2, 6);
    expect(r).toBeCloseTo(Math.SQRT1_2, 6);
    expect(panGains(-1)[1]).toBeCloseTo(0, 6);
    expect(panGains(1)[0]).toBeCloseTo(0, 6);
    for (const p of [-0.7, -0.2, 0.3, 0.9]) {
      const [a, b] = panGains(p);
      expect(a * a + b * b).toBeCloseTo(1, 6);
    }
  });

  it('a sound to the camera’s right pans right; far sounds are quieter', () => {
    const camera = { position: [0, 1.5, 4] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number] };
    expect(listenerPlacement([2, 1.5, 3], camera).pan).toBeGreaterThan(0.3);
    expect(listenerPlacement([-2, 1.5, 3], camera).pan).toBeLessThan(-0.3);
    expect(listenerPlacement([0, 1.5, 3], camera).gain).toBe(1);
    expect(listenerPlacement([0, 1.5, -2], camera).gain).toBeCloseTo(0.25, 2);
    expect(listenerPlacement([0, 1.5, -100], camera).gain).toBe(MIN_DISTANCE_GAIN);
    // Turned 90° to the left (yaw +90° about +Y): a sound ahead of the room (−Z) is now on the camera's right.
    const s = Math.SQRT1_2;
    const turned = { position: [0, 1.5, 0] as [number, number, number], quaternion: [0, s, 0, s] as [number, number, number, number] };
    expect(listenerPlacement([0, 1.5, -3], turned).pan).toBeGreaterThan(0.5);
  });
});

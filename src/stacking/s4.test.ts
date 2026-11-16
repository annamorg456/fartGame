import { describe, expect, it } from 'vitest';
import type { StackCollapse, StackEvent } from '../animation/timeline/model.ts';
import {
  activeFall, defaultTipAngle, FALLEN_POSES, fallAxis, fallBlocks, fallDirection, fallPlacement, TIP_CAP_DEG, tipAngle,
  withFallBlocks,
} from './collapse.ts';
import { bodyBox, boxesOverlap, footprintSamples, landingHeight, planCollapse, type SurfaceQuery } from './collapsePlan.ts';
import { applyStackEvents, hopPlacement, onWeight, stackImpulseEvents, stackStateAt } from './events.ts';

type Vec3 = [number, number, number];
const spot = { position: [1, 0, 0] as Vec3, rotationDeg: [0, 90, 0] as Vec3, scale: [1, 1, 1] as Vec3 };
const info: StackCollapse = { id: 'c1', t: 1, direction: 90, tip: 0.8, angle: 30, mode: 'tip', seed: 3 };
const fall = (id: string, t: number, collapse: StackCollapse = info): StackEvent => ({
  id, t, kind: 'fall', duration: 0.4, height: 0.1, spot, clipId: 'clip.fallen_starfish', collapse,
});

/** A 10 × 10 m room: floor everywhere, a bed (soft, 0.55 m) at x 2…4, z −1…1, a table (blocked) at x −3…−2. */
const room: SurfaceQuery = (x, z) => {
  if (Math.abs(x) > 5 || Math.abs(z) > 5) return null;
  if (x > 2 && x < 4 && z > -1 && z < 1) return { y: 0.55, kind: 'soft' };
  if (x > -3 && x < -2 && z > -1 && z < 1) return { y: 0.75, kind: 'blocked' };
  return { y: 0, kind: 'floor' };
};

let n = 0;
const newId = (): string => `id${++n}`;
const tower = [1, 2, 3, 4].map((level) => ({ id: `m${level}`, level, position: [0, 0.6 + 0.7 * level, 0] as Vec3 }));

describe('collapse tip (§29.7)', () => {
  it('eases in over the tip, keeps falling at the reached speed, then caps', () => {
    expect(tipAngle(info, 0.5)).toBe(0);
    expect(tipAngle(info, 1)).toBe(0);
    expect(tipAngle(info, 1.4)).toBeCloseTo(30 * 0.25);
    expect(tipAngle(info, 1.8)).toBeCloseTo(30);
    expect(tipAngle(info, 2)).toBeCloseTo(30 + (60 / 0.8) * 0.2);
    expect(tipAngle(info, 9)).toBe(TIP_CAP_DEG);
    expect(tipAngle({ ...info, mode: 'slide' }, 1.5)).toBe(0);
  });

  it('tilts "up" toward the fall direction', () => {
    const d = fallDirection(90);
    const a = fallAxis(90);
    expect(d[0]).toBeCloseTo(1);
    // axis = up × direction: rotating up about it moves up toward the direction (a × up = direction).
    const cross: Vec3 = [a[1] * 0 - a[2] * 1, a[2] * 0 - a[0] * 0, a[0] * 1 - a[1] * 0];
    expect(cross[0]).toBeCloseTo(d[0]);
    expect(cross[2]).toBeCloseTo(d[2]);
  });

  it('leans tall towers more than low piles', () => {
    expect(defaultTipAngle(0.3)).toBeLessThan(defaultTipAngle(2));
  });

  it('drops from the seat to the spot', () => {
    expect(fallPlacement(0, 0.2)).toEqual({ u: 1, rot: 1, lift: 0 });
    const end = fallPlacement(1, 0.2);
    expect(end.u).toBe(0);
    expect(end.rot).toBe(0);
    expect(end.lift).toBe(0);
    // Ease-in: it has come less than halfway at half time (gravity).
    expect(1 - fallPlacement(0.5, 0).u).toBeLessThan(0.5);
    expect(hopPlacement('fall', 0.3, 0.2)).toEqual(fallPlacement(0.3, 0.2));
  });
});

describe('fall events', () => {
  const events = [fall('f', 2)];

  it('stays on the stack until it detaches, blends, then lies at the spot', () => {
    expect(stackStateAt(events, 1.5)?.on).toBe(true);
    expect(stackStateAt(events, 2.2)?.hop?.kind).toBe('fall');
    const after = stackStateAt(events, 3)!;
    expect(after.on).toBe(false);
    expect(after.off?.id).toBe('f');
    expect(onWeight(stackStateAt(events, 3))).toBe(0);
  });

  it('is active from the collapse start until it lands', () => {
    expect(activeFall(events, 0.9)).toBeNull();
    expect(activeFall(events, 1.2)?.id).toBe('f');
    expect(activeFall(events, 2.3)?.id).toBe('f');
    expect(activeFall(events, 2.5)).toBeNull();
  });

  it('keeps the pose clip when it is down (the fall block poses it)', () => {
    const doc = { timeline: { tracks: { b: { stackEvents: events } } } };
    const entities = {
      b: { kind: 'character', id: 'b', attachment: { target: { type: 'character', id: 'a' } }, transform: spot, pose: { clipId: 'clip.sit_couch' } },
    } as unknown as Parameters<typeof applyStackEvents>[1];
    const out = applyStackEvents(doc as unknown as Parameters<typeof applyStackEvents>[0], entities, 3);
    const b = out.b as unknown as { attachment: unknown; pose: { clipId: string } };
    expect(b.attachment).toBeNull();
    expect(b.pose.clipId).toBe('clip.sit_couch');
  });

  it('derives a Base block per fall that holds until a later join', () => {
    const join: StackEvent = { id: 'j', t: 6, kind: 'join', duration: 0.5, height: 0.3, spot, clipId: 'clip.idle_breathing' };
    const blocks = fallBlocks([fall('f', 2), join]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.start).toBe(2);
    expect(blocks[0]!.blendIn).toBe(0.4);
    expect(blocks[0]!.start + blocks[0]!.length).toBeCloseTo(6.5);
    expect(fallBlocks([fall('f', 2)])[0]!.length).toBeGreaterThan(1000);
    const layers = { upper: [] };
    expect(withFallBlocks(layers, [])).toBe(layers);
    expect(withFallBlocks(layers, [fall('f', 2)])?.base).toHaveLength(1);
  });

  it('pushes the sway once per collapse and once per fall', () => {
    const doc = { timeline: { tracks: { b: { stackEvents: [fall('f1', 2)] }, c: { stackEvents: [fall('f2', 1.9)] } } } };
    const impulses = stackImpulseEvents(doc as unknown as Parameters<typeof stackImpulseEvents>[0], ['b', 'c']);
    expect(impulses.filter((i) => i.kind === 'collapse')).toHaveLength(1);
    expect(impulses.filter((i) => i.kind === 'leave')).toHaveLength(2);
  });
});

describe('collapse plan (§29.7)', () => {
  const plan = (seed: number, extra: Partial<Parameters<typeof planCollapse>[0]> = {}) => {
    n = 0;
    return planCollapse({ t: 2, direction: 90, pivot: [0, 1.2, 0], members: tower, seed, surface: room, newId, ...extra });
  };

  it('is seeded: the same seed gives the same collapse, another seed a different one', () => {
    expect(plan(11)).toEqual(plan(11));
    expect(JSON.stringify(plan(12).entries)).not.toEqual(JSON.stringify(plan(11).entries));
  });

  it('peels off top first, with small delays after the tip', () => {
    const { entries, info: c } = plan(5);
    expect(entries.map((e) => e.id)).toEqual(['m4', 'm3', 'm2', 'm1']);
    const times = entries.map((e) => e.event.t);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(0.03);
      expect(times[i]! - times[i - 1]!).toBeLessThanOrEqual(0.25);
    }
    expect(times[0]).toBeGreaterThanOrEqual(c.t + c.tip - 1e-6);
    expect(entries.every((e) => e.event.kind === 'fall' && e.event.collapse?.id === c.id)).toBe(true);
  });

  it('lands everyone in the fall direction, on one level, never in blocked furniture or on each other', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { entries, fallbacks } = plan(seed);
      expect(fallbacks).toBe(0);
      const spots = entries.map((e) => e.event.spot.position);
      for (const e of entries) {
        const [x, y, z] = e.event.spot.position;
        expect(x).toBeGreaterThan(0); // direction 90° = +X
        const pose = FALLEN_POSES.find((p) => p.clipId === e.event.clipId)!;
        const samples = footprintSamples(pose, x, z, (e.event.spot.rotationDeg[1] * Math.PI) / 180);
        expect(landingHeight(samples, room)).not.toBeNull();
        expect([0, 0.55]).toContain(y);
      }
      const boxes = entries.map((e) => {
        const pose = FALLEN_POSES.find((p) => p.clipId === e.event.clipId)!;
        const [x, , z] = e.event.spot.position;
        return bodyBox(pose, x, z, (e.event.spot.rotationDeg[1] * Math.PI) / 180, 0.85);
      });
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(boxesOverlap(boxes[i]!, boxes[j]!)).toBe(false);
          expect(Math.hypot(spots[i]![0] - spots[j]![0], spots[i]![2] - spots[j]![2])).toBeGreaterThan(0.2);
        }
      }
    }
  });

  it('deals varied fallen poses', () => {
    const clips = new Set(plan(9).entries.map((e) => e.event.clipId));
    expect(clips.size).toBeGreaterThanOrEqual(3);
  });

  it('keeps clear of bodies that do not fall', () => {
    const occupied: Vec3[] = [];
    for (let x = 0.3; x < 1.4; x += 0.1) for (let z = -0.8; z <= 0.8; z += 0.1) occupied.push([x, 0.2, z]);
    const { entries, fallbacks } = plan(4, { occupied });
    expect(fallbacks).toBe(0);
    for (const e of entries) {
      const [x, , z] = e.event.spot.position;
      const pose = FALLEN_POSES.find((p) => p.clipId === e.event.clipId)!;
      const box = bodyBox(pose, x, z, (e.event.spot.rotationDeg[1] * Math.PI) / 180);
      for (const [ox, , oz] of occupied) {
        const dx = ox - box.cx;
        const dz = oz - box.cz;
        const inside = Math.abs(dx * box.ax[0] + dz * box.ax[1]) <= box.hx && Math.abs(dx * box.az[0] + dz * box.az[1]) <= box.hz;
        expect(inside).toBe(false);
      }
    }
  });

  it('slides off at once without a tip', () => {
    const { entries, info: c } = plan(3, { mode: 'slide' });
    expect(c.tip).toBe(0);
    const times = entries.map((e) => e.event.t);
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(0.1);
  });

  it('falls back to the floor when there is no room to land', () => {
    const cramped: SurfaceQuery = (x, z) => (Math.hypot(x, z) < 0.6 ? { y: 0, kind: 'floor' } : { y: 0.8, kind: 'blocked' });
    const { entries, fallbacks } = plan(2, { surface: cramped });
    expect(fallbacks).toBe(entries.length);
    expect(entries.every((e) => e.event.spot.position[1] === 0)).toBe(true);
  });
});

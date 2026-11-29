import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NavGrid } from '../core/nav.ts';
import { ACTIVITIES, type ActivitySpot } from '../data/activities.ts';
import { planSpotSniff, spotSniffs } from './sniffSpots.ts';

const open = new NavGrid({ rooms: [[-5, -5, 5, 5]], openings: [], obstacles: [], radius: 0.25 });
const standing: ActivitySpot = { key: 'test', room: 'living', stand: { at: [0, 0, 0], yaw: 0 }, clip: 'clip.stand_relaxed', sniff: 'window' };
const seat: ActivitySpot = { ...standing, key: 'seat', seat: { piece: 'Couch', anchor: 'seat_left' } };

const back = (yaw: number, d: number): { x: number; z: number } => ({ x: -Math.sin((yaw * Math.PI) / 180) * d, z: -Math.cos((yaw * Math.PI) / 180) * d });

describe('the Sniff staging at a spot (E2A)', () => {
  it('in the open: straight behind her, facing her way (a seat: facing the seat, her back to the room)', () => {
    const s = planSpotSniff('window', standing, open)!;
    expect(s).toMatchObject({ angle: 0, aside: 0, herYaw: 0, stoodUp: false });
    const sat = planSpotSniff('tv', seat, open)!;
    expect(sat.stoodUp).toBe(true);
    expect(Math.abs(sat.herYaw)).toBe(180);
  });

  it('furniture behind her: he kneels round her, his way in and his knees on open floor', () => {
    // A table right behind her (she faces +Z: behind is -Z).
    const nav = new NavGrid({ rooms: [[-5, -5, 5, 5]], openings: [], obstacles: [[-0.3, -1.2, 0.3, -0.45]], radius: 0.25 });
    const s = planSpotSniff('window', standing, nav)!;
    expect(s.angle).not.toBe(0);
    const b = back(s.herYaw - s.angle, 0.3);
    expect(nav.walkable(b.x, b.z)).toBe(true);
    expect(nav.walkable(s.himAt.x, s.himAt.z)).toBe(true);
  });

  it('never the fridge, never asleep; nothing when boxed in', () => {
    expect(planSpotSniff('fridge', standing, open)).toBeNull();
    expect(planSpotSniff('sleep', seat, open)).toBeNull();
    const boxed = new NavGrid({ rooms: [[-0.3, -0.3, 0.3, 0.3]], openings: [], obstacles: [], radius: 0.25 });
    expect(planSpotSniff('window', standing, boxed)).toBeNull();
  });

  it('on the baked house: most spots are staged, the couch seats among them, each his kneel on open floor', () => {
    const pack = JSON.parse(readFileSync('public/game/pack.json', 'utf8')) as { house: { day: { nav?: unknown; levels?: Array<{ nav?: unknown }> } } };
    const nav = new NavGrid((pack.house.day.levels?.[0]?.nav ?? pack.house.day.nav) as ConstructorParameters<typeof NavGrid>[0]);
    const all = spotSniffs(nav);
    expect(all.length).toBeGreaterThanOrEqual(18);
    for (const k of ['couch:seat_left', 'couch:seat_middle', 'couch:seat_right', 'stove', 'sink']) expect(all.map((s) => s.spot.key)).toContain(k);
    for (const s of all) {
      const r = { x: -Math.cos((s.herYaw * Math.PI) / 180), z: Math.sin((s.herYaw * Math.PI) / 180) };
      const at = { x: s.spot.stand.at[0] + r.x * s.aside, z: s.spot.stand.at[2] + r.z * s.aside };
      const k = back(s.herYaw - s.angle, 0.3);
      expect(nav.walkable(at.x + k.x, at.z + k.z)).toBe(true);
      expect(ACTIVITIES[s.activity].spots).toContain(s.spot);
    }
  });
});

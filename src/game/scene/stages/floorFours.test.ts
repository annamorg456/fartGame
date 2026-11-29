// Her on all fours over his face on the floor (W5): the stage routes by place, seats her on his face facing his feet
// with the all-fours clip and kneeling legs, her hands on his belly; every lens stands inside its room, clear of the
// furniture, and keeps the camera rule with Bare (on all fours a lens in front of her would see her chest).
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bareSafe } from '../../session/bareSafe.ts';
import { docs } from '../../../document/store.ts';
import { bareShots, LiveSession } from '../session.ts';
import { FLOOR_PLACES, placeAt } from './floorPlaces.ts';
import { FOURS, foursLenses, foursY } from './floorFours.ts';
import { stageFor } from './index.ts';
import { closetStage } from './closet.ts';
import { floorFoursStage } from './floorFours.ts';
import { insideRect as inside, inTheWay, PLACE_ROOMS as ROOMS, roomPieces } from './roomPieces.ts';

const session = (place: 'rug' | 'kitchen', dress: 'underwear' | 'bare'): LiveSession =>
  new LiveSession({ him: DEFAULT_LOOK, dress, preset: 'day', seed: 5, position: 'all_fours', girls: ['sophie'], place });

describe('her on all fours on the floor', () => {
  it('is the floor stage at the floor places and the closet elsewhere', () => {
    expect(stageFor('all_fours', [], 'rug')).toBe(floorFoursStage);
    expect(stageFor('all_fours', [], 'kitchen')).toBe(floorFoursStage);
    expect(stageFor('all_fours', [], 'closet')).toBe(closetStage);
    expect(stageFor('all_fours')).toBe(closetStage);
  });

  it('seats her on his face facing his feet, on all fours, her hands on his belly', () => {
    const live = session('rug', 'underwear');
    const her = live.her;
    expect(her.attachment?.target).toEqual({ type: 'character', id: live.man.id });
    expect(her.attachment?.autoFrame?.forward[1]).toBeLessThan(0);
    expect(her.pose.clipId).toBe('clip.all_fours');
    expect(her.fit?.mode).toBe('kneeling');
    expect(her.limbs?.rests.map((r) => [r.hand, r.target?.part])).toEqual([['l', FOURS.rest], ['r', FOURS.rest]]);
    // The film look's bury pass took her 4 cm deeper than the seat (the settle caps her lift from there).
    expect(live.stage.riderY).toBeCloseTo(foursY('normal') - 0.04, 4);
  }, 30_000);

  for (const place of ['rug', 'kitchen'] as const) {
    it(`puts every ${place} lens inside its room, clear of the furniture`, () => {
      const p = FLOOR_PLACES[place];
      const live = session(place, 'underwear');
      const pieces = roomPieces(live.doc, p.cell);
      const room = ROOMS[place];
      // What the lenses frame on all fours: her head over his belly, her hips on his face, his face, his knees, her knees.
      const subjects = ([['her head', [0.62, 0.45, 0]], ['her hips', [0.05, 0.34, 0]], ['his face', [0, 0.22, 0]], ['his knees', [1.15, 0.15, 0]],
        ['her knee', [0.2, 0.08, 0.2]]] as const).map(([name, at]) => ({ name, at: placeAt(p, [...at]) }));
      for (const [role, l] of Object.entries(foursLenses(p))) {
        const [x, y, z] = l.eye;
        expect(inside(room, x, z, -0.05), `${role} inside the room`).toBe(true);
        expect(y, `${role} under the ceiling`).toBeLessThan(2.55);
        for (const f of pieces) expect(inside(f.rect, x, z, 0.08) && y < f.top + 0.1, `${role} in ${f.name}`).toBe(false);
        expect(inTheWay(l, pieces, subjects), role).toEqual([]);
      }
    }, 30_000);

    it(`keeps the Bare camera rule on every ${place} lens and plays beats`, () => {
      const p = FLOOR_PLACES[place];
      const live = session(place, 'bare');
      expect(Object.keys(bareShots(live.stage)).sort()).toEqual(Object.keys(live.stage.shots).sort());
      const her = live.stage.bare![0]!;
      expect(her.facing).toEqual(p.feet);
      for (const [role, l] of Object.entries(foursLenses(p))) expect(bareSafe(l, her), role).toBe(true);
      docs.load(live.doc);
      live.beat(5, 'puff', 'sniff');
      live.beat(12, 'deadly', 'gag');
      expect(docs.store.getState().doc.timeline.cameraTrack.length).toBeGreaterThan(2);
    }, 30_000);
  }
});

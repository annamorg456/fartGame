// Her on all fours, him half sitting behind her against the couch or the kitchen wall (the film's hide and seek pose): the
// stage routes by place, reclines him there and kneels her on his spine's level frame facing his feet, her feet planted
// (crouching) and her hands keyed on his knees; every lens stands inside its room, clear of the furniture, and keeps the
// camera rule with Bare.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bareSafe } from '../../session/bareSafe.ts';
import { docs } from '../../../document/store.ts';
import { bareShots, LiveSession } from '../session.ts';
import { closetStage } from './closet.ts';
import { floorFoursStage, FOURS, FOURS_AT, FOURS_PLACES, foursAt, foursLenses, foursY } from './floorFours.ts';
import { stageFor } from './index.ts';
import { insideRect as inside, inTheWay, PLACE_ROOMS as ROOMS, roomPieces } from './roomPieces.ts';

const session = (place: 'rug' | 'kitchen', dress: 'underwear' | 'bare'): LiveSession =>
  new LiveSession({ him: DEFAULT_LOOK, dress, preset: 'day', seed: 5, position: 'all_fours', girls: ['sophie'], place });

describe('her on all fours, him half sitting behind her', () => {
  it('is the floor stage at the floor places and the closet elsewhere', () => {
    expect(stageFor('all_fours', [], 'rug')).toBe(floorFoursStage);
    expect(stageFor('all_fours', [], 'kitchen')).toBe(floorFoursStage);
    expect(stageFor('all_fours', [], 'closet')).toBe(closetStage);
    expect(stageFor('all_fours')).toBe(closetStage);
  });

  it('reclines him on the sitting clip and kneels her on his spine, crouching, her hands on his knees', () => {
    const live = session('rug', 'underwear');
    const { man, her } = live;
    const base = live.doc.timeline.tracks[man.id]?.layers?.base?.map((b) => b.clipId) ?? [];
    expect(base).toContain('clip.sit_cross_legged');
    expect(her.attachment?.target).toEqual({ type: 'character', id: man.id });
    expect(her.attachment?.pose).toBe('kneel');
    expect(her.attachment?.autoFrame?.bone).toBe('spine_01');
    expect(her.attachment?.rotationDeg.pitch).toBe(FOURS.her.pitch);
    expect(her.pose.clipId).toBe('clip.all_fours');
    expect(her.fit?.mode).toBe('crouching');
    expect(her.limbs?.rests.map((r) => [r.hand, r.target?.part])).toEqual([['l', 'knee_l'], ['r', 'knee_r']]);
    expect(live.stage.riderY).toBeCloseTo(foursY('normal'), 4);
  }, 30_000);

  it('sits him against the couch front on the rug, against the wall in the kitchen', () => {
    // The couch's front is at z 2.06, the kitchen's south wall at z -0.82: what is behind him (pair-local) is there.
    expect(foursAt(FOURS_PLACES.rug, [FOURS_PLACES.rug.behind.x, 0, 0])[2]).toBeCloseTo(2.06, 2);
    expect(foursAt(FOURS_PLACES.kitchen, [FOURS_PLACES.kitchen.behind.x, 0, 0])[2]).toBeCloseTo(-0.82, 2);
  });

  for (const place of ['rug', 'kitchen'] as const) {
    it(`puts every ${place} lens inside its room, clear of the furniture`, () => {
      const p = FOURS_PLACES[place];
      const live = session(place, 'underwear');
      const pieces = roomPieces(live.doc, p.cell);
      const room = ROOMS[place];
      const subjects = ([['his face', FOURS_AT.face], ['her hips', FOURS_AT.hips], ['her face', FOURS_AT.herFace]] as const).map(([name, at]) => ({ name, at: foursAt(p, [...at]) }));
      for (const [role, l] of Object.entries(foursLenses(p))) {
        const [x, y, z] = l.eye;
        expect(inside(room, x, z, -0.02), `${role} inside the room`).toBe(true);
        expect(y, `${role} under the ceiling`).toBeLessThan(2.55);
        // The couch is behind him: the lenses over its seat stand well over it.
        for (const f of pieces) expect(inside(f.rect, x, z, 0.04) && y < f.top + 0.05, `${role} in ${f.name}`).toBe(false);
        // (The couch and its pillows are what he leans on, behind his head: seen past him, looked at in the stills.)
        expect(inTheWay(l, pieces.filter((f) => !['Couch', 'Throw pillows'].includes(f.name)), subjects), role).toEqual([]);
      }
    }, 30_000);

    it(`keeps the Bare camera rule on every ${place} lens and plays beats`, () => {
      const p = FOURS_PLACES[place];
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

// The floor face-sit where they are (docs/work/W6-session-place-and-bare.md §1, §4): she faces his feet in both places,
// every lens stands inside its room, clear of the furniture and the walls, his body, her seat and the spot she stands
// on before she sits are on open floor, and every lens keeps the camera rule with Bare.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bareSafe } from '../../session/bareSafe.ts';
import { docs } from '../../../document/store.ts';
import { bareShots, LiveSession } from '../session.ts';
import { BEYOND_CROWN } from './floor.ts';
import { FLOOR_PLACES, type FloorPlaceId, floorPlace, floorPlaceOfRoom, herYawOf, placeAt, placeLenses } from './floorPlaces.ts';
import { insideRect as inside, inTheWay, PLACE_ROOMS as ROOMS, roomPieces } from './roomPieces.ts';

const session = (place: FloorPlaceId, dress: 'underwear' | 'bare'): LiveSession =>
  new LiveSession({ him: DEFAULT_LOOK, dress, preset: 'day', seed: 5, position: 'floor_facesit', girls: ['sophie'], place });

describe('the floor face-sit where they are', () => {
  it('finds the place by id and by room, and seats her facing his feet', () => {
    expect(floorPlace(undefined).id).toBe('rug');
    expect(floorPlace('attic').id).toBe('rug');
    expect(floorPlace('kitchen').id).toBe('kitchen');
    expect(floorPlaceOfRoom('kitchen')).toBe('kitchen');
    expect(floorPlaceOfRoom('living')).toBe('rug');
    expect(floorPlaceOfRoom(undefined)).toBe('rug');
    // His feet toward the east on the rug, toward the stove (north) in the kitchen: she faces that way.
    expect(herYawOf(FLOOR_PLACES.rug)).toBe(90);
    expect(herYawOf(FLOOR_PLACES.kitchen)).toBe(180);
    expect(placeAt(FLOOR_PLACES.kitchen, [1, 0, 0.5])).toEqual([-6.45, 0, -2.9]);
    const live = session('rug', 'underwear');
    const seat = live.her.attachment;
    expect(seat?.target).toEqual({ type: 'character', id: live.man.id });
    // faceSit 'feet': the seat's forward points down his spine, toward his feet.
    expect(seat?.autoFrame?.forward[1]).toBeLessThan(0);
  }, 30_000);

  for (const place of ['rug', 'kitchen'] as const) {
    it(`puts every ${place} lens inside its room, clear of the furniture and the walls`, () => {
      const p = FLOOR_PLACES[place];
      const live = session(place, 'underwear');
      const pieces = roomPieces(live.doc, p.cell);
      if (place === 'kitchen') expect(pieces.map((x) => x.name)).toEqual(expect.arrayContaining(['Kitchen island', 'Fridge', 'Stove', 'Kitchen counter']));
      const room = ROOMS[place];
      // The bodies the lenses frame: her head and hips on his face, his face, chest, knees and feet.
      const subjects = ([['her head', [0.3, 0.95, 0]], ['her hips', [0.07, 0.4, 0]], ['his face', [0, 0.22, 0]], ['his chest', [0.45, 0.2, 0]],
        ['his knees', [1.15, 0.15, 0]], ['his feet', [1.7, 0.1, 0]]] as const).map(([name, at]) => ({ name, at: placeAt(p, [...at]) }));
      for (const [role, l] of Object.entries(placeLenses(p))) {
        const [x, y, z] = l.eye;
        expect(inside(room, x, z, -0.05), `${role} inside the room`).toBe(true);
        expect(y, `${role} under the ceiling`).toBeLessThan(2.55);
        for (const f of pieces) expect(inside(f.rect, x, z, 0.08) && y < f.top + 0.1, `${role} in ${f.name}`).toBe(false);
        // Nothing of the room between the lens and the bodies in its frame, nor close in front of it (W6: a bar stool).
        expect(inTheWay(l, pieces, subjects), role).toEqual([]);
      }
      // His body (crown to feet), her squat beside his head, and where she stands before she sits (beyond his crown).
      for (let along = BEYOND_CROWN - 0.2; along <= 1.85; along += 0.05) {
        for (const side of [-0.3, 0, 0.3]) {
          const [x, , z] = placeAt(p, [along, 0, side]);
          expect(inside(room, x, z, -0.12), `body at ${along.toFixed(2)},${side} inside the room`).toBe(true);
          for (const f of pieces) expect(inside(f.rect, x, z, 0.05), `body at ${along.toFixed(2)},${side} in ${f.name}`).toBe(false);
        }
      }
    }, 30_000);

    it(`plays a beat on the ${place} with the Bare camera rule kept on every lens`, () => {
      const warnings: string[] = [];
      const warn = console.warn;
      console.warn = (...a: unknown[]) => warnings.push(a.join(' '));
      try {
        const p = FLOOR_PLACES[place];
        const live = session(place, 'bare');
        expect(live.stage.focus).toEqual(p.face);
        expect(live.stage.after).toEqual(p.after);
        expect(live.stage.afterActivity).toBe(p.afterActivity);
        // The Bare shot set keeps every lens: each one beside her, behind her, or her head and shoulders.
        expect(Object.keys(bareShots(live.stage)).sort()).toEqual(Object.keys(live.stage.shots).sort());
        const her = live.stage.bare![0]!;
        expect(her.facing).toEqual(p.feet);
        for (const [role, l] of Object.entries(placeLenses(p))) expect(bareSafe(l, her), role).toBe(true);
        docs.load(live.doc);
        live.beat(5, 'puff', 'sniff');
        live.beat(12, 'deadly', 'gag');
        expect(docs.store.getState().doc.timeline.cameraTrack.length).toBeGreaterThan(2);
      } finally {
        console.warn = warn;
      }
      expect(warnings.filter((w) => w.includes('sees her front'))).toEqual([]);
    }, 30_000);
  }
});

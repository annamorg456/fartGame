// The floor face-sit where they are (docs/work/W6-session-place-and-bare.md §1): the rug keeps S1's station, the kitchen
// floor's lenses stand inside the kitchen, clear of its furniture and walls, his body and her seat on open floor, and
// every lens keeps the camera rule with Bare.
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../document/types.ts';
import { blocksWalking, footprint } from '../../../rooms/footprint.ts';
import { kitData } from '../../../../tools/kitData.ts';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bareSafe } from '../../session/bareSafe.ts';
import { docs } from '../../../document/store.ts';
import { bareShots, LiveSession } from '../session.ts';
import { FLOOR_PLACES, floorPlace, floorPlaceOfRoom, placeAt, placeLenses } from './floorPlaces.ts';

type Rect = [number, number, number, number];
const inside = (r: Rect, x: number, z: number, margin = 0): boolean => x > r[0] - margin && x < r[2] + margin && z > r[1] - margin && z < r[3] + margin;

/** The kitchen's furniture as the house document places it: floor footprint and top (from the asset sizes). */
function kitchenPieces(live: LiveSession): Array<{ name: string; rect: Rect; top: number }> {
  const assets = new Map(kitData().assets.map((a) => [a.id, a]));
  const out: Array<{ name: string; rect: Rect; top: number }> = [];
  for (const id of live.doc.order) {
    const e = live.doc.entities[id];
    if (e?.kind !== 'prop' || e.cellId !== 'kitchen' || !e.visible) continue;
    const a = assets.get(e.assetId);
    const size = a?.dimensions as Vec3 | undefined;
    if (!a || !size) continue;
    const item = { position: e.transform.position, size, scale: e.transform.scale };
    if (!blocksWalking(item, a.tags ?? [])) continue;
    const rect = footprint({ ...item, yawDeg: e.transform.rotationDeg[1], wallMounted: (a.tags ?? []).includes('wall') }) as Rect;
    out.push({ name: e.name, rect, top: e.transform.position[1] + size[1] * Math.abs(e.transform.scale[1]) });
  }
  return out;
}

describe('the floor face-sit where they are', () => {
  it('keeps the rug\'s station as S1 built it', () => {
    const rug = placeLenses(FLOOR_PLACES.rug);
    expect(rug.wide.eye).toEqual([-5.9 + 0.95, 2.0, 2.75 + 2.15]);
    expect(rug.herFace.eye).toEqual([-5.9 - 0.95, 0.98, 2.75 + 0.45]);
    expect(rug.feet.target).toEqual([-5.9 + 0.85, 0.2, 2.75]);
    expect(floorPlace(undefined).id).toBe('rug');
    expect(floorPlace('attic').id).toBe('rug');
    expect(floorPlaceOfRoom('kitchen')).toBe('kitchen');
    expect(floorPlaceOfRoom('living')).toBe('rug');
    expect(floorPlaceOfRoom(undefined)).toBe('rug');
  });

  it('puts every kitchen lens inside the kitchen, clear of the island, the counters, the stools and the walls', () => {
    const live = new LiveSession({ him: DEFAULT_LOOK, dress: 'underwear', preset: 'day', seed: 5, position: 'floor_facesit', girls: ['sophie'], place: 'kitchen' });
    const pieces = kitchenPieces(live);
    expect(pieces.map((p) => p.name)).toEqual(expect.arrayContaining(['Kitchen island', 'Fridge', 'Stove', 'Kitchen counter']));
    // The kitchen cell x -7.8...-0.3, z -5.3...-0.82: a lens at least 5 cm from its walls.
    const room: Rect = [-7.8, -5.3, -0.3, -0.82];
    for (const [role, l] of Object.entries(placeLenses(FLOOR_PLACES.kitchen))) {
      const [x, y, z] = l.eye;
      expect(inside(room, x, z, -0.05), `${role} inside the kitchen`).toBe(true);
      expect(y, `${role} under the ceiling`).toBeLessThan(2.55);
      for (const p of pieces) expect(inside(p.rect, x, z, 0.08) && y < p.top + 0.1, `${role} in ${p.name}`).toBe(false);
    }
    // His body (crown to feet) and her seat with her shins (beyond his crown) on open floor.
    for (let along = -0.6; along <= 1.85; along += 0.05) {
      for (const side of [-0.3, 0, 0.3]) {
        const [x, , z] = placeAt(FLOOR_PLACES.kitchen, [along, 0, side]);
        expect(inside(room, x, z, -0.12), `body at ${along.toFixed(2)},${side} inside the kitchen`).toBe(true);
        for (const p of pieces) expect(inside(p.rect, x, z, 0.05), `body at ${along.toFixed(2)},${side} in ${p.name}`).toBe(false);
      }
    }
  }, 30_000);

  it('plays a beat in the kitchen with the Bare camera rule kept on every lens', () => {
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => warnings.push(a.join(' '));
    try {
      const live = new LiveSession({ him: DEFAULT_LOOK, dress: 'bare', preset: 'day', seed: 5, position: 'floor_facesit', girls: ['sophie'], place: 'kitchen' });
      expect(live.stage.focus).toEqual(FLOOR_PLACES.kitchen.face);
      expect(live.stage.after).toEqual(FLOOR_PLACES.kitchen.after);
      expect(live.stage.afterActivity).toBe('cook');
      // The Bare shot set keeps every lens: each one beside, behind her or head and shoulders.
      expect(Object.keys(bareShots(live.stage)).sort()).toEqual(Object.keys(live.stage.shots).sort());
      const her = live.stage.bare![0]!;
      for (const [role, l] of Object.entries(placeLenses(FLOOR_PLACES.kitchen))) expect(bareSafe(l, her), role).toBe(true);
      docs.load(live.doc);
      live.beat(5, 'puff', 'sniff');
      live.beat(12, 'deadly', 'gag');
      expect(docs.store.getState().doc.timeline.cameraTrack.length).toBeGreaterThan(2);
    } finally {
      console.warn = warn;
    }
    expect(warnings.filter((w) => w.includes('sees her front'))).toEqual([]);
  }, 30_000);
});

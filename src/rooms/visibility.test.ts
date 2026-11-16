// HOUSE3 (SPEC §47.4): the portal visibility of the house's rooms, the stream order and the cells an entity touches,
// on the shipped house (public/assets/manifest.json).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manifestSchema } from '../assets/manifest.ts';
import {
  boxInFrustum, cellBox, cellsBounds, cellsTouching, houseModel, type HouseModel, perspectivePlanes, streamOrder, visibleCells,
} from './visibility.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const house = manifest.assets.find((a) => a.id === 'room.house')?.room;
const model = houseModel(house) as HouseModel;

type V = [number, number, number];
const view = (position: V, target: V, fov = 50): string[] =>
  visibleCells(model, position, perspectivePlanes(position, target, fov, 1272 / 749, 0.05, 100));

describe('house model', () => {
  it('exists for the house only', () => {
    expect(model).not.toBeNull();
    const living = manifest.assets.find((a) => a.id === 'room.living')?.room;
    expect(houseModel(living)).toBeNull();
  });

  it('has a portal per interior opening and none for the front door', () => {
    expect(model.portals.map((p) => p.id)).not.toContain('front_door');
    expect(model.portals.length).toBe((house?.openings ?? []).filter((o) => !o.between.includes('outside')).length);
    expect(model.links.get('living')).toEqual(expect.arrayContaining(['corridor', 'kitchen']));
  });
});

describe('frustum test', () => {
  it('keeps boxes in front of the camera and drops boxes behind it', () => {
    const planes = perspectivePlanes([0, 1, 0], [0, 1, -1], 60, 1, 0.1, 50);
    expect(boxInFrustum(planes, { min: [-1, 0, -6], max: [1, 2, -4] })).toBe(true);
    expect(boxInFrustum(planes, { min: [-1, 0, 4], max: [1, 2, 6] })).toBe(false);
    expect(boxInFrustum(planes, { min: [30, 0, -6], max: [32, 2, -4] })).toBe(false);
    expect(boxInFrustum(planes, { min: [-1, 0, -80], max: [1, 2, -60] })).toBe(false);
  });
});

describe('visible cells', () => {
  it('sees the kitchen through the living room archway and not the rooms behind closed walls', () => {
    // In the living room behind the couch's front, looking north-west at the couch and the kitchen archway.
    const seen = view([-4.15, 1.6, 4.5], [-5.3, 1.2, -1.5]);
    expect(seen).toContain('living');
    expect(seen).toContain('kitchen');
    for (const id of ['bedroom', 'gameroom', 'bathroom', 'entrance']) expect(seen).not.toContain(id);
  });

  it('sees the corridor only when its door is in view', () => {
    // Looking west at the bookshelf: no opening in view (the archway and the corridor door are behind and beside).
    expect(view([-3, 1.6, 2.5], [-7.8, 1.4, 2.5], 40)).toEqual(['living']);
    expect(view([-4.5, 1.6, 0], [0, 1.4, 0])).toContain('corridor');
  });

  it('sees only the room when looking at a wall without openings', () => {
    // Bathroom: the door is on its south wall (to the corridor); looking north at the tub and the window.
    expect(view([1.4, 1.6, -1.4], [1.4, 1.3, -5.3], 40)).toEqual(['bathroom']);
  });

  it('counts both rooms when the camera stands in a doorway', () => {
    const seen = view([-1.54, 1.6, 0], [-1.54, 1.6, -3], 70);
    expect(seen).toEqual(expect.arrayContaining(['corridor', 'living']));
  });

  it('uses the frustum alone from outside the house (cutaway)', () => {
    expect(view([0, 25, 14], [0, 0, 0], 60).sort()).toEqual(model.cells.map((c) => c.id).sort());
    // Above the house looking away from it: nothing.
    expect(view([0, 25, 14], [0, 25, 40], 40)).toEqual([]);
  });
});

describe('stream order', () => {
  it('loads the rooms in view, then their neighbours, then the rest', () => {
    const order = streamOrder(model, ['living'], new Set(['living']));
    expect(order.slice(0, 2).sort()).toEqual(['corridor', 'kitchen']);
    expect(order).toHaveLength(model.cells.length - 1);
    expect(order).not.toContain('living');
  });

  it('puts not-yet-loaded rooms in view first', () => {
    const order = streamOrder(model, ['corridor', 'bedroom'], new Set(['corridor']));
    expect(order[0]).toBe('bedroom');
  });
});

describe('cells of an entity', () => {
  it('finds the rooms on both sides of a doorway and none outside', () => {
    expect(cellsTouching(model, [-1.7, -0.2, -1.4, 0.2]).sort()).toEqual(['corridor', 'living']);
    expect(cellsTouching(model, [-5.5, 2, -5, 2.5])).toEqual(['living']);
    expect(cellsTouching(model, [20, 20, 21, 21])).toEqual([]);
  });
});

describe('bounds of cells', () => {
  it('covers the chosen rooms only', () => {
    const living = model.cells.find((c) => c.id === 'living');
    expect(living).toBeDefined();
    expect(cellsBounds(model, ['living'])).toEqual(cellBox(living!));
    const both = cellsBounds(model, ['living', 'corridor']);
    expect(both?.max[0]).toBeGreaterThan(7.8);
    expect(cellsBounds(model, [])).toBeNull();
  });
});

describe('sun fit to the rooms in view', () => {
  it('is as wide as the rooms in view and as deep as the house', async () => {
    const { fitShadowCamera, fitShadowCameraTo, roomBounds, sunDirection } = await import('./lighting/resolve.ts');
    const whole = roomBounds(house!);
    const living = cellsBounds(model, ['living'])!;
    const direction = sunDirection(245, 40);
    const fitted = fitShadowCameraTo(direction, living, whole);
    const all = fitShadowCamera(direction, whole);
    // Narrower than the whole house (better shadow resolution)…
    expect((fitted.right - fitted.left) * (fitted.top - fitted.bottom)).toBeLessThan((all.right - all.left) * (all.top - all.bottom) * 0.6);
    // …but every corner of the house lies within its depth range (no occluder is clipped).
    const own = fitShadowCameraTo(direction, living, null);
    expect(fitted.far - fitted.near).toBeGreaterThan(own.far - own.near);
    // Without occluders it is fitShadowCamera exactly.
    expect(own).toEqual(fitShadowCamera(direction, living));
    // Deterministic per input.
    expect(fitShadowCameraTo(direction, living, whole)).toEqual(fitted);
  });
});

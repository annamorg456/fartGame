/// <reference types="node" />
// W1 (the upstairs, docs/work/W1-upstairs.md): the upper floor's room asset (room.house_upper) and the staircase in the
// manifest: a valid house shell, every piece inside its room, a 0.9 m clear path through every opening, nothing in the
// stairwell but its railing, the railing around the stairwell, the stairs and the floors placed as the game's data says.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AssetEntry, manifestSchema } from '../assets/manifest.ts';
import { roomCells, validateHouse } from './cells.ts';
import { blocksWalking, clearStrip, footprint, rectInside, rectsOverlap } from './footprint.ts';
import { STAIRCASE, STAIRWELL, UPPER_OFFSET, UPPER_ROOMS, UPPER_Y } from '../game/data/upstairs.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const upper = byId.get('room.house_upper');
const house = byId.get('room.house');
if (!upper?.room || !house?.room) throw new Error('room.house_upper or room.house is missing');
const info = upper.room;
const cells = roomCells(info);

function asset(id: string): AssetEntry {
  const entry = byId.get(id);
  if (!entry) throw new Error(`${id} is missing from the manifest`);
  return entry;
}

const dims = (e: AssetEntry): [number, number, number] => {
  if (!e.dimensions) throw new Error(`${e.id} has no dimensions`);
  return e.dimensions;
};

const pieces = info.layout.map((item) => {
  const entry = asset(item.assetId);
  const tags = entry.tags ?? [];
  const area = footprint({
    position: item.position, yawDeg: item.rotationDeg[1], scale: item.scale, size: dims(entry), wallMounted: tags.includes('wall'),
  });
  return { item, entry, tags, area };
});

/** The stairwell in the upper floor's own coordinates. */
const [OX, , OZ] = UPPER_OFFSET;
const well: [number, number, number, number] = [STAIRWELL[0] - OX, STAIRWELL[1] - OZ, STAIRWELL[2] - OX, STAIRWELL[3] - OZ];

describe('the upper floor (room.house_upper)', () => {
  it('is a valid house of the game\'s upstairs rooms, as high as the ground floor', () => {
    expect(cells.map((c) => c.id).sort()).toEqual([...UPPER_ROOMS].sort());
    expect(validateHouse(cells, info.openings ?? [])).toEqual([]);
    for (const c of cells) expect(c.height).toBe(2.7);
    // The slab between the floors: the ground floor's ceiling below the upper floor.
    expect(UPPER_Y).toBeGreaterThan(Math.max(...roomCells(house.room!).map((c) => c.height)));
  });

  it('sits over the house: every room inside the ground floor\'s outline', () => {
    const ground = roomCells(house.room!);
    const outline = [Math.min(...ground.map((c) => c.rect[0])), Math.min(...ground.map((c) => c.rect[1])),
      Math.max(...ground.map((c) => c.rect[2])), Math.max(...ground.map((c) => c.rect[3]))] as const;
    for (const c of cells) {
      expect(c.rect[0] + OX).toBeGreaterThanOrEqual(outline[0]);
      expect(c.rect[2] + OX).toBeLessThanOrEqual(outline[2] + 1e-9);
      expect(c.rect[1] + OZ).toBeGreaterThanOrEqual(outline[1]);
      expect(c.rect[3] + OZ).toBeLessThanOrEqual(outline[3]);
    }
    // The stairwell: inside the landing above and the entrance hall below.
    const landing = cells.find((c) => c.id === 'landing')!;
    expect(rectInside(well, landing.rect as [number, number, number, number])).toBe(true);
    const entrance = ground.find((c) => c.id === 'entrance')!;
    expect(rectInside([...STAIRWELL] as [number, number, number, number], entrance.rect as [number, number, number, number])).toBe(true);
  });

  it('furnishes every room for what it is', () => {
    const inRoom = (cell: string) => new Set(pieces.filter((p) => p.item.cellId === cell).map((p) => p.item.assetId));
    expect([...inRoom('chiara_room')]).toEqual(expect.arrayContaining(['furniture.bed_double', 'furniture.wardrobe', 'furniture.wooden_table_02']));
    expect([...inRoom('guest_room')]).toEqual(expect.arrayContaining(['furniture.bed_double', 'furniture.wardrobe']));
    expect([...inRoom('upper_bathroom')]).toEqual(expect.arrayContaining(['prop.toilet', 'prop.vanity', 'prop.bathtub']));
    expect([...inRoom('landing')]).toEqual(expect.arrayContaining(['prop.stair_railing']));
    for (const id of UPPER_ROOMS) expect([...inRoom(id)], id).toContain('furniture.ceiling_light');
  });

  it('keeps every piece inside its room', () => {
    for (const { item, area } of pieces) {
      const cell = cells.find((c) => c.id === item.cellId);
      expect(cell, item.name).toBeDefined();
      if (!cell) continue;
      expect(rectInside(area, cell.rect, 0.06), `${item.name} ${area.map((v) => v.toFixed(2)).join(', ')} in ${cell.id}`).toBe(true);
    }
  });

  it('leaves a 0.9 m clear path through every door and archway', () => {
    for (const opening of info.openings ?? []) {
      const strip = clearStrip(opening);
      for (const { item, entry, tags, area } of pieces) {
        if (!blocksWalking({ position: item.position, size: dims(entry), scale: item.scale }, tags)) continue;
        expect(rectsOverlap(area, strip), `${item.name} blocks ${opening.id}`).toBe(false);
      }
    }
  });

  it('keeps the stairwell clear but for its railing, which closes it off', () => {
    for (const { item, area } of pieces) {
      if (item.assetId === 'prop.stair_railing') {
        // The railing's footprint covers the whole hole, to the centimetre (its west side is the wall; the walking grid,
        // grown by a body's radius, keeps him out of it).
        expect(rectInside(well, area, 0.01), 'the railing goes round the stairwell').toBe(true);
        continue;
      }
      expect(rectsOverlap(area, well), `${item.name} stands in the stairwell`).toBe(false);
    }
  });
});

describe('the staircase', () => {
  it('is a self-built prop within its budget, as long as the stairwell and as high as the upper floor', () => {
    const stairs = asset(STAIRCASE.assetId);
    expect(stairs.license.spdx).toBe('self');
    expect(stairs.stats.triangles).toBeLessThanOrEqual(6000);
    const [w, h, d] = dims(stairs);
    expect(w).toBeLessThan(STAIRWELL[2] - STAIRWELL[0]);
    // The handrail's newel stands 0.95 m over the top step plus a cap.
    expect(h).toBeGreaterThan(UPPER_Y + 0.9);
    expect(d).toBeCloseTo(3.81, 2);
    // To a few millimetres (E3B's open staircase is 5 mm longer; the manifest lists it since the next pipeline run).
    expect(Math.abs(STAIRCASE.at[2] - d / 2 - STAIRWELL[1])).toBeLessThan(0.004);
  });
});

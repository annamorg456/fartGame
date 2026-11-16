import { describe, expect, it } from 'vitest';
import type { AssetEntry } from '../../assets/manifest.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import { confinePoint, squeeze } from '../../particles/confine.ts';
import { createAttachment } from './model.ts';
import { CONTAINER_LEAK, containerOf, containerVolume, fartBoxOf, seatedOverHole } from './containerGas.ts';

const BOX = {
  id: 'prop.hollow_box_single', dimensions: [0.8, 0.9, 0.8],
  hollow: { rimHeight: 0.9, innerFloorHeight: 0.02 },
  openings: [{ face: 'front', center: [0, 0.5, 0.4], radius: 0.11 }, { face: 'top', center: [0, 0.9, 0], radius: 0.14 }],
} as unknown as AssetEntry;

function scene(frameY: number) {
  const doc = createEmptyDocument('Test', '2026-10-25T00:00:00.000Z');
  const box = createProp('box', BOX.id, 'Box');
  const c = createCharacter('c', 'male', 'Mateo');
  c.attachment = createAttachment({ type: 'object', id: box.id }, 'kneel', { position: [0, frameY, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
  doc.entities = { box, c };
  doc.order = ['box', 'c'];
  return doc;
}

/** Follow-up #37: the lying prank box, with its lie-inside anchor and the seats on its lid. */
const LYING = {
  id: 'prop.hollow_box_lying', dimensions: [2, 0.44, 0.62],
  hollow: { rimHeight: 0.44, innerFloorHeight: 0.02 },
  openings: [{ face: 'top', center: [0.7, 0.44, 0], radius: 0.13 }],
  anchors: [
    { id: 'lie_inside', type: 'lie_back', position: [0.14, 0.02, 0] },
    { id: 'sit_hole', type: 'sit', position: [0.7, 0.44, 0] },
    { id: 'sit_foot', type: 'sit', position: [-0.6, 0.44, 0] },
  ],
} as unknown as AssetEntry;

function lyingScene() {
  const doc = createEmptyDocument('Test', '2026-10-27T00:00:00.000Z');
  const box = createProp('box', LYING.id, 'Box');
  const max = createCharacter('max', 'male', 'Max');
  max.attachment = createAttachment({ type: 'object', id: box.id }, 'lay-back', undefined, 'lie_inside');
  const sophia = createCharacter('sophia', 'female', 'Sophia');
  sophia.attachment = createAttachment({ type: 'object', id: box.id }, 'sit', undefined, 'sit_hole');
  const rose = createCharacter('rose', 'female', 'Rose');
  rose.attachment = createAttachment({ type: 'object', id: box.id }, 'sit', undefined, 'sit_foot');
  doc.entities = { box, max, sophia, rose };
  doc.order = ['box', 'max', 'sophia', 'rose'];
  return doc;
}

/** Follow-up #41: the head box: lying on the floor beside it (the anchor is outside its walls), the head inside. */
const HEAD_BOX = {
  id: 'prop.hollow_box_head', dimensions: [0.42, 0.42, 0.46],
  hollow: { rimHeight: 0.42, innerFloorHeight: 0.02 },
  openings: [{ face: 'top', center: [-0.08, 0.42, 0], radius: 0.11 }, { face: 'left', center: [-0.21, 0.16, 0], radius: 0.075 }],
  anchors: [
    { id: 'lie_head_in', type: 'lie_back', position: [-0.7, 0, 0], headInside: true },
    { id: 'sit_hole', type: 'sit', position: [-0.08, 0.42, 0] },
  ],
} as unknown as AssetEntry;

describe('container gas', () => {
  it('builds the inner volume with the top opening first', () => {
    const v = containerVolume(BOX)!;
    expect(v.minX).toBeCloseTo(-0.375);
    expect(v.maxZ).toBeCloseTo(0.375);
    expect(v.floor).toBe(0.02);
    expect(v.ceiling).toBeCloseTo(0.855);
    expect(v.leaks[0]).toEqual([0, 0.93, 0]);
    expect(v.leaks[1]![2]).toBeCloseTo(0.43);
  });

  it('knows a character inside the box from one sitting on it', () => {
    expect(containerOf(scene(0.02), 'c', 0, () => BOX)?.propId).toBe('box');
    expect(containerOf(scene(0.9), 'c', 0, () => BOX)).toBeNull();
    expect(containerOf(scene(0.02), 'c', 0, () => undefined)).toBeNull();
  });

  it('counts a character lying on an anchor inside a lying box as inside, and one sitting on its hole as farting into it (follow-up #37)', () => {
    const doc = lyingScene();
    expect(containerOf(doc, 'max', 0, () => LYING)?.propId).toBe('box');
    expect(containerOf(doc, 'sophia', 0, () => LYING)).toBeNull();
    expect(seatedOverHole(doc, 'sophia', 0, () => LYING)?.propId).toBe('box');
    expect(fartBoxOf(doc, 'sophia', { t: 0 }, () => LYING)).toMatchObject({ propId: 'box', plugged: true });
    expect(fartBoxOf(doc, 'sophia', { t: 0, into: 'box' }, () => LYING)).toMatchObject({ propId: 'box', plugged: true });
    expect(fartBoxOf(doc, 'rose', { t: 0, into: 'box' }, () => LYING)?.plugged).toBeUndefined();
    // On the lid away from the hole: no box.
    expect(seatedOverHole(doc, 'rose', 0, () => LYING)).toBeNull();
    expect(fartBoxOf(doc, 'rose', { t: 0 }, () => LYING)).toBeNull();
    expect(seatedOverHole(doc, 'max', 0, () => LYING)).toBeNull();
  });

  it('counts a character lying with the head in a head box as inside, though the anchor is beside it (follow-up #41)', () => {
    const doc = lyingScene();
    const max = doc.entities.max!;
    const sophia = doc.entities.sophia!;
    if (max.kind !== 'character' || sophia.kind !== 'character') throw new Error('characters');
    max.attachment = createAttachment({ type: 'object', id: 'box' }, 'lay-back', undefined, 'lie_head_in');
    expect(containerOf(doc, 'max', 0, () => HEAD_BOX)?.propId).toBe('box');
    expect(fartBoxOf(doc, 'sophia', { t: 0, into: 'box' }, () => HEAD_BOX)).toMatchObject({ propId: 'box', plugged: true });
    // The wisps leak at the hole and around the neck in the notch.
    const v = containerVolume(HEAD_BOX)!;
    expect(v.leaks).toHaveLength(2);
    expect(v.leaks[1]![0]).toBeCloseTo(-0.24);
  });

  it('keeps puffs inside the walls and under the lid, and sends wisps out of the openings when a leak is set', () => {
    // Follow-up #42: boxes no longer leak (the smell stays in); the mechanism is still there for a leak share.
    expect(CONTAINER_LEAK).toBe(0);
    const v = containerVolume(BOX)!;
    const volume = { field: null, top: v.floor, thickness: 0, minX: v.minX, maxX: v.maxX, minZ: v.minZ, maxZ: v.maxZ, leak: 0.15, ceiling: v.ceiling, leaks: v.leaks };
    const inside = confinePoint(volume, [2, 3, -2], [0, 0.4, 0], 0.3, 0.9);
    expect(inside.position[0]).toBeLessThanOrEqual(v.maxX);
    expect(inside.position[2]).toBeGreaterThanOrEqual(v.minZ);
    expect(inside.position[1]).toBeLessThan(v.floor + v.ceiling);
    const wisp = confinePoint(volume, [0, 0.4, 0], [0, 0.4, 0], 0.3, 0.01);
    expect(wisp.position).toEqual([0, 0.93, 0]);
    expect(wisp.alpha).toBeLessThan(1);
  });

  it('fills the whole box: every puff drifts to its own spot inside and stays smaller than the box (follow-up #42)', () => {
    const v = containerVolume(HEAD_BOX)!;
    const volume = { field: null, top: v.floor, thickness: 0, minX: v.minX, maxX: v.maxX, minZ: v.minZ, maxZ: v.maxZ, leak: 0, ceiling: v.ceiling, leaks: v.leaks, fill: true };
    // Gas pushed in through the hole from above: at spawn it sits where the squeeze puts it, then spreads out.
    const origin: [number, number, number] = [-0.08, 0.5, 0];
    const start = confinePoint(volume, origin, origin, 0.6, 0.3);
    const squeezed = confinePoint({ ...volume, fill: false }, origin, origin, 0.6, 0.3);
    expect(start.position).toEqual(squeezed.position);
    const spots: number[][] = [];
    for (let i = 0; i < 64; i++) {
      const r = (k: number): number => ((i * 0.618034 + k * 0.414214) % 1);
      const c = confinePoint(volume, origin, origin, 0.6, r(0), -1, undefined, { age: 3, ry: r(1), rz: r(2) });
      expect(c.position[0]).toBeGreaterThanOrEqual(v.minX);
      expect(c.position[0]).toBeLessThanOrEqual(v.maxX);
      expect(c.position[1]).toBeGreaterThanOrEqual(v.floor);
      expect(c.position[1]).toBeLessThanOrEqual(v.floor + v.ceiling);
      expect(c.position[2]).toBeGreaterThanOrEqual(v.minZ);
      expect(c.position[2]).toBeLessThanOrEqual(v.maxZ);
      expect(c.size).toBeLessThan(Math.min(v.maxX - v.minX, v.ceiling, v.maxZ - v.minZ));
      spots.push(c.position);
    }
    // Spread through the box, not bunched under the hole: both halves of every axis get puffs.
    for (const [k, lo, hi] of [[0, v.minX, v.maxX], [1, v.floor, v.floor + v.ceiling], [2, v.minZ, v.maxZ]] as const) {
      const mid = (lo + hi) / 2;
      expect(spots.filter((p) => p[k]! < mid).length).toBeGreaterThan(16);
      expect(spots.filter((p) => p[k]! > mid).length).toBeGreaterThan(16);
    }
  });

  it('squeezes a cloud that would fly out back into the box instead of pressing it onto a wall (follow-up #35)', () => {
    expect(squeeze(0.1, -1, 1)).toBe(0.1);
    const far = [0.5, 1.2, 2, 3].map((v) => squeeze(v, -1, 1));
    for (let i = 1; i < far.length; i++) expect(far[i]!).toBeGreaterThan(far[i - 1]!);
    for (const v of far) expect(v).toBeLessThan(1);
    expect(squeeze(50, -1, 1)).toBeLessThanOrEqual(1);
    expect(squeeze(-50, -1, 1)).toBeGreaterThanOrEqual(-1);
    // Points 1 and 3 m past the far wall land at different depths inside, not both on the wall.
    const v = containerVolume(BOX)!;
    const volume = { field: null, top: v.floor, thickness: 0, minX: v.minX, maxX: v.maxX, minZ: v.minZ, maxZ: v.maxZ, leak: 0, ceiling: v.ceiling, leaks: v.leaks };
    const a = confinePoint(volume, [0, 0.4, -1.4], [0, 0.4, 0.45], 0.3, 0.9).position[2];
    const b = confinePoint(volume, [0, 0.4, -3.4], [0, 0.4, 0.45], 0.3, 0.9).position[2];
    expect(a).toBeGreaterThan(v.minZ);
    expect(b).toBeLessThan(a);
  });
});

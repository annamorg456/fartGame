import { describe, expect, it } from 'vitest';
import type { AssetEntry } from '../../assets/manifest.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import { createFartEvent } from '../../particles/events.ts';
import { createAttachment } from '../attachment/model.ts';
import { BOX_FARTER_DELAY, BOX_SMELL_DELAY, boxSmellBlocks } from './boxSmell.ts';

const BOX = {
  id: 'prop.hollow_box_double', dimensions: [1.5, 0.9, 0.8],
  hollow: { rimHeight: 0.9, innerFloorHeight: 0.02 },
  openings: [{ face: 'top', center: [-0.375, 0.9, 0], radius: 0.14 }, { face: 'top', center: [0.375, 0.9, 0], radius: 0.14 }],
} as unknown as AssetEntry;

const inside = (boxId: string, x: number) =>
  createAttachment({ type: 'object', id: boxId }, 'kneel', { position: [x, 0.02, 0], normal: [0, 1, 0], forward: [0, 0, 1] });

function scene() {
  const doc = createEmptyDocument('Test', '2026-10-26T00:00:00.000Z');
  doc.timeline.duration = 10;
  const box = createProp('box', BOX.id, 'Box');
  const ava = createCharacter('ava', 'female', 'Ava');
  const leo = createCharacter('leo', 'male', 'Leo');
  const max = createCharacter('max', 'male', 'Max');
  ava.attachment = inside(box.id, -0.375);
  leo.attachment = inside(box.id, 0.375);
  doc.entities = { box, ava, leo, max };
  doc.order = ['box', 'ava', 'leo', 'max'];
  doc.timeline.tracks.ava = { events: [createFartEvent('f1', 2, { seed: 1 })] };
  return doc;
}

const asset = () => BOX;

describe('box smell', () => {
  it('squeezes the eyes shut of everyone in the box, the farter a moment later', () => {
    const doc = scene();
    const leo = boxSmellBlocks(doc, 'leo', asset)?.face ?? [];
    const ava = boxSmellBlocks(doc, 'ava', asset)?.face ?? [];
    const leoShut = leo.find((b) => b.clipId === 'face.expr_stink_shut');
    const avaShut = ava.find((b) => b.clipId === 'face.expr_stink_shut');
    expect(leoShut?.start).toBeCloseTo(2 + BOX_SMELL_DELAY + 0.25);
    expect(avaShut?.start).toBeCloseTo(2 + BOX_FARTER_DELAY + 0.25);
    expect(leoShut?.length).toBeGreaterThanOrEqual(2);
    expect(leo.some((b) => b.clipId === 'face.expr_surprised')).toBe(true);
    expect(ava.some((b) => b.clipId === 'face.expr_surprised')).toBe(false);
    expect(leo.some((b) => b.clipId === 'face.expr_disgusted')).toBe(true);
  });

  it('leaves out characters outside the box, and farts outside any box', () => {
    const doc = scene();
    expect(boxSmellBlocks(doc, 'max', asset)).toBeNull();
    const out = scene();
    const ava = out.entities.ava;
    if (ava?.kind === 'character') ava.attachment = null;
    expect(boxSmellBlocks(out, 'leo', asset)).toBeNull();
    expect(boxSmellBlocks(out, 'ava', asset)).toBeNull();
  });

  it('counts a fart into the box through a hole from outside', () => {
    const doc = scene();
    doc.timeline.tracks.ava = {};
    doc.timeline.tracks.max = {};
    const sofia = createCharacter('sofia', 'female', 'Sofia');
    doc.entities.sofia = sofia;
    doc.order.push('sofia');
    doc.timeline.tracks.sofia = { events: [{ ...createFartEvent('f3', 3, { seed: 3 }), into: 'box' }] };
    expect(boxSmellBlocks(doc, 'leo', asset)?.face?.some((b) => b.clipId === 'face.expr_stink_shut')).toBe(true);
    expect(boxSmellBlocks(doc, 'sofia', asset)).toBeNull();
    expect(boxSmellBlocks(doc, 'max', asset)).toBeNull();
  });

  it('is deterministic and stays inside the timeline', () => {
    const doc = scene();
    doc.timeline.tracks.ava = { events: [createFartEvent('f2', 9.4, { seed: 2 })] };
    const blocks = boxSmellBlocks(doc, 'leo', asset)?.face ?? [];
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) expect(b.start + b.length).toBeLessThanOrEqual(10 + 1e-9);
    expect(boxSmellBlocks(doc, 'leo', asset)).toEqual(boxSmellBlocks(doc, 'leo', asset));
  });
});

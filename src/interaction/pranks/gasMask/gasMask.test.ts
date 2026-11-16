import { describe, expect, it } from 'vitest';
import { createCharacter, createEmptyDocument, createProp } from '../../../document/factory.ts';
import { parseProject, serializeProject } from '../../../document/serialize.ts';
import type { SceneDoc } from '../../../document/types.ts';
import { createFartEvent } from '../../../particles/events.ts';
import { defaultPrank, GAS_MASK_STYLES, prankKindOfAsset } from '../model.ts';
import { setGasMaskStyle } from '../../../document/commands/gasMask.ts';
import { addEntity } from '../../../document/commands/entities.ts';
import { createDocStore } from '../../../document/store.ts';
import { allCaptures, CAPTURE_RADIUS, captureTest } from './capture.ts';
import { type Capture, captureTimes, DECAY, DRAW_IN, FILL_TIME, fillAt, releaseAmount, transitPuffs } from './fill.ts';
import { hoseCurve, pointAlong, polylineLength } from './hose.ts';
import { defaultGasMask, END_MOVE, endOnHipsOf, hipsTarget, type HoseEndKey, sampleEnd, transitTime, withKey } from './model.ts';
import { maskReactionBlocks, SHUT_DELAY } from './reactions.ts';

const base = { startDir: [0, -0.5, 1] as [number, number, number], endDir: [0, 0, -1] as [number, number, number], radius: 0.02 };

describe('hose curve', () => {
  it('keeps its length and sags below the chord', () => {
    const curve = hoseCurve({ ...base, start: [0, 1.5, 0], end: [0.8, 1.0, -0.2], length: 1.2 });
    expect(curve.taut).toBe(false);
    expect(polylineLength(curve.points)).toBeCloseTo(1.2, 1);
    expect(Math.abs(polylineLength(curve.points) - 1.2)).toBeLessThan(0.02);
    const mid = pointAlong(curve.points, 0.5);
    expect(mid[1]).toBeLessThan(1.25);
    expect(curve.points[0]).toEqual([0, 1.5, 0]);
    expect(curve.points[curve.points.length - 1]).toEqual([0.8, 1.0, -0.2]);
  });

  it('is pulled straight past its length', () => {
    const curve = hoseCurve({ ...base, start: [0, 1.5, 0], end: [2, 1.5, 0], length: 1.2 });
    expect(curve.taut).toBe(true);
    for (const p of curve.points) expect(p[1]).toBeCloseTo(1.5, 6);
  });

  it('is deterministic', () => {
    const input = { ...base, start: [0, 1.4, 0] as [number, number, number], end: [0.3, 0.9, -0.5] as [number, number, number], length: 2 };
    expect(hoseCurve(input)).toEqual(hoseCurve(input));
  });

  it('lies on the floor and spreads instead of passing through it', () => {
    const curve = hoseCurve({ ...base, start: [0, 0.6, 0], end: [0.2, 0.5, 0], length: 3 });
    for (const p of curve.points) expect(p[1]).toBeGreaterThanOrEqual(0.02 - 1e-9);
    expect(Math.abs(polylineLength(curve.points) - 3)).toBeLessThan(0.08);
  });

  it('rests on a body capsule (a light push out)', () => {
    const capsule = { id: 'belly', a: [0.4, 0.9, -0.1] as [number, number, number], b: [0.4, 0.9, 0.1] as [number, number, number], radius: 0.15 };
    const curve = hoseCurve({ ...base, start: [0, 1.4, 0], end: [0.8, 1.2, 0], length: 1.4, obstacles: [capsule] });
    for (const p of curve.points.slice(1, -1)) {
      const d = Math.hypot(p[0] - 0.4, p[1] - 0.9);
      expect(d).toBeGreaterThan(0.15 + 0.02 - 0.03);
    }
  });

  it('stays out of solid furniture: sides too, not only tops (follow-up #32)', () => {
    // A couch-like block between the ends, from the floor to 0.45 m: the sagging hose would pass through it.
    const lo = [-0.4, 0, -0.4];
    const hi = [0.4, 0.45, 0.4];
    const inside = (p: readonly number[]): boolean => p.every((v, i) => v > lo[i]! && v < hi[i]!);
    const solids = (p: [number, number, number], r: number): [number, number, number] => {
      if (!p.every((v, i) => v > lo[i]! - r && v < hi[i]! + r)) return p;
      // Out through the nearest face (plus the radius).
      const exits = [0, 1, 2].flatMap((i) => [
        { i, v: lo[i]! - r, d: p[i]! - (lo[i]! - r) }, { i, v: hi[i]! + r, d: hi[i]! + r - p[i]! },
      ]).filter((e) => e.i !== 1 || e.v > 0);
      const best = exits.reduce((a, b) => (b.d < a.d ? b : a));
      const out: [number, number, number] = [...p];
      out[best.i] = best.v;
      return out;
    };
    const ends = { start: [-0.7, 1.3, 0] as [number, number, number], end: [0.75, 0.6, 0] as [number, number, number], length: 2.2 };
    const free = hoseCurve({ ...base, ...ends });
    expect(free.points.some(inside)).toBe(true);
    const curve = hoseCurve({ ...base, ...ends, solids });
    for (const p of curve.points) expect(inside(p), p.join(', ')).toBe(false);
    // Draped over the block it stretches a little (the push wins over the length after the last round).
    expect(Math.abs(polylineLength(curve.points) - 2.2)).toBeLessThan(0.27);
  });
});

describe('free end keys', () => {
  it('moves smoothly from one target to the next', () => {
    const keys: HoseEndKey[] = withKey(withKey([], 0, { type: 'free' }), 2, hipsTarget('bob'));
    expect(sampleEnd(keys, 1).target.type).toBe('free');
    const mid = sampleEnd(keys, 2 + END_MOVE / 2);
    expect(mid.from?.type).toBe('free');
    expect(mid.blend).toBeCloseTo(0.5, 5);
    const settled = sampleEnd(keys, 2 + END_MOVE + 0.01);
    expect(settled.from).toBeNull();
    expect(endOnHipsOf(keys, 'bob', 3)).toBe(true);
    expect(endOnHipsOf(keys, 'bob', 1)).toBe(false);
  });
});

describe('gas mask styles (follow-up #32)', () => {
  it('are gas masks to the library, and swap in one undo step with the colors reset', () => {
    expect(GAS_MASK_STYLES.length).toBeGreaterThanOrEqual(5);
    for (const s of GAS_MASK_STYLES) expect(prankKindOfAsset(s.assetId)).toBe('gasmask');
    const docs = createDocStore(createEmptyDocument('t', '2026-01-01T00:00:00.000Z'));
    const mask = createProp('m', 'prop.gas_mask', 'Gas mask');
    mask.prank = { ...defaultPrank('gasmask', 1), mask: defaultGasMask('end') };
    mask.materials = { main: { color: '#ff0000' } };
    docs.dispatch(addEntity, { entity: mask });
    docs.dispatch(setGasMaskStyle, { id: 'm', assetId: 'prop.gas_mask_hazmat', label: 'Style' });
    const after = docs.store.getState().doc.entities.m;
    expect(after?.kind === 'prop' && after.assetId).toBe('prop.gas_mask_hazmat');
    expect(after?.kind === 'prop' && after.materials).toEqual({});
    expect(after?.kind === 'prop' && after.prank?.mask?.endId).toBe('end');
    docs.dispatch(setGasMaskStyle, { id: 'm', assetId: 'prop.chair', label: 'Style' });
    expect(docs.store.getState().doc.entities.m?.kind === 'prop' && (docs.store.getState().doc.entities.m as { assetId: string }).assetId).toBe('prop.gas_mask_hazmat');
    docs.undo();
    expect((docs.store.getState().doc.entities.m as { assetId: string }).assetId).toBe('prop.gas_mask');
  });
});

describe('capture test', () => {
  it('captures within 20 cm of the opening or on the hips', () => {
    expect(captureTest({ onHips: false, source: [0, 0, 0], opening: [0.15, 0, 0.1] })).toBe(true);
    expect(captureTest({ onHips: false, source: [0, 0, 0], opening: [CAPTURE_RADIUS + 0.01, 0, 0] })).toBe(false);
    expect(captureTest({ onHips: true, source: null, opening: null })).toBe(true);
  });
});

/** A wearer with a mask whose end is on Bob's hips; Bob farts twice, Ann once. */
function scene(offAt: number | null = null): SceneDoc {
  const doc = createEmptyDocument('t', '2026-10-26T00:00:00.000Z');
  doc.timeline.duration = 20;
  const ann = createCharacter('ann', 'female', 'Ann');
  const bob = createCharacter('bob', 'male', 'Bob');
  const mask = createProp('mask', 'prop.gas_mask', 'Gas mask');
  mask.prank = { ...defaultPrank('gasmask', 1), holder: { characterId: 'ann', socket: 'face' }, mask: { ...defaultGasMask('end'), offAt } };
  mask.parentId = 'ann';
  const end = createProp('end', 'prop.gas_mask_hose_end', 'Hose end');
  end.prank = { ...defaultPrank('hoseend', 2), hose: { maskId: 'mask', keys: [{ t: 0, target: hipsTarget('bob') }] } };
  end.parentId = 'mask';
  for (const e of [ann, bob, mask, end]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  doc.timeline.tracks.bob = { events: [createFartEvent('f1', 1, { seed: 1 }), createFartEvent('f2', 4, { seed: 2, sizeScale: 2 })] };
  doc.timeline.tracks.ann = { events: [createFartEvent('f3', 2, { seed: 3 })] };
  return doc;
}

describe('captures and fill', () => {
  it('captures the farts of the character carrying the end at the hips', () => {
    const { byMask, byEvent } = allCaptures(scene(), () => false);
    expect(byMask.get('mask')?.map((c) => c.eventId)).toEqual(['f1', 'f2']);
    expect(byEvent.has('f3')).toBe(false);
    // The distance decision adds others.
    expect(allCaptures(scene(), (_m, f) => f.event.id === 'f3').byMask.get('mask')?.length).toBe(3);
  });

  it('times the transit from the hose length and speed', () => {
    const doc = scene();
    const transit = transitTime(defaultGasMask(null));
    expect(transit).toBeCloseTo(1.2 / 0.8, 6);
    const [first] = allCaptures(doc, () => false).byMask.get('mask') ?? [];
    expect(first?.drawnAt).toBeCloseTo(1 + DRAW_IN, 6);
    expect(first?.arrive).toBeCloseTo(1 + DRAW_IN + transit, 6);
    expect(captureTimes(0, 2).arrive).toBeCloseTo(DRAW_IN + 2, 6);
  });

  it('adds up over several farts and decays', () => {
    const captures = allCaptures(scene(), () => false).byMask.get('mask') ?? [];
    const [a, b] = captures as [Capture, Capture];
    expect(fillAt(captures, a.arrive - 0.01, null).raw).toBe(0);
    const one = fillAt(captures, a.arrive + FILL_TIME, null);
    expect(one.raw).toBeGreaterThan(0.5);
    const two = fillAt(captures, b.arrive + FILL_TIME, null);
    expect(two.level).toBeGreaterThan(one.level);
    const late = fillAt(captures, b.arrive + FILL_TIME + DECAY, null);
    expect(late.raw).toBeLessThan(two.raw * 0.45);
    expect(two.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 6);
  });

  it('shows puffs travelling from the end to the mask', () => {
    const [a] = allCaptures(scene(), () => false).byMask.get('mask') ?? [];
    if (!a) throw new Error('no capture');
    const early = transitPuffs([a], a.drawnAt + 0.1);
    const late = transitPuffs([a], a.arrive - 0.2);
    expect(early.length).toBeGreaterThan(0);
    expect(Math.max(...late.map((p) => p.u))).toBeGreaterThan(Math.max(...early.map((p) => p.u)));
    expect(transitPuffs([a], a.arrive + 1)).toEqual([]);
  });

  it('releases the gas on taking the mask off', () => {
    const doc = scene(9);
    const captures = allCaptures(doc, () => false).byMask.get('mask') ?? [];
    expect(releaseAmount(captures, 9)).toBeGreaterThan(0.5);
    expect(fillAt(captures, 9.01, 9).raw).toBe(0);
    expect(fillAt(captures, 8.9, 9).raw).toBeGreaterThan(0);
    // Farts after the mask is off are not captured.
    doc.timeline.tracks.bob?.events?.push(createFartEvent('f4', 10, { seed: 4 }));
    expect(allCaptures(doc, () => false).byMask.get('mask')?.map((c) => c.eventId)).toEqual(['f1', 'f2']);
  });

  it('derives the wearer reactions (wide eyes, eyes squeezed shut, a squint, a cough on taking it off)', () => {
    const captures = allCaptures(scene(9), () => false).byMask.get('mask') ?? [];
    const layers = maskReactionBlocks('mask', captures, 9, 20);
    expect(layers.face?.some((b) => b.clipId === 'face.expr_surprised')).toBe(true);
    const shut = layers.face?.find((b) => b.clipId === 'face.expr_stink_shut');
    expect(shut?.start).toBeCloseTo((captures[0]?.arrive ?? 0) + SHUT_DELAY);
    expect(shut?.weight).toBeGreaterThan(0.75);
    expect(layers.upper?.[0]?.clipId).toBe('clip.react_cough');
    expect(maskReactionBlocks('mask', captures, 9, 20)).toEqual(layers);
  });

  it('round-trips through save and load', () => {
    const doc = scene(9);
    const loaded = parseProject(serializeProject(doc));
    const mask = loaded.entities.mask;
    expect(mask?.kind === 'prop' ? mask.prank?.mask?.offAt : null).toBe(9);
    const end = loaded.entities.end;
    expect(end?.kind === 'prop' ? end.prank?.hose?.keys[0]?.target.type : null).toBe('bone');
  });
});

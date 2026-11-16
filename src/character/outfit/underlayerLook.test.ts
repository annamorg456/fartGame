import { describe, expect, it } from 'vitest';
import type { UnderlayerParams } from '../../document/types.ts';
import { outfitFrame } from './outfitState.ts';
import {
  cleanUnderlayer, isMatchingSet, pieceLook, targetLook, underlayerImages, withMatchingSet, withUnderlayerLook, withUnderlayerStyle,
} from './underlayerLook.ts';
import { UNDERLAYER_STYLES, underlayerPieceIds } from './underlayerStyles.ts';

describe('underlayer looks (SWIM2, SPEC §40.4)', () => {
  it('look styles both pieces; bottomLook styles the bottom alone; empty looks keep the piece material', () => {
    const shared: UnderlayerParams = { look: { color: '#ff0000' } };
    expect(pieceLook(shared, 'under_upper')).toEqual({ color: '#ff0000' });
    expect(pieceLook(shared, 'under_lower')).toEqual({ color: '#ff0000' });
    const split: UnderlayerParams = { look: { color: '#ff0000' }, bottomLook: { color: '#0000ff' } };
    expect(pieceLook(split, 'under_upper')).toEqual({ color: '#ff0000' });
    expect(pieceLook(split, 'under_lower')).toEqual({ color: '#0000ff' });
    expect(pieceLook({ look: { color: '#ff0000' }, bottomLook: {} }, 'under_lower')).toBeUndefined();
    expect(pieceLook(undefined, 'under_lower')).toBeUndefined();
    expect(pieceLook({ look: {} }, 'under_upper')).toBeUndefined();
  });

  it('matching set: off copies the shared look to the bottom, on drops the bottom look', () => {
    const off = withMatchingSet({ look: { color: '#ff0000' } }, false);
    expect(off).toEqual({ look: { color: '#ff0000' }, bottomLook: { color: '#ff0000' } });
    expect(isMatchingSet(off)).toBe(false);
    expect(withMatchingSet(undefined, false)).toEqual({ bottomLook: {} });
    expect(isMatchingSet(withMatchingSet(off, true))).toBe(true);
    expect(withMatchingSet(off, true)).toEqual({ look: { color: '#ff0000' } });
  });

  it('look changes edit the right look; resetting the bottom keeps the matching set off', () => {
    let u: UnderlayerParams = withUnderlayerLook(undefined, 'both', { color: '#00FF00' });
    expect(u).toEqual({ look: { color: '#00ff00' } });
    u = withMatchingSet(u, false);
    u = withUnderlayerLook(u, 'bottom', { pattern: 'leopard' });
    expect(targetLook(u, 'bottom')).toEqual({ color: '#00ff00', pattern: 'leopard' });
    expect(targetLook(u, 'top')).toEqual({ color: '#00ff00' });
    u = withUnderlayerLook(u, 'top', 'reset');
    expect(u.look).toBeUndefined();
    u = withUnderlayerLook(u, 'bottom', 'reset');
    expect(u.bottomLook).toEqual({});
    expect(isMatchingSet(u)).toBe(false);
  });

  it('styles: a default pick clears the field; the cleaner keeps the sex styles and validated looks', () => {
    expect(withUnderlayerStyle({ bottom: 'thong' }, 'bottom', undefined)).toEqual({});
    expect(withUnderlayerStyle(undefined, 'top', 'triangle')).toEqual({ top: 'triangle' });
    expect(cleanUnderlayer('female', { top: 'triangle', bottom: 'boxer_briefs', look: { color: 'red' } })).toEqual({ top: 'triangle' });
    expect(cleanUnderlayer('male', { top: 'triangle', bottom: 'trunks', bottomLook: {} })).toEqual({ bottom: 'trunks', bottomLook: {} });
    expect(cleanUnderlayer('male', {})).toBeUndefined();
    expect(underlayerImages({ look: { image: { importId: 'image.a', mode: 'tile', scale: 1, rotation: 0, offset: [0, 0] } } })).toEqual(['image.a']);
  });

  it('rule 5: no underlayer choice removes the underlayer (every style of every sex resolves to a drawn bottom)', () => {
    const cellsOf = (): number[] => [1];
    for (const sex of ['female', 'male'] as const) {
      const { top, bottom } = UNDERLAYER_STYLES[sex];
      for (const b of bottom) {
        for (const t of top.length ? top : [undefined]) {
          for (const available of [undefined, new Set<string>()]) {
            const value = cleanUnderlayer(sex, { ...(t ? { top: t.style } : {}), bottom: b.style, look: { color: '#000000' } });
            const ids = underlayerPieceIds(sex, value, available);
            expect(ids.length).toBe(top.length ? 2 : 1);
            const pieces = ids.map((id) => ({ id, region: id === ids[ids.length - 1] ? 'under_lower' : 'under_upper', hidesCells: [1] }));
            const frame = outfitFrame([], () => undefined, sex, pieces, cellsOf);
            expect(frame.underlayer).toEqual(ids);
          }
        }
      }
    }
  });
});

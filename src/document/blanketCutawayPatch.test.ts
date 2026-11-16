// §49.2 (follow-up #45): the Blanket panel's cutaway and bake window fields go through `editBlanket` (BlanketPatch):
// clamped, removed at their defaults, one undo step each.
import { describe, expect, it } from 'vitest';
import { applyBlanketPatch } from './commands/blanket.ts';
import { createBlanket } from './factory.ts';

describe('BlanketPatch cutaway and bake window', () => {
  it('sets, clamps and removes bakeFrom', () => {
    const b = createBlanket('b1', 'bed1');
    applyBlanketPatch(b, { bakeFrom: 249.5 });
    expect(b.bakeFrom).toBe(249.5);
    applyBlanketPatch(b, { bakeFrom: 5000 });
    expect(b.bakeFrom).toBe(3600);
    applyBlanketPatch(b, { bakeFrom: 0 });
    expect('bakeFrom' in b).toBe(false);
    applyBlanketPatch(b, { bakeFrom: 12 });
    applyBlanketPatch(b, { bakeFrom: null });
    expect('bakeFrom' in b).toBe(false);
    applyBlanketPatch(b, { bakeFrom: Number.NaN });
    expect('bakeFrom' in b).toBe(false);
  });

  it('clamps the cutaway to 0–1 and drops it at 0', () => {
    const b = createBlanket('b1', 'bed1');
    applyBlanketPatch(b, { cutaway: 0.75 });
    expect(b.cutaway).toBe(0.75);
    applyBlanketPatch(b, { cutaway: 3 });
    expect(b.cutaway).toBe(1);
    applyBlanketPatch(b, { cutaway: -1 });
    expect('cutaway' in b).toBe(false);
  });

  it('accepts only known cutaway sides; null removes the side', () => {
    const b = createBlanket('b1', 'bed1');
    applyBlanketPatch(b, { cutawaySide: 'foot' });
    expect(b.cutawaySide).toBe('foot');
    applyBlanketPatch(b, { cutawaySide: 'head' as never });
    expect(b.cutawaySide).toBe('foot');
    applyBlanketPatch(b, { cutawaySide: null });
    expect('cutawaySide' in b).toBe(false);
  });

  it('leaves a blanket untouched by an unrelated patch', () => {
    const b = createBlanket('b1', 'bed1');
    const before = structuredClone(b);
    applyBlanketPatch(b, { wrinkle: before.wrinkle });
    expect(b).toEqual(before);
  });
});

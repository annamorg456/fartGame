import { describe, expect, it } from 'vitest';
import type { GamePack } from './assets.ts';
import { bareBaked, himParts, himSets, sessionSet, sophieParts } from './cast.ts';
import { DEFAULT_LOOK } from '../core/save.ts';

const part = (glb: string, cells: number[] = [], tinted = false) => ({ glb, hiddenCells: cells, tinted });

const PACK: GamePack = {
  version: 1,
  chars: {
    sophie: {
      sex: 'female', scale: 1.08, lift: 0.04, expressions: [], skin: 's/skin.glb', eyes: 's/eyes.glb', cards: 's/cards.glb',
      clothes: { dressed: part('s/dressed.glb', [3, 4]), underwear: part('s/underwear.glb', [5]) },
    },
    him: {
      sex: 'male', expressions: [],
      variants: { f0_normal: { scale: 1, lift: 0, skin: 'h/skin_f0_normal.glb', eyes: 'h/eyes_f0_normal.glb' }, f2_built: { scale: 1.02, lift: 0, skin: 'h/skin_f2_built.glb', eyes: 'h/eyes_f2_built.glb' } },
      cards: { f0_normal_short: 'h/cards_f0_normal_short.glb', f2_built_side_part: 'h/cards_f2_built_side_part.glb' },
      clothes: { normal_dressed: part('h/clothes_normal_dressed.glb', [1]), built_dressed: part('h/clothes_built_dressed.glb', [1]), built_trunks: part('h/clothes_built_trunks.glb', [2], true) },
    },
  },
};

describe('the lean runtime\'s cast parts', () => {
  it('Sophie by dress level: Bare is never less covered than Underwear while it is not baked (E1)', () => {
    expect(sophieParts(PACK, 'dressed').clothes).toBe('s/dressed.glb');
    expect(sophieParts(PACK, 'underwear').clothes).toBe('s/underwear.glb');
    // Free roam never shows Bare (effectiveDress), and a Bare session falls back to her underwear.
    expect(sophieParts(PACK, 'bare', 'roam').clothes).toBe('s/underwear.glb');
    expect(sophieParts(PACK, 'bare', 'session').clothes).toBe('s/underwear.glb');
    expect(sophieParts(PACK, 'underwear').hiddenCells).toEqual([5]);
  });

  it('him from the creator\'s choices: face x body skin, the cut\'s cards, the outfit; his colours as tints', () => {
    const look = { ...DEFAULT_LOOK, face: 2, body: 'built' as const, hair: 'side_part' as const, underwear: 'trunks' as const, hairColor: '#6b4a2f', underwearColor: '#8a2c2c' };
    const dressed = himParts(PACK, look, 'dressed');
    expect(dressed.skin).toBe('h/skin_f2_built.glb');
    expect(dressed.cards).toBe('h/cards_f2_built_side_part.glb');
    expect(dressed.clothes).toBe('h/clothes_built_dressed.glb');
    expect(dressed.hairTint).toBe('#6b4a2f');
    expect(dressed.clothesTint).toBeUndefined();
    const under = himParts(PACK, look, 'underwear');
    expect(under.clothes).toBe('h/clothes_built_trunks.glb');
    expect(under.clothesTint).toBe('#8a2c2c');
    expect(under.hiddenCells).toEqual([2]);
  });

  it('a missing variant falls back to the default (never a missing file)', () => {
    const p = himParts(PACK, { ...DEFAULT_LOOK, face: 3, body: 'fit' }, 'dressed');
    expect(p.skin).toBe('h/skin_f0_normal.glb');
    expect(p.clothes).toBe('h/clothes_normal_dressed.glb');
    expect(himSets({ ...DEFAULT_LOOK, body: 'skinny' })).toEqual({ roam: 'roam-him-skinny', cut: 'cut-skinny', session: 'session-skinny' });
  });

  it('the floor session\'s set where it happens (W6): the rug, the kitchen floor', () => {
    expect(sessionSet({ ...DEFAULT_LOOK, body: 'fit' }, 'rug')).toBe('session-fit');
    expect(sessionSet({ ...DEFAULT_LOOK, body: 'fit' }, 'kitchen')).toBe('session-kitchen-fit');
    expect(sessionSet(DEFAULT_LOOK, 'attic')).toBe('session-normal');
  });

  it('her Bare outfit once it is baked (W6): Bare in a session, never in free roam', () => {
    expect(bareBaked(PACK)).toBe(false);
    const sophie = PACK.chars!.sophie!;
    const baked: GamePack = { ...PACK, chars: { ...PACK.chars, sophie: { ...sophie, clothes: { ...sophie.clothes, bare: part('s/bare.glb', [6]) } } } };
    expect(bareBaked(baked)).toBe(true);
    expect(sophieParts(baked, 'bare', 'session').clothes).toBe('s/bare.glb');
    expect(sophieParts(baked, 'bare', 'roam').clothes).toBe('s/underwear.glb');
  });
});

// E2B: the lean games' wiring (engine/games.ts): who plays the games that need several girls, which request plays
// which game, free play's game scenarios ready, and a result applied without touching the story in free play.
import { afterEach, describe, expect, it } from 'vitest';
import { scenarioOf } from '../core/freeplay.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { game } from '../world/store.ts';
import { applyResult, gameOfRequest, groupFor, runLeanRequest } from './games.ts';

afterEach(() => game.set({ save: null, freePlay: false }));

describe('the lean games (E2B)', () => {
  it('fills the games that need several girls with the ones at home first, never the sister', () => {
    expect(groupFor('sophie', [], 3)).toEqual(['sophie', 'kiki', 'elena']);
    expect(groupFor('kiki', ['maya', 'sophie'], 3)).toEqual(['kiki', 'maya', 'sophie']);
    expect(groupFor('sophie', ['sophie'], 1)).toEqual(['sophie']);
    expect(groupFor('sophie', [], 4)).not.toContain('chiara');
  });

  it('plays the director\'s requests as the lean games (the closet\'s hide and seek is not one of them)', () => {
    expect(gameOfRequest('contest_training')).toBe('contest');
    expect(gameOfRequest('sniff_challenge')).toBe('sniff_rounds');
    expect(gameOfRequest('smell_clinic')).toBe('clinic');
    expect(gameOfRequest('laundry_roulette')).toBe('roulette');
    expect(gameOfRequest('hide_seek')).toBeNull();
  });

  it('leaves the requests it does not play to their own runtime (no ask shown)', async () => {
    game.set({ save: newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 2 }) });
    expect(await runLeanRequest('hide_seek', 'sophie')).toBe(false);
    expect(game.get().dialog).toBeNull();
  });

  it('offers every game it plays in free play', () => {
    for (const id of ['contest', 'guess_food', 'sniff_rounds', 'clinic', 'roulette', 'truth_dare', 'seat_box', 'gas_mask', 'real_sit'] as const) {
      expect(scenarioOf(id).id).toBe(id);
      expect(scenarioOf(id).ready).toBe(true);
    }
  });

  it('applies a result to her mood and his meter (free play: the story untouched)', () => {
    game.set({ save: newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 2 }), freePlay: true });
    const mood = game.get().save!.girls.sophie.mood;
    applyResult('smell_clinic', ['sophie'], { won: true, score: 80, mood: 5, meter: 40, training: 4 });
    expect(game.get().save!.meter).toBe(40);
    expect(game.get().save!.girls.sophie.mood).toBe(Math.min(100, mood + 5));
  });
});

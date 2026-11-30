// The cut scene into all fours (the couch, the kitchen wall): her line, the turn, his view from its mark while she backs
// up to him, two seconds on it; its lenses keep the Bare camera rule.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../core/save.ts';
import { POSITION_LINES } from '../data/lines/positions.ts';
import { bareSafe } from '../session/bareSafe.ts';
import { buildFoursIntroScene } from './foursIntroScene.ts';
import { foursAt, foursPlace, foursY } from './stages/floorFours.ts';

describe('the cut scene into all fours', () => {
  for (const place of ['rug', 'kitchen'] as const) {
    it(`${place}: her line, then his view as she backs up, two seconds on it`, () => {
      const s = buildFoursIntroScene({ him: DEFAULT_LOOK, dress: 'bare', preset: 'day', seed: 3, place });
      expect(s.marks.lineEnd).toBeLessThan(s.marks.pov);
      expect(s.marks.pov).toBeLessThan(s.marks.sit);
      expect(s.duration - s.marks.sit).toBeCloseTo(2, 2);
      expect(s.line).toBe(place === 'kitchen' ? 'fours_wall' : 'fours_couch');
      expect(POSITION_LINES[s.line]).toBeDefined();
      expect(s.pov.follow?.targetId).toBe(s.him.id);
      // She ends exactly on the session's seat.
      const z = s.doc.timeline.tracks[s.her.id]?.params?.['attachment.offset.z'] ?? [];
      const y = s.doc.timeline.tracks[s.her.id]?.params?.['attachment.offset.y'] ?? [];
      expect(z.length).toBe(4);
      expect(Number(z[0]!.value) - Number(z[3]!.value)).toBeCloseTo(0.4, 3);
      expect(Number(y.at(-1)!.value)).toBeCloseTo(foursY('normal'), 4);
    }, 30_000);

    it(`${place}: no lens sees a bare front below the shoulders`, () => {
      const p = foursPlace(place);
      const s = buildFoursIntroScene({ him: DEFAULT_LOOK, dress: 'bare', preset: 'day', seed: 3, place });
      for (const l of s.lenses) {
        const at = foursAt(p, [l.herX, 0.95, 0.02]);
        const facing = l.facesHim ? p.feet.map((v) => -v) : [...p.feet];
        expect(bareSafe(l.lens, { at, facing: facing as [number, number, number], shoulderY: 1.42 }), l.name).toBe(true);
      }
    }, 30_000);
  }
});

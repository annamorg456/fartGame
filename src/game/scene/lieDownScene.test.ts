// The lie-down cut scene (docs/work/W6-session-place-and-bare.md §3): her line, he lies down, she steps over his head and
// sits down facing his feet, two seconds on that view; in both places every lens stands in the room clear of the
// furniture and keeps the camera rule with Bare (beside or behind her, her face head and shoulders).
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../core/save.ts';
import { bareSafe } from '../session/bareSafe.ts';
import { buildLieDownScene } from './lieDownScene.ts';
import { BEYOND_CROWN } from './stages/floor.ts';
import { FLOOR_PLACES, placeAt } from './stages/floorPlaces.ts';
import { insideRect, inTheWay, PLACE_ROOMS, roomPieces } from './stages/roomPieces.ts';

describe('the lie-down cut scene', () => {
  for (const place of ['rug', 'kitchen'] as const) {
    it(`plays on the ${place}: the line, the lie-down, the step over him, his eyes, the sit-down`, () => {
      const p = FLOOR_PLACES[place];
      const s = buildLieDownScene({ him: DEFAULT_LOOK, dress: 'bare', preset: 'day', place, seed: 3 });
      const m = s.marks;
      expect(m.line).toBeLessThan(m.lineEnd);
      expect(m.lineEnd).toBeLessThan(m.pov);
      expect(m.pov).toBeLessThan(m.sit);
      // The sit-down (1.3 s) and two seconds on the view.
      expect(s.duration).toBeCloseTo(m.sit + 3.3, 2);
      expect(s.doc.timeline.duration).toBe(s.duration);
      // He ends lying on the floor; she ends on his face facing his feet.
      const hisKeys = s.doc.timeline.tracks[s.him.id]!.attachKeys!;
      expect(hisKeys[hisKeys.length - 1]!.value.attachment?.pose).toBe('lay-back');
      const herKeys = s.doc.timeline.tracks[s.her.id]!.attachKeys!;
      const seat = herKeys[herKeys.length - 1]!;
      expect(seat.t).toBe(m.sit);
      expect(seat.value.attachment?.target).toEqual({ type: 'character', id: s.him.id });
      expect(seat.value.attachment?.autoFrame?.forward[1]).toBeLessThan(0);
      // Four film cuts from the start; his eyes are a camera of their own (the game puts them on air from the POV mark).
      const cuts = s.doc.timeline.cameraTrack;
      expect(cuts.length).toBe(4);
      expect(cuts[0]!.start).toBe(0);
      expect(cuts.some((c) => c.cameraId === s.pov.id)).toBe(false);
      // Every lens: in the room, clear of its furniture, and safe with Bare where she is while it is on air.
      const room = PLACE_ROOMS[place];
      const pieces = roomPieces(s.doc, p.cell);
      // Where the two of them are through the scene: facing each other, him lying, her over his head and on his face.
      const subjects = ([['her head standing', [BEYOND_CROWN, 1.65, 0]], ['her hips standing', [BEYOND_CROWN, 0.95, 0]], ['his head standing', [0.75, 1.6, 0]],
        ['his face', [0, 0.15, 0]], ['his chest', [0.45, 0.15, 0]], ['his feet', [1.7, 0.1, 0]], ['her hips over him', [0, 0.9, 0]],
        ['her head on him', [0.3, 0.95, 0]]] as const).map(([what, at]) => ({ name: what, at: placeAt(p, [...at]) }));
      for (const { name, lens, her } of s.lenses) {
        const [x, y, z] = lens.eye;
        expect(insideRect(room, x, z, -0.05), `${name} inside the room`).toBe(true);
        for (const f of pieces) expect(insideRect(f.rect, x, z, 0.08) && y < f.top + 0.1, `${name} in ${f.name}`).toBe(false);
        expect(inTheWay(lens, pieces, subjects), name).toEqual([]);
        const hips = placeAt(p, [her.along, her.standing ? 0.95 : 0.35, 0]);
        expect(bareSafe(lens, { at: hips, facing: [...p.feet], shoulderY: her.standing ? 1.33 : 0.85 }), `${name}, her at ${her.along}`).toBe(true);
      }
    }, 30_000);
  }
});

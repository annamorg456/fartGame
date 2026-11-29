import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../core/save.ts';
import { bareSafe } from '../session/bareSafe.ts';
import { BED_STAND, buildBedIntroScene } from './bedIntroScene.ts';

describe('the bed face-sit\'s intro (W4)', () => {
  it('keeps the camera rule with Bare: every lens beside her or on her head and shoulders, standing on the bed or seated', () => {
    const scene = buildBedIntroScene({ him: DEFAULT_LOOK, dress: 'bare', preset: 'day', seed: 3 });
    // Standing on the bed: her hips about 0.95 m over the mattress, her collarbones about 2.0 m up; seated on his face:
    // her hips (-0.97, 1.04), her collarbones 1.49 (measured, game-runner/notes/W4.md). She faces his feet (+X).
    const standing = { at: [BED_STAND[0], BED_STAND[1] + 0.95, BED_STAND[2]] as [number, number, number], facing: [1, 0, 0] as [number, number, number], shoulderY: 2.0 };
    const seated = { at: [-0.97, 1.04, 2.57] as [number, number, number], facing: [1, 0, 0] as [number, number, number], shoulderY: 1.49 };
    for (const l of scene.lenses) expect(bareSafe(l.lens, l.standing ? standing : seated), l.name).toBe(true);
  });

  it('cuts from her face to the bed, puts his eyes on air just before her seat key, and holds two seconds after the sit-down', () => {
    const scene = buildBedIntroScene({ him: DEFAULT_LOOK, dress: 'dressed', preset: 'day', seed: 3 });
    expect(scene.doc.timeline.cameraTrack.length).toBe(3);
    expect(scene.marks.line).toBeLessThan(scene.marks.lineEnd);
    expect(scene.marks.pov).toBeLessThan(scene.marks.sit);
    expect(scene.duration).toBeGreaterThanOrEqual(scene.marks.sit + 1.3 + 2 - 1e-6);
    expect(scene.pov.follow?.targetId).toBe(scene.him.id);
    expect(scene.pov.lookAt?.targetId).toBe(scene.her.id);
  });
});

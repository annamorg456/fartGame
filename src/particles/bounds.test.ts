import { describe, expect, it } from 'vitest';
import { cloudBounds } from './bounds.ts';
import { allocBuffers, buildParticleBuffers, particleAt } from './engine.ts';
import type { EmitterSpec } from './params.ts';
import { staticPath } from './path.ts';
import { PARTICLE_PRESETS, presetValues } from './presets.ts';

const frame = { position: [1, 0.9, -0.5] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number] };

describe('cloud bounds (PERF3)', () => {
  it('hold every particle of every preset over its whole life', () => {
    for (const preset of PARTICLE_PRESETS) {
      const { params, mode } = presetValues(preset.id);
      const spec: EmitterSpec = { params, mode, start: 0.5, seed: 3, sizeScale: 1 };
      const b = buildParticleBuffers(spec, staticPath(frame));
      const bounds = cloudBounds(b, params.gravity, params.turbulence);
      if (b.count === 0) {
        expect(bounds).toBeNull();
        continue;
      }
      expect(bounds).not.toBeNull();
      const { center, radius } = bounds!;
      for (let i = 0; i < b.count; i += 7) {
        const spawn = b.spawn[i] ?? 0;
        const life = b.life[i] ?? 1;
        for (const u of [0, 0.25, 0.5, 0.75, 0.99]) {
          const p = particleAt(b, i, params, spawn + u * life).position;
          const d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
          expect(d, `${preset.id} #${i} at ${u}`).toBeLessThanOrEqual(radius);
        }
      }
    }
  });

  it('is null without particles', () => {
    expect(cloudBounds(allocBuffers(0), 0, 0)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { buildParticleBuffers, coneDirection, countAlive, particleAt } from './engine.ts';
import { combinedFog, fogDensityAt } from './fog.ts';
import { hash01 } from './hash.ts';
import { opacityAt, paletteColor, GREEN, BROWN, particleTint } from './palettes.ts';
import { type EmitterSpec, sanitizeParams } from './params.ts';
import { createFrame, PathRecorder, staticPath } from './path.ts';
import { PARTICLE_PRESETS, presetValues } from './presets.ts';
import { puffAtlasPixels } from './puffTexture.ts';
import { activeWindow, aliveRange, BURST_JITTER, particleCount, spawnTime } from './schedule.ts';
import { linesAt } from './stinkLines.ts';

const frame = { position: [1, 0.9, -0.5] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number] };

function spec(presetId: string, seed = 7, start = 0.5): EmitterSpec {
  const { params, mode } = presetValues(presetId);
  return { params, mode, start, seed, sizeScale: 1 };
}

describe('particle hash', () => {
  it('is deterministic and in [0, 1)', () => {
    for (let i = 0; i < 200; i++) {
      const v = hash01(42, i, 3);
      expect(v).toBe(hash01(42, i, 3));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    expect(hash01(1, 0, 0)).not.toBe(hash01(2, 0, 0));
  });
});

describe('emission schedule', () => {
  it('bursts spawn within 50 ms of t0', () => {
    const { mode } = presetValues('fart-puff');
    for (let i = 0; i < 60; i++) {
      const t = spawnTime(mode, 2, 9, i);
      expect(t).toBeGreaterThanOrEqual(2);
      expect(t).toBeLessThanOrEqual(2 + BURST_JITTER);
    }
  });

  it('continuous emitters spawn particle i at t0 + i / rate', () => {
    const mode = { type: 'continuous' as const, rate: 40, duration: 3 };
    expect(particleCount({ count: 0, effect: 'puffs' }, mode)).toBe(120);
    expect(spawnTime(mode, 1, 5, 0)).toBe(1);
    expect(spawnTime(mode, 1, 5, 40)).toBeCloseTo(2, 10);
    expect(aliveRange(mode, 1, 120, 2, 0.5)).toBeNull();
    expect(aliveRange(mode, 1, 120, 2, 2)).toEqual([0, 40]);
    expect(aliveRange(mode, 1, 120, 2, 4)).toEqual([40, 119]);
  });

  it('caps every emitter at 2,000 particles', () => {
    expect(particleCount({ count: 5000, effect: 'puffs' }, { type: 'burst' })).toBe(2000);
    expect(particleCount({ count: 0, effect: 'puffs' }, { type: 'continuous', rate: 500, duration: 60 })).toBe(2000);
  });

  it('gives every preset a window that covers its lifetime', () => {
    for (const preset of PARTICLE_PRESETS) {
      const [a, b] = activeWindow(preset.params, preset.mode, 1);
      expect(a).toBe(1);
      expect(b).toBeGreaterThan(1 + preset.params.lifetimeMax - 1e-9);
    }
  });
});

describe('particle buffers', () => {
  it('same seed and time give the same buffers and states', () => {
    const s = spec('big-cloud');
    const a = buildParticleBuffers(s, staticPath(frame));
    const b = buildParticleBuffers(s, staticPath(frame));
    expect(Array.from(a.origin)).toEqual(Array.from(b.origin));
    expect(Array.from(a.velocity)).toEqual(Array.from(b.velocity));
    expect(Array.from(a.spawn)).toEqual(Array.from(b.spawn));
    for (const t of [0.6, 2.1, 4.75]) {
      for (let i = 0; i < a.count; i += 37) expect(particleAt(a, i, s.params, t)).toEqual(particleAt(b, i, s.params, t));
    }
  });

  it('scrub order does not matter (stateless)', () => {
    const s = spec('silent-deadly');
    const b = buildParticleBuffers(s, staticPath(frame));
    const forward = [1, 2, 3, 4].map((t) => particleAt(b, 10, s.params, t).position.slice());
    const backward = [4, 3, 2, 1].map((t) => particleAt(b, 10, s.params, t).position.slice()).reverse();
    expect(forward).toEqual(backward);
  });

  it('a different seed gives a different cloud', () => {
    const a = buildParticleBuffers(spec('fart-puff', 1), staticPath(frame));
    const b = buildParticleBuffers(spec('fart-puff', 2), staticPath(frame));
    expect(Array.from(a.velocity)).not.toEqual(Array.from(b.velocity));
  });

  it('particles are alive only during their lifetime', () => {
    const s = spec('fart-puff', 3, 1);
    const b = buildParticleBuffers(s, staticPath(frame));
    expect(countAlive(b, 0.99)).toBe(0);
    expect(countAlive(b, 1 + BURST_JITTER + 0.01)).toBe(60);
    expect(countAlive(b, 1 + BURST_JITTER + s.params.lifetimeMax + 0.01)).toBe(0);
  });

  it('a fart puff pushes back (−Z of the emitter) and the gas rises', () => {
    const s = spec('fart-puff', 4, 0);
    const b = buildParticleBuffers(s, staticPath(frame));
    let dz = 0;
    for (let i = 0; i < b.count; i++) dz += (b.velocity[i * 3 + 2] ?? 0);
    expect(dz).toBeLessThan(0);
    const p = particleAt(b, 0, { ...s.params, turbulence: 0 }, 0.9);
    expect(p.position[1]).toBeGreaterThan(frame.position[1]);
  });

  it('cone directions stay inside the cone', () => {
    const axis: [number, number, number] = [0, 0, -1];
    for (let i = 0; i < 100; i++) {
      const d = coneDirection(axis, 30, hash01(1, i, 1), hash01(1, i, 2));
      expect(Math.hypot(...d)).toBeCloseTo(1, 6);
      expect(-d[2]).toBeGreaterThanOrEqual(Math.cos((30 * Math.PI) / 180) - 1e-9);
    }
  });
});

describe('palettes', () => {
  it('green and brown are different gradients over age', () => {
    const g0 = paletteColor(GREEN, 0);
    const b0 = paletteColor(BROWN, 0);
    expect(g0[1]).toBeGreaterThan(g0[0]);
    expect(b0[0]).toBeGreaterThan(b0[2]);
    // Both get paler with age.
    expect(paletteColor(GREEN, 1)[0]).toBeGreaterThan(g0[0]);
    expect(paletteColor(BROWN, 1)[1]).toBeGreaterThan(b0[1]);
  });

  it('opacity fades in and out and is zero outside the lifetime', () => {
    expect(opacityAt(0, 1, 0.2, 0.3)).toBe(0);
    expect(opacityAt(0.5, 0.8, 0.2, 0.3)).toBeCloseTo(0.8, 6);
    expect(opacityAt(1, 1, 0.2, 0.3)).toBe(0);
    expect(opacityAt(1.2, 1, 0.2, 0.3)).toBe(0);
  });

  it('clouds are self-lit: the same in every light, only the exposure is divided out (follow-up #42)', () => {
    expect(particleTint(0)).toEqual([1, 1, 1]);
    const bright = particleTint(1);
    expect(bright[0]).toBeCloseTo(0.5, 6);
    expect(bright[0]).toBe(bright[2]);
  });
});

describe('path recorder', () => {
  it('interpolates on the 30 Hz grid and falls back to the nearest sample', () => {
    const r = new PathRecorder();
    r.record(0, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] });
    r.record(1 / 30, { position: [1, 0, 0], quaternion: [0, 0, 0, 1] });
    const out = createFrame();
    expect(r.at(0.5 / 30, out)).toBe(true);
    expect(out.position[0]).toBeCloseTo(0.5, 6);
    r.at(2, out);
    expect(out.position[0]).toBe(1);
    const v = r.version;
    expect(r.record(0, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] })).toBe(false);
    expect(r.version).toBe(v);
  });
});

describe('stink lines and fog', () => {
  it('stink lines are deterministic and rise in cycles', () => {
    const s = spec('stink-lines', 5, 0);
    expect(linesAt(s, 1.3)).toEqual(linesAt(s, 1.3));
    expect(linesAt(s, 1.3).length).toBe(4);
    expect(linesAt(s, 30).every((l) => !l.visible)).toBe(true);
  });

  it('room fog rises, holds and fades', () => {
    const s = spec('room-fog', 1, 0);
    expect(fogDensityAt(s, 0)).toBe(0);
    expect(fogDensityAt(s, 10)).toBeCloseTo(s.params.fogDensity, 6);
    expect(fogDensityAt(s, 40)).toBe(0);
    expect(combinedFog([s, s], 10).density).toBeCloseTo(s.params.fogDensity * 2, 6);
  });
});

describe('params and atlas', () => {
  it('sanitizes out-of-range params', () => {
    const p = sanitizeParams({ ...presetValues('fart-puff').params, count: 99999, lifetimeMin: 9, lifetimeMax: 2, direction: [0, 0, 0] });
    expect(p.count).toBe(2000);
    expect(p.lifetimeMin).toBe(2);
    expect(p.direction).toEqual([0, 1, 0]);
  });

  it('the puff atlas has transparent borders (no hard squares)', () => {
    const tile = 32;
    const px = puffAtlasPixels(tile);
    const size = tile * 2;
    for (let x = 0; x < size; x++) {
      expect(px[(0 * size + x) * 4 + 3]).toBe(0);
      expect(px[((size - 1) * size + x) * 4 + 3]).toBe(0);
    }
    expect(Math.max(...Array.from({ length: size * size }, (_, i) => px[i * 4 + 3] ?? 0))).toBeGreaterThan(100);
    expect(Array.from(puffAtlasPixels(tile))).toEqual(Array.from(px));
  });
});

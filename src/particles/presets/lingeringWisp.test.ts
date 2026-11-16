import { describe, expect, it } from 'vitest';
import { cleanEvent } from '../../document/commands/timeline/events.ts';
import { parseProject, serializeProject } from '../../document/serialize.ts';
import { addEntity } from '../../document/commands/entities.ts';
import { addEvents } from '../../document/commands/timeline/events.ts';
import { createCharacter, createEmptyDocument } from '../../document/factory.ts';
import { createDocStore } from '../../document/store.ts';
import { createFartEvent, eventSpec, eventWispSpec } from '../events.ts';
import { copyFrame, createFrame, type EmitterPath, type PathFrame } from '../path.ts';
import { aliveRange, particleCount } from '../schedule.ts';
import {
  attachWeight, buildWispBuffers, cloudThinsAt, DEFAULT_LINGER, rankVisibility, releaseLag, WISP_BASE_RATE, WISP_CLOSE_FACTOR,
  WISP_FAR, WISP_NEAR, WISP_PARAMS, WISP_PRESET_ID, wispBuildMode, wispDensity, wispEnvelope, wispFrame, wispParticleAt,
  wispRank, wispRise,
} from './lingeringWisp.ts';

const moving = (vx: number): EmitterPath => (ts, out) => {
  out.position[0] = vx * ts;
  out.position[1] = 0.9;
  out.position[2] = 0;
  out.quaternion[0] = 0; out.quaternion[1] = 0; out.quaternion[2] = 0; out.quaternion[3] = 1;
  return out;
};

describe('lingering wisp schedule (P5)', () => {
  it('is on by default for new fart events and starts as the cloud thins out', () => {
    const e = createFartEvent('e', 2, { seed: 5 });
    expect(e.linger).toEqual(DEFAULT_LINGER);
    const spec = eventWispSpec(e);
    expect(spec).not.toBeNull();
    const thin = cloudThinsAt(eventSpec(e));
    expect(spec?.start).toBeCloseTo(thin, 6);
    expect(thin).toBeGreaterThan(2);
    expect(thin).toBeLessThan(3);
    expect(spec?.mode).toEqual({ type: 'continuous', rate: WISP_BASE_RATE, duration: 5 });
  });

  it('off, absent (older events), zero strength or the wisp preset itself: no aftermath', () => {
    const e = createFartEvent('e', 0, { seed: 5 });
    expect(eventWispSpec({ ...e, linger: { ...DEFAULT_LINGER, enabled: false } })).toBeNull();
    const { linger: _drop, ...old } = e;
    expect(eventWispSpec(old)).toBeNull();
    expect(eventWispSpec({ ...e, linger: { ...DEFAULT_LINGER, strength: 0 } })).toBeNull();
    expect(eventWispSpec({ ...e, presetId: WISP_PRESET_ID })).toBeNull();
    expect(createFartEvent('x', 0, { seed: 1, linger: false }).linger?.enabled).toBe(false);
  });

  it('duration and strength shape the spec; the cloud is unchanged', () => {
    const e = createFartEvent('e', 0, { seed: 5 });
    const long = eventWispSpec({ ...e, linger: { enabled: true, duration: 8, strength: 2 } });
    const base = eventWispSpec(e);
    expect(long?.mode.type === 'continuous' && long.mode.duration).toBe(8);
    expect(long?.params.opacity).toBeGreaterThan(base?.params.opacity ?? 1);
    expect(eventSpec({ ...e, linger: { enabled: true, duration: 8, strength: 2 } })).toEqual(eventSpec(e));
  });

  it('builds the close-up count: 8–15/s at viewing distance, 3× for close-ups', () => {
    expect(WISP_BASE_RATE).toBeGreaterThanOrEqual(8);
    expect(WISP_BASE_RATE).toBeLessThanOrEqual(15);
    const { mode, count } = wispBuildMode({ type: 'continuous', rate: 12, duration: 5 }, 60);
    expect(mode.type === 'continuous' && mode.rate).toBe(12 * WISP_CLOSE_FACTOR);
    expect(count).toBe(particleCount({ count: 60, effect: 'wisp' }, mode));
    expect(count).toBe(180);
  });

  it('density follows the camera distance; ranks are stratified so any density keeps an even spread', () => {
    expect(wispDensity(0.3)).toBe(1);
    expect(wispDensity(WISP_NEAR)).toBe(1);
    expect(wispDensity(WISP_FAR)).toBeCloseTo(1 / WISP_CLOSE_FACTOR, 6);
    expect(wispDensity(10)).toBeCloseTo(1 / WISP_CLOSE_FACTOR, 6);
    expect(wispDensity(1.5)).toBeLessThan(1);
    expect(wispDensity(1.5)).toBeGreaterThan(wispDensity(2.5));
    // Every particle draws at full density; about a third at the far density, in every 1 s slice.
    const ranks = Array.from({ length: 180 }, (_, i) => wispRank(9, i));
    expect(ranks.every((r) => rankVisibility(r, 1) === 1)).toBe(true);
    for (let s = 0; s < 5; s++) {
      const slice = ranks.slice(s * 36, s * 36 + 36).filter((r) => rankVisibility(r, 1 / 3) > 0.5).length;
      expect(slice).toBeGreaterThanOrEqual(10);
      expect(slice).toBeLessThanOrEqual(14);
    }
  });

  it('is deterministic per seed', () => {
    const spec = eventWispSpec(createFartEvent('e', 1, { seed: 3 }));
    if (!spec) throw new Error('no wisp');
    expect(buildWispBuffers(spec)).toEqual(buildWispBuffers(spec));
    expect(buildWispBuffers({ ...spec, seed: spec.seed + 1 }).life).not.toEqual(buildWispBuffers(spec).life);
  });
});

describe('lingering wisp fade curve (P5)', () => {
  it('ramps in, holds, then thins out to nothing at the end', () => {
    expect(wispEnvelope(-0.1, 5)).toBe(0);
    expect(wispEnvelope(0, 5)).toBe(0);
    expect(wispEnvelope(0.3, 5)).toBeGreaterThan(0);
    expect(wispEnvelope(0.3, 5)).toBeLessThan(1);
    expect(wispEnvelope(2, 5)).toBe(1);
    expect(wispEnvelope(4, 5)).toBeLessThan(1);
    expect(wispEnvelope(4.5, 5)).toBeLessThan(wispEnvelope(4, 5));
    expect(wispEnvelope(5, 5)).toBe(0);
    expect(wispEnvelope(5.1, 5)).toBe(0);
  });

  it('a particle fades in and out over its life', () => {
    const spec = eventWispSpec(createFartEvent('e', 0, { seed: 3 }));
    if (!spec) throw new Error('no wisp');
    const b = buildWispBuffers(spec);
    const i = Math.floor(b.count / 2);
    const life = b.life[i] ?? 2;
    const t0 = b.spawn[i] ?? 0;
    const f = createFrame();
    const at = (u: number) => wispParticleAt(b, i, spec.params, t0 + u * life, f, [50, 100, 0, 0]).opacity;
    expect(at(0)).toBeCloseTo(0, 6);
    expect(at(0.3)).toBeGreaterThan(at(0.02));
    expect(at(0.98)).toBeLessThan(at(0.3));
    expect(wispParticleAt(b, i, spec.params, t0 + life + 0.01, f, [50, 100, 0, 0]).alive).toBe(false);
  });

  it('rises about 15–25 cm over a typical life without growing', () => {
    expect(wispRise(WISP_PARAMS.gravity, 2)).toBeGreaterThan(0.15);
    expect(wispRise(WISP_PARAMS.gravity, 2)).toBeLessThan(0.25);
    expect(WISP_PARAMS.sizeEnd / WISP_PARAMS.sizeStart).toBeLessThan(1.5);
  });
});

describe('lingering wisp attachment frame (P5)', () => {
  it('the lag is zero while young and the frame time stops advancing once released', () => {
    const life = 2;
    expect(releaseLag(0.2, life)).toBe(0);
    expect(releaseLag(0.9, life)).toBe(0);
    expect(attachWeight(0.5, life)).toBe(1);
    // Past the release blend the frame time (t − lag) is constant.
    const frameTime = (a: number) => a - releaseLag(a, life);
    expect(frameTime(1.9)).toBeCloseTo(frameTime(1.95), 6);
    expect(attachWeight(1.95, life)).toBe(0);
    // In between it never goes backwards.
    let prev = -Infinity;
    for (let a = 0; a < life; a += 0.01) {
      const ft = frameTime(a);
      expect(ft).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = ft;
    }
  });

  it('a young particle follows the source (walking), an old one stays where it was released', () => {
    const path = moving(1.2);
    const t = 4;
    const now: PathFrame = copyFrame(path(t, createFrame()), createFrame());
    const out = createFrame();
    wispFrame(path, now, t, 0.3, 2, out);
    expect(out.position[0]).toBeCloseTo(now.position[0], 6);
    wispFrame(path, now, t, 1.95, 2, out);
    const released = 1.2 * (t - releaseLag(1.95, 2));
    expect(out.position[0]).toBeCloseTo(released, 6);
    expect(out.position[0]).toBeLessThan(now.position[0] - 0.5);
  });

  it('the live frame corrects the recorded path while attached', () => {
    const path = moving(1);
    const now = copyFrame(path(3, createFrame()), createFrame());
    now.position[0] += 0.02;
    const out = createFrame();
    wispFrame(path, now, 3, 0.1, 2, out);
    expect(out.position[0]).toBeCloseTo(now.position[0], 6);
  });

  it('alive particles stay near the source in its frame (no spreading into a cloud)', () => {
    const spec = eventWispSpec(createFartEvent('e', 0, { seed: 11 }));
    if (!spec) throw new Error('no wisp');
    const b = buildWispBuffers(spec);
    const { mode } = wispBuildMode(spec.mode, spec.params.count);
    const t = spec.start + 3;
    const range = aliveRange(mode, spec.start, b.count, spec.params.lifetimeMax, t);
    if (!range) throw new Error('nothing alive');
    const frame = moving(0)(t, createFrame());
    for (let i = range[0]; i <= range[1]; i++) {
      const s = wispParticleAt(b, i, spec.params, t, frame, [50, 100, 0, 0]);
      if (!s.alive) continue;
      expect(Math.hypot(s.position[0], s.position[2])).toBeLessThan(0.12);
      expect(s.position[1] - 0.9).toBeLessThan(0.4);
      expect(s.position[1] - 0.9).toBeGreaterThan(-0.05);
    }
  });
});

describe('linger on events (P5)', () => {
  it('a patch merges into each event and old events default to off', () => {
    const e = createFartEvent('e', 1, { seed: 1 });
    const { linger: _drop, ...old } = e;
    expect(cleanEvent(old, { linger: { duration: 7 } }, 30, 60).linger).toEqual({ enabled: false, duration: 7, strength: 1 });
    expect(cleanEvent(old, { linger: { enabled: true } }, 30, 60).linger).toEqual(DEFAULT_LINGER);
    expect(cleanEvent(e, { linger: { strength: 5 } }, 30, 60).linger?.strength).toBe(2);
  });

  it('survives save and load', () => {
    const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
    docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman') });
    docs.dispatch(addEvents, { entries: [{ id: 'c', event: createFartEvent('e', 1, { seed: 1 }) }] });
    const back = parseProject(serializeProject(docs.store.getState().doc));
    expect(back.timeline.tracks.c?.events?.[0]?.linger).toEqual(DEFAULT_LINGER);
  });
});

// E2B's positions on the lean runtime: the real sit on the bed, the seat box, the gas mask (their sets per his body,
// what they change in the house), and the gas mask's hose (its curve and the gas running up it).
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../core/save.ts';
import type { ClipSet } from '../clips.ts';
import type { ScenePlayer } from '../scenePlayer.ts';
import type { LeanWorld } from '../world.ts';
import { bezier, bulgeAt, hoseControls } from './hoseTube.ts';
import { leanPosition } from './index.ts';

describe('the last three positions (E2B)', () => {
  it('play their own sets per his body', () => {
    expect(leanPosition('real_sit').set({ ...DEFAULT_LOOK, body: 'built' })).toBe('session-real_sit-built');
    expect(leanPosition('seat_box').set({ ...DEFAULT_LOOK, body: 'skinny' })).toBe('session-seat_box-skinny');
    expect(leanPosition('gas_mask').set({ ...DEFAULT_LOOK, body: 'fit' })).toBe('session-gas_mask-fit');
    for (const id of ['real_sit', 'seat_box', 'gas_mask'] as const) expect(leanPosition(id).id).toBe(id);
  });

  it('the real sit hides the bed\'s duvet while it plays and puts it back', () => {
    const calls: string[] = [];
    const house = { hideBaked: (m: string, on: boolean) => void calls.push(`${m} ${on}`), liftBaked: () => undefined };
    const set: ClipSet = { name: 't', clips: new Map(), meta: {} };
    const stage = leanPosition('real_sit').enter!({ world: { house } as unknown as LeanWorld, set, player: null as unknown as ScenePlayer });
    expect(calls).toEqual(['bedroom:duvet true']);
    (stage as { leave(): void }).leave();
    expect(calls).toEqual(['bedroom:duvet true', 'bedroom:duvet false']);
  });

  it('the seat box and the gas mask without their baked props play without them', async () => {
    const set: ClipSet = { name: 't', clips: new Map(), meta: { 'setup/him': { duration: 1 } } };
    const world = { house: { hideBaked: () => undefined } } as unknown as LeanWorld;
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      expect(await leanPosition('seat_box').enter!({ world, set, player: null as unknown as ScenePlayer })).toBeNull();
      expect(await leanPosition('gas_mask').enter!({ world, set, player: null as unknown as ScenePlayer })).toBeNull();
    } finally {
      console.warn = warn;
    }
  });
});

describe('the gas mask\'s hose', () => {
  const from = new Vector3(0, 1.2, 0);
  const to = new Vector3(0, 0.9, 0.5);
  it('runs from the mask to her hips, leaving each connector along its direction', () => {
    const [a, b, c, d] = hoseControls(from, new Vector3(0, -0.5, 0.86).normalize(), to, new Vector3(0, 0, -1), 0.6);
    expect(bezier(a, b, c, d, 0, new Vector3()).distanceTo(from)).toBeLessThan(1e-9);
    expect(bezier(a, b, c, d, 1, new Vector3()).distanceTo(to)).toBeLessThan(1e-9);
    expect(b.z).toBeGreaterThan(a.z);
    expect(c.z).toBeLessThan(d.z);
  });

  it('sags with its slack (a longer hose hangs lower), not when it is taut', () => {
    const dir = new Vector3(0, 0, 1);
    const back = new Vector3(0, 0, -1);
    const taut = hoseControls(from, dir, to, back, 0.3);
    const slack = hoseControls(from, dir, to, back, 1.5);
    const mid = (k: Vector3[]): number => bezier(k[0]!, k[1]!, k[2]!, k[3]!, 0.5, new Vector3()).y;
    expect(mid(slack)).toBeLessThan(mid(taut) - 0.2);
    expect(taut[1]!.y).toBeCloseTo(from.y, 9);
  });

  it('swells where the gas is and nowhere else', () => {
    expect(bulgeAt(0.5, [])).toBe(1);
    expect(bulgeAt(0.5, [{ at: 0.5, strength: 1.6 }])).toBeCloseTo(1.6, 6);
    expect(bulgeAt(0.1, [{ at: 0.8, strength: 1.6 }])).toBeLessThan(1.001);
  });
});

import { describe, expect, it } from 'vitest';
import { type ContactInput, SINK, solveContact } from './contactSolver.ts';

type Vec3 = [number, number, number];

// Follow-up #44: the contact rules per family, with points measured on the default female and male bodies (B9 clips
// at time 0, entity root space; see attachment/seatPoints.test.ts for the seat points of the same poses).
const lying = (family: ContactInput['family'], seat: Vec3, inputs: ContactInput['inputs'], extra: Partial<ContactInput> = {}): ContactInput => ({
  type: 'lie_back', family, surface: 0, floorInFrame: -0.58, seat, inputs, ...extra,
});

describe('contact solver: resting families (follow-up #44)', () => {
  it('lying on the back: heels lower than the back no longer lift the body', () => {
    const markers = { seat: [[0, 0.03, 0.2]], back: [[0, 0.0, 0]], foot_l: [[0.1, -0.02, 0.9]], foot_r: [[-0.1, -0.03, 0.9]] } as Record<string, Vec3[]>;
    const [, dy] = solveContact(lying('lay-back', [0, 0.02, 0], { markers }));
    // The back marker (0) goes 1 cm into the mattress; before, the heel (−0.03) did and the body floated 3 cm.
    expect(dy).toBeCloseTo(0.02 - SINK);
  });

  it('lying on a tilted anchor: the lowest point is found with the raised end lifted by the tilt', () => {
    // An upper back 1.5 cm under the seat untilted (the male lying clips), 0.4 m toward the head end (−Z): a 6° tilt
    // lifts it 4 cm, so the glutes are what rests on the mattress.
    const markers = { seat: [[0, 0.02, 0.05]], back: [[0, 0.005, -0.4]] } as Record<string, Vec3[]>;
    const seat: Vec3 = [0, 0.02, 0];
    const flat = solveContact(lying('lay-back', seat, { markers }))[1];
    expect(flat).toBeCloseTo(0.015 - SINK, 4);
    const [, dy] = solveContact(lying('lay-back', seat, { markers }, { tiltDeg: 6 }));
    // The raised upper back is out of it: the seat marker (by the seat point, its height kept) rests SINK in.
    expect(0.02 - seat[1] + dy).toBeCloseTo(-SINK, 6);
    // A back marker far enough under the seat still rests, lifted by its distance × sin(tilt).
    const deep = { seat: [[0, 0.02, 0.05]], back: [[0, -0.04, -0.4]] } as Record<string, Vec3[]>;
    const lift = 0.4 * Math.sin((6 * Math.PI) / 180);
    expect(-0.04 + lift - seat[1] + solveContact(lying('lay-back', seat, { markers: deep }, { tiltDeg: 6 }))[1]).toBeCloseTo(-SINK, 4);
    expect(solveContact(lying('lay-back', seat, { markers }, { tiltDeg: 0 }))[1]).toBe(flat);
  });

  it('prone and side-lying: the trunk rests on the surface, not the toes nor an overhead hand', () => {
    // Female / male lay_front: the toes (foot marker) set the old contact and the chest sank 4–7 cm.
    for (const [seat, trunk, toes] of [[0.021, -0.021, 0.026], [0.043, -0.015, 0.019]] as const) {
      const markers = { seat: [[0, 0.16, -0.08]], back: [[0, 0.2, 0.2]], foot_l: [[0.1, toes, -0.75]] } as Record<string, Vec3[]>;
      const [, dy] = solveContact(lying('lay-front', [0, seat, 0.244], { markers, trunkLowest: [-0.1, trunk, 0.33], lowest: [-0.1, trunk, 0.33] }));
      expect(trunk - seat + dy).toBeCloseTo(-SINK, 4);
      expect(toes - seat + dy).toBeGreaterThan(0);
    }
    // Female / male lie_side: the bottom foot set the old contact (hips floated 2.8 / 8.5 cm); the hand is lower still.
    for (const [trunk, hand] of [[-0.029, -0.088], [-0.078, -0.161]] as const) {
      const inputs = { markers: { foot_r: [[0.8, -0.05, 0.18]] as Vec3[] }, trunkLowest: [-0.43, trunk, 0.01] as Vec3, lowest: [-0.83, hand, 0.29] as Vec3 };
      const [, dy] = solveContact(lying('lay-side', [0, trunk, 0.02], inputs, { sink: 0.015 }));
      expect(dy).toBeCloseTo(-0.015, 4);
    }
  });

  it('a crouch stands on its soles without the seat sink; a kneel rests on its knee with it', () => {
    // Female crouch: lowest point (sole) 0.025, glutes 0.339; the old rule put the glutes on the box floor.
    const crouch: ContactInput = {
      type: 'sit', family: 'crouch-inside', surface: 0, floorInFrame: -0.07, seat: [0, 0.025, -0.008],
      inputs: { markers: { seat: [[0, 0.339, -0.05]], foot_l: [[0.1, 0.025, 0.44]] }, lowest: [0.1, 0.025, 0.44] }, sink: 0.015,
    };
    expect(solveContact(crouch)[1]).toBe(0);
    // Male kneel on a mattress spot (the bed's kneel_foot): the knee (lowest) presses in by the sink.
    const kneel: ContactInput = {
      type: 'kneel_foot', family: 'kneel', surface: 0, floorInFrame: -0.58, seat: [0.303, -0.036, 0.354],
      inputs: { markers: { foot_r: [[-0.19, -0.022, -0.4]] }, lowest: [-0.19, -0.036, 0.06] }, sink: 0.02,
    };
    expect(solveContact(kneel)[1]).toBeCloseTo(-0.02, 4);
  });

  it('head boxes: the neck goes to the wall plane (backrest), whatever the body length', () => {
    // neck − seat along the body: female h0.88 −0.344, male h1.00 −0.438, male h1.10 −0.486 (head first along −Z).
    for (const along of [-0.344, -0.438, -0.486]) {
      const seat: Vec3 = [0, 0.03, -0.11];
      const [, , dz] = solveContact(lying('lay-back', seat, {
        markers: { back: [[0, 0.03, -0.1]] }, neck: [0, 0.11, seat[2] + along],
      }, { backrest: 0.44, surface: 0 }));
      expect(along + dz).toBeCloseTo(-0.44, 4);
    }
    // No backrest (beds, the tub): no slide.
    expect(solveContact(lying('lay-back', [0, 0.03, -0.11], { markers: { back: [[0, 0.03, -0.1]] }, neck: [0, 0.11, -0.5] }))[2]).toBe(0);
  });
});

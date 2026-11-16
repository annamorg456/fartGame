import { describe, expect, it } from 'vitest';
import { restingLow, type SeatInputs, seatPoint } from './seatPoints.ts';

type Vec3 = [number, number, number];

// Follow-up #44 fixtures: the B9 clips at time 0 on the default female and male bodies (height 1), entity root space,
// measured on the skinned, morphed mesh (scratch placement probe). Only the points the rules read are kept.
const KNEEL: Record<'female' | 'male', SeatInputs> = {
  // The clip seat point is on the RAISED left knee; the knee on the ground is the lowest point of the body.
  female: {
    clipPoint: [0.262, 0.358, 0.332], pelvis: [0.02, 0.6, 0.05], lowest: [-0.17, -0.03, 0.06],
    markers: { seat: [[0, 0.29, -0.12]], foot_l: [[0.26, 0.017, 0.52]], foot_r: [[-0.17, -0.017, -0.36]] },
  },
  male: {
    clipPoint: [0.303, 0.408, 0.354], pelvis: [0.02, 0.68, 0.05], lowest: [-0.19, -0.036, 0.06],
    markers: { seat: [[0, 0.32, -0.13]], foot_l: [[0.3, 0.024, 0.56]], foot_r: [[-0.19, -0.022, -0.4]] },
  },
};
const CROUCH: Record<'female' | 'male', SeatInputs> = {
  // Glutes 31–38 cm above the soles: the old rule put the glutes on the floor and the feet through it.
  female: {
    clipPoint: [0, 0.342, -0.008], pelvis: [0, 0.44, 0.02], lowest: [0.1, 0.025, 0.44],
    markers: { seat: [[0, 0.339, -0.05], [0.08, 0.35, -0.02]], foot_l: [[0.1, 0.025, 0.44]], foot_r: [[-0.1, 0.039, 0.1]] },
  },
  male: {
    clipPoint: [0, 0.387, -0.026], pelvis: [0, 0.49, 0.0], lowest: [0.11, 0.032, 0.47],
    markers: { seat: [[0, 0.407, -0.06], [0.09, 0.42, -0.03]], foot_l: [[0.11, 0.032, 0.47]], foot_r: [[-0.11, 0.042, 0.1]] },
  },
};
const SIDE: Record<'female' | 'male', SeatInputs> = {
  // lie_side: the bottom hand reaches overhead below everything; the bottom shoulder is the trunk's lowest point.
  female: {
    clipPoint: [0, 0, 0.022], pelvis: [0, 0.16, 0.022], lowest: [-0.83, -0.088, 0.29], trunkLowest: [-0.43, -0.029, 0.01],
    markers: { seat: [[0.05, 0.12, -0.12]], back: [[-0.3, 0.12, -0.1]], foot_r: [[0.8, -0.051, 0.18]] },
  },
  male: {
    clipPoint: [0, 0, 0.003], pelvis: [0, 0.16, 0.003], lowest: [-0.93, -0.161, 0.3], trunkLowest: [-0.44, -0.078, 0],
    markers: { seat: [[0.05, 0.12, -0.13]], back: [[-0.3, 0.12, -0.11]], foot_r: [[0.9, -0.09, 0.18]] },
  },
};
const FRONT: Record<'female' | 'male', SeatInputs> = {
  // lay_front: the seat and back markers face up; the chest is the trunk's lowest point, the toes are a limb.
  female: {
    clipPoint: [0, 0.021, 0.244], pelvis: [0, 0.13, 0.022], lowest: [-0.1, -0.021, 0.33], trunkLowest: [-0.1, -0.021, 0.33],
    markers: { seat: [[0.05, 0.16, -0.08]], back: [[0, 0.2, 0.2]], foot_l: [[0.1, 0.026, -0.75]] },
  },
  male: {
    clipPoint: [0, 0.043, 0.239], pelvis: [0, 0.13, 0.003], lowest: [-0.08, -0.015, 0.35], trunkLowest: [-0.08, -0.015, 0.35],
    markers: { seat: [[0.05, 0.17, -0.08]], back: [[0, 0.21, 0.2]], foot_l: [[0.11, 0.019, -0.8]] },
  },
};
const SEXES = ['female', 'male'] as const;

describe('seat points: resting families (follow-up #44)', () => {
  it('a kneel rests on the knee on the ground (the lowest point), not on the raised knee', () => {
    for (const sex of SEXES) {
      const inputs = KNEEL[sex];
      const p = seatPoint('kneel', inputs);
      // Horizontal: the clip point; height: the lowest point, so placed on a surface nothing goes through it.
      expect([p[0], p[2]]).toEqual([inputs.clipPoint![0], inputs.clipPoint![2]]);
      expect(p[1]).toBe(inputs.lowest![1]);
      // Before: the raised knee (0.36–0.41 m up) went on the floor and the kneeling leg 39–44 cm under it.
      expect(inputs.clipPoint![1] - p[1]).toBeGreaterThan(0.38);
      const soles = Math.min(...[...inputs.markers.foot_l!, ...inputs.markers.foot_r!].map((q) => q[1]));
      expect(soles - p[1]).toBeGreaterThanOrEqual(0);
    }
  });

  it('a crouch rests on its soles: the glutes stay 31–38 cm up instead of the feet going under the floor', () => {
    for (const sex of SEXES) {
      const inputs = CROUCH[sex];
      const p = seatPoint('crouch-inside', inputs);
      expect(p[1]).toBe(inputs.lowest![1]);
      const glutes = Math.min(...inputs.markers.seat!.map((q) => q[1])) - p[1];
      expect(glutes).toBeGreaterThan(0.3);
      expect(glutes).toBeLessThan(0.4);
      // Without a body measurement (older runtimes): the soles.
      const { lowest: _lowest, ...noBody } = inputs;
      expect(seatPoint('crouch-inside', noBody)[1]).toBe(inputs.lowest![1]);
    }
  });

  it('prone and side-lying bodies rest on the lowest point of the trunk, not on a limb or the upward markers', () => {
    for (const sex of SEXES) {
      for (const [pose, inputs] of [['lay-side', SIDE[sex]], ['lay-front', FRONT[sex]]] as const) {
        const p = seatPoint(pose, inputs);
        expect(p[1]).toBe(inputs.trunkLowest![1]);
        expect(restingLow(pose, inputs)).toBe(inputs.trunkLowest![1]);
        expect([p[0], p[2]]).toEqual([inputs.clipPoint![0], inputs.clipPoint![2]]);
      }
      // The side-lier's overhead hand is lower still: it does not lift the body.
      expect(SIDE[sex].lowest![1]).toBeLessThan(SIDE[sex].trunkLowest![1]);
    }
  });

  it('lying on the back rests on the seat and back markers; the heels and the head do not decide', () => {
    const inputs: Pick<SeatInputs, 'markers'> = {
      markers: { seat: [[0, 0.03, 0.2]], back: [[0, 0.01, -0.1]], foot_l: [[0.1, -0.02, 0.9]], head_top: [[0, -0.03, -0.7]] },
    };
    expect(restingLow('lay-back', inputs)).toBe(0.01);
    expect(restingLow('sit', inputs)).toBe(0.03);
    expect(restingLow('stand-on', inputs)).toBeNull();
  });

  it('keeps the clip point when nothing was measured (imported rigs)', () => {
    const bare = { clipPoint: [0.1, 0.05, 0.2] as Vec3, pelvis: [0, 0.5, 0] as Vec3, markers: {} };
    for (const pose of ['kneel', 'crouch-inside', 'lay-front', 'lay-side'] as const) expect(seatPoint(pose, bare)).toEqual([0.1, 0.05, 0.2]);
  });
});

// Hand contact tracks and runtime reach inputs (follow-up #44, SPEC §48): sample encoding, sampling in time, the
// weighted contributions of the playing clips and the correction weight's dead zone and far fade.
import { describe, expect, it } from 'vitest';
import { type ArmSource, correctionWeight, followsOtherHand, REACH_DEAD, REACH_FAR, REACH_SETTLE, settled, sideContributions, totalWeight, TURN_FADE, turnFade } from './sources.ts';
import { encodeSample, type HandReachTrack, landmarkTurn, sampleAnchors, sampleArm, trackAt } from './track.ts';

const ARM: [number, number, number] = [0.1, -0.2, 0.3];
const M: [number, number, number] = [0.1, 0, 0];
const B: [number, number, number] = [0, 0.2, 0];
const track = (): HandReachTrack => {
  const t: HandReachTrack = { to: [], turn: [], s: [] };
  const turnOf = (to: string): [number, number, number] => (to === 'mouth' ? M : B);
  t.s.push(encodeSample(t, 0, 0, ARM, [{ to: 'mouth', offset: [0, -0.3, 0], share: 1 }], undefined, turnOf));
  t.s.push(encodeSample(t, 0.5, 1, ARM, [{ to: 'mouth', offset: [0, -0.03, 0.1], share: 1 }]));
  t.s.push(encodeSample(t, 1, 1, ARM, [{ to: 'mouth', offset: [0, -0.03, 0.1], share: 0.75 }, { to: 'belly', offset: [0.1, 0.2, 0.05], share: 0.25 }], undefined, turnOf));
  t.s.push(encodeSample(t, 1.5, 0, ARM, [{ to: 'belly', offset: [0.1, 0.1, 0.05], share: 1 }]));
  return t;
};

describe('hand reach tracks', () => {
  it('encodes samples compactly and reads their anchors back', () => {
    const t = track();
    expect(t.to).toEqual(['mouth', 'belly']);
    expect(t.s[1]).toEqual([0.5, 1, 0.1, -0.2, 0.3, 0, 0, -0.03, 0.1]);
    expect(t.s[2]).toEqual([1, 1, 0.1, -0.2, 0.3, 0, 0, -0.03, 0.1, 1, 0.1, 0.2, 0.05, 0.25]);
    expect(t.turn).toEqual([M, B]);
    expect(landmarkTurn(t, 'belly')).toEqual(B);
    expect(landmarkTurn(t, 'nose')).toEqual([0, 0, 0]);
    expect(sampleArm(t.s[2]!)).toEqual(ARM);
    expect(sampleAnchors(t, t.s[2]!)).toEqual([
      { to: 'mouth', offset: [0, -0.03, 0.1], share: 0.75 },
      { to: 'belly', offset: [0.1, 0.2, 0.05], share: 0.25 },
    ]);
    expect(sampleAnchors(t, [0, 1, 0, 0, 0, 7, 0, 0, 0])).toEqual([]);
  });

  it('rounds what it stores', () => {
    const t: HandReachTrack = { to: [], turn: [], s: [] };
    const r3 = (v: number): number => Math.round(v * 1000) / 1000;
    expect(encodeSample(t, 0.33333, 0.12345, [0.01234, 0, 1], [{ to: 'nose', offset: [0.00049, 0.0123, -0.1], share: 1 }], r3, () => [0.5, 0.0004, 0])).toEqual([0.333, 0.123, 0.012, 0, 1, 0, 0, 0.012, -0.1]);
    expect(t.turn).toEqual([[0.5, 0, 0]]);
  });

  it('samples between the samples around a time, and nothing outside', () => {
    const t = track();
    expect(trackAt(t, -0.1)).toBeNull();
    expect(trackAt(t, 1.6)).toBeNull();
    expect(trackAt(t, 0)).toBeNull();
    const mid = trackAt(t, 0.25)!;
    expect(mid.a).toBe(t.s[0]);
    expect(mid.b).toBe(t.s[1]);
    expect(mid.u).toBeCloseTo(0.5);
    expect(mid.w).toBeCloseTo(0.5);
    const hold = trackAt(t, 0.75)!;
    expect(hold.w).toBe(1);
    expect(trackAt(t, 1.25)!.w).toBeCloseTo(0.5);
    expect(trackAt(undefined, 0.5)).toBeNull();
    expect(trackAt({ to: [], turn: [], s: [] }, 0.5)).toBeNull();
  });
});

describe('runtime reach inputs', () => {
  const sources = (l: number, r: number): ArmSource[] => [{ clipId: 'clip.cough', time: 0.75, arms: { l, r }, handReach: { female: { r: track() } } }];

  it('weighs each hand by the track weight and the clip\'s share of that arm', () => {
    const [c] = sideContributions(sources(1, 0.6), 'female', 'r');
    expect(c!.weight).toBeCloseTo(0.6);
    expect(sideContributions(sources(1, 0.6), 'female', 'l')).toEqual([]);
    expect(sideContributions(sources(1, 0), 'female', 'r')).toEqual([]);
    expect(sideContributions(sources(1, 1), 'male', 'r')).toEqual([]);
    const two = [...sources(1, 0.7), ...sources(1, 0.7)];
    expect(totalWeight(sideContributions(two, 'female', 'r'))).toBe(1);
  });

  it('corrects the hand that follows the other palm last', () => {
    const t: HandReachTrack = { to: [], turn: [], s: [] };
    t.s.push(encodeSample(t, 0, 1, ARM, [{ to: 'hand_r', offset: [0, 0, 0.02], share: 1 }]), encodeSample(t, 1, 1, ARM, [{ to: 'hand_r', offset: [0, 0, 0.02], share: 1 }]));
    const contributions = sideContributions([{ clipId: 'clip.clap', time: 0.5, arms: { l: 1, r: 1 }, handReach: { female: { l: t } } }], 'female', 'l');
    expect(followsOtherHand(contributions, 'l')).toBe(true);
    expect(followsOtherHand(sideContributions(sources(1, 1), 'female', 'r'), 'r')).toBe(false);
  });

  it('tells a palm settled in its clip from one on its way', () => {
    expect(settled(0.02)).toBe(1);
    expect(settled(REACH_SETTLE.to + 0.01)).toBe(0);
    expect(settled(REACH_SETTLE.to, 1.2)).toBeGreaterThan(0);
  });

  it('lets the hand go from a landmark turned far from its authored turn', () => {
    expect(turnFade(0.1)).toBe(1);
    expect(turnFade(TURN_FADE.from)).toBe(1);
    expect(turnFade(TURN_FADE.to)).toBe(0);
    expect(turnFade((TURN_FADE.from + TURN_FADE.to) / 2)).toBeCloseTo(0.5);
  });

  it('leaves small errors and far-off hands alone, continuously', () => {
    expect(correctionWeight(0.003, 1)).toBe(0);
    expect(correctionWeight(REACH_DEAD.to, 1)).toBeCloseTo(1);
    expect(correctionWeight(0.05, 1)).toBe(1);
    expect(correctionWeight(0.05, 0.4)).toBeCloseTo(0.4);
    expect(correctionWeight(REACH_FAR.to + 0.01, 1)).toBe(0);
    expect(correctionWeight(REACH_FAR.to, 1.2, 1.2)).toBeGreaterThan(0.1);
    // No step anywhere: the correction (weight × error) changes by little between nearby errors.
    let last = 0;
    for (let e = 0; e < 0.3; e += 0.0005) {
      const fix = correctionWeight(e, 1) * e;
      expect(Math.abs(fix - last)).toBeLessThan(0.003);
      last = fix;
    }
  });
});

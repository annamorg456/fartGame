// HAIR1 (SPEC §42): spring filter impulse and settle, chain collisions against a sphere and a capsule, gust envelope
// from size and distance, wind determinism, chains from geometry, move envelopes.
import { describe, expect, it } from 'vitest';
import { newBlock } from '../../document/commands/timeline/blocks.ts';
import { buildHairRig, CHAIN_NODES, type Skull } from './chains.ts';
import { NODE_MARGIN, obstacleDistance, projectOut, solveChain, type HairObstacle } from './collide.ts';
import { gustAt, gustEnvelope, type GustInput, selfGust } from './gusts.ts';
import { hairMoveClipId, hairMoveOf, hairMovesAt, moveModifiers, moveOffset } from './moves.ts';
import { HairSprings, type SpringDyn } from './springs.ts';
import { styleMotion } from './styleMotion.ts';
import { length, sub, type Vec3 } from './vec.ts';
import { gustFactor, windAt, windFromEmitter, type WindSource } from './wind.ts';

const LONG: SpringDyn = { freq: 1.6, damping: 0.32, gain: 1, max: 1 };

/** One node that jumps 10 cm along x at `at` seconds and stays there. */
function stepSprings(at: number): { springs: HairSprings; sampler: (t: number, out: Float32Array) => void } {
  const springs = new HairSprings();
  springs.configure([LONG]);
  springs.invalidate('a');
  return { springs, sampler: (t, out) => out.set([t >= at ? 0.1 : 0, 0, 0]) };
}

const offsetAt = (t: number, at = 0.5): number => {
  const { springs, sampler } = stepSprings(at);
  return springs.offsetsAt(t, sampler, new Float32Array(3))[0]!;
};

describe('hair springs', () => {
  it('lags behind a sudden move and settles within about a second', () => {
    const peak = Math.max(...[0.53, 0.57, 0.6, 0.67, 0.73, 0.8].map((t) => Math.abs(offsetAt(t))));
    expect(peak).toBeGreaterThan(0.02);
    expect(Math.abs(offsetAt(1.6))).toBeLessThan(0.15 * peak);
    expect(offsetAt(0.4)).toBe(0);
  });

  it('is a pure function of time: playback and a direct jump agree', () => {
    const { springs, sampler } = stepSprings(0.5);
    const out = new Float32Array(3);
    for (let i = 0; i <= 54; i++) springs.offsetsAt(i / 60, sampler, out);
    expect(out[0]).toBeCloseTo(offsetAt(54 / 60), 6);
    const a = offsetAt(0.75);
    const b = offsetAt(0.75);
    expect(a).toBe(b);
  });

  it('a zero gain is rigid', () => {
    const springs = new HairSprings();
    springs.configure([{ ...LONG, gain: 0 }]);
    springs.invalidate('z');
    const out = springs.offsetsAt(0.6, (t, o) => o.set([t > 0.5 ? 0.1 : 0, 0, 0]), new Float32Array(3));
    expect([...out]).toEqual([0, 0, 0]);
  });

  it('finds grid times', () => {
    expect(HairSprings.gridIndex(0.1)).toBe(3);
    expect(HairSprings.gridIndex(0.105)).toBeNull();
  });
});

describe('hair collisions', () => {
  const sphere: HairObstacle = { kind: 'sphere', center: [0, 0, 0], radius: 0.1, own: false };
  const capsule: HairObstacle = { kind: 'capsule', a: [0, 0, 0], b: [0, 1, 0], radius: 0.1, own: true };

  it('projects a node out of a sphere to the margin', () => {
    const p = projectOut([0.05, 0, 0], sphere, NODE_MARGIN);
    expect(obstacleDistance(p, sphere).s).toBeCloseTo(NODE_MARGIN, 6);
    expect(projectOut([0.5, 0, 0], sphere, NODE_MARGIN)).toEqual([0.5, 0, 0]);
  });

  it('projects out of a capsule along its side, never deeper than the rigid hair for the own body', () => {
    const p = projectOut([0.02, 0.5, 0], capsule, NODE_MARGIN);
    expect(p[1]).toBeCloseTo(0.5, 6);
    expect(obstacleDistance(p, capsule).s).toBeCloseTo(NODE_MARGIN, 6);
    // Hair modelled 2 cm inside the proxy (lying on the back) is kept at that depth, not lifted off.
    const rigid: Vec3 = [0.08, 0.5, 0];
    const q = projectOut([0.03, 0.5, 0], capsule, NODE_MARGIN, rigid);
    expect(obstacleDistance(q, capsule).s).toBeCloseTo(-0.02, 6);
  });

  it('a plane fades out far behind it', () => {
    const plane: HairObstacle = { kind: 'plane', point: [0, 0, 0], normal: [0, 1, 0], extent: 1 };
    expect(projectOut([0, -0.05, 0], plane, 0.01)[1]).toBeCloseTo(0.01, 6);
    expect(projectOut([0, -0.5, 0], plane, 0.01)[1]).toBeCloseTo(-0.5, 6);
  });

  it('solveChain keeps the root, the segment lengths and the nodes out of the obstacle', () => {
    const rigid: Vec3[] = [[0, 0.3, 0], [0, 0.2, 0.15], [0, 0.1, 0.15], [0, 0, 0.15], [0, -0.1, 0.15]];
    const targets = rigid.map((p): Vec3 => [p[0] + 0.03, p[1], 0]);
    const ball: HairObstacle = { kind: 'sphere', center: [0, 0.05, 0], radius: 0.1, own: false };
    const out = solveChain(rigid, targets, [ball]);
    expect(out[0]).toEqual(rigid[0]);
    for (let k = 1; k < CHAIN_NODES; k++) {
      expect(Math.abs(length(sub(out[k]!, out[k - 1]!)) - length(sub(rigid[k]!, rigid[k - 1]!)))).toBeLessThan(0.02);
      expect(obstacleDistance(out[k]!, ball).s).toBeGreaterThan(NODE_MARGIN - 1e-6);
    }
  });
});

describe('fart gusts', () => {
  const g = (size: number, strength = 1): GustInput => ({ t: 1, source: [0, 1.5, 0], direction: [0, 0, 1], size, strength });
  const at = (input: GustInput, z: number, t: number): number => length(gustAt(input, [0, 1.5, z], t));

  it('is stronger closer and zero outside the reach or the cone', () => {
    const t = (z: number): number => 1 + z / 3 + 0.15;
    expect(at(g(1), 0.4, t(0.4))).toBeGreaterThan(at(g(1), 0.8, t(0.8)));
    expect(at(g(1), 1.5, t(1.5))).toBe(0);
    expect(length(gustAt(g(1), [0, 1.5, -0.4], t(0.4)))).toBe(0);
  });

  it('bigger farts hold longer and blow harder; then the hair settles', () => {
    expect(gustEnvelope(0.5, 2)).toBe(1);
    expect(gustEnvelope(0.5, 0.25)).toBeLessThan(1);
    expect(at(g(2), 0.5, 1.4)).toBeGreaterThan(at(g(0.5), 0.5, 1.4));
    expect(gustEnvelope(4, 1)).toBe(0);
    expect(gustEnvelope(-0.1, 1)).toBe(0);
  });

  it('the own hair only moves for an upward fart', () => {
    expect(selfGust(g(1), 1.2)[1]).toBe(0);
    expect(selfGust({ ...g(1), direction: [0, 1, 0] }, 1.2)[1]).toBeGreaterThan(0);
  });
});

describe('wind', () => {
  const breeze: WindSource = { direction: [1, 0, 0], strength: 1, gustiness: 0.6, gustSpeed: 0.4, position: [0, 0, 0], reach: 0, seed: 3 };

  it('samples deterministically and varies with the per-chain phase', () => {
    expect(windAt([breeze], [1, 1, 1], 2.5, 0.3)).toEqual(windAt([breeze], [1, 1, 1], 2.5, 0.3));
    expect(windAt([breeze], [1, 1, 1], 2.5, 0.3)).not.toEqual(windAt([breeze], [1, 1, 1], 2.5, 1.7));
    expect(gustFactor(breeze, 1)).toBeGreaterThanOrEqual(0);
  });

  it('a local wind fades with its reach; a steady wind is exactly its strength', () => {
    const local = { ...breeze, reach: 2 };
    expect(length(windAt([local], [5, 0, 0], 1))).toBe(0);
    expect(windAt([{ ...breeze, gustiness: 0 }], [9, 9, 9], 7)).toEqual([1, 0, 0]);
  });

  it('wind emitters carry their params; puffs do not', () => {
    const base = { presetId: 'wind', speed: 2, turbulence: 0.3, turbulenceFreq: 0.5, spread: 0, cone: 0, direction: [0, 0, 2] as Vec3, position: [0, 0, 0] as Vec3, seed: 1, emitting: true, visible: true };
    expect(windFromEmitter({ ...base, effect: 'wind' })?.direction).toEqual([0, 0, 1]);
    expect(windFromEmitter({ ...base, effect: 'puffs', presetId: 'fart-puff' })).toBeNull();
  });
});

describe('hair chains from geometry', () => {
  const skull: Skull = { center: [0, 1.6, 0], radius: 0.1 };
  /** Strands hanging from the skull in `dirs` azimuths down to `drop` m below its centre. */
  function strands(dirs: number, drop: number): Float32Array {
    const out: number[] = [];
    for (let j = 0; j < dirs; j++) {
      const a = (j / dirs) * Math.PI * 2;
      for (let i = 0; i <= 40; i++) {
        const y = 1.6 + 0.05 - (i / 40) * (drop + 0.05);
        const r = 0.105 + 0.01 * (i / 40);
        out.push(Math.sin(a) * r, y, Math.cos(a) * r);
      }
    }
    return new Float32Array(out);
  }

  it('long hair gets a chain per sector, its root on the scalp and its tip at the ends', () => {
    const rig = buildHairRig(strands(8, 0.35), skull, styleMotion('hair.long'));
    expect(rig.chains.length).toBe(8);
    const c = rig.chains[0]!;
    expect(c.nodes.length).toBe(CHAIN_NODES);
    expect(c.nodes[0]![1]).toBeGreaterThan(c.nodes[CHAIN_NODES - 1]![1] + 0.2);
    expect(rig.attribute.length).toBe((strands(8, 0.35).length / 3) * 4);
  });

  it('hair that stays on the head gets no chains; short styles never do', () => {
    expect(buildHairRig(strands(8, -0.05), skull, styleMotion('hair.long')).chains.length).toBe(0);
    expect(buildHairRig(strands(8, 0.35), skull, styleMotion('hair.short')).chains.length).toBe(0);
    expect(styleMotion('hair.beard_full').rig).toBe('rigid');
    expect(styleMotion('hair.ponytail').rig).toBe('chains');
  });
});

describe('hair moves', () => {
  it('blocks on the Hair row blend in and out', () => {
    const block = newBlock(hairMoveClipId('flip'), 1, 1.3, false);
    expect(hairMoveOf(block.clipId)).toBe('flip');
    expect(hairMovesAt([block], 0.5, 30)).toEqual([]);
    const mid = hairMovesAt([block], 1.6, 30);
    expect(mid[0]?.weight).toBeCloseTo(1, 6);
    expect(mid[0]?.time).toBeCloseTo(0.6, 6);
    expect(hairMovesAt([block], 1.05, 30)[0]!.weight).toBeLessThan(1);
  });

  it('a flip tosses the tips up and to the side; wet flattens, frizz puffs', () => {
    const o = moveOffset('flip', 0.35, 1, 0, 0);
    expect(o[1]).toBeGreaterThan(0.5);
    expect(o[2]).toBeGreaterThan(0.3);
    expect(moveOffset('flip', 0.35, 0, 0, 0)).toEqual([-0, 0, 0]);
    expect(moveModifiers([{ id: 'wet', weight: 1, time: 0 }])).toMatchObject({ straighten: 1 });
    expect(moveModifiers([{ id: 'wet', weight: 1, time: 0 }]).puff).toBeLessThan(0);
    expect(moveModifiers([{ id: 'frizz', weight: 1, time: 0 }]).puff).toBe(1);
  });
});

describe('own-body sink (follow-up #47)', () => {
  const back: HairObstacle = { kind: 'capsule', a: [0, -1, 0], b: [0, 1, 0], radius: 0.2, own: true };
  it('keeps the rigid cap without a sink, and never lets a node deeper than the sink with one', () => {
    // The rigid node 10 cm inside the back (the head tilted back): without a sink the node may stay there.
    expect(projectOut([0.1, 0, 0], back, NODE_MARGIN, [0.1, 0, 0])).toEqual([0.1, 0, 0]);
    const out = projectOut([0.1, 0, 0], { ...back, sink: 0.03 }, NODE_MARGIN, [0.1, 0, 0]);
    expect(obstacleDistance(out, back).s).toBeCloseTo(-0.03, 6);
    // A rigid node only 1 cm inside keeps its own depth (the rest look).
    const rest = projectOut([0.17, 0, 0], { ...back, sink: 0.03 }, NODE_MARGIN, [0.19, 0, 0]);
    expect(obstacleDistance(rest, back).s).toBeCloseTo(-0.01, 6);
  });
});

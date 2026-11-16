// PERF6: the allocation-free chain solve is bit-identical to the tuple solver it replaces (kept here as the
// reference); the input signature tells equal frames from changed ones.
import { describe, expect, it } from 'vitest';
import { type HairObstacle, NODE_MARGIN, PLANE_FADE, solveChain } from './collide.ts';
import { InputSignature } from './inputSignature.ts';
import { add, dot, length, normalize, scale, smoothstep, sub, type Vec3 } from './vec.ts';

function distance(p: Vec3, o: HairObstacle): { s: number; n: Vec3; lateral: number } {
  if (o.kind === 'plane') {
    const rel = sub(p, o.point);
    const s = dot(rel, o.normal);
    const lateral = 1 - smoothstep(o.extent * 0.85, o.extent, length(sub(rel, scale(o.normal, s))));
    return { s, n: o.normal, lateral };
  }
  let c: Vec3;
  if (o.kind === 'sphere') {
    c = o.center;
  } else {
    const ab = sub(o.b, o.a);
    const t = Math.min(1, Math.max(0, dot(sub(p, o.a), ab) / Math.max(dot(ab, ab), 1e-8)));
    c = add(o.a, scale(ab, t));
  }
  const r = sub(p, c);
  const l = length(r);
  return { s: l - o.radius, n: l > 1e-6 ? scale(r, 1 / l) : [0, 1, 0], lateral: 1 };
}

function project(p: Vec3, o: HairObstacle, margin: number, rigid?: Vec3): Vec3 {
  const d = distance(p, o);
  let need = margin;
  // Follow-up #65: another body's obstacle also stops at the rigid node's depth (the own ones as before).
  if (o.kind !== 'plane' && rigid) need = Math.min(margin, distance(rigid, o).s);
  const push = need - d.s;
  if (push <= 0) return p;
  let k = push * d.lateral;
  if (o.kind === 'plane') k *= 1 - smoothstep(PLANE_FADE[0], PLANE_FADE[1], Math.max(-d.s, 0));
  return k > 0 ? add(p, scale(d.n, k)) : p;
}

function projectEvery(p: Vec3, obstacles: readonly HairObstacle[], margin: number, rigid?: Vec3): Vec3 {
  let out = p;
  for (const o of obstacles) out = project(out, o, margin, rigid);
  return out;
}

/** solveChain before PERF6. */
function reference(rigid: readonly Vec3[], targets: readonly Vec3[], obstacles: readonly HairObstacle[], margin = NODE_MARGIN): Vec3[] {
  const out: Vec3[] = [rigid[0]!];
  for (let k = 1; k < rigid.length; k++) {
    const prev = out[k - 1]!;
    const restDir = sub(rigid[k]!, rigid[k - 1]!);
    const len = length(restDir);
    let p = add(prev, scale(normalize(sub(targets[k] ?? rigid[k]!, prev), normalize(restDir)), len));
    for (let pass = 0; pass < 3; pass++) {
      p = projectEvery(p, obstacles, margin, rigid[k]);
      p = add(prev, scale(normalize(sub(p, prev), normalize(restDir)), len));
    }
    out.push(projectEvery(p, obstacles, margin, rigid[k]));
  }
  return out;
}

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('HAIR1 chain solve (PERF6)', () => {
  it('solveChainInto gives the reference solver\'s exact numbers', () => {
    const rand = random(3);
    const v = (r: number): Vec3 => [(rand() - 0.5) * r, (rand() - 0.5) * r, (rand() - 0.5) * r];
    for (let k = 0; k < 200; k++) {
      const rigid: Vec3[] = [[0, 0.1, 0]];
      for (let i = 1; i < 5; i++) rigid.push(add(rigid[i - 1]!, add([0, -0.06, 0], v(0.04))));
      const targets = rigid.map((p) => add(p, v(0.08)));
      if (k % 7 === 0) targets[2] = rigid[1]!;
      const obstacles: HairObstacle[] = [
        { kind: 'capsule', a: v(0.1), b: add([0, -0.2, 0], v(0.1)), radius: 0.05 + rand() * 0.05, own: true },
        { kind: 'sphere', center: add([0, -0.1, 0], v(0.2)), radius: 0.03 + rand() * 0.06, own: rand() < 0.5 },
        { kind: 'plane', point: add([0, -0.15, 0], v(0.1)), normal: normalize(add([0, 1, 0], v(0.6))), extent: 0.2 + rand() * 0.3 },
        { kind: 'capsule', a: v(0.3), b: v(0.3), radius: 0.04, own: false },
      ];
      expect(solveChain(rigid, targets, obstacles)).toEqual(reference(rigid, targets, obstacles));
    }
  });

  it('the input signature skips only identical frames', () => {
    const sig = new InputSignature();
    const frame = (values: number[]): boolean => {
      sig.begin();
      sig.addAll(values);
      if (sig.unchanged()) return true;
      sig.commit();
      return false;
    };
    expect(frame([1, 2, 3])).toBe(false);
    expect(frame([1, 2, 3])).toBe(true);
    expect(frame([1, 2, 3.0000001])).toBe(false);
    expect(frame([1, 2, 3.0000001, 4])).toBe(false);
    expect(frame([0, 2, 3.0000001, 4])).toBe(false);
    expect(frame([-0, 2, 3.0000001, 4])).toBe(false);
    expect(frame([Number.NaN])).toBe(false);
    expect(frame([Number.NaN])).toBe(false);
    sig.reset();
    expect(frame([Number.NaN])).toBe(false);
    for (let i = 0; i < 3; i++) expect(frame(Array.from({ length: 600 }, (_, k) => k))).toBe(i > 0);
  });
});

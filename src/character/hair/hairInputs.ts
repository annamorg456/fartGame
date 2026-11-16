// What a hair solve reads (PERF6, SPEC §45.6): every number HairMotion.write depends on, for its input signature,
// and a tiny texel writer. Pure (three.js matrices are read as plain element arrays).
import type { ClipBlock } from '../../animation/timeline/model.ts';
import type { HairFrame } from './HairMotion.ts';
import { identityOf, type InputSignature } from './inputSignature.ts';

export interface HairState {
  /** A number per prepared style. */
  style: number;
  amount: number;
  moves: { blocks: readonly ClipBlock[]; fps: number } | null;
  /** The spring offsets (root space). */
  offsets: Float32Array;
  root: { elements: ArrayLike<number> };
  head: { elements: ArrayLike<number> };
}

/** Adds this frame's inputs to `sig` (after begin()): style, amount, time, moves, nodes, offsets, matrices, air, obstacles. */
export function addHairInputs(sig: InputSignature, state: HairState, frame: HairFrame, world: Float32Array): void {
  sig.begin();
  sig.add(state.style);
  sig.add(state.amount);
  sig.add(frame.t);
  sig.add(identityOf(state.moves?.blocks));
  sig.add(state.moves?.fps ?? 0);
  sig.addAll(world);
  sig.addAll(state.offsets);
  sig.addAll(state.root.elements);
  sig.addAll(state.head.elements);
  sig.addAll(frame.gust);
  sig.add(frame.wind.length);
  for (const w of frame.wind) {
    sig.addAll(w.direction);
    sig.addAll(w.position);
    sig.add(w.strength);
    sig.add(w.gustiness);
    sig.add(w.gustSpeed);
    sig.add(w.reach);
    sig.add(w.coneCos ?? -2);
    sig.add(w.seed);
  }
  sig.add(frame.capsules.length);
  for (const c of frame.capsules) {
    sig.addAll(c.a);
    sig.addAll(c.b);
    sig.add(c.radius);
  }
  sig.add(frame.contacts.length);
  for (const c of frame.contacts) {
    sig.add(c.kind === 'plane' ? 1 : 2);
    sig.addAll(c.point);
    sig.addAll(c.normal);
    sig.add(c.radius);
    sig.add(c.extent);
  }
}

/** Writes one RGBA texel (four floats) at `o`. */
export function put4(data: Float32Array, o: number, a: number, b: number, c: number, d: number): void {
  data[o] = a;
  data[o + 1] = b;
  data[o + 2] = c;
  data[o + 3] = d;
}

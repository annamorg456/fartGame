// The cloth bake (SPEC §44.1, BLQ1): runs the XPBD cloth through the timeline from its inputs (inputs.ts) and yields
// one frame at a time for the cache (cache.ts). Frame 0 is the parametric blanket (§28, BL1) at the first frame's
// cover, fold and side lifts, draped over the first frame's bodies, settled for 1 s with the bodies still ('drop':
// a flat cloth 45 cm above the mattress, falling from frame 0). Frame f moves every collider from its frame f − 1
// pose to its frame f pose over 8 substeps. The keyed cover and side lifts become soft pins (keyedPins.ts).
// BLQ2 (§44.2): hands holding the cloth (grab.ts) and the burrito wrap (wrap.ts) pin what they hold, tucked edges
// (tuck.ts) pin under the mattress, and trapped gas (pressure.ts) lifts the cloth until it vents where the cloth opens
// (openings.ts). Full-precision checkpoints every 10 frames (positions, velocities and that state) let an edit
// re-bake from the last checkpoint before the first changed frame; resuming gives exactly the frames of a full bake.
// Pure and deterministic.
import { type FieldCapsule, fieldFootZ, Heightfield } from '../heightfield.ts';
import { clothSize } from '../model.ts';
import { evalPoint, gridNormals } from '../shape.ts';
import { ClothCache } from './cache.ts';
import { ClothGrabs, HAND_FLOATS } from './grab.ts';
import {
  type BakeInputs, type BakeStatic, BODY_FLOATS, BUMP_FLOATS, CAPSULE_FLOATS, CAPSULE_SLOTS, CLOTH_FPS, HANDS, MAX_BODIES,
  MAX_BUMPS, SETTLE_FRAMES, SLOTS_PER_BODY, SUBSTEPS,
} from './inputs.ts';
import { COVER_WINDOW, KeyedPins } from './keyedPins.ts';
import { hemOpenings, OPENING_FLOATS, openArea } from './openings.ts';
import { GasPockets, type PressureRegion } from './pressure.ts';
import { anyTuck, tuckPins } from './tuck.ts';
import { ClothWrap, TORSO_FLOATS } from './wrap.ts';
import { ClothSim } from './xpbd.ts';

export const CHECKPOINT_EVERY = 10;
/** Drop start: the flat cloth's height above the mattress top (m). */
const DROP_HEIGHT = 0.45;
/** Damping during the settle (1/s): it only has to come to rest. */
const SETTLE_DAMPING = 4;
/** Frame f also reads the inputs of the next COVER_WINDOW frames: a change at frame k affects frames from k − this. */
export const INPUT_LOOKAHEAD = COVER_WINDOW;
/** Head hem speed toward the foot (m/s) that counts as thrown back (vents like an opening of this area). */
const THROW_SPEED = 0.6;
const THROW_AREA = 0.08;

/** Full simulation state after a frame: positions (3n), velocities (3n), then the BLQ2 grab, wrap and gas state. */
export interface Checkpoint {
  frame: number;
  state: Float64Array;
}

export class ClothBaker {
  readonly sim: ClothSim;
  readonly n: number;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** BLQ2: the hem openings of the last frame (openings.ts) and the gas still trapped (amount units). */
  readonly openings = new Float32Array(OPENING_FLOATS);
  gas = 0;
  /** The last computed frame (−1 before begin). */
  frame = -1;
  private readonly capA: Float64Array;
  private readonly capB: Float64Array;
  private readonly clothW: number;
  private readonly clothL: number;
  private readonly field: Heightfield;
  private readonly keyed: KeyedPins;
  private readonly grabs = new ClothGrabs(HANDS);
  private readonly wrap: ClothWrap;
  private readonly pockets = new GasPockets();
  private readonly region: PressureRegion;
  private readonly hands0 = new Float64Array(HANDS * HAND_FLOATS);
  private readonly hands1 = new Float64Array(HANDS * HAND_FLOATS);
  private readonly torso0 = new Float64Array(MAX_BODIES * TORSO_FLOATS);
  private readonly torso1 = new Float64Array(MAX_BODIES * TORSO_FLOATS);
  private readonly tuck0: Float64Array;
  private readonly tuck1: Float64Array;
  private readonly tuckW: Float64Array;

  constructor(readonly statics: BakeStatic, readonly inputs: BakeInputs) {
    const { na, nw, support, fabric } = statics;
    const size = clothSize(support);
    this.clothW = size.width;
    this.clothL = size.length;
    this.sim = new ClothSim({ na, nw, da: size.length / na, dw: size.width / nw, fabric, substeps: SUBSTEPS, fps: CLOTH_FPS });
    this.sim.boxes = statics.boxes;
    this.n = this.sim.n;
    this.positions = new Float32Array(this.n * 3);
    this.normals = new Float32Array(this.n * 3);
    this.capA = new Float64Array(CAPSULE_SLOTS * CAPSULE_FLOATS);
    this.capB = new Float64Array(CAPSULE_SLOTS * CAPSULE_FLOATS);
    this.field = new Heightfield(support);
    this.keyed = new KeyedPins(statics, inputs, size.length, size.width);
    this.wrap = new ClothWrap(this.n, MAX_BODIES, SLOTS_PER_BODY);
    this.region = {
      halfWidth: support.width / 2, z0: support.centerZ - support.length / 2, z1: support.centerZ + support.length / 2,
      top: support.top, cell: (size.length / na) * (size.width / nw),
    };
    this.tuck0 = new Float64Array(this.n * 3);
    this.tuck1 = new Float64Array(this.n * 3);
    this.tuckW = new Float64Array(this.n);
  }

  get frames(): number {
    return this.inputs.frames;
  }

  done(): boolean {
    return this.frame >= this.inputs.frames - 1;
  }

  /** Starts the bake: from a checkpoint (the next frame is checkpoint.frame + 1) or from frame 0. */
  begin(checkpoint: Checkpoint | null): void {
    if (checkpoint && checkpoint.frame >= 0 && checkpoint.frame < this.inputs.frames) {
      const n3 = this.n * 3;
      this.sim.x.set(checkpoint.state.subarray(0, n3));
      this.sim.v.set(checkpoint.state.subarray(n3, 2 * n3));
      this.loadExtra(checkpoint.state, 2 * n3);
      this.frame = checkpoint.frame;
      this.output();
      return;
    }
    this.startShape();
    this.loadCapsules(this.capA, 0);
    this.loadCapsules(this.capB, 0);
    this.sim.setCapsules(this.capA, this.capB, CAPSULE_SLOTS);
    if (this.statics.start === 'shape') {
      this.pins(0, 0);
      for (let i = 0; i < SETTLE_FRAMES; i++) this.sim.frame(SETTLE_DAMPING);
    }
    this.frame = 0;
    this.output();
  }

  /** Computes the next frame into `positions` / `normals`; returns its index. */
  next(): number {
    const f = this.frame + 1;
    if (f >= this.inputs.frames) return this.frame;
    this.loadCapsules(this.capA, f - 1);
    this.loadCapsules(this.capB, f);
    this.sim.setCapsules(this.capA, this.capB, CAPSULE_SLOTS);
    this.pins(f - 1, f);
    this.pressure(f);
    this.sim.frame();
    this.frame = f;
    this.output();
    return f;
  }

  checkpoint(): Checkpoint {
    const n3 = this.n * 3;
    const state = new Float64Array(2 * n3 + this.extraSize());
    state.set(this.sim.x, 0);
    state.set(this.sim.v, n3);
    this.saveExtra(state, 2 * n3);
    return { frame: this.frame, state };
  }

  private extraSize(): number {
    return this.grabs.stateSize + this.wrap.stateSize + this.pockets.stateSize;
  }

  private saveExtra(out: Float64Array, o: number): void {
    this.grabs.save(out, o);
    this.wrap.save(out, o + this.grabs.stateSize);
    this.pockets.save(out, o + this.grabs.stateSize + this.wrap.stateSize);
  }

  private loadExtra(src: Float64Array, o: number): void {
    if (src.length < o + this.extraSize()) return;
    this.grabs.load(src, o);
    this.wrap.load(src, o + this.grabs.stateSize);
    this.pockets.load(src, o + this.grabs.stateSize + this.wrap.stateSize);
  }

  private output(): void {
    const { x } = this.sim;
    for (let i = 0; i < this.n * 3; i++) this.positions[i] = x[i]!;
    gridNormals(this.positions, this.normals, this.statics.na, this.statics.nw);
    const { na, nw, support } = this.statics;
    hemOpenings(x, na, nw, this.clothL / na, this.clothW / nw, support, this.openings);
    this.gas = this.pockets.total();
  }

  private startShape(): void {
    const { na, nw, support } = this.statics;
    const x = this.sim.x;
    this.sim.v.fill(0);
    if (this.statics.start === 'drop') {
      // Flat, spread like cover 1, above the mattress and above every body under it (a raised knee).
      const y = Math.max(support.top + DROP_HEIGHT, this.highestBody(0) + this.statics.fabric.margin + 0.02);
      for (let i = 0; i <= na; i++) {
        for (let j = 0; j <= nw; j++) {
          const [a, w] = this.keyed.coords(i, j);
          const o = (i * (nw + 1) + j) * 3;
          x[o] = w;
          x[o + 1] = y;
          x[o + 2] = support.coverHeadZ + a;
        }
      }
      return;
    }
    this.buildField(0);
    const c = this.keyed.shapeAt(0);
    const out = [0, 0, 0];
    for (let i = 0; i <= na; i++) {
      for (let j = 0; j <= nw; j++) {
        const [a, w] = this.keyed.coords(i, j);
        evalPoint(c, a, w, this.field.any ? this.field : null, out);
        const o = (i * (nw + 1) + j) * 3;
        x[o] = out[0]!;
        x[o + 1] = out[1]!;
        x[o + 2] = out[2]!;
      }
    }
  }

  /** The highest capsule top at frame f under the flat cloth's footprint (bed space), or −∞. */
  private highestBody(f: number): number {
    const s = this.statics.support;
    const caps = this.inputs.capsules;
    const base = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
    const halfW = this.clothW / 2;
    const z0 = s.coverHeadZ;
    const z1 = s.coverHeadZ + this.clothL;
    let top = -Infinity;
    for (let k = 0; k < CAPSULE_SLOTS; k++) {
      const o = base + k * CAPSULE_FLOATS;
      const r = caps[o + 6]!;
      if (!(r > 0)) continue;
      const x0 = Math.min(caps[o]!, caps[o + 3]!) - r;
      const x1 = Math.max(caps[o]!, caps[o + 3]!) + r;
      const zA = Math.min(caps[o + 2]!, caps[o + 5]!) - r;
      const zB = Math.max(caps[o + 2]!, caps[o + 5]!) + r;
      if (x1 < -halfW || x0 > halfW || zB < z0 || zA > z1) continue;
      top = Math.max(top, Math.max(caps[o + 1]!, caps[o + 4]!) + r);
    }
    return top;
  }

  /** The heightfield of the bodies lying over the mattress at frame f (the start shape drapes over them). */
  private buildField(f: number): void {
    const s = this.statics.support;
    const caps = this.inputs.capsules;
    const base = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
    const halfW = s.width / 2 + 0.1;
    const z0 = s.centerZ - s.length / 2 - 0.1;
    const z1 = fieldFootZ(s) + 0.05;
    const list: FieldCapsule[] = [];
    for (let body = 0; body < CAPSULE_SLOTS / SLOTS_PER_BODY; body++) {
      const mine: FieldCapsule[] = [];
      let over = false;
      for (let k = 0; k < SLOTS_PER_BODY; k++) {
        const o = base + (body * SLOTS_PER_BODY + k) * CAPSULE_FLOATS;
        const r = caps[o + 6]!;
        if (!(r > 0)) continue;
        const a: [number, number, number] = [caps[o]!, caps[o + 1]!, caps[o + 2]!];
        const b: [number, number, number] = [caps[o + 3]!, caps[o + 4]!, caps[o + 5]!];
        mine.push({ a, b, radius: r });
        if (!over) {
          over = Math.max(a[0], b[0]) + r > -halfW && Math.min(a[0], b[0]) - r < halfW
            && Math.max(a[2], b[2]) + r > z0 && Math.min(a[2], b[2]) - r < z1
            && Math.max(a[1], b[1]) + r > s.top && Math.min(a[1], b[1]) - r < s.top + 0.9;
        }
      }
      if (over) list.push(...mine);
    }
    // The cloth keeps its margin off the bodies: inflate by it (the field's own inflate is the 2 cm clearance).
    this.field.build(list, Math.max(0.02, this.statics.fabric.margin));
  }

  /** Frame f's body capsules into `out`. */
  private loadCapsules(out: Float64Array, f: number): void {
    const cs = CAPSULE_SLOTS * CAPSULE_FLOATS;
    const caps = this.inputs.capsules;
    const base = f * cs;
    for (let i = 0; i < cs; i++) out[i] = caps[base + i]!;
  }

  /** Frame f's hands (HAND_FLOATS each) and torso frames (TORSO_FLOATS each). */
  private loadBodies(f: number, hands: Float64Array, torso: Float64Array): void {
    const g = this.inputs.grabs;
    const c = Math.min(this.inputs.frames - 1, Math.max(0, f));
    for (let b = 0; b < MAX_BODIES; b++) {
      const o = (c * MAX_BODIES + b) * BODY_FLOATS;
      for (let e = 0; e < 2 * HAND_FLOATS; e++) hands[b * 2 * HAND_FLOATS + e] = g[o + e]!;
      for (let e = 0; e < TORSO_FLOATS; e++) torso[b * TORSO_FLOATS + e] = g[o + 2 * HAND_FLOATS + e]!;
    }
  }

  /**
   * Every pin for the frame from f0 to f1: the keyed cover and side lifts (fading while hands hold the cloth), tucked
   * edges (pulled out by a lift on their side), the burrito wrap and the hands (strongest wins).
   */
  private pins(f0: number, f1: number): void {
    const sim = this.sim;
    sim.pinWeight.fill(0);
    this.loadBodies(f0, this.hands0, this.torso0);
    this.loadBodies(f1, this.hands1, this.torso1);
    let holding = 0;
    for (let h = 0; h < HANDS; h++) holding = Math.max(holding, this.grabs.held(h).length > 0 ? this.hands1[h * HAND_FLOATS + 3]! : 0);
    this.keyed.apply(f0, f1, 1 - holding, sim);
    if (anyTuck(this.statics.tuck)) this.tuckPins(f0, f1);
    this.wrap.update(sim.x, this.torso0, this.torso1, this.capB, this.statics.fabric.margin, sim.pinWeight, sim.pinFrom, sim.pinTo);
    this.grabs.update(sim.x, this.n, this.hands0, this.hands1, sim.pinWeight, sim.pinFrom, sim.pinTo);
  }

  private tuckPins(f0: number, f1: number): void {
    const { na, nw, support, tuck, fabric } = this.statics;
    const grid = { na, nw, length: this.clothL, width: this.clothW };
    const lifts = this.keyed.liftWeights(f1);
    const scale = { l: 1 - lifts.l, r: 1 - lifts.r, foot: 1 };
    const margin = fabric.restMargin + 0.004;
    this.tuckW.fill(0);
    tuckPins(support, grid, tuck, this.keyed.param(f0, 0), margin, scale, this.tuckW, this.tuck0);
    this.tuckW.fill(0);
    tuckPins(support, grid, tuck, this.keyed.param(f1, 0), margin, scale, this.tuckW, this.tuck1);
    const sim = this.sim;
    for (let p = 0; p < this.n; p++) {
      const k = this.tuckW[p]!;
      if (k <= sim.pinWeight[p]!) continue;
      sim.pinWeight[p] = k;
      for (let e = 0; e < 3; e++) {
        sim.pinFrom[p * 3 + e] = this.tuck0[p * 3 + e]!;
        sim.pinTo[p * 3 + e] = this.tuck1[p * 3 + e]!;
      }
    }
  }

  /** Frame f's gas: injections into the pockets, leaking and venting through the openings, and the lift they give. */
  private pressure(f: number): void {
    const lift = this.sim.lift;
    lift.fill(0);
    this.pockets.inject(this.inputs.bumps, f * MAX_BUMPS * BUMP_FLOATS);
    if (this.pockets.total() <= 0) return;
    // The head hem thrown back toward the foot opens the head end.
    const { nw } = this.statics;
    let vz = 0;
    for (let j = 0; j <= nw; j++) vz += this.sim.v[j * 3 + 2]!;
    vz /= nw + 1;
    const area = openArea(this.openings) + (vz > THROW_SPEED ? THROW_AREA : 0);
    this.pockets.decay(1 / CLOTH_FPS, this.keyed.param(f, 4), area);
    this.pockets.lift(this.sim.x, this.n, this.region, lift);
  }
}

/** Bakes every frame synchronously (tests, and the fallback without workers). `from` resumes after a checkpoint. */
export function bakeAll(statics: BakeStatic, inputs: BakeInputs, from: Checkpoint | null = null, cache?: ClothCache,
  onCheckpoint?: (c: Checkpoint) => void): ClothCache {
  const baker = new ClothBaker(statics, inputs);
  const out = cache ?? new ClothCache(inputs.frames, baker.n);
  baker.begin(from);
  out.writeFrame(baker.frame, baker.positions, baker.normals);
  if (onCheckpoint && baker.frame % CHECKPOINT_EVERY === 0) onCheckpoint(baker.checkpoint());
  while (!baker.done()) {
    const f = baker.next();
    out.writeFrame(f, baker.positions, baker.normals);
    if (onCheckpoint && f % CHECKPOINT_EVERY === 0) onCheckpoint(baker.checkpoint());
  }
  return out;
}
